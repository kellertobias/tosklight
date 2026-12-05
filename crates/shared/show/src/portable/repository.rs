use super::{PortableShowObjectKey, PortableShowObjectRedo, PortableShowObjectUndo, bump_revision};
use crate::show_store::{ATTRIBUTE_CONFIGURATION_ID, ATTRIBUTE_CONFIGURATION_KIND};
use crate::{AtomicObjectDelete, AtomicObjectWrite, StoreError};
use chrono::Utc;
use light_core::Revision;
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde_json::Value;

struct StoredObject {
    revision: Revision,
    body_json: String,
}

struct HistoryEntry {
    row_id: i64,
    body_json: String,
}

pub(crate) fn immediate_transaction(conn: &Connection) -> Result<Transaction<'_>, StoreError> {
    Transaction::new_unchecked(conn, TransactionBehavior::Immediate).map_err(Into::into)
}

pub(crate) fn seed_attribute_configuration(
    tx: &Transaction<'_>,
    attributes: &light_core::AttributeConfiguration,
) -> Result<(), StoreError> {
    write_checked(
        tx,
        ATTRIBUTE_CONFIGURATION_KIND,
        ATTRIBUTE_CONFIGURATION_ID,
        &serde_json::to_value(attributes)?,
        0,
        &timestamp(),
    )?;
    Ok(())
}

/// `writer_contract` is the programming contract of the writing runtime: a direct write of
/// authored programming at contract ≥ 1 stamps the show's marker in the same transaction
/// (TL-552), and a body holding legacy programming is refused before anything is written
/// (TL-552 follow-up). Callers that are not a runtime (tests, tools) pass 0.
pub(crate) fn put_legacy_object(
    conn: &Connection,
    kind: &str,
    id: &str,
    body: &Value,
    expected: Revision,
    writer_contract: u16,
) -> Result<Revision, StoreError> {
    crate::validate_playback_object(kind, id, body)?;
    crate::programming_contract::check_direct_writes(writer_contract, [(kind, id, body)])?;
    let tx = immediate_transaction(conn)?;
    let revision = write_checked(&tx, kind, id, body, expected, &timestamp())?;
    crate::playback_contract::stamp_direct_playback_write(&tx, [kind].into_iter())?;
    crate::programming_contract::stamp_direct_write(
        &tx,
        writer_contract,
        [kind].into_iter(),
        crate::required_object_programming_contract(body),
    )?;
    bump_revision(&tx)?;
    tx.commit()?;
    Ok(revision)
}

pub(crate) fn mutate_legacy_objects(
    conn: &Connection,
    writes: &[AtomicObjectWrite<'_>],
    deletes: &[AtomicObjectDelete<'_>],
    writer_contract: u16,
) -> Result<Vec<Revision>, StoreError> {
    for write in writes {
        crate::validate_playback_object(write.kind, write.id, write.body)?;
    }
    crate::programming_contract::check_direct_writes(
        writer_contract,
        writes
            .iter()
            .map(|write| (write.kind, write.id, write.body)),
    )?;
    let tx = immediate_transaction(conn)?;
    let timestamp = timestamp();
    let revisions = apply_checked_writes(&tx, writes, &timestamp)?;
    crate::playback_contract::stamp_direct_playback_write(
        &tx,
        writes.iter().map(|write| write.kind),
    )?;
    let deleted = apply_checked_deletes(&tx, deletes)?;
    crate::programming_contract::stamp_direct_write(
        &tx,
        writer_contract,
        writes
            .iter()
            .map(|write| write.kind)
            .chain(deletes.iter().map(|delete| delete.kind)),
        writes
            .iter()
            .map(|write| crate::required_object_programming_contract(write.body))
            .max()
            .unwrap_or(1),
    )?;
    if !writes.is_empty() || deleted {
        bump_revision(&tx)?;
    }
    tx.commit()?;
    Ok(revisions)
}

pub(crate) fn undo_legacy_object(
    conn: &Connection,
    kind: &str,
    id: &str,
    expected: Revision,
) -> Result<Revision, StoreError> {
    let tx = immediate_transaction(conn)?;
    let current = current_object(&tx, kind, id)?
        .ok_or_else(|| StoreError::Sql(rusqlite::Error::QueryReturnedNoRows))?;
    ensure_expected(Some(&current), expected)?;
    let previous = previous_history(&tx, kind, id)?;
    crate::validate_playback_object(kind, id, &serde_json::from_str(&previous.body_json)?)?;
    let revision = next_revision(expected)?;
    archive_redo(&tx, &PortableShowObjectKey::new(kind, id), current)?;
    restore_history(
        &tx,
        &PortableShowObjectKey::new(kind, id),
        &previous,
        revision,
        &timestamp(),
        "object_history",
    )?;
    bump_revision(&tx)?;
    tx.commit()?;
    Ok(revision)
}

pub(crate) fn prepare_undo(
    conn: &Connection,
    kind: &str,
    id: &str,
    expected: Revision,
) -> Result<PortableShowObjectUndo, StoreError> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Deferred)?;
    let current = current_object(&tx, kind, id)?
        .ok_or_else(|| StoreError::Sql(rusqlite::Error::QueryReturnedNoRows))?;
    ensure_expected(Some(&current), expected)?;
    let previous = previous_history(&tx, kind, id)?;
    crate::validate_playback_object(kind, id, &serde_json::from_str(&previous.body_json)?)?;
    let undo = PortableShowObjectUndo::new(
        PortableShowObjectKey::new(kind, id),
        serde_json::from_str(&previous.body_json)?,
        expected,
        previous.row_id,
    );
    tx.commit()?;
    Ok(undo)
}

