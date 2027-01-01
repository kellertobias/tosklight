use crate::{
    PortableShowObjectRedo, PortableShowObjectUndo, PortableShowRevision, RevisionCopySource,
    StoreError, VersionedObject, connection::configure, portable,
};
use light_core::{AttributeConfiguration, Revision, ShowId};
use rusqlite::{Connection, MAIN_DB, OpenFlags, OptionalExtension, params};
use std::path::Path;
use uuid::Uuid;

pub const DESK_LAYOUT_ID: &str = "desk";
pub const ATTRIBUTE_CONFIGURATION_KIND: &str = "attribute_configuration";
pub const ATTRIBUTE_CONFIGURATION_ID: &str = "default";

/// What identifies one stored object's content without reading it: a write changes the revision,
/// the time or the length, and a delete and re-create at the same revision still changes the time.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ObjectStamp {
    pub kind: String,
    pub id: String,
    pub revision: Revision,
    pub updated_at: String,
    pub length: u64,
}

/// Completion boundaries of the ordinary ShowStore open path. Observation adds no checks,
/// clocks or persistence. A Migration completion means the version-dependent branch completed;
/// it is also emitted when the current schema needs no migration.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ShowStoreOpenPhase {
    PlaybackContract,
    ConnectionOpen,
    ConnectionConfigure,
    SchemaVersion,
    Migration,
    Integrity,
    SchemaValidation,
    Identity,
}

pub struct ShowStore {
    pub(crate) conn: Connection,
}

pub struct AtomicObjectWrite<'a> {
    pub kind: &'a str,
    pub id: &'a str,
    pub body: &'a serde_json::Value,
    pub expected: Revision,
}

pub struct AtomicObjectDelete<'a> {
    pub kind: &'a str,
    pub id: &'a str,
    pub expected: Revision,
}

