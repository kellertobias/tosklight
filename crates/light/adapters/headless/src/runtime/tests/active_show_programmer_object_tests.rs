use super::*;

#[tokio::test]
async fn active_group_and_preset_puts_install_the_exact_committed_candidate() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let show = create_show(&app, &token, "Programmer object boundary").await;
    let show_id = show["id"].as_str().unwrap();
    let show_uuid = Uuid::parse_str(show_id).unwrap();
    let entry = state
        .installation
        .show(light_core::ShowId(show_uuid))
        .unwrap()
        .unwrap();
    let first = light_core::FixtureId(Uuid::from_u128(101));
    let second = light_core::FixtureId(Uuid::from_u128(102));
    ShowStore::open(&entry.path)
        .unwrap()
        .put_object(
            "group",
            "7",
            &serde_json::json!({
                "id":"old",
                "name":"Before",
                "fixtures":[first],
                "future_server_field":{"retained":true}
            }),
            0,
        )
        .unwrap();
    open_show_for_test(&app, &token, show_id).await;
    let initial_group_revision = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap()
        .object("group", "7")
        .unwrap()
        .revision();

    let updated = put_active_object(
        &state,
        &token,
        show_id,
        "group",
        "7",
        initial_group_revision,
        serde_json::json!({
            "name":"Ordered",
            "fixtures":[second,first],
            "future_client_field":"accepted"
        }),
    )
    .await;
    assert_eq!(updated.status(), StatusCode::OK);
    assert_eq!(
        updated.headers()[header::ETAG],
        format!("\"{}\"", initial_group_revision + 1)
    );

    let empty = put_active_object(
        &state,
        &token,
        show_id,
        "group",
        "8",
        0,
        serde_json::json!({"name":"Stored empty","fixtures":[]}),
    )
    .await;
    assert_eq!(empty.status(), StatusCode::OK);

    let preset = put_active_object(
        &state,
        &token,
        show_id,
        "preset",
        "2.3",
        0,
        serde_json::json!({
            "name":"Color three",
            "family":"Color",
            "number":3,
            "values":{},
            "group_values":{},
            "future_preset_field":42
        }),
    )
    .await;
    assert_eq!(preset.status(), StatusCode::OK);

    let document = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap();
    let stored = document.object("group", "7").unwrap();
    assert_eq!(stored.revision(), initial_group_revision + 1);
    assert_eq!(stored.body()["id"], "7");
    assert_eq!(
        stored.body()["fixtures"],
        serde_json::json!([second, first])
    );
    assert_eq!(
        stored.body()["future_server_field"],
        serde_json::json!({"retained":true})
    );
    assert_eq!(stored.body()["future_client_field"], "accepted");
    assert_eq!(
        document.object("group", "8").unwrap().body()["fixtures"],
        serde_json::json!([])
    );
    let stored_preset = document.object("preset", "2.3").unwrap();
    assert_eq!(stored_preset.revision(), 1);
    assert_eq!(stored_preset.body()["future_preset_field"], 42);
    let snapshot = state.output.snapshot();
    assert_eq!(snapshot.revision, document.revision().value());
    assert_eq!(
        snapshot
            .groups
            .iter()
            .find(|group| group.id == "7")
            .unwrap()
            .fixtures,
        vec![second, first]
    );
    assert!(
        snapshot
            .groups
            .iter()
            .any(|group| group.id == "8" && group.fixtures.is_empty())
    );

    let revision_before_failures = document.revision();
    let invalid = put_active_object(
        &state,
        &token,
        show_id,
        "preset",
        "2.4",
        0,
        serde_json::json!({"name":"Wrong","family":"Position","number":4}),
    )
    .await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    let stale = put_active_object(
        &state,
        &token,
        show_id,
        "group",
        "7",
        initial_group_revision,
        serde_json::json!({"name":"Stale","fixtures":[]}),
    )
    .await;
    assert_eq!(stale.status(), StatusCode::CONFLICT);
    let after_failures = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap();
    assert_eq!(after_failures.revision(), revision_before_failures);
    assert_eq!(
        state.output.snapshot().revision,
        revision_before_failures.value()
    );
    assert!(after_failures.object("preset", "2.4").is_none());

    let object_backups = std::fs::read_dir(data_dir.join("backups"))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.contains("-show-object-"))
        })
        .count();
    // Recovery checkpoints are interval-gated: the first mutation on the show creates one
    // backup and later mutations within the autosave interval reuse it.
    assert_eq!(object_backups, 1);
    let audit = state.events.audit_events();
    let changed = audit
        .iter()
        .filter(|event| event.kind == "show_object_changed")
        .count();
    assert_eq!(changed, 3);
    drop(audit);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn active_object_undo_is_lossless_atomic_contextual_and_failure_safe() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let show = create_show(&app, &token, "Active object Undo boundary").await;
    let show_id = show["id"].as_str().unwrap();
    let show_uuid = Uuid::parse_str(show_id).unwrap();
    let entry = state
        .installation
        .show(light_core::ShowId(show_uuid))
        .unwrap()
        .unwrap();
    let original = serde_json::json!({
        "id":"7",
        "name":"Original",
        "fixtures":[],
        "future_extension":{"nested":[3, 1, 2]}
    });
    let invalid_history = serde_json::json!({
        "id":"9",
        "name":"Invalid history",
        "fixtures":"not-an-array",
        "future_extension":{"preserved":true}
    });
    // Seed the objects after the show opens: opening normalizes legacy group defaults once
    // (a deliberate revision bump covered by SHOW-004), which would invalidate the exact
    // revision expectations this Undo scenario asserts.
    open_show_for_test(&app, &token, show_id).await;
    let store = ShowStore::open(&entry.path).unwrap();
    store.put_object("group", "7", &original, 0).unwrap();
    store
        .put_object(
            "preset",
            "2.1",
            &preset_body("Only version", light_programmer::PresetFamily::Color, 1),
            0,
        )
        .unwrap();
    store.put_object("group", "9", &invalid_history, 0).unwrap();
    store
        .put_object(
            "group",
            "9",
            // Already in the normalized group shape, so the active document's
            // normalize-once pass leaves revision 2 untouched.
            &serde_json::json!({
                "color": null,
                "derived_from": null,
                "fixtures": [],
                "frozen_from": null,
                "icon": null,
                "id": "9",
                "name": "Current",
                "programming": {},
                "source": {"type": "explicit", "fixture_ids": []},
                "grid": {
                    "method": "stage2d",
                    "axis_origin": {"x": 0.0, "y": 0.0, "z": 0.0}
                }
            }),
            1,
        )
        .unwrap();

    let before_put_sequence = state.events.latest_sequence();
    let changed = put_active_object(
        &state,
        &token,
        show_id,
        "group",
        "7",
        1,
        serde_json::json!({"id":"7","name":"Changed","fixtures":[]}),
    )
    .await;
    assert_eq!(changed.status(), StatusCode::OK);
    let changed = json(changed).await;
    assert_eq!(changed["revision"], 2);
    let put_filter = light_application::EventFilter::default().with_object(
        light_application::EventObject::show_storage_object(
            light_core::ShowId(show_uuid),
            "group",
            "7",
        ),
    );
    let light_application::EventReplay::Events(put_events) =
        state.events.replay(before_put_sequence, &put_filter)
    else {
        panic!("expected authoritative object PUT event");
    };
    assert_eq!(put_events.len(), 1);
    assert_eq!(changed["event_sequence"], put_events[0].sequence);

    let before = ActiveUndoBoundary::capture(&state, &entry, &data_dir);
    let stale = undo_show_object(&state, &token, show_id, "group", "7", 1).await;
    assert_eq!(stale.status(), StatusCode::CONFLICT);
    before.assert_unchanged(&state, &entry, &data_dir);
    assert_eq!(
        ShowStore::open(&entry.path)
            .unwrap()
            .prepare_object_undo("group", "7", 2)
            .unwrap()
            .body(),
        &original
    );

    let no_history = undo_show_object(&state, &token, show_id, "preset", "2.1", 1).await;
    assert_eq!(no_history.status(), StatusCode::BAD_REQUEST);
    before.assert_unchanged(&state, &entry, &data_dir);

    let invalid = undo_show_object(&state, &token, show_id, "group", "9", 2).await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    before.assert_unchanged(&state, &entry, &data_dir);
    assert_eq!(
        ShowStore::open(&entry.path)
            .unwrap()
            .prepare_object_undo("group", "9", 2)
            .unwrap()
            .body(),
        &invalid_history
    );

    let response = undo_show_object(&state, &token, show_id, "group", "7", 2).await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = json(response).await;
    assert_eq!(response["revision"], 3);
    let undo_filter = light_application::EventFilter::default().with_object(
        light_application::EventObject::show_storage_object(
            light_core::ShowId(show_uuid),
            "group",
            "7",
        ),
    );
    let light_application::EventReplay::Events(undo_events) =
        state.events.replay(before.event_sequence, &undo_filter)
    else {
        panic!("expected authoritative object Undo event");
    };
    assert_eq!(undo_events.len(), 1);
    assert_eq!(response["event_sequence"], undo_events[0].sequence);

    let document = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap();
    assert_eq!(document.revision().value(), before.show_revision + 1);
    assert_eq!(document.object("group", "7").unwrap().body(), &original);
    // The undo commit stays within the autosave interval of the earlier checkpoint.
    assert_eq!(show_object_backup_count(&data_dir), before.backup_count);
    let runtime = state.output.snapshot();
    assert_eq!(runtime.revision, document.revision().value());
    assert!(!std::sync::Arc::ptr_eq(&runtime, &before.runtime));
    assert_eq!(
        runtime
            .groups
            .iter()
            .find(|group| group.id == "7")
            .unwrap()
            .name,
        "Original"
    );

    let events = undo_events;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(
        event.source,
        light_application::EventSource::Action(light_application::ActionSource::Http)
    );
    let correlation_id = event.correlation_id.expect("Undo correlation id");
    assert!(matches!(
        &event.payload,
        light_application::ApplicationEvent::Show(
            light_application::ShowEvent::ObjectsChanged(change)
        ) if change.show_revision == document.revision()
            && change.changes.len() == 1
            && change.changes[0].kind == light_application::ActiveShowObjectKind::Group
            && change.changes[0].object_id == "7"
            && change.changes[0].object_revision == 3
            && change.changes[0].body.as_ref().map(light_application::ActiveShowObjectBody::encode)
                == Some(original.clone())
    ));
    // The undo rides on the interval-gated recovery checkpoint created by the scenario's first
    // mutation, so a show-object checkpoint exists but does not carry the undo's identity.
    assert!(
        std::fs::read_dir(data_dir.join("backups"))
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .contains("-show-object-"))
    );
    let _ = correlation_id;
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn inactive_object_put_keeps_legacy_runtime_and_returns_null_cursor() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let show = create_show(&app, &token, "Inactive object Undo").await;
    let show_id = show["id"].as_str().unwrap();
    let show_uuid = Uuid::parse_str(show_id).unwrap();
    let entry = state
        .installation
        .show(light_core::ShowId(show_uuid))
        .unwrap()
        .unwrap();
    let before_runtime = state.output.snapshot();
    let before_sequence = state.events.latest_sequence();
    let before_revision = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap()
        .revision();
    let put = put_active_object(
        &state,
        &token,
        show_id,
        "group",
        "5",
        0,
        serde_json::json!({"id":"5","name":"Inactive Put","fixtures":[]}),
    )
    .await;
    assert_eq!(put.status(), StatusCode::OK);
    let put = json(put).await;
    assert_eq!(put["revision"], 1);
    assert!(put["event_sequence"].is_null());

    let document = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap();
    assert_eq!(document.revision().value(), before_revision.value() + 1);
    assert_eq!(
        document.object("group", "5").unwrap().body()["name"],
        "Inactive Put"
    );
    assert!(std::sync::Arc::ptr_eq(
        &state.output.snapshot(),
        &before_runtime
    ));
    assert_eq!(state.events.latest_sequence(), before_sequence);
    let _ = std::fs::remove_dir_all(data_dir);
}

