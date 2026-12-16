use crate::{AtomicObjectWrite, ShowStore};
use serde_json::{Value, json};

fn create() -> (std::path::PathBuf, ShowStore) {
    let scratch = std::env::var_os("LIGHT_TMP_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../.artifacts/tmp")
        });
    std::fs::create_dir_all(&scratch).unwrap();
    let path = scratch.join(format!(
        "reader-compatibility-{}.show",
        uuid::Uuid::new_v4()
    ));
    let (store, _) = ShowStore::create(&path, "Reader compatibility").unwrap();
    (path, store)
}
fn schema(store: &ShowStore) -> i64 {
    store
        .conn
        .query_row("SELECT version FROM schema_info", [], |row| row.get(0))
        .unwrap()
}
fn wall() -> Value {
    json!({"scenery_options":{"architecture":{"kind":"wall","openings":[{
        "id":"2e99aaac-c65e-4fbf-81f3-c3f817131234","offset_millimetres":1000,
        "sill_millimetres":0,"width_millimetres":900,"height_millimetres":2100,
        "opening":{"kind":"door","leaves":"single","swing":"inward","hinge":"left"}
    }],"ceiling_height_millimetres":4000}},"future_extension":{"preserve":true}})
}

#[test]
fn venue_schema_promotion_save_reopen_undo_redo_is_lossless() {
    let (path, store) = create();
    assert_eq!(schema(&store), 10);
    let legacy = json!({"name":"Existing scenery","scenery_options":{"colour_srgb":"#FFFFFF"}});
    store
        .put_object("patched_fixture", "wall", &legacy, 0)
        .unwrap();
    assert_eq!(schema(&store), 10);
    let body = wall();
    let document = store.portable_document().unwrap();
    let mut edit = document.transaction();
    edit.put("patched_fixture", "wall", body.clone());
    store.apply_portable_transaction(edit).unwrap();
    assert_eq!(schema(&store), 11);
    drop(store);
    let store = ShowStore::open(&path).unwrap();
    assert_eq!(schema(&store), 11);
    assert_eq!(store.objects("patched_fixture").unwrap()[0].body, body);
    let mut undo = store.portable_document().unwrap().transaction();
    undo.undo_object(
        store
            .prepare_object_undo("patched_fixture", "wall", 2)
            .unwrap(),
    );
    store.apply_portable_transaction(undo).unwrap();
    assert_eq!(store.objects("patched_fixture").unwrap()[0].body, legacy);
    assert_eq!(schema(&store), 11);
    let mut redo = store.portable_document().unwrap().transaction();
    redo.redo_object(
        store
            .prepare_object_redo("patched_fixture", "wall", 3)
            .unwrap(),
    );
    store.apply_portable_transaction(redo).unwrap();
    assert_eq!(store.objects("patched_fixture").unwrap()[0].body, body);
    store.delete_object("patched_fixture", "wall").unwrap();
    assert_eq!(schema(&store), 11);
    drop(store);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn failed_atomic_venue_write_does_not_promote_schema() {
    let (path, store) = create();
    let body = wall();
    assert!(
        store
            .mutate_objects_atomically(
                &[
                    AtomicObjectWrite {
                        kind: "patched_fixture",
                        id: "wall",
                        body: &body,
                        expected: 0
                    },
                    AtomicObjectWrite {
                        kind: "fixture_note",
                        id: "conflict",
                        body: &serde_json::json!({"text":"conflict"}),
                        expected: 99
                    },
                ],
                &[]
            )
            .is_err()
    );
    assert_eq!(schema(&store), 10);
    assert!(store.objects("patched_fixture").unwrap().is_empty());
    store
        .put_object("patched_fixture", "wall", &body, 0)
        .unwrap();
    assert_eq!(schema(&store), 11);
    drop(store);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn unrelated_extension_metadata_does_not_promote_legacy_show() {
    let (path, store) = create();
    store.put_object("plugin", "extension", &wall(), 0).unwrap();
    store
        .put_object(
            "patched_fixture",
            "legacy",
            &json!({"scenery_options":{"architecture":null}}),
            0,
        )
        .unwrap();
    store
        .put_object(
            "patched_fixture",
            "plugin",
            &serde_json::json!({"future_extension":wall()}),
            0,
        )
        .unwrap();
    assert_eq!(schema(&store), 10);
    drop(store);
    assert_eq!(schema(&ShowStore::open(&path).unwrap()), 10);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn lotp_group_master_promotes_reader_floor_and_survives_history_and_reopen() {
    let (path, store) = create();
    let legacy = json!({"id": "balcony", "name": "Balcony", "fixtures": []});
    let mut lotp = legacy.clone();
    lotp["group_master_mode"] = json!("lotp");
    store.put_object("group", "balcony", &legacy, 0).unwrap();
    assert_eq!(schema(&store), 10);

    let mut edit = store.portable_document().unwrap().transaction();
    edit.put("group", "balcony", lotp.clone());
    store.apply_portable_transaction(edit).unwrap();
    assert_eq!(schema(&store), 12);
    drop(store);

    let store = ShowStore::open(&path).unwrap();
    assert_eq!(schema(&store), 12);
    assert_eq!(store.objects("group").unwrap()[0].body, lotp);
    let mut undo = store.portable_document().unwrap().transaction();
    undo.undo_object(store.prepare_object_undo("group", "balcony", 2).unwrap());
    store.apply_portable_transaction(undo).unwrap();
    assert_eq!(store.objects("group").unwrap()[0].body, legacy);
    assert_eq!(schema(&store), 12);
    let mut redo = store.portable_document().unwrap().transaction();
    redo.redo_object(store.prepare_object_redo("group", "balcony", 3).unwrap());
    store.apply_portable_transaction(redo).unwrap();
    assert_eq!(store.objects("group").unwrap()[0].body, lotp);
    store.delete_object("group", "balcony").unwrap();
    assert_eq!(schema(&store), 12);
    drop(store);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn explicit_pane_playback_footprints_promote_the_reader_floor_and_survive_reopen() {
    let (path, store) = create();
    let legacy = json!({
        "number": 1,
        "name": "Page 1",
        "assignments": {
            "1": {
                "name": "Legacy",
                "target": {"type": "grand_master"},
                "footprint": {
                    "type": "wider",
                    "right_buttons": ["none", "none", "none"],
                    "right_fader": "master"
                }
            }
        }
    });
    store.put_object("playback_page", "1", &legacy, 0).unwrap();
    assert_eq!(schema(&store), 10);

    let mut pane = legacy.clone();
    let assignments = pane["assignments"].as_object_mut().unwrap();
    for (position, footprint) in [
        ("2", json!({"type": "single_button"})),
        ("3", json!({"type": "pane_normal"})),
        ("4", json!({"type": "pane_taller", "upper_button": "none"})),
        (
            "5",
            json!({
                "type": "pane_wider",
                "right_buttons": ["none", "none", "none"],
                "right_fader": "master"
            }),
        ),
    ] {
        let mut definition = legacy["assignments"]["1"].clone();
        definition["footprint"] = footprint;
        assignments.insert(position.into(), definition);
    }
    let mut edit = store.portable_document().unwrap().transaction();
    edit.put("playback_page", "1", pane.clone());
    store.apply_portable_transaction(edit).unwrap();
    assert_eq!(schema(&store), 13);
    drop(store);

    let store = ShowStore::open(&path).unwrap();
    assert_eq!(schema(&store), 13);
    assert_eq!(store.objects("playback_page").unwrap()[0].body, pane);
    store.put_object("playback_page", "1", &legacy, 2).unwrap();
    assert_eq!(schema(&store), 13);
    drop(store);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn future_schema_refusal_keeps_original_content_and_separate_recovery_is_available() {
    let (path, store) = create();
    store
        .conn
        .execute("UPDATE schema_info SET version=15", [])
        .unwrap();
    drop(store);
    let before = std::fs::read(&path).unwrap();
    let error = ShowStore::open(&path).err().unwrap().to_string();
    assert!(
        error.contains("show schema 15 is newer than supported schema 14"),
        "{error}"
    );
    assert_eq!(std::fs::read(&path).unwrap(), before);
    let (fresh_path, fresh) = create();
    assert_eq!(schema(&fresh), 10);
    drop(fresh);
    std::fs::remove_file(fresh_path).unwrap();
    std::fs::remove_file(path).unwrap();
}

#[test]
fn reader_version_preflight_preserves_sql_errors_for_malformed_or_missing_schema() {
    let (path, store) = create();
    drop(store);
    std::fs::write(&path, b"not a show").unwrap();
    let original = std::fs::read(&path).unwrap();
    assert!(matches!(
        crate::validate_show_reader_version(&path),
        Err(crate::StoreError::Sql(_))
    ));
    assert_eq!(std::fs::read(&path).unwrap(), original);
    std::fs::remove_file(path).unwrap();
    for schema in [
        "CREATE TABLE operator_data(value TEXT)",
        "CREATE TABLE schema_info(version INTEGER NOT NULL)",
        "CREATE TABLE schema_info(version TEXT); INSERT INTO schema_info VALUES ('unreadable')",
    ] {
        let (path, store) = create();
        drop(store);
        std::fs::remove_file(&path).unwrap();
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(schema).unwrap();
        drop(conn);
        let original = std::fs::read(&path).unwrap();
        assert!(
            matches!(
                crate::validate_show_reader_version(&path),
                Err(crate::StoreError::Sql(_))
            ),
            "{schema}"
        );
        // Full file validation keeps its existing actionable missing-schema error.
        assert!(
            matches!(crate::validate_show_file(&path),Err(crate::StoreError::Invalid(message)) if message.contains("schema_info is missing")),
            "{schema}"
        );
        assert_eq!(std::fs::read(&path).unwrap(), original);
        std::fs::remove_file(path).unwrap();
    }
}

#[test]
fn reader_version_preflight_rejects_only_newer_versions_without_touching_the_show() {
    for version in [10, 11, 12, 13, 14, 15] {
        let (path, store) = create();
        store
            .conn
            .execute("UPDATE schema_info SET version=?1", [version])
            .unwrap();
        drop(store);
        let original = std::fs::read(&path).unwrap();
        let result = crate::validate_show_reader_version(&path);
        if version > 14 {
            assert!(
                matches!(result,Err(crate::StoreError::Invalid(message)) if message.contains("show schema 15 is newer than supported schema 14"))
            );
        } else {
            result.unwrap();
        }
        assert_eq!(std::fs::read(&path).unwrap(), original);
        std::fs::remove_file(path).unwrap();
    }
}

#[test]
fn fixture_defaults_promote_reader_floor_and_preserve_it_after_undo_reset_and_reopen() {
    let (path, store) = create();
    let empty = json!({"values": {}});
    let body = json!({"values": {"2e99aaac-c65e-4fbf-81f3-c3f817131234": {"intensity": {"kind": "normalized", "value": 0.8}}}});
    store
        .put_object("fixture_defaults", "main", &empty, 0)
        .unwrap();
    assert_eq!(schema(&store), 10);
    store
        .put_object("fixture_defaults", "main", &body, 1)
        .unwrap();
    assert_eq!(schema(&store), 14);
    drop(store);
    let store = ShowStore::open(&path).unwrap();
    assert_eq!(store.objects("fixture_defaults").unwrap()[0].body, body);
    let mut undo = store.portable_document().unwrap().transaction();
    undo.undo_object(
        store
            .prepare_object_undo("fixture_defaults", "main", 2)
            .unwrap(),
    );
    store.apply_portable_transaction(undo).unwrap();
    assert_eq!(store.objects("fixture_defaults").unwrap()[0].body, empty);
    assert_eq!(schema(&store), 14);
    let mut redo = store.portable_document().unwrap().transaction();
    redo.redo_object(
        store
            .prepare_object_redo("fixture_defaults", "main", 3)
            .unwrap(),
    );
    store.apply_portable_transaction(redo).unwrap();
    assert_eq!(store.objects("fixture_defaults").unwrap()[0].body, body);
    store
        .put_object("fixture_defaults", "main", &empty, 4)
        .unwrap();
    store.delete_object("fixture_defaults", "main").unwrap();
    assert_eq!(schema(&store), 14);
    drop(store);
    assert_eq!(schema(&ShowStore::open(&path).unwrap()), 14);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn failed_atomic_fixture_default_write_does_not_promote_reader_floor() {
    let (path, store) = create();
    let body = json!({"values": {"2e99aaac-c65e-4fbf-81f3-c3f817131234": {"intensity": {"kind": "normalized", "value": 0.8}}}});
    let conflict = json!({"text":"conflict"});
    assert!(
        store
            .mutate_objects_atomically(
                &[
                    AtomicObjectWrite {
                        kind: "fixture_defaults",
                        id: "main",
                        body: &body,
                        expected: 0
                    },
                    AtomicObjectWrite {
                        kind: "fixture_note",
                        id: "conflict",
                        body: &conflict,
                        expected: 99
                    },
                ],
                &[]
            )
            .is_err()
    );
    assert_eq!(schema(&store), 10);
    assert!(store.objects("fixture_defaults").unwrap().is_empty());
    drop(store);
    std::fs::remove_file(path).unwrap();
}
