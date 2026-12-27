fn group_record_request(
    request_id: &str,
    group_id: &str,
    operation: &str,
    expected_object_revision: u64,
) -> serde_json::Value {
    serde_json::json!({
        "request_id": request_id,
        "group_id": group_id,
        "operation": operation,
        "expected_object_revision": expected_object_revision,
    })
}

#[tokio::test]
async fn group_record_route_is_authoritative_replay_safe_and_sparse_on_no_change() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario.create_and_open_show("Group record route").await;
    let fixture = scenario.install_direct_fixture();
    scenario
        .state
        .programming
        .select(scenario.session.id, [fixture]);
    let baseline = scenario.state.events.latest_sequence();
    let request = group_record_request("group-route-record", "Front Wash", "overwrite", 0);

    let response = scenario
        .group_recording_action(&show_id, Some(&scenario.token), request.clone())
        .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::ETAG], "\"1\"");
    let first: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(response).await).unwrap();
    assert_eq!(first.request_id(), "group-route-record");
    assert!(!first.replayed());
    let light_wire::v2::group_recording::RecordedGroupProjection::Stored { id, revision, body } =
        first.changed_group().unwrap()
    else {
        panic!("overwrite must return the stored Group")
    };
    assert_eq!(id, "Front Wash");
    assert_eq!(*revision, 1);
    assert_eq!(body["fixtures"], serde_json::json!([fixture.0]));
    let event_sequence = first.event_sequence().unwrap();
    let show_events = show_events_after(&scenario.state, baseline);
    assert_eq!(show_events.len(), 1);
    assert_eq!(event_sequence, show_events[0].sequence);
    assert_eq!(
        highlight_reconciliations(&scenario, "show_selection_refresh"),
        1,
        "the standalone typed action must reconcile its owner Highlight once"
    );

    let replay = scenario
        .group_recording_action(&show_id, Some(&scenario.token), request)
        .await;
    let replay: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(replay).await).unwrap();
    assert!(replay.replayed());
    assert_eq!(replay.event_sequence(), Some(event_sequence));
    assert_eq!(show_events_after(&scenario.state, baseline).len(), 1);

    let no_change = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-route-no-change", "Front Wash", "overwrite", 1),
        )
        .await;
    let no_change: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(no_change).await).unwrap();
    assert!(matches!(
        no_change,
        light_wire::v2::group_recording::GroupRecordOutcome::NoChange { .. }
    ));
    assert_eq!(no_change.event_sequence(), None);
    assert_eq!(no_change.group_revision(), 1);
    assert_eq!(show_events_after(&scenario.state, baseline).len(), 1);
    assert_eq!(
        highlight_reconciliations(&scenario, "show_selection_refresh"),
        1
    );

    scenario.state.programming.select(scenario.session.id, []);
    let changed = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-route-empty", "Front Wash", "overwrite", 1),
        )
        .await;
    assert_eq!(changed.status(), StatusCode::OK);
    let changed: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(changed).await).unwrap();
    assert_eq!(changed.group_revision(), 2);
    assert!(
        scenario
            .state
            .output.snapshot()
            .groups
            .iter()
            .find(|group| group.id == "Front Wash")
            .unwrap()
            .fixtures
            .is_empty()
    );

    let undone = scenario
        .press_key(&scenario.token, "UND", "undo-group-recording")
        .await;
    assert_eq!(undone.status(), StatusCode::OK);
    assert_eq!(
        scenario
            .state
            .output.snapshot()
            .groups
            .iter()
            .find(|group| group.id == "Front Wash")
            .unwrap()
            .fixtures,
        [fixture]
    );
    assert!(
        !scenario.state.programming.redo(scenario.session.id),
        "show recording undo must not expose an unsafe snapshot redo"
    );
    let selection_undone = scenario
        .press_key(&scenario.token, "UND", "undo-selection-after-recording")
        .await;
    assert_eq!(selection_undone.status(), StatusCode::OK);
    let removed = scenario
        .press_key(&scenario.token, "UND", "undo-created-group-recording")
        .await;
    assert_eq!(removed.status(), StatusCode::OK);
    assert!(
        scenario
            .state
            .output.snapshot()
            .groups
            .iter()
            .all(|group| group.id != "Front Wash")
    );
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn group_recording_finishes_gestures_before_show_events_even_without_topology_change() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario
        .create_and_open_show("Group gesture ordering")
        .await;
    let fixture = scenario.install_direct_fixture();
    open_fixture_gesture(&scenario, fixture);
    let baseline = scenario.state.events.latest_sequence();

    let changed = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-gesture-changed", "1", "overwrite", 0),
        )
        .await;
    assert_eq!(changed.status(), StatusCode::OK);
    let changed: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(changed).await).unwrap();
    assert_event_order(&scenario.state, baseline, changed.event_sequence().unwrap());
    assert!(
        !scenario
            .state
            .programming
            .selection(scenario.session.id)
            .unwrap()
            .gesture_open
    );

    open_fixture_gesture(&scenario, fixture);
    let before_no_change = scenario.state.events.latest_sequence();
    let no_change = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-gesture-no-change", "1", "overwrite", 1),
        )
        .await;
    let no_change: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(no_change).await).unwrap();
    assert!(matches!(
        no_change,
        light_wire::v2::group_recording::GroupRecordOutcome::NoChange { .. }
    ));
    let events = application_events_after(&scenario.state, before_no_change);
    assert_eq!(events.len(), 1);
    assert!(matches!(
        events[0].payload,
        light_application::ApplicationEvent::Programming(
            light_application::ProgrammingEvent::InteractionChanged(_)
        )
    ));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