/// A Position preset body with one fixture value: legacy normalized `pan` (pre-cutover) or
/// semantic Angles.
fn position_preset(fixture: &str, number: u32, legacy: bool) -> serde_json::Value {
    let mut body = preset_body("Down", light_programmer::PresetFamily::Position, number);
    body["values"] = if legacy {
        serde_json::json!({fixture: {"pan": {"kind": "normalized", "value": 0.5}}})
    } else {
        let angles = light_core::AttributeValue::Position(std::sync::Arc::new(
            light_core::programming::PositionIntent::angles(10.0, -20.0),
        ));
        serde_json::json!({fixture: {"position": angles}})
    };
    body
}

/// TL-552 owner decision: at contract 1 an Undo or Redo that would restore a pre-cutover legacy
/// programming body is refused quietly: nothing changes (show revision, backups, runtime,
/// events), the reply is an actionable 400, and nothing crashes. A contract-0 runtime still
/// restores it.
#[tokio::test]
async fn undo_and_redo_refuse_a_legacy_programming_body_quietly_at_contract_one() {
    for contract in [light_core::programming::PROGRAMMING_CONTRACT_VERSION, 0] {
        let (state, data_dir) =
            test_state_with_programming_contract(ProgrammerRegistry::default(), None, contract);
        let app = router(state.clone());
        let (token, _) = login(&app, "Operator").await;
        let show = create_show(&app, &token, "Legacy history").await;
        let show_id = show["id"].as_str().unwrap();
        let show_uuid = light_core::ShowId(Uuid::parse_str(show_id).unwrap());
        let entry = state.installation.show(show_uuid).unwrap().unwrap();
        open_show_for_test(&app, &token, show_id).await;
        let fixture = Uuid::new_v4().to_string();
        let store = ShowStore::open(&entry.path).unwrap();
        // 3.1: legacy history behind a semantic current version (Undo target is legacy).
        store
            .put_object("preset", "3.1", &position_preset(&fixture, 1, true), 0)
            .unwrap();
        store
            .put_object("preset", "3.1", &position_preset(&fixture, 1, false), 1)
            .unwrap();
        // 3.2: a semantic version, then a legacy one written by an older desk.
        store
            .put_object("preset", "3.2", &position_preset(&fixture, 2, false), 0)
            .unwrap();
        store
            .put_object("preset", "3.2", &position_preset(&fixture, 2, true), 1)
            .unwrap();
        drop(store);

        let before = ActiveUndoBoundary::capture(&state, &entry, &data_dir);
        let undo = undo_show_object(&state, &token, show_id, "preset", "3.1", 2).await;
        if contract == 0 {
            assert_eq!(undo.status(), StatusCode::OK, "contract 0 restores it");
            let _ = std::fs::remove_dir_all(data_dir);
            continue;
        }
        assert_eq!(undo.status(), StatusCode::BAD_REQUEST);
        let message = json(undo).await.to_string();
        for expected in [
            "Undo would restore preset 3.1",
            "before semantic programming contract 1",
            "pan",
            "left the current version unchanged",
            "Re-record it",
        ] {
            assert!(
                message.contains(expected),
                "{expected:?} missing: {message}"
            );
        }
        before.assert_unchanged(&state, &entry, &data_dir);
        assert_eq!(
            stored_object(&ShowStore::open(&entry.path).unwrap(), "preset", "3.1")
                .unwrap()
                .body,
            position_preset(&fixture, 1, false),
            "the current semantic version is kept"
        );

        // Undoing 3.2 back to its semantic version is allowed and leaves the legacy body as the
        // Redo step, which is then refused the same way.
        let undo = undo_show_object(&state, &token, show_id, "preset", "3.2", 2).await;
        let status = undo.status();
        assert_eq!(status, StatusCode::OK, "{}", json(undo).await);
        let before = ActiveUndoBoundary::capture(&state, &entry, &data_dir);
        let unit = super::super::active_show_adapter::ServerActiveShowUnitOfWork::begin(
            &state,
            show_uuid,
            super::super::active_show_adapter::ActiveShowBackupKind::ShowObjects,
        )
        .unwrap();
        let error = unit.prepare_object_redo("preset", "3.2", 3).unwrap_err();
        drop(unit);
        assert_eq!(error.kind, light_application::ActionErrorKind::Invalid);
        assert!(
            error.message.contains("Redo would restore preset 3.2"),
            "{}",
            error.message
        );
        before.assert_unchanged(&state, &entry, &data_dir);
        let _ = std::fs::remove_dir_all(data_dir);
    }
}