pub(crate) fn prepare_redo(
    conn: &Connection,
    kind: &str,
    id: &str,
    expected: Revision,
) -> Result<PortableShowObjectRedo, StoreError> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Deferred)?;
    let current = current_object(&tx, kind, id)?
        .ok_or_else(|| StoreError::Sql(rusqlite::Error::QueryReturnedNoRows))?;
    ensure_expected(Some(&current), expected)?;
    let next = next_redo(&tx, kind, id)?;
    crate::validate_playback_object(kind, id, &serde_json::from_str(&next.body_json)?)?;
    let redo = PortableShowObjectRedo::new(
        PortableShowObjectKey::new(kind, id),
        serde_json::from_str(&next.body_json)?,
        expected,
        next.row_id,
    );
    tx.commit()?;
    Ok(redo)
}

pub(crate) fn restore_staged_undo(
    tx: &Transaction<'_>,
    key: &PortableShowObjectKey,
    expected_object_revision: Revision,
    history_row_id: i64,
    updated_at: &str,
    restored_body: &Value,
) -> Result<Revision, StoreError> {
    let current = current_object(tx, key.kind(), key.id())?
        .ok_or_else(|| StoreError::Sql(rusqlite::Error::QueryReturnedNoRows))?;
    ensure_expected(Some(&current), expected_object_revision)?;
    let mut previous = previous_history(tx, key.kind(), key.id())?;
    if previous.row_id != history_row_id {
        return Err(StoreError::Invalid("object undo history changed".into()));
    }
    // Keep the guarded history row, while writing exactly the migrated body compiled
    // by the candidate. Forward history still retains the original current body.
    previous.body_json = serde_json::to_string(restored_body)?;
    let revision = next_revision(expected_object_revision)?;
    archive_redo(tx, key, current)?;
    restore_history(tx, key, &previous, revision, updated_at, "object_history")?;
    Ok(revision)
}

pub(crate) fn restore_staged_redo(
    tx: &Transaction<'_>,
    key: &PortableShowObjectKey,
    expected_object_revision: Revision,
    history_row_id: i64,
    updated_at: &str,
) -> Result<Revision, StoreError> {
    let current = current_object(tx, key.kind(), key.id())?
        .ok_or_else(|| StoreError::Sql(rusqlite::Error::QueryReturnedNoRows))?;
    ensure_expected(Some(&current), expected_object_revision)?;
    let next = next_redo(tx, key.kind(), key.id())?;
    if next.row_id != history_row_id {
        return Err(StoreError::Invalid("object redo history changed".into()));
    }
    let revision = next_revision(expected_object_revision)?;
    archive_current(tx, key.kind(), key.id(), current)?;
    restore_history(tx, key, &next, revision, updated_at, "object_redo")?;
    Ok(revision)
}