fn open_fixture_gesture(scenario: &CommandHttpScenario, fixture: light_core::FixtureId) {
    let groups = scenario
        .state
        .output.snapshot()
        .groups
        .iter()
        .cloned()
        .map(|group| (group.id.clone(), group))
        .collect();
    assert!(scenario.state.programming.apply_selection_gesture(
        scenario.session.id,
        vec![light_programmer::SelectionReference::Fixture {
            fixture_id: fixture,
        }],
        &groups,
    ));
}

fn assert_event_order(state: &AppState, baseline: u64, show_event_sequence: u64) {
    let events = application_events_after(state, baseline);
    assert!(matches!(
        events.first().unwrap().payload,
        light_application::ApplicationEvent::Programming(
            light_application::ProgrammingEvent::InteractionChanged(_)
        )
    ));
    assert!(matches!(
        events.last().unwrap().payload,
        light_application::ApplicationEvent::Show(light_application::ShowEvent::ObjectsChanged(_))
    ));
    assert_eq!(events.last().unwrap().sequence, show_event_sequence);
}

fn application_events_after(
    state: &AppState,
    baseline: u64,
) -> Vec<std::sync::Arc<light_application::EventEnvelope>> {
    let filter = light_application::EventFilter::default()
        .with_capability(light_application::EventCapability::Desk)
        .with_capability(light_application::EventCapability::Show);
    let light_application::EventReplay::Events(events) =
        state.events.replay(baseline, &filter)
    else {
        panic!("Group recording events must remain replayable")
    };
    events
}

fn show_events_after(
    state: &AppState,
    baseline: u64,
) -> Vec<std::sync::Arc<light_application::EventEnvelope>> {
    let filter = light_application::EventFilter::default()
        .with_capability(light_application::EventCapability::Show);
    let light_application::EventReplay::Events(events) =
        state.events.replay(baseline, &filter)
    else {
        panic!("Group recording Show events must remain replayable")
    };
    events
}

fn highlight_reconciliations(scenario: &CommandHttpScenario, source: &str) -> usize {
    scenario
        .state
        .events.audit_events()
        .iter()
        .filter(|event| {
            event.kind == "highlight_changed"
                && event.payload["desk_id"] == scenario.session.desk.id.to_string()
                && event.payload["source"] == source
        })
        .count()
}