struct ActiveUndoBoundary {
    show_revision: u64,
    backup_count: usize,
    runtime: std::sync::Arc<EngineSnapshot>,
    event_sequence: u64,
    compatibility_event_count: usize,
}

impl ActiveUndoBoundary {
    fn capture(state: &AppState, entry: &ShowEntry, data_dir: &std::path::Path) -> Self {
        Self {
            show_revision: ShowStore::open(&entry.path)
                .unwrap()
                .portable_document()
                .unwrap()
                .revision()
                .value(),
            backup_count: show_object_backup_count(data_dir),
            runtime: state.output.snapshot(),
            event_sequence: state.events.latest_sequence(),
            compatibility_event_count: state
                .events
                .audit_events()
                .iter()
                .filter(|event| event.kind == "show_object_undone")
                .count(),
        }
    }

    fn assert_unchanged(&self, state: &AppState, entry: &ShowEntry, data_dir: &std::path::Path) {
        assert_eq!(
            ShowStore::open(&entry.path)
                .unwrap()
                .portable_document()
                .unwrap()
                .revision()
                .value(),
            self.show_revision
        );
        assert_eq!(show_object_backup_count(data_dir), self.backup_count);
        assert!(std::sync::Arc::ptr_eq(
            &state.output.snapshot(),
            &self.runtime
        ));
        assert_eq!(state.events.latest_sequence(), self.event_sequence);
        assert_eq!(
            state
                .events
                .audit_events()
                .iter()
                .filter(|event| event.kind == "show_object_undone")
                .count(),
            self.compatibility_event_count
        );
    }
}