pub(crate) fn delete_legacy_object(
    conn: &Connection,
    kind: &str,
    id: &str,
    writer_contract: u16,
) -> Result<bool, StoreError> {
    let tx = immediate_transaction(conn)?;
    let deleted = delete_current(&tx, &PortableShowObjectKey::new(kind, id))?;
    if deleted {
        crate::programming_contract::stamp_direct_write(
            &tx,
            writer_contract,
            [kind].into_iter(),
            1,
        )?;
        bump_revision(&tx)?;
    }
    tx.commit()?;
    Ok(deleted)
}

pub(crate) fn write_current(
    tx: &Transaction<'_>,
    key: &PortableShowObjectKey,
    body: &Value,
    updated_at: &str,
) -> Result<Revision, StoreError> {
    let current = current_object(tx, key.kind(), key.id())?;
    let expected = current.as_ref().map_or(0, |object| object.revision);
    write_stored(
        tx,
        key.kind(),
        key.id(),
        body,
        current,
        expected,
        updated_at,
    )
}

pub(crate) fn delete_current(
    tx: &Transaction<'_>,
    key: &PortableShowObjectKey,
) -> Result<bool, StoreError> {
    let deleted = tx.execute(
        "DELETE FROM objects WHERE kind=?1 AND id=?2",
        params![key.kind(), key.id()],
    )? == 1;
    if deleted {
        clear_redo(tx, key.kind(), key.id())?;
    }
    Ok(deleted)
}

