//! Portable software provenance. These optional metadata keys need no SQLite schema change.
use crate::{
    APPLICATION_VERSION, ShowStore, StoreError, WRITER_APPLICATION_VERSION_METADATA_KEY as WRITER,
};
use rusqlite::{Connection, OpenFlags, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

const CREATOR: &str = "light.creator_application_version";
const FILE_VERSION: &str = "light.file_application_version";
const SAVED_WITH: &str = "light.saved_application_versions";
const KEYS: [&str; 4] = [CREATOR, FILE_VERSION, WRITER, SAVED_WITH];

/// Software releases are independent of the database reader floor and the show revision.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShowVersionHistory {
    pub created_with: Option<String>,
    /// Release that generated the file or most recently migrated it.
    pub file_version: Option<String>,
    pub last_saved_with: Option<String>,
    /// Distinct releases in order of first known save.
    pub saved_with: Vec<String>,
}

impl ShowVersionHistory {
    pub fn from_metadata(metadata: &BTreeMap<String, String>) -> Self {
        let version = |key: &str| metadata.get(key).filter(|v| !v.trim().is_empty()).cloned();
        let created_with = version(CREATOR);
        let last_saved_with = version(WRITER);
        // Pre-history files may have only a last writer. It cannot establish who
        // created or migrated the file. Older writers may also update just this key.
        let recorded = metadata
            .get(SAVED_WITH)
            .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
            .unwrap_or_default();
        let mut seen = HashSet::new();
        let saved_with = created_with
            .iter()
            .chain(&recorded)
            .chain(&last_saved_with)
            .filter(|value| !value.trim().is_empty() && seen.insert(value.as_str()))
            .cloned()
            .collect();
        Self {
            file_version: version(FILE_VERSION).or_else(|| created_with.clone()),
            created_with,
            last_saved_with,
            saved_with,
        }
    }
}

// A read-only SQLite handle can leave empty -wal and -shm files beside
// an otherwise closed show. Let SQLite manage its own WAL lifecycle while
// forbidding writes from our queries. No CREATE, schema setup or migration.
// Normal locking also makes committed changes in an active WAL visible.
fn inspection_connection(path: &Path) -> Result<Connection, StoreError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .or_else(|_| Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY))?;
    conn.pragma_update(None, "query_only", true)?;
    Ok(conn)
}

/// Read only the provenance keys. This never runs migrations or creates a missing show.
pub fn read_show_version_history(path: &Path) -> Result<ShowVersionHistory, StoreError> {
    let conn = inspection_connection(path)?;
    Ok(ShowVersionHistory::from_metadata(&metadata(&conn)?))
}

/// One consistent, read-only snapshot for a library entry. Neither old shows nor
/// shows that are missing on disk should be changed by opening the library.
pub fn read_show_summary(path: &Path) -> Result<(String, u64, ShowVersionHistory), StoreError> {
    let conn = inspection_connection(path)?;
    let mut statement =
        conn.prepare("SELECT key,value FROM metadata WHERE key IN (?1,?2,?3,?4,?5,'description')")?;
    let mut values: BTreeMap<String, String> = statement
        .query_map(
            [
                CREATOR,
                FILE_VERSION,
                WRITER,
                SAVED_WITH,
                super::store::REVISION_METADATA_KEY,
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?
        .collect::<Result<_, _>>()?;
    Ok((
        values.remove("description").unwrap_or_default(),
        super::store::revision_from_metadata(&values)?.value(),
        ShowVersionHistory::from_metadata(&values),
    ))
}

pub(super) fn metadata(conn: &Connection) -> Result<BTreeMap<String, String>, StoreError> {
    let mut statement =
        conn.prepare_cached("SELECT key,value FROM metadata WHERE key IN (?1,?2,?3,?4)")?;
    statement
        .query_map(KEYS, |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()
        .map_err(Into::into)
}

pub(crate) fn check_metadata_key(key: &str) -> Result<(), StoreError> {
    if KEYS.contains(&key) {
        return Err(StoreError::Invalid(format!(
            "show version metadata is managed by the store: {key}"
        )));
    }
    Ok(())
}

fn write(tx: &Transaction<'_>, key: &str, value: &str) -> Result<(), StoreError> {
    tx.execute(
        "INSERT INTO metadata(key,value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key, value],
    )?;
    Ok(())
}

pub(crate) fn stamp_creation(tx: &Transaction<'_>) -> Result<(), StoreError> {
    write(tx, CREATOR, APPLICATION_VERSION)?;
    stamp_migration(tx)?;
    stamp_save(tx)
}

pub(super) fn stamp_migration(tx: &Transaction<'_>) -> Result<(), StoreError> {
    write(tx, FILE_VERSION, APPLICATION_VERSION)
}

pub(super) fn stamp_save(tx: &Transaction<'_>) -> Result<(), StoreError> {
    let existing = metadata(tx)?;
    if existing
        .get(WRITER)
        .is_some_and(|writer| writer == APPLICATION_VERSION)
        && existing.contains_key(SAVED_WITH)
    {
        return Ok(());
    }
    let mut saved = ShowVersionHistory::from_metadata(&existing).saved_with;
    if !saved.iter().any(|v| v == APPLICATION_VERSION) {
        saved.push(APPLICATION_VERSION.to_owned());
    }
    write(tx, SAVED_WITH, &serde_json::to_string(&saved)?)?;
    write(tx, WRITER, APPLICATION_VERSION)
}

impl ShowStore {
    /// Save a portable copy, leaving the source's provenance untouched. Recovery
    /// snapshots use backup_to instead and never gain a writer from being copied.
    pub fn export_to(&self, destination: impl AsRef<Path>) -> Result<(), StoreError> {
        self.backup_to(destination.as_ref())?;
        let copy = ShowStore {
            conn: Connection::open_with_flags(destination, OpenFlags::SQLITE_OPEN_READ_WRITE)?,
        };
        copy.record_save()?;
        copy.checkpoint_for_replacement()
    }

    /// A named revision is a save of the active file too, but no content changed.
    pub fn save_revision_to(&self, destination: impl AsRef<Path>) -> Result<(), StoreError> {
        self.export_to(destination)?;
        self.record_save()
    }

    fn record_save(&self) -> Result<(), StoreError> {
        let tx = self.conn.unchecked_transaction()?;
        stamp_save(&tx)?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