async fn open_show_for_test(app: &Router, token: &str, show_id: &str) {
    let response = app
        .clone()
        .oneshot(open_show_request(token, show_id))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

async fn put_active_object(
    state: &AppState,
    token: &str,
    show_id: &str,
    kind: &str,
    object_id: &str,
    revision: u64,
    body: serde_json::Value,
) -> Response {
    seed_show_object(state, token, show_id, kind, object_id, revision, body).await
}

async fn undo_show_object(
    state: &AppState,
    token: &str,
    show_id: &str,
    kind: &str,
    object_id: &str,
    revision: u64,
) -> Response {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::AUTHORIZATION,
        format!("Bearer {token}").parse().unwrap(),
    );
    let session = authenticate(state, &headers).unwrap();
    let action = undo_active_show_object_action(
        operator_action_context(&session, light_application::ActionSource::Http),
        light_core::ShowId(Uuid::parse_str(show_id).unwrap()),
        light_application::ActiveShowObjectKind::from_storage_kind(kind).unwrap(),
        object_id,
        revision,
    );
    let activation = state.active_show.acquire().await;
    match run_active_show_object_undo_async(state, activation, action).await {
        Ok((result, _activation)) => Json(serde_json::json!({
            "revision": result.change.object_revision,
            "event_sequence": result.event_sequence
        }))
        .into_response(),
        Err(error) => error.into_response(),
    }
}