fn apply_checked_writes(
    tx: &Transaction<'_>,
    writes: &[AtomicObjectWrite<'_>],
    updated_at: &str,
) -> Result<Vec<Revision>, StoreError> {
    writes
        .iter()
        .map(|write| {
            write_checked(
                tx,
                write.kind,
                write.id,
                write.body,
                write.expected,
                updated_at,
            )
        })
        .collect()
}

fn apply_checked_deletes(
    tx: &Transaction<'_>,
    deletes: &[AtomicObjectDelete<'_>],
) -> Result<bool, StoreError> {
    let mut changed = false;
    for delete in deletes {
        changed |= delete_checked(tx, delete.kind, delete.id, delete.expected)?;
    }
    Ok(changed)
}

fn write_checked(
    tx: &Transaction<'_>,
    kind: &str,
    id: &str,
    body: &Value,
    expected: Revision,
    updated_at: &str,
) -> Result<Revision, StoreError> {
    let current = current_object(tx, kind, id)?;
    ensure_expected(current.as_ref(), expected)?;
    write_stored(tx, kind, id, body, current, expected, updated_at)
}

fn write_stored(
    tx: &Transaction<'_>,
    kind: &str,
    id: &str,
    body: &Value,
    current: Option<StoredObject>,
    expected: Revision,
    updated_at: &str,
) -> Result<Revision, StoreError> {
    super::reader_compatibility::stamp(tx, kind, body)?;
    let body_json = serde_json::to_string(body)?;
    let revision = next_revision(expected)?;
    if let Some(current) = current {
        archive_current(tx, kind, id, current)?;
    }
    clear_redo(tx, kind, id)?;
    upsert_object(tx, kind, id, &body_json, revision, updated_at)?;
    Ok(revision)
}

fn current_object(
    conn: &Connection,
    kind: &str,
    id: &str,
) -> Result<Option<StoredObject>, StoreError> {
    conn.query_row(
        "SELECT revision,body_json FROM objects WHERE kind=?1 AND id=?2",
        params![kind, id],
        |row| {
            Ok(StoredObject {
                revision: row.get::<_, i64>(0)? as u64,
                body_json: row.get(1)?,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

fn ensure_expected(current: Option<&StoredObject>, expected: Revision) -> Result<(), StoreError> {
    let current = current.map_or(0, |object| object.revision);
    if current == expected {
        Ok(())
    } else {
        Err(StoreError::RevisionConflict { expected, current })
    }
}

fn archive_current(
    tx: &Transaction<'_>,
    kind: &str,
    id: &str,
    current: StoredObject,
) -> Result<(), StoreError> {
    tx.execute(
        "INSERT INTO object_history(kind,id,revision,body_json,created_at) VALUES (?1,?2,?3,?4,?5)",
        params![
            kind,
            id,
            current.revision as i64,
            current.body_json,
            timestamp()
        ],
    )?;
    Ok(())
}

fn archive_redo(
    tx: &Transaction<'_>,
    key: &PortableShowObjectKey,
    current: StoredObject,
) -> Result<(), StoreError> {
    tx.execute(
        "INSERT INTO object_redo(kind,id,revision,body_json,created_at) VALUES (?1,?2,?3,?4,?5)",
        params![
            key.kind(),
            key.id(),
            current.revision as i64,
            current.body_json,
            timestamp()
        ],
    )?;
    Ok(())
}

fn clear_redo(tx: &Transaction<'_>, kind: &str, id: &str) -> Result<(), StoreError> {
    tx.execute(
        "DELETE FROM object_redo WHERE kind=?1 AND id=?2",
        params![kind, id],
    )?;
    Ok(())
}

fn upsert_object(
    tx: &Transaction<'_>,
    kind: &str,
    id: &str,
    body_json: &str,
    revision: Revision,
    updated_at: &str,
) -> Result<(), StoreError> {
    tx.execute(
        "INSERT INTO objects(kind,id,body_json,revision,updated_at) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(kind,id) DO UPDATE SET body_json=excluded.body_json,revision=excluded.revision,updated_at=excluded.updated_at",
        params![kind, id, body_json, revision as i64, updated_at],
    )?;
    Ok(())
}

fn delete_checked(
    tx: &Transaction<'_>,
    kind: &str,
    id: &str,
    expected: Revision,
) -> Result<bool, StoreError> {
    let current = current_object(tx, kind, id)?;
    ensure_expected(current.as_ref(), expected)?;
    delete_current(tx, &PortableShowObjectKey::new(kind, id))
}

fn previous_history(conn: &Connection, kind: &str, id: &str) -> Result<HistoryEntry, StoreError> {
    conn.query_row(
        "SELECT rowid,body_json FROM object_history WHERE kind=?1 AND id=?2 ORDER BY rowid DESC LIMIT 1",
        params![kind, id],
        |row| {
            Ok(HistoryEntry {
                row_id: row.get(0)?,
                body_json: row.get(1)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| StoreError::Invalid("object has no undo history".into()))
}

fn next_redo(conn: &Connection, kind: &str, id: &str) -> Result<HistoryEntry, StoreError> {
    conn.query_row(
        "SELECT rowid,body_json FROM object_redo WHERE kind=?1 AND id=?2 ORDER BY rowid DESC LIMIT 1",
        params![kind, id],
        |row| {
            Ok(HistoryEntry {
                row_id: row.get(0)?,
                body_json: row.get(1)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| StoreError::Invalid("object has no redo history".into()))
}

fn restore_history(
    tx: &Transaction<'_>,
    key: &PortableShowObjectKey,
    previous: &HistoryEntry,
    revision: Revision,
    updated_at: &str,
    table: &str,
) -> Result<(), StoreError> {
    super::reader_compatibility::stamp(
        tx,
        key.kind(),
        &serde_json::from_str(&previous.body_json)?,
    )?;
    let updated = tx.execute(
        "UPDATE objects SET body_json=?3,revision=?4,updated_at=?5 WHERE kind=?1 AND id=?2",
        params![
            key.kind(),
            key.id(),
            previous.body_json,
            revision as i64,
            updated_at
        ],
    )?;
    if updated != 1 {
        return Err(StoreError::Invalid("object disappeared during undo".into()));
    }
    let deleted = match table {
        "object_history" => tx.execute(
            "DELETE FROM object_history WHERE rowid=?1",
            [previous.row_id],
        )?,
        "object_redo" => tx.execute("DELETE FROM object_redo WHERE rowid=?1", [previous.row_id])?,
        _ => unreachable!("history table is selected internally"),
    };
    if deleted != 1 {
        return Err(StoreError::Invalid("object history changed".into()));
    }
    Ok(())
}

fn next_revision(current: Revision) -> Result<Revision, StoreError> {
    current
        .checked_add(1)
        .filter(|revision| *revision <= i64::MAX as u64)
        .ok_or_else(|| StoreError::Invalid("object revision overflow".into()))
}

fn timestamp() -> String {
    Utc::now().to_rfc3339()
}
