use super::*;
use crate::tests::temporary;
use serde_json::json;
use std::fs;

fn previous_show() -> (std::path::PathBuf, ShowStore) {
    let path = temporary("show-history");
    let (store, _) = ShowStore::create(&path, "Tour").unwrap();
    // Simulate a show created in one release, migrated in another and saved in a third.
    for (key, value) in [
        (CREATOR, "v1"),
        (FILE_VERSION, "v2"),
        (WRITER, "v3"),
        (SAVED_WITH, r#"["v1","v2","v3"]"#),
    ] {
        store
            .conn
            .execute("UPDATE metadata SET value=?1 WHERE key=?2", [value, key])
            .unwrap();
    }
    (path, store)
}

#[test]
fn inspecting_a_closed_show_does_not_leave_sqlite_files_or_allow_edits() {
    let (path, store) = previous_show();
    drop(store);
    let initial = fs::read(&path).unwrap();
    let inspect = inspection_connection(&path).unwrap();
    assert!(inspect.execute("DELETE FROM metadata", []).is_err());
    drop(inspect);
    for _ in 0..2 {
        let history = read_show_version_history(&path).unwrap();
        assert_eq!(read_show_summary(&path).unwrap().2, history);
        assert_eq!(fs::read(&path).unwrap(), initial);
        for suffix in ["-wal", "-shm"] {
            let mut sidecar = path.as_os_str().to_owned();
            sidecar.push(suffix);
            assert!(
                !Path::new(&sidecar).exists(),
                "left {suffix} after inspection"
            );
        }
    }
    fs::remove_file(path).unwrap();
}

#[test]
fn creation_once_and_read_only_inspection() {
    let path = temporary("history-creation");
    assert!(read_show_version_history(&path).is_err());
    assert!(read_show_summary(&path).is_err());
    assert!(!path.exists());
    let (store, _) = ShowStore::create(&path, "Tour").unwrap();
    let expected = ShowVersionHistory {
        created_with: Some(APPLICATION_VERSION.into()),
        file_version: Some(APPLICATION_VERSION.into()),
        last_saved_with: Some(APPLICATION_VERSION.into()),
        saved_with: vec![APPLICATION_VERSION.into()],
    };
    assert_eq!(read_show_version_history(&path).unwrap(), expected);
    assert_eq!(
        read_show_summary(&path).unwrap(),
        (String::new(), 0, expected.clone())
    );
    store
        .set_metadata_values(&[("description", "updated")])
        .unwrap();
    assert_eq!(
        read_show_summary(&path).unwrap(),
        ("updated".into(), 1, expected.clone())
    );
    drop(store);
    assert_eq!(read_show_version_history(&path).unwrap(), expected);
    fs::remove_file(path).unwrap();
}

#[test]
fn only_real_saves_append_distinct_writers_and_update_cached_document() {
    let (path, store) = previous_show();
    drop(store);
    let initial = read_show_version_history(&path).unwrap();
    assert_eq!(initial.saved_with, ["v1", "v2", "v3"]);
    let store = ShowStore::open(&path).unwrap();
    let mut document = store.portable_document().unwrap();
    let mut empty = document.transaction();
    empty.mark_migrated();
    assert!(
        store
            .apply_portable_transaction(empty)
            .unwrap()
            .metadata_changes()
            .is_empty()
    );
    assert_eq!(read_show_version_history(&path).unwrap(), initial);
    let mut edit = document.transaction();
    edit.put("group", "front", json!({"fixtures": []}));
    document.apply_commit(&store.apply_portable_transaction(edit).unwrap());
    let saved = read_show_version_history(&path).unwrap();
    assert_eq!(
        ShowVersionHistory::from_metadata(document.metadata()),
        saved
    );
    assert_eq!(saved.created_with.as_deref(), Some("v1"));
    assert_eq!(saved.file_version.as_deref(), Some("v2"));
    assert_eq!(saved.saved_with, ["v1", "v2", "v3", APPLICATION_VERSION]);
    assert_eq!(saved.last_saved_with.as_deref(), Some(APPLICATION_VERSION));
    // A prior release can change just the last writer. Returning to this build
    // must not duplicate a version or reorder the list.
    store
        .conn
        .execute("UPDATE metadata SET value='v1' WHERE key=?1", [WRITER])
        .unwrap();
    store
        .put_object("group", "rear", &json!({"fixtures":[]}), 0)
        .unwrap();
    drop(store);
    assert_eq!(read_show_version_history(&path).unwrap(), saved);
    fs::remove_file(path).unwrap();
}

#[test]
fn legacy_writer_is_not_the_creator_or_migrator() {
    for with_writer in [false, true] {
        let (path, store) = previous_show();
        store
            .conn
            .execute(
                "DELETE FROM metadata WHERE key IN (?1,?2,?3)",
                [CREATOR, FILE_VERSION, SAVED_WITH],
            )
            .unwrap();
        if !with_writer {
            store
                .conn
                .execute("DELETE FROM metadata WHERE key=?1", [WRITER])
                .unwrap();
        }
        drop(store);
        let store = ShowStore::open(&path).unwrap();
        let initial = read_show_version_history(&path).unwrap();
        assert_eq!(
            initial.last_saved_with.as_deref(),
            with_writer.then_some("v3")
        );
        store
            .set_metadata_values(&[("notes", "Tour stop")])
            .unwrap();
        let saved = read_show_version_history(&path).unwrap();
        assert_eq!(saved.created_with, None);
        assert_eq!(saved.file_version, None);
        let expected = if with_writer {
            vec!["v3", APPLICATION_VERSION]
        } else {
            vec![APPLICATION_VERSION]
        };
        assert_eq!(saved.saved_with, expected);
        drop(store);
        fs::remove_file(path).unwrap();
    }
}

#[test]
fn schema_migration_is_recorded_only_when_the_file_is_upgraded() {
    let (path, store) = previous_show();
    store
        .conn
        .execute("UPDATE schema_info SET version=9", [])
        .unwrap();
    drop(store);
    let initial = fs::read(&path).unwrap();
    assert_eq!(
        read_show_version_history(&path)
            .unwrap()
            .file_version
            .as_deref(),
        Some("v2")
    );
    assert_eq!(
        read_show_summary(&path).unwrap().2.file_version.as_deref(),
        Some("v2")
    );
    assert_eq!(fs::read(&path).unwrap(), initial);
    let store = ShowStore::open(&path).unwrap();
    let saved = read_show_version_history(&path).unwrap();
    assert_eq!(saved.created_with.as_deref(), Some("v1"));
    assert_eq!(saved.file_version.as_deref(), Some(APPLICATION_VERSION));
    assert_eq!(saved.saved_with, ["v1", "v2", "v3", APPLICATION_VERSION]);
    drop(store);
    fs::remove_file(path).unwrap();
}

#[test]
fn compatibility_migrations_and_reader_floor_promotions_reach_cached_metadata() {
    for explicit in [false, true] {
        let (path, store) = previous_show();
        let mut document = store.portable_document().unwrap();
        let mut edit = document.transaction();
        if explicit {
            edit.mark_migrated();
            edit.put("group", "front", json!({"fixtures":[]}));
        } else {
            edit.put(
                "group",
                "front",
                json!({"fixtures":[], "group_master_mode":"lotp"}),
            );
        }
        document.apply_commit(&store.apply_portable_transaction(edit).unwrap());
        let saved = read_show_version_history(&path).unwrap();
        assert_eq!(
            ShowVersionHistory::from_metadata(document.metadata()),
            saved
        );
        assert_eq!(saved.created_with.as_deref(), Some("v1"));
        assert_eq!(saved.file_version.as_deref(), Some(APPLICATION_VERSION));
        drop(store);
        fs::remove_file(path).unwrap();
    }
}

#[test]
fn backups_exports_and_named_saves_have_distinct_source_semantics() {
    let (path, store) = previous_show();
    let backup = temporary("backup");
    let copy = temporary("export");
    let revision = temporary("revision");
    let original = read_show_version_history(&path).unwrap();
    let guard = store.portable_revision().unwrap();
    store.backup_to(&backup).unwrap();
    store.export_to(&copy).unwrap();
    assert_eq!(read_show_version_history(&backup).unwrap(), original);
    assert_eq!(read_show_version_history(&path).unwrap(), original);
    let exported = read_show_version_history(&copy).unwrap();
    assert_eq!(exported.saved_with, ["v1", "v2", "v3", APPLICATION_VERSION]);
    assert_eq!(exported.created_with, original.created_with);
    assert_eq!(exported.file_version, original.file_version);
    assert!(store.save_revision_to(revision.join("missing")).is_err());
    assert_eq!(read_show_version_history(&path).unwrap(), original);
    store.save_revision_to(&revision).unwrap();
    assert_eq!(store.portable_revision().unwrap(), guard);
    assert_eq!(read_show_version_history(&path).unwrap(), exported);
    assert_eq!(read_show_version_history(&revision).unwrap(), exported);
    drop(store);
    for file in [path, backup, copy, revision] {
        fs::remove_file(file).unwrap();
    }
}

#[test]
fn failed_save_does_not_change_version_or_history() {
    let (path, store) = previous_show();
    let original = read_show_version_history(&path).unwrap();
    let mut edit = store.portable_document().unwrap().transaction();
    edit.put(
        "group",
        "front",
        json!({"fixtures":[], "group_master_mode":"lotp"}),
    );
    store.conn.execute_batch("CREATE TRIGGER reject_update BEFORE UPDATE ON metadata WHEN NEW.key='light.portable_show_revision' BEGIN SELECT RAISE(ABORT, 'write rejected'); END;").unwrap();
    assert!(store.apply_portable_transaction(edit).is_err());
    assert_eq!(read_show_version_history(&path).unwrap(), original);
    drop(store);
    fs::remove_file(path).unwrap();
}
