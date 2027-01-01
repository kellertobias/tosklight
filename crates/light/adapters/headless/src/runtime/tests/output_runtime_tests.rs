use super::*;
#[path = "output_runtime_tests/prepared_definitions.rs"]
mod prepared_definitions;
#[path = "output_runtime_tests/reassert.rs"]
mod reassert;
#[path = "output_runtime_tests/watermark.rs"]
mod watermark;

#[test]
fn held_output_retains_matching_dynamic_sources_until_a_new_frame_is_admitted() {
    let clock = Arc::new(ManualClock::new(fixed_test_time()));
    let (state, data_dir) = test_state_with_clock(clock.clone());
    let programmers = state.programming.programmers();
    let session = SessionId::new();
    programmers.start(session);
    let first = light_core::FixtureId::new();
    let added = light_core::FixtureId::new();
    let definition = Arc::new(command_test_dynamic(Uuid::new_v4(), 1));
    state
        .output
        .replace_snapshot(EngineSnapshot {
            dynamics: vec![definition.as_ref().clone()].into(),
            ..Default::default()
        })
        .unwrap();
    let start = |fixture_id| {
        assert!(programmers.apply_dynamic_values(
            session,
            &[light_programmer::DynamicProgrammerValueMutation::Set {
                fixture_id,
                attribute: light_core::AttributeKey::intensity(),
                value: light_dynamics::DynamicSemanticValue::DynamicOn {
                    instance_link: Uuid::new_v4(),
                    lane_id: definition.lanes[0].id,
                    dynamic: light_dynamics::DynamicReference {
                        dynamic_id: Some(definition.id),
                        last_known_pool_number: 1,
                        embedded_fallback: light_dynamics::DynamicDefinitionSnapshot {
                            definition: Arc::clone(&definition),
                        },
                    },
                    overrides: light_dynamics::DynamicInstanceOverrides {
                        size: 1.0,
                        speed_multiplier: light_dynamics::Rational::ONE,
                        phase_offset_degrees: 0.0,
                    },
                    timing: Default::default(),
                },
            },],
            None
        ));
    };
    let render = || {
        state
            .output
            .render_with_playback_events(
                &state.active_show.output_projection(),
                &state.playback.render_capability(),
                state.output.render_options(),
            )
            .unwrap()
    };
    let scope = light_wire::v2::visualization::VisualizationScope { show_id: None };
    start(first);
    let initial = render();
    state.output.render_frames_and_publish(&initial, scope);
    let retained = state.output.latest_visualization_frame().unwrap();
    let old_sources = retained.dynamics.as_ref().unwrap();
    assert_eq!(old_sources.samples.len(), 1);
    assert_eq!(old_sources.programmer_values.len(), 1);
    assert_eq!(old_sources.runtime.instances.len(), 1);
    let old_catalogue = old_sources.origins.snapshot();
    assert!(!old_catalogue.records.is_empty());
    // This constant lane has no Current/activation-underlay query. Publication must not
    // evaluate an additional ordinary frame merely for optional observer detail.
    assert!(old_sources.ordinary.is_none());

    let hold = state.output.begin_transition_hold();
    start(added);
    clock.advance_millis(125);
    let held = render();
    let held_sources = held.dynamics.as_ref().unwrap();
    assert_eq!(held_sources.samples.len(), 2);
    assert_eq!(held_sources.programmer_values.len(), 2);
    assert!(held_sources.origins.snapshot().records.len() > old_catalogue.records.len());
    state.output.render_frames_and_publish(&held, scope);
    let still_retained = state.output.latest_visualization_frame().unwrap();
    assert!(Arc::ptr_eq(&retained, &still_retained));
    assert!(Arc::ptr_eq(
        old_sources,
        still_retained.dynamics.as_ref().unwrap()
    ));
    assert_eq!(old_sources.origins.snapshot(), old_catalogue);
    assert!(
        retained
            .values
            .value(added, &light_core::AttributeKey::intensity())
            .is_none()
    );

    drop(hold);
    clock.advance_millis(125);
    let admitted = render();
    let admitted_sources = Arc::clone(admitted.dynamics.as_ref().unwrap());
    // Changing the current control after capture cannot relabel the completed output.
    state.output.set_transition_grand_master(0.5);
    state.output.render_frames_and_publish(&admitted, scope);
    let latest = state.output.latest_visualization_frame().unwrap();
    assert!(latest.sequence > retained.sequence);
    assert_eq!(latest.sampled_at, admitted.rendered.sampled_at);
    assert_eq!(latest.options.grand_master, admitted.options.grand_master);
    assert_eq!(latest.options.grand_master, 1.0);
    assert!(Arc::ptr_eq(
        latest.dynamics.as_ref().unwrap(),
        &admitted_sources
    ));
    assert!(
        latest
            .values
            .value(added, &light_core::AttributeKey::intensity())
            .is_some()
    );
    // Cold catalogue capture/pruning and later publication cannot change an older reader.
    state.output.dynamic_source_checkpoint().unwrap();
    assert_eq!(old_sources.origins.snapshot(), old_catalogue);
    assert_eq!(old_sources.samples.len(), 1);
    assert_eq!(old_sources.programmer_values.len(), 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn dynamic_source_checkpoint_restore_is_atomic_for_invalid_catalogue_and_runtime() {
    let (state, data_dir) = test_state();
    let programmers = state.programming.programmers();
    let session = SessionId::new();
    programmers.start(session);
    let fixture = light_core::FixtureId::new();
    let definition = command_test_dynamic(Uuid::new_v4(), 1);
    state
        .output
        .replace_snapshot(EngineSnapshot {
            dynamics: vec![definition.clone()].into(),
            ..Default::default()
        })
        .unwrap();
    assert!(programmers.apply_dynamic_values(
        session,
        &[light_programmer::DynamicProgrammerValueMutation::Set {
            fixture_id: fixture,
            attribute: light_core::AttributeKey::intensity(),
            value: light_dynamics::DynamicSemanticValue::DynamicOn {
                instance_link: Uuid::new_v4(),
                lane_id: definition.lanes[0].id,
                dynamic: light_dynamics::DynamicReference {
                    dynamic_id: Some(definition.id),
                    last_known_pool_number: 1,
                    embedded_fallback: light_dynamics::DynamicDefinitionSnapshot {
                        definition: Arc::new(definition)
                    },
                },
                overrides: light_dynamics::DynamicInstanceOverrides {
                    size: 1.0,
                    speed_multiplier: light_dynamics::Rational::ONE,
                    phase_offset_degrees: 0.0,
                },
                timing: Default::default(),
            },
        },],
        None
    ));
    state
        .output
        .render_with_playback_events(
            &state.active_show.output_projection(),
            &state.playback.render_capability(),
            Default::default(),
        )
        .unwrap();
    let captured = state.output.dynamic_source_checkpoint().unwrap();
    assert_eq!(captured.runtime.instances.len(), 1);
    assert!(!captured.runtime.instances[0].last_sample_values.is_empty());
    assert!(!captured.origins.as_ref().unwrap().records.is_empty());
    let roundtrip = serde_json::from_str(&serde_json::to_string(&captured).unwrap()).unwrap();
    state
        .output
        .restore_dynamic_source_checkpoint(roundtrip)
        .unwrap();
    assert_eq!(state.output.dynamic_source_checkpoint().unwrap(), captured);

    let mut missing = captured.clone();
    missing.origins = None;
    assert!(
        state
            .output
            .restore_dynamic_source_checkpoint(missing)
            .is_err()
    );
    assert_eq!(state.output.dynamic_source_checkpoint().unwrap(), captured);

    let mut malformed = captured.clone();
    malformed.runtime.instances[0].controllers[0].size = -1.0;
    state
        .output
        .engine()
        .reserve_playback_source_occurrence_watermark(17);
    malformed
        .origins
        .as_mut()
        .unwrap()
        .records
        .extend(watermark::checkpoint(900).origins.unwrap().records);
    assert!(
        state
            .output
            .restore_dynamic_source_checkpoint(malformed)
            .is_err()
    );
    assert_eq!(state.output.dynamic_source_checkpoint().unwrap(), captured);
    assert_eq!(
        state.output.engine().playback_source_occurrence_watermark(),
        17
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn legacy_master_update_publishes_one_typed_change_and_v2_repairs_it() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show = create_show(&app, &token, "Output runtime show").await;
    open_show_for_output_test(&app, &token, &show).await;

    let denied = app
        .clone()
        .oneshot(
            Request::get("/api/v2/output-runtime/global-master")
                .header("x-tosk-desk", session.desk.id.to_string())
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);

    let cursor = state.events.latest_sequence();
    let persistence_attempts = output_persistence_attempts(&state);
    let response = put_master(
        &app,
        &token,
        serde_json::json!({"grand_master":0.4,"blackout":true}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = json(response).await;
    assert_eq!(body["blackout"], true);
    assert!((body["grand_master"].as_f64().unwrap() - 0.4).abs() < 0.000_001);
    assert_eq!(state.output.control_projection().revision, 1);
    assert_eq!(
        output_persistence_attempts(&state),
        persistence_attempts + 1
    );

    let light_application::EventReplay::Events(events) = state.events.replay(
        cursor,
        &light_application::EventFilter::default()
            .with_object(light_application::EventObject::global_output()),
    ) else {
        panic!("global-output change should be retained");
    };
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].desk_id, None);
    assert_eq!(
        events[0].source,
        light_application::EventSource::Action(light_application::ActionSource::Http)
    );
    assert!(events[0].correlation_id.is_some());
    let light_application::ApplicationEvent::Output(
        light_application::OutputEvent::RuntimeChanged(change),
    ) = &events[0].payload
    else {
        panic!("expected output-runtime change");
    };
    assert_eq!(change.projection.revision, 1);

    let no_change = put_master(
        &app,
        &token,
        serde_json::json!({"grand_master":0.4,"blackout":true}),
    )
    .await;
    assert_eq!(no_change.status(), StatusCode::OK);
    assert_eq!(state.events.latest_sequence(), cursor + 1);
    assert_eq!(
        output_persistence_attempts(&state),
        persistence_attempts + 1
    );

    let snapshot = app
        .clone()
        .oneshot(
            Request::get("/api/v2/output-runtime/global-master")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header("x-tosk-desk", session.desk.id.to_string())
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(snapshot.status(), StatusCode::OK);
    let snapshot = json(snapshot).await;
    assert_eq!(snapshot["cursor"]["sequence"], cursor + 1);
    assert_eq!(snapshot["projection"]["identity"], "global_master");
    assert_eq!(snapshot["projection"]["revision"], 1);
    assert!((snapshot["projection"]["grand_master"].as_f64().unwrap() - 0.4).abs() < 0.000_001);
    assert_eq!(snapshot["projection"]["blackout"], true);
    assert_eq!(snapshot["projection"]["scope"]["show_id"], show["id"]);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn websocket_master_retry_is_idempotent_at_the_typed_boundary() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show = create_show(&app, &token, "Typed master retry").await;
    open_show_for_output_test(&app, &token, &show).await;
    let initial = output_snapshot(&app, &token, session.desk.id).await;
    let request: light_wire::v2::output_runtime::OutputRuntimeActionRequest =
        serde_json::from_value(output_request(
            "global-master-1",
            &initial,
            Some(0.25),
            None,
        ))
        .unwrap();
    let command = || {
        live_action_frame(
            &session,
            "global-master-1",
            light_wire::v2::live_action::LiveAction::OutputRuntime(request.clone()),
        )
    };

    let cursor = state.events.latest_sequence();
    let first = dispatch_live_action(&state, &session, command());
    let replay = dispatch_live_action(&state, &session, command());
    assert!(first.ok, "{:?}", first.error);
    assert!(replay.ok, "{:?}", replay.error);
    let mut first_payload = first.payload.unwrap();
    let mut replay_payload = replay.payload.unwrap();
    assert_eq!(first_payload["replayed"], false);
    assert_eq!(replay_payload["replayed"], true);
    first_payload["replayed"] = serde_json::Value::Null;
    replay_payload["replayed"] = serde_json::Value::Null;
    assert_eq!(first_payload, replay_payload);
    assert_eq!(state.output.control_projection().grand_master, 0.25);
    assert_eq!(state.events.latest_sequence(), cursor + 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn volatile_output_controls_use_correlated_websocket_frames() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let dmx = dispatch_live_action(
        &state,
        &session,
        live_action_frame(
            &session,
            "dmx-override-1",
            light_wire::v2::live_action::LiveAction::DmxOverride(
                light_wire::v2::output_control::DmxOverrideRequest {
                    request_id: "dmx-override-1".into(),
                    universe: 1,
                    address: 7,
                    value: Some(201),
                },
            ),
        ),
    );
    assert!(dmx.ok, "{:?}", dmx.error);
    assert_eq!(state.output.dmx_override(1, 7), Some(201));

    let mismatched = dispatch_live_action(
        &state,
        &session,
        live_action_frame(
            &session,
            "dmx-envelope",
            light_wire::v2::live_action::LiveAction::DmxOverride(
                light_wire::v2::output_control::DmxOverrideRequest {
                    request_id: "dmx-payload".into(),
                    universe: 1,
                    address: 7,
                    value: None,
                },
            ),
        ),
    );
    assert!(!mismatched.ok);
    assert_eq!(state.output.dmx_override(1, 7), Some(201));

    let patch_preview = dispatch_live_action(
        &state,
        &session,
        live_action_frame(
            &session,
            "patch-preview-1",
            light_wire::v2::live_action::LiveAction::PatchPreviewHighlight(
                light_wire::v2::output_control::PatchPreviewHighlightRequest {
                    request_id: "patch-preview-1".into(),
                    active: false,
                    fixture_ids: Vec::new(),
                },
            ),
        ),
    );
    assert!(patch_preview.ok, "{:?}", patch_preview.error);
    assert_eq!(patch_preview.payload.unwrap()["allowed"], false);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn v2_output_action_is_atomic_revisioned_idempotent_and_strict() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show = create_show(&app, &token, "Revisioned output").await;
    open_show_for_output_test(&app, &token, &show).await;
    let initial = output_snapshot(&app, &token, session.desk.id).await;
    let cursor = state.events.latest_sequence();
    let attempts = output_persistence_attempts(&state);
    let request = output_request("output-combined", &initial, Some(0.45), Some(true));

    let changed = post_output(&app, &token, session.desk.id, request.clone()).await;
    assert_eq!(changed.status(), StatusCode::OK);
    let changed = json(changed).await;
    assert_eq!(changed["request_id"], "output-combined");
    assert!(Uuid::parse_str(changed["correlation_id"].as_str().unwrap()).is_ok());
    assert_eq!(changed["status"], "changed");
    assert_eq!(changed["projection"]["revision"], 1);
    assert_eq!(changed["projection"]["grand_master"], 0.45);
    assert_eq!(changed["projection"]["blackout"], true);
    assert_eq!(changed["replayed"], false);
    assert_eq!(changed["durability"], "durable");
    assert!(changed.get("warning").is_none());
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    let events = output_events(&state, cursor);
    assert_eq!(events.len(), 1);
    assert_eq!(
        events[0].sequence,
        changed["event_sequence"].as_u64().unwrap()
    );
    assert_eq!(
        events[0].correlation_id.unwrap().to_string(),
        changed["correlation_id"].as_str().unwrap()
    );

    let replay = post_output(&app, &token, session.desk.id, request.clone()).await;
    assert_eq!(replay.status(), StatusCode::OK);
    let replay = json(replay).await;
    assert_eq!(replay["status"], "changed");
    assert_eq!(replay["event_sequence"], changed["event_sequence"]);
    assert_eq!(replay["correlation_id"], changed["correlation_id"]);
    assert_eq!(replay["replayed"], true);
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);

    let mut collision_request = request.clone();
    collision_request["grand_master"] = serde_json::json!(0.6);
    let collision = post_output(&app, &token, session.desk.id, collision_request).await;
    assert_eq!(collision.status(), StatusCode::CONFLICT);
    let collision = json(collision).await;
    assert_eq!(collision["kind"], "conflict");
    assert_eq!(collision["current_revision"], 1);

    let current = output_snapshot(&app, &token, session.desk.id).await;
    let no_change = post_output(
        &app,
        &token,
        session.desk.id,
        output_request("output-no-change", &current, Some(0.45), Some(true)),
    )
    .await;
    assert_eq!(no_change.status(), StatusCode::OK);
    let no_change = json(no_change).await;
    assert_eq!(no_change["status"], "no_change");
    assert!(no_change.get("event_sequence").is_none());
    assert_eq!(no_change["projection"]["revision"], 1);
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);

    let conflict = post_output(
        &app,
        &token,
        session.desk.id,
        output_request("output-stale", &initial, Some(0.2), None),
    )
    .await;
    assert_eq!(conflict.status(), StatusCode::CONFLICT);
    let conflict = json(conflict).await;
    assert_eq!(conflict["kind"], "conflict");
    assert_eq!(conflict["current_revision"], 1);

    let empty = post_output(
        &app,
        &token,
        session.desk.id,
        output_request("output-empty", &current, None, None),
    )
    .await;
    assert_eq!(empty.status(), StatusCode::BAD_REQUEST);
    assert_eq!(json(empty).await["kind"], "invalid");
    let mut unknown_request = output_request("output-unknown", &current, Some(0.45), Some(true));
    unknown_request["unexpected"] = serde_json::json!(true);
    let unknown = post_output(&app, &token, session.desk.id, unknown_request).await;
    assert_eq!(unknown.status(), StatusCode::OK);
    assert_eq!(json(unknown).await["status"], "no_change");
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn typed_output_runtime_ws_action_is_atomic_replay_safe_and_lock_gated() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show = create_show(&app, &token, "Typed WS output").await;
    open_show_for_output_test(&app, &token, &show).await;
    let initial = output_snapshot(&app, &token, session.desk.id).await;
    let request = output_request("ws-output-combined", &initial, Some(0.35), Some(true));
    let command = || {
        live_action_frame(
            &session,
            "ws-output-combined",
            light_wire::v2::live_action::LiveAction::OutputRuntime(
                serde_json::from_value(request.clone()).unwrap(),
            ),
        )
    };
    let cursor = state.events.latest_sequence();
    let attempts = output_persistence_attempts(&state);

    let activation = state.active_show.acquire().await;
    let unstable = dispatch_live_action(&state, &session, command());
    assert!(!unstable.ok);
    assert!(
        unstable
            .error
            .as_deref()
            .is_some_and(|error| error.contains("active show is changing"))
    );
    drop(activation);
    assert_eq!(output_persistence_attempts(&state), attempts);
    assert_eq!(output_events(&state, cursor).len(), 0);

    let first = dispatch_live_action(&state, &session, command());
    assert!(first.ok, "{:?}", first.error);
    let payload = first.payload.unwrap();
    assert_eq!(payload["status"], "changed");
    assert!((payload["projection"]["grand_master"].as_f64().unwrap() - 0.35).abs() < 0.000_001);
    assert_eq!(payload["projection"]["blackout"], true);
    assert_eq!(payload["replayed"], false);
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);

    let replay = dispatch_live_action(&state, &session, command());
    assert!(replay.ok, "{:?}", replay.error);
    assert_eq!(replay.payload.unwrap()["replayed"], true);
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);

    write_desk_lock(
        &state,
        &DeskLockConfiguration {
            locked: true,
            ..DeskLockConfiguration::default()
        },
    )
    .unwrap();
    let current = output_snapshot(&app, &token, session.desk.id).await;
    let locked = dispatch_live_action(
        &state,
        &session,
        live_action_frame(
            &session,
            "ws-output-locked",
            light_wire::v2::live_action::LiveAction::OutputRuntime(
                serde_json::from_value(output_request(
                    "ws-output-locked",
                    &current,
                    Some(0.8),
                    None,
                ))
                .unwrap(),
            ),
        ),
    );
    assert!(!locked.ok);
    assert_eq!(locked.error.as_deref(), Some("desk is locked"));
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn v2_output_is_the_desks_and_enforces_the_desk_lock() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (front_token, _) = login(&app, "Operator").await;
    let front = authenticate_token(&state, &front_token).unwrap();
    let show = create_show(&app, &front_token, "Shared output").await;
    open_show_for_output_test(&app, &front_token, &show).await;
    let wing = state.installation.desk().unwrap();
    let wing_token = login_for_desk(&app, "Operator", wing.id).await;
    let initial = output_snapshot(&app, &wing_token, wing.id).await;

    let changed = post_output(
        &app,
        &wing_token,
        wing.id,
        output_request("wing-output", &initial, Some(0.7), None),
    )
    .await;
    assert_eq!(changed.status(), StatusCode::OK);
    let front_projection = output_snapshot(&app, &front_token, front.desk.id).await;
    assert_eq!(front_projection["projection"]["revision"], 1);
    assert_eq!(front_projection["projection"]["grand_master"], 0.7);

    // Output is the desk's. A header naming a desk record from before the collapse addresses it
    // rather than being refused as somebody else's.
    let legacy_action = post_output(
        &app,
        &front_token,
        wing.id,
        output_request("legacy-output", &front_projection, None, Some(true)),
    )
    .await;
    assert_eq!(legacy_action.status(), StatusCode::OK);
    let legacy_snapshot = get_output(&app, &front_token, wing.id).await;
    assert_eq!(legacy_snapshot.status(), StatusCode::OK);

    write_desk_lock(
        &state,
        &DeskLockConfiguration {
            locked: true,
            ..DeskLockConfiguration::default()
        },
    )
    .unwrap();
    let cursor = state.events.latest_sequence();
    let attempts = output_persistence_attempts(&state);
    let locked = post_output(
        &app,
        &wing_token,
        wing.id,
        output_request("locked-output", &front_projection, None, Some(true)),
    )
    .await;
    assert_eq!(locked.status(), StatusCode::CONFLICT);
    let locked = json(locked).await;
    assert_eq!(locked["kind"], "conflict");
    // The accepted legacy-desk action above advanced the shared output revision.
    assert_eq!(locked["current_revision"], 2);
    assert_eq!(output_events(&state, cursor).len(), 0);
    assert_eq!(output_persistence_attempts(&state), attempts);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn output_revision_ignores_engine_and_show_revisions_and_replaces_with_show_scope() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show_a = create_show(&app, &token, "Output A").await;
    let show_b = create_show(&app, &token, "Output B").await;
    open_show_for_output_test(&app, &token, &show_a).await;
    let a_initial = output_snapshot(&app, &token, session.desk.id).await;

    let mut engine = (*state.output.snapshot()).clone();
    engine.revision = 9_001;
    state.output.replace_snapshot(engine).unwrap();
    assert!(state.active_show.update_current(|show| show.revision += 17));
    let a_changed = post_output(
        &app,
        &token,
        session.desk.id,
        output_request("show-a-output", &a_initial, Some(0.35), None),
    )
    .await;
    assert_eq!(a_changed.status(), StatusCode::OK);
    assert_eq!(json(a_changed).await["projection"]["revision"], 1);

    open_show_for_output_test(&app, &token, &show_b).await;
    let b_initial = output_snapshot(&app, &token, session.desk.id).await;
    assert_eq!(b_initial["projection"]["revision"], 0);
    assert_eq!(b_initial["projection"]["grand_master"], 1.0);
    let old_scope = post_output(
        &app,
        &token,
        session.desk.id,
        output_request("stale-show-a", &a_initial, Some(0.2), None),
    )
    .await;
    assert_eq!(old_scope.status(), StatusCode::CONFLICT);
    let old_scope = json(old_scope).await;
    assert_eq!(old_scope["current_revision"], 0);

    let b_changed = post_output(
        &app,
        &token,
        session.desk.id,
        output_request("show-b-output", &b_initial, None, Some(true)),
    )
    .await;
    assert_eq!(b_changed.status(), StatusCode::OK);
    open_show_for_output_test(&app, &token, &show_a).await;
    let a_restored = output_snapshot(&app, &token, session.desk.id).await;
    assert_eq!(a_restored["projection"]["scope"]["show_id"], show_a["id"]);
    assert_eq!(a_restored["projection"]["revision"], 1);
    assert_eq!(a_restored["projection"]["grand_master"], 0.35);
    assert_eq!(a_restored["projection"]["blackout"], false);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn output_persistence_failure_is_visible_and_replay_does_not_retry_it() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show = create_show(&app, &token, "Pending output").await;
    open_show_for_output_test(&app, &token, &show).await;
    let initial = output_snapshot(&app, &token, session.desk.id).await;
    state.output.force_runtime_persistence_failure(true);
    let cursor = state.events.latest_sequence();
    let attempts = output_persistence_attempts(&state);
    let request = output_request("pending-output", &initial, Some(0.5), Some(true));

    let changed = post_output(&app, &token, session.desk.id, request.clone()).await;
    assert_eq!(changed.status(), StatusCode::OK);
    let changed = json(changed).await;
    assert_eq!(changed["status"], "changed");
    assert_eq!(changed["projection"]["revision"], 1);
    assert_eq!(changed["durability"], "persistence_pending");
    assert!(
        changed["warning"]
            .as_str()
            .unwrap()
            .contains("persistence is pending")
    );
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);

    let replay = post_output(&app, &token, session.desk.id, request).await;
    assert_eq!(replay.status(), StatusCode::OK);
    let replay = json(replay).await;
    assert_eq!(replay["replayed"], true);
    assert_eq!(replay["durability"], "persistence_pending");
    assert_eq!(replay["warning"], changed["warning"]);
    assert_eq!(output_persistence_attempts(&state), attempts + 1);
    assert_eq!(output_events(&state, cursor).len(), 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn group_master_runtime_restores_and_persists_only_assigned_targets() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let show = create_show(&app, &token, "Group Master runtime").await;
    open_show_for_output_test(&app, &token, &show).await;

    let target = light_playback::PlaybackTarget::Group {
        group_id: "front".into(),
        initial_master: Some(0.25),
    };
    state
        .output
        .replace_snapshot(EngineSnapshot {
            groups: vec![
                light_programmer::GroupDefinition {
                    id: "front".into(),
                    ..Default::default()
                },
                light_programmer::GroupDefinition {
                    id: "unassigned".into(),
                    ..Default::default()
                },
            ]
            .into(),
            playback_pages: vec![light_playback::PlaybackPage {
                number: 1,
                name: "Main".into(),
                assignments: HashMap::from([(
                    1,
                    light_playback::PlaybackDefinition {
                        name: "Front master".into(),
                        buttons: light_playback::PlaybackDefinition::default_buttons(&target),
                        button_count: 3,
                        fader: light_playback::PlaybackDefinition::default_fader(&target),
                        has_fader: true,
                        footprint: light_playback::PlaybackFootprint::Normal,
                        go_activates: true,
                        auto_off: false,
                        xfade_millis: 0,
                        color: "#20c997".into(),
                        flash_release: light_playback::FlashReleaseMode::ReleaseAll,
                        protect_from_swap: false,
                        ignore_preload_fade: false,
                        presentation_icon: None,
                        presentation_image: None,
                        target,
                    },
                )]),
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();

    restore_output_group_masters(
        &state,
        &PersistedOutputRuntime {
            group_masters: HashMap::from([("front".into(), 0.65), ("unassigned".into(), 0.1)]),
            ..Default::default()
        },
    );
    assert_eq!(state.output.group_master("front"), Some(0.65));
    assert_eq!(state.output.group_master("unassigned"), None);

    persist_output_runtime(&state).unwrap();
    let show_id = light_core::ShowId(Uuid::parse_str(show["id"].as_str().unwrap()).unwrap());
    let stored = state
        .installation
        .setting(&output_runtime_setting(show_id))
        .unwrap()
        .unwrap();
    let stored: PersistedOutputRuntime = serde_json::from_str(&stored).unwrap();
    assert_eq!(
        stored.group_masters,
        HashMap::from([("front".into(), 0.65)])
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn legacy_persisted_output_without_revision_activates_at_revision_zero() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = authenticate_token(&state, &token).unwrap();
    let show = create_show(&app, &token, "Legacy output").await;
    let show_id = light_core::ShowId(Uuid::parse_str(show["id"].as_str().unwrap()).unwrap());
    state
        .installation
        .set_setting(
            &output_runtime_setting(show_id),
            r#"{"grand_master":0.65,"blackout":true,"dynamics_paused_at":null,"group_masters":{}}"#,
        )
        .unwrap();

    open_show_for_output_test(&app, &token, &show).await;
    let projection = output_snapshot(&app, &token, session.desk.id).await;
    assert_eq!(projection["projection"]["revision"], 0);
    assert_eq!(projection["projection"]["grand_master"], 0.65);
    assert_eq!(projection["projection"]["blackout"], true);
    let _ = std::fs::remove_dir_all(data_dir);
}

fn output_request(
    request_id: &str,
    snapshot: &serde_json::Value,
    grand_master: Option<f32>,
    blackout: Option<bool>,
) -> serde_json::Value {
    serde_json::json!({
        "request_id":request_id,
        "expected_show_id":snapshot["projection"]["scope"]["show_id"],
        "expected_revision":snapshot["projection"]["revision"],
        "grand_master":grand_master,
        "blackout":blackout,
    })
}

async fn get_output(app: &Router, token: &str, desk_id: Uuid) -> Response {
    app.clone()
        .oneshot(
            Request::get("/api/v2/output-runtime/global-master")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header("x-tosk-desk", desk_id.to_string())
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn output_snapshot(app: &Router, token: &str, desk_id: Uuid) -> serde_json::Value {
    let response = get_output(app, token, desk_id).await;
    assert_eq!(response.status(), StatusCode::OK);
    json(response).await
}

async fn post_output(
    app: &Router,
    token: &str,
    desk_id: Uuid,
    payload: serde_json::Value,
) -> Response {
    app.clone()
        .oneshot(
            Request::post("/api/v2/output-runtime/global-master")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header("x-tosk-desk", desk_id.to_string())
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn login_for_desk(app: &Router, username: &str, desk_id: Uuid) -> String {
    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/sessions")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({"username":username,"desk_id":desk_id}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    json(response).await["token"].as_str().unwrap().to_owned()
}

fn output_events(state: &AppState, cursor: u64) -> Vec<Arc<light_application::EventEnvelope>> {
    let light_application::EventReplay::Events(events) = state.events.replay(
        cursor,
        &light_application::EventFilter::default()
            .with_object(light_application::EventObject::global_output()),
    ) else {
        panic!("output event history should be retained");
    };
    events
}

fn output_persistence_attempts(state: &AppState) -> u64 {
    state.output.runtime_persistence_attempts()
}

async fn put_master(app: &Router, token: &str, payload: serde_json::Value) -> Response {
    app.clone()
        .oneshot(
            Request::post("/api/v2/output-runtime/global-master/actions")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn open_show_for_output_test(app: &Router, token: &str, show: &serde_json::Value) {
    let response = app
        .clone()
        .oneshot(open_show_request(token, show["id"].as_str().unwrap()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[test]
fn private_dynamic_checkpoint_preserves_solo_order_without_exposing_it_publicly() {
    let source: light_playback::ActiveDynamicPlayback = serde_json::from_value(serde_json::json!({
        "playback_address":{"page":2,"position":417},
        "enabled":true,"paused":false,"activated_at":"2026-10-11T00:00:00Z",
        "activation":{"ordinal":73,"at":"2026-10-11T00:00:00Z",
            "surface":"virtual","exclusion_scope":"show"}
    }))
    .unwrap();
    assert!(source.activation.is_some());
    assert!(
        serde_json::to_value(&source)
            .unwrap()
            .get("activation")
            .is_none()
    );
    let runtime = PersistedOutputRuntime {
        dynamic_playbacks: vec![source.clone()],
        ..Default::default()
    };
    let serialized = serde_json::to_string(&runtime).unwrap();
    let restored: PersistedOutputRuntime = serde_json::from_str(&serialized).unwrap();
    assert_eq!(restored.dynamic_playbacks[0].activation, source.activation);
    assert_eq!(
        restored.dynamic_playbacks[0].playback_address,
        source.playback_address
    );
    assert!(restored.dynamic_playbacks[0].enabled);
}