struct ActiveObjectScenario {
    state: AppState,
    data_dir: PathBuf,
    show_path: PathBuf,
    session: Session,
}

impl ActiveObjectScenario {
    fn new(name: &str, seed: impl FnOnce(&ShowStore)) -> Self {
        let (state, data_dir) = test_state();
        let session = Session {
            capability: light_core::SurfaceCapability::Programming,
            id: SessionId::new(),
            token: format!("{}-operator", name.replace(' ', "-")),
            connected: true,
            desk: test_control_desk(),
        };
        state.programming.start(session.id);
        attach_session_command_context(&state, &session);
        state.sessions.insert_session(session.clone());

        let show_path = data_dir.join("shows").join(format!(
            "{}-{}.show",
            name.replace(' ', "-"),
            Uuid::new_v4()
        ));
        let show_id = initialise_show(&show_path, name).unwrap();
        let store = ShowStore::open(&show_path).unwrap();
        seed(&store);
        let entry = ShowEntry {
            is_base_show: false,
            id: show_id,
            name: name.into(),
            path: show_path.display().to_string(),
            revision: 0,
            updated_at: String::new(),
            created_at: None,
            last_loaded_at: None,
            revision_copy: None,
        };
        state.active_show.replace_current(Some(entry.clone()));
        state
            .output
            .replace_snapshot(load_engine_snapshot(&entry).unwrap())
            .unwrap();

        Self {
            state,
            data_dir,
            show_path,
            session,
        }
    }

    fn store(&self) -> ShowStore {
        ShowStore::open(&self.show_path).unwrap()
    }

    fn boundary(&self) -> MutationBoundary {
        MutationBoundary {
            show_revision: self.store().portable_document().unwrap().revision().value(),
            backup_count: show_object_backup_count(&self.data_dir),
            runtime: self.state.output.snapshot(),
        }
    }

    fn assert_one_commit(&self, before: &MutationBoundary) {
        let document = self.store().portable_document().unwrap();
        assert_eq!(document.revision().value(), before.show_revision + 1);
        // One interval-gated recovery checkpoint: the scenario's first commit creates it and
        // later commits within the autosave interval reuse it.
        assert_eq!(
            show_object_backup_count(&self.data_dir),
            before.backup_count.max(1)
        );
        let runtime = self.state.output.snapshot();
        assert_eq!(runtime.revision, document.revision().value());
        assert!(!std::sync::Arc::ptr_eq(&runtime, &before.runtime));
    }

    fn assert_unchanged(&self, before: &MutationBoundary) {
        assert_eq!(
            self.store().portable_document().unwrap().revision().value(),
            before.show_revision
        );
        assert_eq!(
            show_object_backup_count(&self.data_dir),
            before.backup_count
        );
        assert!(std::sync::Arc::ptr_eq(
            &self.state.output.snapshot(),
            &before.runtime
        ));
    }
}

impl Drop for ActiveObjectScenario {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.data_dir);
    }
}

struct MutationBoundary {
    show_revision: u64,
    backup_count: usize,
    runtime: std::sync::Arc<EngineSnapshot>,
}

fn show_object_backup_count(data_dir: &std::path::Path) -> usize {
    std::fs::read_dir(data_dir.join("backups"))
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.contains("-show-object-"))
        })
        .count()
}

fn stored_object(store: &ShowStore, kind: &str, id: &str) -> Option<light_show::VersionedObject> {
    store
        .objects(kind)
        .unwrap()
        .into_iter()
        .find(|object| object.id == id)
}

fn preset_body(
    name: &str,
    family: light_programmer::PresetFamily,
    number: u32,
) -> serde_json::Value {
    serde_json::to_value(light_programmer::Preset {
        fixture_replacement_projections: Default::default(),
        group_replacement_projections: Default::default(),
        instance_id: Some(Uuid::from_u128(
            0x70000000000040008000000000000000
                | ((family.type_number() as u128) << 32)
                | u128::from(number),
        )),
        name: name.into(),
        aim_at_fixture_number: None,
        family,
        number,
        ..Default::default()
    })
    .unwrap()
}