impl ShowStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, StoreError> {
        Self::open_observed(path, |_| {})
    }

    /// Runs the exact open path, notifying the caller after each successful phase. No callback
    /// is emitted for a failed phase, and the original error is returned unchanged. The caller
    /// owns any timing, retention and observer overhead; this store never measures time.
    pub fn open_observed(
        path: impl AsRef<Path>,
        mut completed: impl FnMut(ShowStoreOpenPhase),
    ) -> Result<Self, StoreError> {
        // Reject future readers before configuring SQLite or decoding future object shapes.
        // Missing/corrupt schema data still follows the existing recovery path below.
        {
            let conn =
                Connection::open_with_flags(path.as_ref(), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            if conn
                .query_row("SELECT version FROM schema_info", [], |row| {
                    row.get::<_, i64>(0)
                })
                .is_ok()
            {
                portable::validate_reader_version(&conn)?;
            }
        }
        crate::validate_show_playback_contract(path.as_ref())?;
        completed(ShowStoreOpenPhase::PlaybackContract);
        let mut conn = Connection::open(path)?;
        completed(ShowStoreOpenPhase::ConnectionOpen);
        configure(&conn)?;
        completed(ShowStoreOpenPhase::ConnectionConfigure);
        let version = conn
            .query_row("SELECT version FROM schema_info", [], |row| {
                row.get::<_, i64>(0)
            })
            .ok();
        completed(ShowStoreOpenPhase::SchemaVersion);
        if version.is_none_or(|version| version < portable::BASE_SHOW_SCHEMA_VERSION) {
            portable::migrate_show(&mut conn)?;
        }
        completed(ShowStoreOpenPhase::Migration);
        portable::validate_show_connection_observed(&conn, &mut completed)?;
        Ok(Self { conn })
    }

    pub fn create(path: impl AsRef<Path>, name: &str) -> Result<(Self, ShowId), StoreError> {
        Self::create_with_attribute_configuration(path, name, None)
    }

    /// Commits the initial attributes with the new show identity at the creation baseline.
    pub fn create_with_attribute_configuration(
        path: impl AsRef<Path>,
        name: &str,
        attributes: Option<&AttributeConfiguration>,
    ) -> Result<(Self, ShowId), StoreError> {
        if let Some(attributes) = attributes {
            attributes
                .validate()
                .map_err(|error| StoreError::Invalid(error.to_string()))?;
        }
        let mut conn = Connection::open(path)?;
        configure(&conn)?;
        portable::migrate_show(&mut conn)?;
        let id = ShowId::new();
        let transaction = conn.transaction()?;
        transaction.execute(
            "INSERT INTO metadata(key,value) VALUES ('show_id',?1)",
            [id.0.to_string()],
        )?;
        transaction.execute("INSERT INTO metadata(key,value) VALUES ('name',?1)", [name])?;
        portable::initialise_revision(&transaction)?;
        if let Some(attributes) = attributes {
            portable::seed_attribute_configuration(&transaction, attributes)?;
        }
        portable::stamp_creation(&transaction)?;
        transaction.commit()?;
        Ok((Self { conn }, id))
    }

    pub fn id(&self) -> Result<ShowId, StoreError> {
        let value: String = self.conn.query_row(
            "SELECT value FROM metadata WHERE key='show_id'",
            [],
            |row| row.get(0),
        )?;
        Ok(ShowId(Uuid::parse_str(&value)?))
    }

    pub fn name(&self) -> Result<String, StoreError> {
        self.conn
            .query_row("SELECT value FROM metadata WHERE key='name'", [], |row| {
                row.get(0)
            })
            .map_err(Into::into)
    }

    /// Reads optional, namespaced portable-show metadata without changing legacy files.
    pub fn metadata_value(&self, key: &str) -> Result<Option<String>, StoreError> {
        self.conn
            .query_row("SELECT value FROM metadata WHERE key=?1", [key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(Into::into)
    }

    /// Atomically writes operator-authored portable-show metadata and advances the show revision.
    pub fn set_metadata_values(&self, values: &[(&str, &str)]) -> Result<(), StoreError> {
        let transaction = self.conn.unchecked_transaction()?;
        for (key, value) in values {
            portable::check_metadata_key(key)?;
            transaction.execute(
                "INSERT INTO metadata(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key, value],
            )?;
        }
        portable::bump_revision(&transaction)?;
        transaction.commit()?;
        Ok(())
    }

    /// Every metadata value whose key starts with one of `prefixes`, read in one statement.
    pub fn metadata_with_prefixes(
        &self,
        prefixes: &[&str],
    ) -> Result<std::collections::BTreeMap<String, String>, StoreError> {
        let mut statement = self.conn.prepare("SELECT key,value FROM metadata")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut values = std::collections::BTreeMap::new();
        for row in rows {
            let (key, value) = row?;
            if prefixes.iter().any(|prefix| key.starts_with(prefix)) {
                values.insert(key, value);
            }
        }
        Ok(values)
    }

    /// Writes or removes metadata values atomically and advances the show revision once.
    pub fn replace_metadata_values(
        &self,
        values: &[(&str, Option<&str>)],
    ) -> Result<(), StoreError> {
        let transaction = self.conn.unchecked_transaction()?;
        for (key, value) in values {
            portable::check_metadata_key(key)?;
            match value {
                Some(value) => transaction.execute(
                    "INSERT INTO metadata(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    params![key, value],
                )?,
                None => transaction.execute("DELETE FROM metadata WHERE key=?1", [key])?,
            };
        }
        portable::bump_revision(&transaction)?;
        transaction.commit()?;
        Ok(())
    }

    pub fn set_identity(
        &self,
        id: ShowId,
        name: &str,
        revision_copy: Option<&RevisionCopySource>,
    ) -> Result<(), StoreError> {
        let transaction = self.conn.unchecked_transaction()?;
        transaction.execute(
            "INSERT INTO metadata(key,value) VALUES('show_id',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [id.0.to_string()],
        )?;
        transaction.execute(
            "INSERT INTO metadata(key,value) VALUES('name',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [name],
        )?;
        transaction.execute(
            "DELETE FROM metadata WHERE key IN ('revision_source_show_id','revision_source_show_name','revision_source_revision','revision_source_name','revision_copy_created_at')",
            [],
        )?;
        if let Some(source) = revision_copy {
            for (key, value) in [
                ("revision_source_show_id", source.show_id.0.to_string()),
                ("revision_source_show_name", source.show_name.clone()),
                ("revision_source_revision", source.revision.to_string()),
                ("revision_source_name", source.revision_name.clone()),
                ("revision_copy_created_at", source.copied_at.clone()),
            ] {
                transaction.execute(
                    "INSERT INTO metadata(key,value) VALUES(?1,?2)",
                    params![key, value],
                )?;
            }
        }
        portable::bump_revision(&transaction)?;
        transaction.commit()?;
        Ok(())
    }

    pub fn revision_copy_source(&self) -> Result<Option<RevisionCopySource>, StoreError> {
        let value = |key: &str| -> Result<Option<String>, StoreError> {
            self.conn
                .query_row("SELECT value FROM metadata WHERE key=?1", [key], |row| {
                    row.get(0)
                })
                .optional()
                .map_err(Into::into)
        };
        let Some(show_id) = value("revision_source_show_id")? else {
            return Ok(None);
        };
        let required = |key: &str| -> Result<String, StoreError> {
            value(key)?.ok_or_else(|| {
                StoreError::Invalid(format!("revision copy metadata is missing {key}"))
            })
        };
        Ok(Some(RevisionCopySource {
            show_id: ShowId(Uuid::parse_str(&show_id)?),
            show_name: required("revision_source_show_name")?,
            revision: required("revision_source_revision")?.parse().map_err(|_| {
                StoreError::Invalid("revision copy source revision is invalid".into())
            })?,
            revision_name: required("revision_source_name")?,
            copied_at: required("revision_copy_created_at")?,
        }))
    }

    pub fn put_object(
        &self,
        kind: &str,
        id: &str,
        body: &serde_json::Value,
        expected: Revision,
    ) -> Result<Revision, StoreError> {
        portable::put_legacy_object(&self.conn, kind, id, body, expected, 0)
    }

    /// [`Self::put_object`] by a runtime writing at `writer_contract`: a write of authored
    /// programming at contract ≥ 1 also stamps the programming-contract marker atomically.
    pub fn put_object_at_contract(
        &self,
        kind: &str,
        id: &str,
        body: &serde_json::Value,
        expected: Revision,
        writer_contract: u16,
    ) -> Result<Revision, StoreError> {
        portable::put_legacy_object(&self.conn, kind, id, body, expected, writer_contract)
    }

    /// Applies related versioned object writes/deletes in one SQLite transaction. Playback slot
    /// assignment uses this so a definition and its page identity can never be partially saved.
    pub fn mutate_objects_atomically(
        &self,
        writes: &[AtomicObjectWrite<'_>],
        deletes: &[AtomicObjectDelete<'_>],
    ) -> Result<Vec<Revision>, StoreError> {
        portable::mutate_legacy_objects(&self.conn, writes, deletes, 0)
    }

    /// [`Self::mutate_objects_atomically`] by a runtime writing at `writer_contract` (stamps the
    /// programming-contract marker in the same transaction; see [`Self::put_object_at_contract`]).
    pub fn mutate_objects_atomically_at_contract(
        &self,
        writes: &[AtomicObjectWrite<'_>],
        deletes: &[AtomicObjectDelete<'_>],
        writer_contract: u16,
    ) -> Result<Vec<Revision>, StoreError> {
        portable::mutate_legacy_objects(&self.conn, writes, deletes, writer_contract)
    }

    pub fn undo_object(
        &self,
        kind: &str,
        id: &str,
        expected: Revision,
    ) -> Result<Revision, StoreError> {
        portable::undo_legacy_object(&self.conn, kind, id, expected)
    }

    /// Reads the exact previous raw body and its compare-and-pop history condition.
    pub fn prepare_object_undo(
        &self,
        kind: &str,
        id: &str,
        expected: Revision,
    ) -> Result<PortableShowObjectUndo, StoreError> {
        portable::prepare_undo(&self.conn, kind, id, expected)
    }

    /// Reads the exact next raw body and its compare-and-pop forward-history condition.
    pub fn prepare_object_redo(
        &self,
        kind: &str,
        id: &str,
        expected: Revision,
    ) -> Result<PortableShowObjectRedo, StoreError> {
        portable::prepare_redo(&self.conn, kind, id, expected)
    }

    pub fn objects(&self, kind: &str) -> Result<Vec<VersionedObject>, StoreError> {
        load_versioned_objects(&self.conn, kind)
    }

    /// Every object of `kinds` as a stamp, without reading or decoding a body: enough to tell
    /// which objects changed since a previous read.
    pub fn object_stamps(&self, kinds: &[&str]) -> Result<Vec<ObjectStamp>, StoreError> {
        if kinds.is_empty() {
            return Ok(Vec::new());
        }
        let placeholders = vec!["?"; kinds.len()].join(",");
        let mut statement = self.conn.prepare(&format!(
            "SELECT kind,id,revision,updated_at,length(body_json) FROM objects \
             WHERE kind IN ({placeholders}) ORDER BY kind,id"
        ))?;
        let rows = statement.query_map(rusqlite::params_from_iter(kinds.iter()), |row| {
            Ok(ObjectStamp {
                kind: row.get(0)?,
                id: row.get(1)?,
                revision: row.get::<_, i64>(2)?.max(0) as Revision,
                updated_at: row.get(3)?,
                length: row.get::<_, i64>(4)?.max(0) as u64,
            })
        })?;
        rows.collect::<Result<_, _>>().map_err(Into::into)
    }

    /// One stored object, if it exists.
    pub fn object(&self, kind: &str, id: &str) -> Result<Option<VersionedObject>, StoreError> {
        load_versioned_object(&self.conn, kind, id)
    }

    /// Reads one object collection and the whole-Show revision from the same SQLite snapshot.
    pub fn objects_with_portable_revision(
        &self,
        kind: &str,
    ) -> Result<(PortableShowRevision, Vec<VersionedObject>), StoreError> {
        let transaction = self.conn.unchecked_transaction()?;
        let revision = portable::current_revision(&transaction)?;
        let objects = load_versioned_objects(&transaction, kind)?;
        transaction.commit()?;
        Ok((revision, objects))
    }

    /// Reads one exact object and the whole-Show revision from the same SQLite snapshot.
    pub fn object_with_portable_revision(
        &self,
        kind: &str,
        id: &str,
    ) -> Result<(PortableShowRevision, Option<VersionedObject>), StoreError> {
        let transaction = self.conn.unchecked_transaction()?;
        let revision = portable::current_revision(&transaction)?;
        let object = load_versioned_object(&transaction, kind, id)?;
        transaction.commit()?;
        Ok((revision, object))
    }

    pub fn delete_object(&self, kind: &str, id: &str) -> Result<bool, StoreError> {
        portable::delete_legacy_object(&self.conn, kind, id, 0)
    }

    /// [`Self::delete_object`] by a runtime writing at `writer_contract`.
    pub fn delete_object_at_contract(
        &self,
        kind: &str,
        id: &str,
        writer_contract: u16,
    ) -> Result<bool, StoreError> {
        portable::delete_legacy_object(&self.conn, kind, id, writer_contract)
    }

    /// The desk's saved layout.
    ///
    /// Stored under the `user_layout` kind and the fixed `desk` id. The kind is what a show file
    /// written before the collapse already uses, so an old show keeps loading; the id used to be
    /// the operator's, which named the one operator there has ever been.
    pub fn put_desk_layout(
        &self,
        layout: &serde_json::Value,
        expected: Revision,
    ) -> Result<Revision, StoreError> {
        self.put_object("user_layout", DESK_LAYOUT_ID, layout, expected)
    }

    /// A replaced main database must have no uncheckpointed pages under its old pathname.
    pub fn checkpoint_for_replacement(&self) -> Result<(), StoreError> {
        let busy: i64 = self
            .conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        if busy != 0 {
            return Err(StoreError::Invalid(
                "show is busy in another reader; retry saving when it finishes".into(),
            ));
        }
        Ok(())
    }

    pub fn backup_to(&self, destination: impl AsRef<Path>) -> Result<(), StoreError> {
        self.conn.execute_batch("PRAGMA wal_checkpoint(FULL)")?;
        self.conn.backup(MAIN_DB, destination, None)?;
        Ok(())
    }
}

fn load_versioned_objects(
    connection: &Connection,
    kind: &str,
) -> Result<Vec<VersionedObject>, StoreError> {
    let mut statement = connection.prepare(
        "SELECT id,body_json,revision,updated_at FROM objects WHERE kind=?1 ORDER BY id",
    )?;
    let rows = statement.query_map([kind], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    rows.map(|row| decode_versioned_object(kind, row?))
        .collect()
}

fn load_versioned_object(
    connection: &Connection,
    kind: &str,
    id: &str,
) -> Result<Option<VersionedObject>, StoreError> {
    let row = connection
        .query_row(
            "SELECT id,body_json,revision,updated_at FROM objects WHERE kind=?1 AND id=?2",
            params![kind, id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    row.map(|row| decode_versioned_object(kind, row))
        .transpose()
}

fn decode_versioned_object(
    kind: &str,
    row: (String, String, i64, String),
) -> Result<VersionedObject, StoreError> {
    let (id, body, revision, updated_at) = row;
    Ok(VersionedObject {
        kind: kind.into(),
        id,
        body: serde_json::from_str(&body)?,
        revision: revision as u64,
        updated_at,
    })
}

pub fn initialise_show(path: impl AsRef<Path>, name: &str) -> Result<ShowId, StoreError> {
    if path.as_ref().exists() {
        return ShowStore::open(path)?.id();
    }
    let (_, id) = ShowStore::create(path, name)?;
    Ok(id)
}

/// Checks the portable reader capability without opening writable or scanning show objects.
pub fn validate_show_reader_version(path: impl AsRef<Path>) -> Result<(), StoreError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    portable::validate_reader_version(&conn)
}

pub fn validate_show_file(path: impl AsRef<Path>) -> Result<(ShowId, String), StoreError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    portable::validate_show_connection(&conn)?;
    let id: String = conn.query_row(
        "SELECT value FROM metadata WHERE key='show_id'",
        [],
        |row| row.get(0),
    )?;
    let name: String =
        conn.query_row("SELECT value FROM metadata WHERE key='name'", [], |row| {
            row.get(0)
        })?;
    Ok((ShowId(Uuid::parse_str(&id)?), name))
}
