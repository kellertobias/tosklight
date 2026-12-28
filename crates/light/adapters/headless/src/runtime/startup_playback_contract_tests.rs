//! TL-714 exercises the real startup path, preserving incompatible original SQLite files.
use super::{StartupState, startup_options};
use std::path::{Path, PathBuf};
use uuid::Uuid;

fn directory() -> PathBuf {
    PathBuf::from(std::env::var_os("LIGHT_TMP_DIR").expect("canonical test temporary directory"))
        .join(format!("startup-playback-contract-{}", Uuid::new_v4()))
}
fn options(path: &Path) -> startup_options::StartupOptions {
    startup_options::StartupOptions {
        data_dir: path.into(),
        show_file: None,
        fixture_package_dir: None,
        extensions_dir: Some(path.join("extensions")),
        bind: "127.0.0.1:0".parse().unwrap(),
        test_bench: true,
        visualizer_preview: false,
        osc_bind_override: Some("127.0.0.1:0".parse().unwrap()),
        output_bind_override: Some("127.0.0.1".parse().unwrap()),
    }
}

#[test]
fn incompatible_desk_starts_in_separate_recovery_without_changing_original_database_or_wal() {
    let dir = directory();
    std::fs::create_dir_all(&dir).unwrap();
    let original = dir.join("desk.sqlite");
    let connection = rusqlite::Connection::open(&original).unwrap();
    connection.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE schema_info(version INTEGER NOT NULL); INSERT INTO schema_info VALUES(16); CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); INSERT INTO settings VALUES('operator-setting','preserve');").unwrap();
    let database = std::fs::read(&original).unwrap();
    let wal_path = dir.join("desk.sqlite-wal");
    let wal = std::fs::read(&wal_path).unwrap();
    let started = StartupState::load(options(&dir)).unwrap();
    assert_eq!(
        started.persistent.data_dir,
        dir.join("recovery/desk-contract-17")
    );
    assert!(
        started
            .active_show_error
            .as_deref()
            .unwrap()
            .contains("original database")
    );
    assert_eq!(std::fs::read(&original).unwrap(), database);
    assert_eq!(std::fs::read(&wal_path).unwrap(), wal);
    drop(started);
    // A restart before a recovery choice still requires a decision.
    let pending = StartupState::load(options(&dir)).unwrap();
    assert!(pending.active_show_error.is_some());
    let fallback_id = pending.persistent.active_show.as_ref().unwrap().id;
    let copy = pending.persistent.data_dir.join("shows/Recovered.show");
    super::ActiveShowRepository::open(&pending.persistent.active_show.as_ref().unwrap().path)
        .unwrap()
        .backup_to(&copy)
        .unwrap();
    drop(pending);
    let mut choose = options(&dir);
    choose.show_file = Some(copy.clone().into());
    let selected = StartupState::load(choose).unwrap();
    let id = selected.persistent.active_show.as_ref().unwrap().id;
    drop(selected);
    let restarted = StartupState::load(options(&dir)).unwrap();
    assert_eq!(restarted.persistent.active_show.as_ref().unwrap().id, id);
    assert_eq!(restarted.active_show_error, None);
    // Returning to the original fallback by choice must not rearm the prompt.
    restarted
        .persistent
        .desk
        .record_show_activation(fallback_id, Some(id))
        .unwrap();
    drop(restarted);
    let chosen_default = StartupState::load(options(&dir)).unwrap();
    assert_eq!(
        chosen_default.persistent.active_show.as_ref().unwrap().id,
        fallback_id
    );
    assert_eq!(chosen_default.active_show_error, None);
    drop(chosen_default);
    assert_eq!(std::fs::read(&original).unwrap(), database);
    assert_eq!(std::fs::read(&wal_path).unwrap(), wal);
    drop(connection);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn incompatible_active_default_and_explicit_show_enter_recovery_before_identity_rewrite() {
    let dir = directory();
    let initial = StartupState::load(options(&dir)).unwrap();
    let active = initial.persistent.active_show.as_ref().unwrap().clone();
    drop(initial);
    let connection = rusqlite::Connection::open(&active.path).unwrap();
    connection.execute("INSERT INTO objects(kind,id,revision,body_json,updated_at) VALUES('playback','legacy',1,'{\"number\":7}','test')", []).unwrap();
    connection
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    drop(connection);
    let original = std::fs::read(&active.path).unwrap();
    let restarted = StartupState::load(options(&dir)).unwrap();
    assert!(
        restarted
            .active_show_error
            .as_deref()
            .unwrap()
            .contains("before TL-714")
    );
    drop(restarted);
    assert_eq!(std::fs::read(&active.path).unwrap(), original);
    let mut explicit = options(&dir);
    explicit.show_file = Some(active.path.clone().into());
    let explicit = StartupState::load(explicit).unwrap();
    assert!(
        explicit
            .active_show_error
            .as_deref()
            .unwrap()
            .contains("before TL-714")
    );
    drop(explicit);
    assert_eq!(std::fs::read(&active.path).unwrap(), original);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn venue_reader_capability_preserves_legacy_and_authored_show_startup_and_future_recovery() {
    let dir = directory();
    let initial = StartupState::load(options(&dir)).unwrap();
    assert!(
        initial.active_show_error.is_none(),
        "{:?}",
        initial.active_show_error
    );
    let active = initial.persistent.active_show.as_ref().unwrap().clone();
    drop(initial);
    let conn = rusqlite::Connection::open(&active.path).unwrap();
    let version: i64 = conn
        .query_row("SELECT version FROM schema_info", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, 10);
    conn.execute("UPDATE schema_info SET version=11", [])
        .unwrap();
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    drop(conn);
    let started = StartupState::load(options(&dir)).unwrap();
    assert!(
        started.active_show_error.is_none(),
        "{:?}",
        started.active_show_error
    );
    drop(started);
    let conn = rusqlite::Connection::open(&active.path).unwrap();
    assert_eq!(
        conn.query_row("SELECT version FROM schema_info", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        11
    );
    conn.execute("UPDATE schema_info SET version=999", [])
        .unwrap();
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    drop(conn);
    let before = std::fs::read(&active.path).unwrap();
    let started = StartupState::load(options(&dir)).unwrap();
    assert!(
        started
            .active_show_error
            .as_deref()
            .unwrap()
            .contains("show schema 999 is newer than supported schema")
    );
    drop(started);
    assert_eq!(std::fs::read(&active.path).unwrap(), before);
    let mut explicit = options(&dir);
    explicit.show_file = Some(active.path.clone().into());
    let started = StartupState::load(explicit).unwrap();
    assert!(
        started
            .active_show_error
            .as_deref()
            .unwrap()
            .contains("show schema 999 is newer than supported schema")
    );
    drop(started);
    assert_eq!(std::fs::read(&active.path).unwrap(), before);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn group_master_mode_loads_legacy_htp_and_authored_lotp_at_startup() {
    use light_programmer::GroupMasterMode;

    let dir = directory();
    let initial = StartupState::load(options(&dir)).unwrap();
    assert!(initial.active_show_error.is_none());
    let active = initial.persistent.active_show.as_ref().unwrap().clone();
    drop(initial);
    let group_id = "lotp-startup";
    let body = serde_json::json!({"name":"Balcony", "fixtures":[]});
    light_show::ShowStore::open(&active.path)
        .unwrap()
        .put_object("group", group_id, &body, 0)
        .unwrap();

    let assert_mode = |mode| {
        let started = StartupState::load(options(&dir)).unwrap();
        assert!(
            started.active_show_error.is_none(),
            "{:?}",
            started.active_show_error
        );
        let snapshot = started.engine.snapshot();
        let group = snapshot
            .groups
            .iter()
            .find(|group| group.id == group_id)
            .unwrap();
        assert_eq!(group.group_master_mode, mode);
    };
    assert_mode(GroupMasterMode::Htp);

    {
        let store = light_show::ShowStore::open(&active.path).unwrap();
        let mut group = store.object("group", group_id).unwrap().unwrap();
        group.body["group_master_mode"] = serde_json::json!("lotp");
        store
            .put_object("group", group_id, &group.body, group.revision)
            .unwrap();
    }
    assert_mode(GroupMasterMode::Lotp);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn pane_playback_footprints_load_alongside_legacy_footprints_at_startup() {
    use light_playback::{PlaybackButtonAction, PlaybackFaderMode, PlaybackFootprint};

    let dir = directory();
    let initial = StartupState::load(options(&dir)).unwrap();
    assert!(initial.active_show_error.is_none());
    let active = initial.persistent.active_show.as_ref().unwrap().clone();
    drop(initial);
    let body = serde_json::json!({
        "number": 99,
        "name": "Footprints",
        "assignments": {
            "1": {"name": "Legacy", "target": {"type": "grand_master"}},
            "2": {
                "name": "Pane Wider",
                "target": {"type": "grand_master"},
                "footprint": {
                    "type": "pane_wider",
                    "right_buttons": ["blackout", "none", "flash"],
                    "right_fader": "master"
                }
            },
            "3": {
                "name": "Automatic Single",
                "target": {"type": "grand_master"},
                "footprint": {"type": "single_button"}
            },
            "4": {
                "name": "Assigned Single",
                "target": {"type": "grand_master"},
                "footprint": {"type": "single_button", "button": 2}
            }
        }
    });
    light_show::ShowStore::open(&active.path)
        .unwrap()
        .put_object("playback_page", "99", &body, 0)
        .unwrap();

    let restarted = StartupState::load(options(&dir)).unwrap();
    assert!(
        restarted.active_show_error.is_none(),
        "{:?}",
        restarted.active_show_error
    );
    let snapshot = restarted.engine.snapshot();
    let page = snapshot
        .playback_pages
        .iter()
        .find(|page| page.number == 99)
        .unwrap();
    assert_eq!(page.assignments[&1].footprint, PlaybackFootprint::Normal);
    assert_eq!(
        page.assignments[&2].footprint,
        PlaybackFootprint::PaneWider {
            right_buttons: [
                PlaybackButtonAction::Blackout,
                PlaybackButtonAction::None,
                PlaybackButtonAction::Flash,
            ],
            right_fader: PlaybackFaderMode::Master,
        }
    );
    assert_eq!(
        page.assignments[&3].footprint,
        PlaybackFootprint::SingleButton { button: None }
    );
    assert_eq!(
        page.assignments[&4].footprint,
        PlaybackFootprint::SingleButton { button: Some(2) }
    );
    assert_eq!(
        page.assignments[&4].buttons,
        [
            PlaybackButtonAction::Blackout,
            PlaybackButtonAction::PauseDynamics,
            PlaybackButtonAction::Flash,
        ]
    );
    drop(restarted);
    std::fs::remove_dir_all(dir).unwrap();
}