#[test]
fn record_and_delete_commands_each_cross_one_active_show_boundary() {
    let scenario = ActiveObjectScenario::new("Record delete boundary", |_| {});
    let fixtures = [light_core::FixtureId::new(), light_core::FixtureId::new()];
    scenario
        .state
        .programming
        .select(scenario.session.id, fixtures);

    let before_group_record = scenario.boundary();
    let record_context =
        operator_action_context(&scenario.session, light_application::ActionSource::Osc)
            .with_request_id("record-group-71");
    assert_eq!(
        execute_programmer_command_from(
            &scenario.state,
            &scenario.session,
            "RECORD GROUP 71",
            &record_context,
        )
        .unwrap(),
        2
    );
    scenario.assert_one_commit(&before_group_record);
    assert_eq!(
        stored_object(&scenario.store(), "group", "71")
            .unwrap()
            .body["fixtures"],
        serde_json::json!(fixtures)
    );
    assert!(
        scenario
            .state
            .output
            .snapshot()
            .groups
            .iter()
            .any(|group| group.id == "71" && group.fixtures == fixtures)
    );
    let light_application::EventReplay::Events(events) = scenario
        .state
        .events
        .replay(0, &light_application::EventFilter::default())
    else {
        panic!("expected a retained Group event");
    };
    assert_eq!(
        events.last().unwrap().source,
        light_application::EventSource::Action(light_application::ActionSource::Osc)
    );
    assert_eq!(
        events.last().unwrap().correlation_id,
        Some(record_context.correlation_id)
    );
    let backup_identity = format!("{}-record-group-71", record_context.correlation_id);
    assert!(
        std::fs::read_dir(scenario.data_dir.join("backups"))
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .contains(&backup_identity)),
        "the show-object backup should retain the command correlation and request identity"
    );

    let before_group_delete = scenario.boundary();
    assert_eq!(
        execute_programmer_command(&scenario.state, &scenario.session, "DELETE GROUP 71").unwrap(),
        1
    );
    scenario.assert_one_commit(&before_group_delete);
    assert!(stored_object(&scenario.store(), "group", "71").is_none());
    assert!(
        scenario
            .state
            .output
            .snapshot()
            .groups
            .iter()
            .all(|group| group.id != "71")
    );

    scenario.state.programming.set(
        scenario.session.id,
        fixtures[0],
        light_core::AttributeKey("gobo.1".into()),
        light_core::AttributeValue::Normalized(0.4),
    );
    let before_preset_record = scenario.boundary();
    assert_eq!(
        execute_programmer_command(&scenario.state, &scenario.session, "RECORD 0.7").unwrap(),
        1
    );
    scenario.assert_one_commit(&before_preset_record);
    assert!(stored_object(&scenario.store(), "preset", "0.7").is_some());

    let before_preset_delete = scenario.boundary();
    assert_eq!(
        execute_programmer_command(&scenario.state, &scenario.session, "DELETE ALL PRESET 7",)
            .unwrap(),
        1
    );
    scenario.assert_one_commit(&before_preset_delete);
    assert!(stored_object(&scenario.store(), "preset", "0.7").is_none());
}

#[test]
fn preset_move_commits_destination_and_source_delete_atomically() {
    let scenario = ActiveObjectScenario::new("Preset move boundary", |store| {
        for (id, number, name) in [("2.1", 1, "Source"), ("2.2", 2, "Blocked source")] {
            store
                .put_object(
                    "preset",
                    id,
                    &preset_body(name, light_programmer::PresetFamily::Color, number),
                    0,
                )
                .unwrap();
        }
        store
            .put_object(
                "preset",
                "2.6",
                &preset_body("Occupied", light_programmer::PresetFamily::Color, 6),
                0,
            )
            .unwrap();
    });

    let before_move = scenario.boundary();
    assert_eq!(
        execute_programmer_command(
            &scenario.state,
            &scenario.session,
            "MOVE COLOR PRESET 1 AT COLOR PRESET 5",
        )
        .unwrap(),
        1
    );
    scenario.assert_one_commit(&before_move);
    let store = scenario.store();
    assert!(stored_object(&store, "preset", "2.1").is_none());
    let destination = stored_object(&store, "preset", "2.5").unwrap();
    assert_eq!(destination.body["name"], "Source");
    assert_eq!(destination.body["number"], 5);

    let before_conflict = scenario.boundary();
    let error = execute_programmer_command(
        &scenario.state,
        &scenario.session,
        "MOVE COLOR PRESET 2 AT COLOR PRESET 6",
    )
    .unwrap_err();
    assert!(error.contains("already exists"));
    scenario.assert_unchanged(&before_conflict);
    let store = scenario.store();
    assert_eq!(
        stored_object(&store, "preset", "2.2").unwrap().body["name"],
        "Blocked source"
    );
    assert_eq!(
        stored_object(&store, "preset", "2.6").unwrap().body["name"],
        "Occupied"
    );

    let before_stale_batch = scenario.boundary();
    let show_id = scenario.state.active_show.current().as_ref().unwrap().id;
    let _activation = scenario.state.active_show.try_acquire().unwrap();
    let stale_move = active_show_object_action(
        operator_action_context(&scenario.session, light_application::ActionSource::Http),
        show_id,
        vec![
            put_active_show_object(
                light_application::ActiveShowObjectKind::Preset,
                "2.8",
                0,
                preset_body("Must not survive", light_programmer::PresetFamily::Color, 8),
            )
            .unwrap(),
            delete_active_show_object(light_application::ActiveShowObjectKind::Preset, "2.2", 99),
        ],
    );
    let error = run_active_show_object_action(&scenario.state, stale_move).unwrap_err();
    assert_eq!(error.status, StatusCode::CONFLICT);
    scenario.assert_unchanged(&before_stale_batch);
    assert!(stored_object(&scenario.store(), "preset", "2.8").is_none());
    assert!(stored_object(&scenario.store(), "preset", "2.2").is_some());
}