#[tokio::test]
async fn group_record_route_merges_subtracts_deletes_and_checks_revisions() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario
        .create_and_open_show("Group record operations")
        .await;
    let first = scenario.install_direct_fixture();
    let second = light_core::FixtureId::new();
    scenario
        .state
        .programming
        .select(scenario.session.id, [first]);
    let baseline = scenario.state.events.latest_sequence();

    let overwrite = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-overwrite", "7", "overwrite", 0),
        )
        .await;
    assert_eq!(overwrite.status(), StatusCode::OK);
    scenario
        .state
        .programming
        .select(scenario.session.id, [second]);
    let merge = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-merge", "7", "merge", 1),
        )
        .await;
    assert_eq!(merge.status(), StatusCode::OK);
    let merge: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(merge).await).unwrap();
    let light_wire::v2::group_recording::RecordedGroupProjection::Stored { body, .. } =
        merge.changed_group().unwrap()
    else {
        panic!("merge must return the stored Group")
    };
    assert_eq!(body["fixtures"], serde_json::json!([first.0, second.0]));

    let stale = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-stale", "7", "subtract", 1),
        )
        .await;
    assert_eq!(stale.status(), StatusCode::CONFLICT);
    assert_eq!(stale.headers()[header::ETAG], "\"2\"");
    assert_eq!(json(stale).await["current_revision"], 2);

    let subtract = scenario
        .group_recording_action(
            &show_id,
            Some(&scenario.token),
            group_record_request("group-subtract", "7", "subtract", 2),
        )
        .await;
    assert_eq!(subtract.status(), StatusCode::OK);
    let subtract: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(subtract).await).unwrap();
    let light_wire::v2::group_recording::RecordedGroupProjection::Stored { body, .. } =
        subtract.changed_group().unwrap()
    else {
        panic!("subtract must return the stored Group")
    };
    assert_eq!(body["fixtures"], serde_json::json!([first.0]));

    open_fixture_gesture(&scenario, second);
    let delete_request = group_record_request("group-delete", "7", "delete", 3);
    let delete = scenario
        .group_recording_action(&show_id, Some(&scenario.token), delete_request.clone())
        .await;
    assert_eq!(delete.status(), StatusCode::OK);
    assert_eq!(delete.headers()[header::ETAG], "\"4\"");
    let delete: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(delete).await).unwrap();
    assert!(matches!(
        delete.changed_group().unwrap(),
        light_wire::v2::group_recording::RecordedGroupProjection::Deleted {
            id,
            revision: 4
        } if id == "7"
    ));
    assert!(
        scenario
            .state
            .programming
            .selection(scenario.session.id)
            .unwrap()
            .gesture_open,
        "explicit DELETE GROUP must preserve the current selection gesture"
    );
    assert_eq!(show_events_after(&scenario.state, baseline).len(), 4);

    let replay = scenario
        .group_recording_action(&show_id, Some(&scenario.token), delete_request)
        .await;
    let replay: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(replay).await).unwrap();
    assert!(replay.replayed());
    assert!(matches!(
        replay.changed_group().unwrap(),
        light_wire::v2::group_recording::RecordedGroupProjection::Deleted { revision: 4, .. }
    ));
    assert_eq!(show_events_after(&scenario.state, baseline).len(), 4);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn group_record_route_rejects_missing_auth_forged_state_and_wrong_show() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario.create_and_open_show("Group record security").await;
    let fixture = scenario.install_direct_fixture();
    scenario
        .state
        .programming
        .select(scenario.session.id, [fixture]);
    let request = group_record_request("group-secure", "7", "overwrite", 0);

    assert_eq!(
        scenario
            .group_recording_action(&show_id, None, request.clone())
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    for field in ["fixtures", "selection", "programmer", "programming"] {
        let mut forged = request.clone();
        forged[field] = serde_json::json!([fixture.0]);
        assert_eq!(
            scenario
                .group_recording_action(&show_id, Some(&scenario.token), forged)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        scenario
            .group_recording_action(&Uuid::new_v4().to_string(), Some(&scenario.token), request,)
            .await
            .status(),
        StatusCode::CONFLICT
    );
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn group_recording_captures_the_desks_one_selection_from_any_surface() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario
        .create_and_open_show("Group recording identity scopes")
        .await;
    let first = scenario.install_direct_fixture();
    let second = light_core::FixtureId::new();
    let third = light_core::FixtureId::new();
    let (second_screen, legacy_surface) = group_recording_peer_sessions(&scenario);
    // Three surfaces, one ordered selection: the last press moves it.
    scenario
        .state
        .programming
        .select(scenario.session.id, [first]);
    scenario.state.programming.select(second_screen.id, [second]);

    let from_screen = scenario
        .group_recording_action(
            &show_id,
            Some(&second_screen.token),
            group_record_request("screen-record", "shared", "overwrite", 0),
        )
        .await;
    assert_eq!(from_screen.status(), StatusCode::OK);
    assert_stored_group_fixtures(from_screen, &[second]).await;

    // A surface arriving under an identity from before the collapse records the same selection.
    scenario
        .state
        .programming
        .select(legacy_surface.id, [third]);
    let from_legacy = scenario
        .group_recording_action(
            &show_id,
            Some(&legacy_surface.token),
            group_record_request("legacy-record", "shared", "overwrite", 1),
        )
        .await;
    assert_eq!(from_legacy.status(), StatusCode::OK);
    assert_stored_group_fixtures(from_legacy, &[third]).await;

    // Every surface reads back that same selection.
    for session in [scenario.session.id, second_screen.id, legacy_surface.id] {
        assert_eq!(
            scenario
                .state
                .programming
                .selection(session)
                .unwrap()
                .selected,
            vec![third]
        );
    }
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn group_recording_port_rejects_forged_session_and_desk_contexts() {
    let scenario = CommandHttpScenario::new().await;
    let ports = command_http::ServerProgrammingPorts::new(
        &scenario.state,
        &scenario.session,
        "test_group_record",
        true,
    );
    let valid = light_application::ActionContext::operator(
        scenario.session.desk.id,
        scenario.session.id.0,
        light_application::ActionSource::Http);
    for forged in [
        light_application::ActionContext {
            session_id: Some(Uuid::new_v4()),
            ..valid.clone()
        },
        light_application::ActionContext {
            desk_id: Uuid::new_v4(),
            ..valid.clone()
        },
    ] {
        let error = light_application::ProgrammingGroupRecordingPorts::authorize_group_recording(
            &ports, &forged,
        )
        .unwrap_err();
        assert_eq!(error.kind, light_application::ActionErrorKind::Forbidden);
    }
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

fn group_recording_peer_sessions(scenario: &CommandHttpScenario) -> (Session, Session) {
    let (same_desk, other_desk) = {
        let same_desk = scenario
            .state
            .installation
            .desk()
            .unwrap();
        let other_desk = scenario
            .state
            .installation
            .desk()
            .unwrap();
        (same_desk, other_desk)
    };
    let same_user = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "same-user-group-record".into(),
        connected: true,
        desk: same_desk,
    };
    let other_user = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "other-user-group-record".into(),
        connected: true,
        desk: other_desk,
    };
    for session in [&same_user, &other_user] {
        scenario
            .state
            .programming
            .start(session.id);
        attach_session_command_context(&scenario.state, session);
        scenario
            .state
            .sessions
            .insert_session(session.clone());
    }
    (same_user, other_user)
}

async fn assert_stored_group_fixtures(response: Response, expected: &[light_core::FixtureId]) {
    let outcome: light_wire::v2::group_recording::GroupRecordOutcome =
        serde_json::from_value(json(response).await).unwrap();
    let light_wire::v2::group_recording::RecordedGroupProjection::Stored { body, .. } =
        outcome.changed_group().unwrap()
    else {
        panic!("recording must return a stored Group")
    };
    assert_eq!(body["fixtures"], serde_json::to_value(expected).unwrap());
}

#[tokio::test]
async fn command_keyboard_osc_and_websocket_group_recording_converge_on_typed_capability() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario
        .create_and_open_show("Group command convergence")
        .await;
    let fixture = scenario.install_direct_fixture();
    scenario
        .state
        .programming
        .select(scenario.session.id, [fixture]);

    let command = scenario
        .execute("group-command", Some("RECORD GROUP 11"))
        .await;
    assert_eq!(command.status(), StatusCode::OK);
    assert_eq!(json(command).await["outcome"], "accepted");

    for (index, key) in ["REC", "GRP", "1", "2", "ENT"].into_iter().enumerate() {
        let response = scenario
            .press_key(&scenario.token, key, &format!("group-key-{index}"))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    let source: SocketAddr = "127.0.0.1:9018".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "group-record".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: scenario.session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    let pressed = [OscArgument::Bool(true)];
    for action in ["record", "group", "digit-1", "digit-3", "enter"] {
        handle_programmer_osc(
            &scenario.state,
            &format!("/light/main/programmer/{action}"),
            &pressed,
            Some("127.0.0.1:9018"),
        );
    }

    let ws = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "group-ws",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: "RECORD GROUP 14".into(),
                },
            ),
        ),
    );
    assert!(ws.ok, "{:?}", ws.error);

    for id in ["11", "12", "13", "14"] {
        let object = scenario
            .app
            .clone()
            .oneshot(v2_show_object_get(
                &scenario.token,
                &show_id,
                "group",
                Some(id),
            ))
            .await
            .unwrap();
        assert_eq!(object.status(), StatusCode::OK, "Group {id} was not stored");
    }
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn websocket_group_request_replay_skips_history_persistence_and_events() {
    let scenario = CommandHttpScenario::new().await;
    let _show_id = scenario
        .create_and_open_show("Group WebSocket replay")
        .await;
    let fixture = scenario.install_direct_fixture();
    scenario
        .state
        .programming
        .select(scenario.session.id, [fixture]);
    let command = || {
        live_action_frame(
            &scenario.session,
            "group-ws-replay",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: "RECORD GROUP 15".into(),
                },
            ),
        )
    };

    let first = dispatch_live_action(&scenario.state, &scenario.session, command());
    assert!(first.ok, "{:?}", first.error);
    assert!(
        scenario.state.output.snapshot().groups.iter().any(|group| group.id == "15"),
        "accepted Group recording must be installed before retrying its intent"
    );
    let sequence = scenario.state.events.latest_sequence();
    let history = scenario.history_len();
    let replay = dispatch_live_action(&scenario.state, &scenario.session, command());
    assert!(replay.ok, "{:?}", replay.error);
    assert_eq!(
        scenario.state.events.latest_sequence(),
        sequence
    );
    assert_eq!(scenario.history_len(), history);
    let collision = dispatch_live_action(&scenario.state, &scenario.session, live_action_frame(
        &scenario.session, "group-ws-replay",
        light_wire::v2::live_action::LiveAction::CommandLineExecute(
            light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                value: "RECORD GROUP 16".into(),
            },
        ),
    ));
    assert!(!collision.ok, "a reused command intent must not create another Group");
    assert_eq!(scenario.state.events.latest_sequence(), sequence);
    assert_eq!(scenario.history_len(), history);
    assert!(scenario.state.output.snapshot().groups.iter().all(|group| group.id != "16"));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn selection_prefixed_group_record_preserves_order_and_rejects_atomically() {
    let scenario = CommandHttpScenario::new().await;
    scenario.create_and_open_show("Selection prefixed Group").await;
    let fixtures = (1..=4).map(|number| {
        let mut fixture = schema_v2_direct_fixture().0;
        fixture.fixture_number = Some(number);
        fixture.address = Some(1 + (number as u16 - 1) * 8);
        fixture
    }).collect::<Vec<_>>();
    let ids = fixtures.iter().map(|fixture| fixture.fixture_id).collect::<Vec<_>>();
    let entry = scenario.state.active_show.current().unwrap();
    let store = ShowStore::open(&entry.path).unwrap();
    for fixture in &fixtures {
        store.put_object("patched_fixture", &fixture.fixture_id.0.to_string(), &serde_json::to_value(fixture).unwrap(), 0).unwrap();
    }
    drop(store);
    scenario.state.output.replace_snapshot(EngineSnapshot {
        fixtures: fixtures.into(), ..EngineSnapshot::default()
    }).unwrap();
    scenario.state.programming.select(scenario.session.id, [ids[3]]);
    let response = scenario.execute("prefixed-group", Some("FIXTURE 1 THRU 4 RECORD GROUP 21")).await;
    let body = json(response).await;
    assert_eq!(body["outcome"], "accepted", "{body}");
    let group = scenario.state.output.snapshot().groups.iter().find(|group| group.id == "21").cloned().unwrap();
    assert_eq!(group.fixtures, ids);
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, ids);
    let response = scenario.execute("bad-prefixed-group", Some("FIXTURE invalid RECORD GROUP 22")).await;
    assert_eq!(json(response).await["outcome"], "rejected");
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, ids);
    assert!(scenario.state.output.snapshot().groups.iter().all(|group| group.id != "22"));

    // A regular Record press commits a pending subset just like Enter. A
    // pending value containing DIV is a different command and stays unapplied.
    for (index, (command, members)) in [
        ("GROUP 21 DIV 2", vec![ids[0], ids[2]]),
        ("G21 DIV 2 OFFSET 1", vec![ids[1], ids[3]]),
        ("F4 THRU 1 DIV 2", vec![ids[3], ids[1]]),
        ("G21 AT POSITION 45 DIV 30", vec![ids[3], ids[1]]),
    ]
    .into_iter()
    .enumerate()
    {
        scenario.state.programming.set_command_line(scenario.session.id, command.into());
        let response = scenario.press_key(&scenario.token, "REC", &format!("record-subset-{index}")).await;
        let result = json(response).await;
        assert_eq!(result["outcome"], "accepted", "{result}");
        assert_eq!(result["command_line"]["text"].as_str().unwrap().trim(), "RECORD");
        assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, members);
    }
    scenario.state.programming.set_command_line(scenario.session.id, "GROUP 21 DIV 0".into());
    let response = scenario.press_key(&scenario.token, "REC", "record-invalid-subset").await;
    let result = json(response).await;
    assert_eq!(result["outcome"], "rejected", "{result}");
    assert_eq!(result["command_line"]["text"], "GROUP 21 DIV 0");
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, [ids[3], ids[1]]);

    // Literal abbreviations retain the desk's existing default target rather than switching modes.
    scenario.state.programming.update_command_line(scenario.session.id, |current| (
        current.text.clone(), light_programmer::CommandTarget::Group, current.pristine,
    ));
    let response = scenario.execute("short-prefixed-group", Some("F4 + F2 REC GROUP 23")).await;
    assert_eq!(json(response).await["outcome"], "accepted");
    assert_eq!(scenario.state.output.snapshot().groups.iter().find(|group| group.id == "23").unwrap().fixtures, [ids[3], ids[1]]);
    assert_eq!(scenario.state.programming.command_line_state(scenario.session.id).unwrap().target, light_programmer::CommandTarget::Group);

    // Attached OSC Enter executes the shared desk line through the same recording bridge.
    let source: SocketAddr = "127.0.0.1:9018".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber("prefixed-group".into(), OscSubscriber {
        capability: light_core::SurfaceCapability::Programming, path: "main".into(),
        target: source, command_source: source, session_id: scenario.session.id,
        last_seen: Instant::now(), shifted: false, shift_held: false,
        record_shifted: None, last_highlight_action: None,
    });
    scenario.state.programming.set_command_line(scenario.session.id, "F3 + F1 RECORD GROUP 24".into());
    assert!(handle_programmer_osc(&scenario.state, "/light/main/programmer/enter", &[OscArgument::Bool(true)], Some("127.0.0.1:9018")));
    assert_eq!(scenario.state.output.snapshot().groups.iter().find(|group| group.id == "24").unwrap().fixtures, [ids[2], ids[0]]);
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, [ids[2], ids[0]]);

    // A valid selection followed by a rejected recording must roll back the initiating selection.
    scenario.state.active_show.replace_current(None);
    let response = scenario.execute("no-show-prefixed-group", Some("F4 RECORD GROUP 25")).await;
    assert_eq!(json(response).await["outcome"], "rejected");
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, [ids[2], ids[0]]);
    assert!(scenario.state.output.snapshot().groups.iter().all(|group| group.id != "25"));
    let context = operator_action_context(&scenario.session, light_application::ActionSource::Http);
    assert!(matches!(command_http::execute_manual_command_without_line_cleanup(
        &scenario.state, &scenario.session, &context, "F4 RECORD GROUP 25",
    ), Some(light_application::ProgrammingExecution::Rejected { .. })));
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().selected, [ids[2], ids[0]]);

    let _ = std::fs::remove_dir_all(scenario.data_dir);
}