#[test]
fn generated_presets_share_one_show_commit_backup_and_runtime_install() {
    let mut fixture = schema_v2_direct_fixture().0;
    let mode_id = fixture.definition.mode_id.unwrap();
    let mut profile =
        std::sync::Arc::unwrap_or_clone(fixture.definition.profile_snapshot.take().unwrap());
    let channel = &mut profile.modes[0].channels[0];
    channel.functions.push(light_fixture::ChannelFunction {
        id: Uuid::new_v4(),
        name: "Open".into(),
        dmx_from: 128,
        dmx_to: 255,
        attribute: light_core::AttributeKey("gobo.1".into()),
        priority: 100,
        physical_mapping: None,
        angular_motion: None,
        behavior: light_fixture::ChannelFunctionBehavior::Indexed {
            semantic_id: "gobo.open".into(),
            label: "Open".into(),
            raw_value: 200,
        },
    });
    fixture.definition = profile.resolved_definition(mode_id).unwrap();
    let fixture_id = fixture.fixture_id;
    let scenario = ActiveObjectScenario::new("Generated preset boundary", |store| {
        store
            .put_object(
                "patched_fixture",
                &fixture_id.0.to_string(),
                &serde_json::to_value(fixture).unwrap(),
                0,
            )
            .unwrap();
    });

    let before = scenario.boundary();
    let show_id = scenario.state.active_show.current().as_ref().unwrap().id;
    let response = generate_profile_presets_action(
        &scenario.state,
        vec![fixture_id],
        None,
        light_application::ActionContext::system(
            Uuid::nil(),
            light_application::ActionSource::Http,
        )
        .with_request_id("generated-presets-boundary")
        .with_expected_revision(before.show_revision),
        show_id,
    )
    .unwrap();
    assert_eq!(response.created.len(), 2);
    scenario.assert_one_commit(&before);
    let presets = scenario.store().objects("preset").unwrap();
    assert_eq!(presets.len(), 2);
    assert!(presets.iter().all(|preset| preset.revision == 1));
    assert_eq!(
        presets
            .iter()
            .map(
                |preset| preset.body["generated_from_fixture_profile"]["semantic_id"]
                    .as_str()
                    .unwrap()
            )
            .collect::<HashSet<_>>(),
        HashSet::from(["gobo.dots", "gobo.open"])
    );
}

#[tokio::test]
async fn active_preload_preset_uses_one_typed_show_boundary_and_returns_its_event_cursor() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let show = create_show(&app, &token, "Preload preset boundary").await;
    let show_id = show["id"].as_str().unwrap();
    let show_uuid = Uuid::parse_str(show_id).unwrap();
    let entry = state
        .installation
        .show(light_core::ShowId(show_uuid))
        .unwrap()
        .unwrap();
    let store = ShowStore::open(&entry.path).unwrap();
    store
        .put_object(
            "group",
            "1",
            &serde_json::json!({"id":"1","name":"Empty","fixtures":[]}),
            0,
        )
        .unwrap();
    store
        .put_object(
            "preset",
            "1.4",
            &serde_json::json!({
                "name":"Before",
                "instance_id":Uuid::from_u128(0x70000000000040008000000100000004),
                "family":"Intensity",
                "number":4,
                "values":{},
                "group_values":{},
                "future_extension":{"retained":true}
            }),
            0,
        )
        .unwrap();
    open_show_for_test(&app, &token, show_id).await;
    let session = authenticate_token(&state, &token).unwrap();
    assert!(state.programming.set_preload_group(
        session.id,
        "1".into(),
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.6),
    ));
    let before = state.output.snapshot();
    let before_revision = store.portable_document().unwrap().revision().value();
    let before_backups = show_object_backup_count(&data_dir);
    let before_sequence = state.events.latest_sequence();

    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/preload/record")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header("x-tosk-show", show_id.to_string())
                .body(Body::from(
                    serde_json::json!({
                        "request_id": Uuid::new_v4().to_string(),
                        "action": {
                            "type":"preset",
                            "target_id":"1.4",
                            "expected_revision":1,
                            "name":"From Preload",
                            "mode":"merge",
                            "family":"intensity"
                        }
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let response = json(response).await;
    assert_eq!(response["object"]["revision"], 2);
    assert_eq!(response["event_sequence"], before_sequence + 1);

    let document = store.portable_document().unwrap();
    assert_eq!(document.revision().value(), before_revision + 1);
    assert_eq!(show_object_backup_count(&data_dir), before_backups + 1);
    let preset = document.object("preset", "1.4").unwrap();
    assert_eq!(preset.revision(), 2);
    assert_eq!(preset.body()["future_extension"]["retained"], true);
    assert_eq!(preset.body()["name"], "From Preload");
    let runtime = state.output.snapshot();
    assert_eq!(runtime.revision, document.revision().value());
    assert!(!std::sync::Arc::ptr_eq(&before, &runtime));

    let light_application::EventReplay::Events(events) = state
        .events
        .replay(before_sequence, &light_application::EventFilter::default())
    else {
        panic!("expected the authoritative Preload Preset event");
    };
    assert!(matches!(
        &events[0].payload,
        light_application::ApplicationEvent::Show(
            light_application::ShowEvent::ObjectsChanged(change)
        ) if change.changes.len() == 1
            && change.changes[0].kind == light_application::ActiveShowObjectKind::Preset
            && change.changes[0].object_id == "1.4"
    ));

    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn group_and_preset_updates_each_install_the_exact_committed_revision() {
    let first = light_core::FixtureId::new();
    let added = light_core::FixtureId::new();
    let scenario = ActiveObjectScenario::new("Update boundary", |store| {
        store
            .put_object(
                "group",
                "81",
                &serde_json::json!({
                    "id":"81",
                    "name":"Update group",
                    "fixtures":[first],
                    "future_group_field":"retained"
                }),
                0,
            )
            .unwrap();
        let mut preset = preset_body("Update color", light_programmer::PresetFamily::Color, 9);
        preset["values"] = serde_json::json!({
            first.0.to_string(): {"color.wheel.1":{"kind":"normalized","value":0.2}}
        });
        preset["future_preset_field"] = serde_json::json!("retained");
        store.put_object("preset", "2.9", &preset, 0).unwrap();
    });
    scenario
        .state
        .installation
        .update_configuration(|configuration| {
            configuration.update_settings = update::UpdateSettings {
                group_mode: update::ExistingContentMode::AddNew,
                preset_mode: update::ExistingContentMode::AddNew,
                ..Default::default()
            };
        });
    scenario
        .state
        .programming
        .select(scenario.session.id, [first, added]);

    let before_group = scenario.boundary();
    assert_eq!(
        execute_programmer_command(&scenario.state, &scenario.session, "UPDATE ALL GROUP 81")
            .unwrap(),
        1
    );
    scenario.assert_one_commit(&before_group);
    let group = stored_object(&scenario.store(), "group", "81").unwrap();
    assert_eq!(group.body["fixtures"], serde_json::json!([first, added]));
    assert_eq!(group.body["future_group_field"], "retained");

    scenario.state.programming.set(
        scenario.session.id,
        first,
        light_core::AttributeKey("color.wheel.2".into()),
        light_core::AttributeValue::Normalized(0.8),
    );
    let before_preset = scenario.boundary();
    assert_eq!(
        execute_programmer_command(
            &scenario.state,
            &scenario.session,
            "UPDATE ALL COLOR PRESET 9",
        )
        .unwrap(),
        1
    );
    scenario.assert_one_commit(&before_preset);
    let preset = stored_object(&scenario.store(), "preset", "2.9").unwrap();
    assert_eq!(preset.body["future_preset_field"], "retained");
    let preset: light_programmer::Preset = serde_json::from_value(preset.body).unwrap();
    assert_eq!(
        preset.values[&first][&light_core::AttributeKey("color.wheel.1".into())],
        light_core::AttributeValue::Normalized(0.2)
    );
    assert_eq!(
        preset.values[&first][&light_core::AttributeKey("color.wheel.2".into())],
        light_core::AttributeValue::Normalized(0.8)
    );
}
