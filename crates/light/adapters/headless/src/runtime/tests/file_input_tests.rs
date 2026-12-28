#[tokio::test]
async fn file_listing_only_offers_local_directories_to_loopback_clients() {
    let (state, data_dir) = test_state();
    let folder = data_dir.join("shows").join("Local Folder");
    std::fs::create_dir_all(&folder).unwrap();
    let canonical = std::fs::canonicalize(&folder).unwrap();
    let app = router(state);
    let (token, _) = login(&app, "Operator").await;
    for (peer, local) in [
        (Some("127.0.0.1:5000"), true),
        (Some("[::1]:5000"), true),
        (Some("192.0.2.1:5000"), false),
        (None, false),
    ] {
        let mut request = Request::get("/api/v2/files/shows/entries?path=Local%20Folder")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header("x-forwarded-for", "127.0.0.1");
        if let Some(peer) = peer {
            let address = peer.parse::<std::net::SocketAddr>().unwrap();
            request = request.extension(axum::extract::ConnectInfo(address));
        }
        let response = app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let listing = json(response).await;
        assert_eq!(listing["path"], "Local Folder");
        if local {
            assert_eq!(listing["local_directory"], canonical.to_str().unwrap());
        } else {
            assert!(listing.get("local_directory").is_none());
        }
    }
    drop(app);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn file_input_stays_owned_until_session_close() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, session_id) = login(&app, "Operator").await;
    let session = state
        .sessions.sessions().into_iter()
        .find(|session| session.token == token)
        .unwrap();
    state
        .programming
        .set_command_line(session.id, "COPY".into());

    let claimed = app
        .clone()
        .oneshot(
            Request::post("/api/v2/files/input-context/claim")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "request_id":"claim-owner",
                        "instance_id":"acceptance-file-manager",
                        "action":"copy",
                        "origin":"pending"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(claimed.status(), StatusCode::OK);

    assert!(
        state
            .sessions
            .file_input_context(session.desk.id)
            .is_some()
    );

    let competing = app
        .clone()
        .oneshot(
            Request::post("/api/v2/files/input-context/claim")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "request_id":"claim-competitor",
                        "instance_id":"another-pane",
                        "action":"copy",
                        "origin":"toolbar"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(competing.status(), StatusCode::CONFLICT);

    let disconnected = app
        .oneshot(
            Request::delete(format!("/api/v2/sessions/{session_id}"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(disconnected.status(), StatusCode::NO_CONTENT);
    assert_eq!(state.sessions.file_input_context_count(), 0);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn losing_file_input_claim_does_not_consume_the_pending_command() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let session = state
        .sessions.sessions().into_iter()
        .find(|session| session.token == token)
        .unwrap();
    state
        .programming
        .set_command_line(session.id, "COPY".into());

    let winner = app
        .clone()
        .oneshot(
            Request::post("/api/v2/files/input-context/claim")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "request_id":"claim-winner",
                        "instance_id":"winning-toolbar",
                        "action":"copy",
                        "origin":"toolbar"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(winner.status(), StatusCode::OK);

    let loser = app
        .oneshot(
            Request::post("/api/v2/files/input-context/claim")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "request_id":"claim-loser",
                        "instance_id":"losing-pending-pane",
                        "action":"copy",
                        "origin":"pending"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(loser.status(), StatusCode::CONFLICT);
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "COPY"
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

async fn login_to_speed_group_desk(app: &Router, desk_id: Uuid) -> String {
    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/sessions")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({"username":"Operator","desk_id":desk_id}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    json(response).await["token"].as_str().unwrap().to_owned()
}

async fn post_sound_observation(
    app: &Router,
    token: &str,
    observation: &serde_json::Value,
) -> Response {
    app.clone()
        .oneshot(
            Request::post("/api/v2/speed-groups/A/observations")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(observation.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn update_speed_group_source(
    app: &Router,
    token: &str,
    group: &str,
    request_id: &str,
    source: serde_json::Value,
) -> Response {
    app.clone()
        .oneshot(
            Request::post(format!(
                "/api/v2/speed-groups/{group}/settings/update"
            ))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({
                    "request_id": request_id,
                    "source": source,
                    "configuration": SoundToLightConfig::default(),
                })
                .to_string(),
            ))
            .unwrap(),
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn speed_group_sources_follow_directed_chains_and_reject_cycles() {
    let (state, data_dir) = test_state();
    let app = router(state);
    let (token, _) = login(&app, "Operator").await;

    let linked = update_speed_group_source(
        &app,
        &token,
        "A",
        "link-a-to-b",
        serde_json::json!({"type":"speed_group","group":"B"}),
    )
    .await;
    assert_eq!(linked.status(), StatusCode::OK);
    let linked = json(linked).await;
    assert_eq!(linked["source"], serde_json::json!({"type":"speed_group","group":"B"}));
    assert_eq!(linked["snapshot"]["effective_bpm"], 90.0);
    assert_eq!(linked["replayed"], false);

    let replayed = update_speed_group_source(
        &app,
        &token,
        "A",
        "link-a-to-b",
        serde_json::json!({"type":"speed_group","group":"B"}),
    )
    .await;
    assert_eq!(replayed.status(), StatusCode::OK);
    assert_eq!(json(replayed).await["replayed"], true);

    assert_eq!(
        update_speed_group_source(
            &app,
            &token,
            "B",
            "link-b-to-c",
            serde_json::json!({"type":"speed_group","group":"C"}),
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(
        update_speed_group_source(
            &app,
            &token,
            "C",
            "link-c-to-a",
            serde_json::json!({"type":"speed_group","group":"A"}),
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );

    let conflicting_replay = update_speed_group_source(
        &app,
        &token,
        "A",
        "link-a-to-b",
        serde_json::json!({"type":"manual"}),
    )
    .await;
    assert_eq!(conflicting_replay.status(), StatusCode::CONFLICT);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn sound_to_light_is_authoritative_per_speed_group_on_the_one_desk() {
    let (state, data_dir) = test_state();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let primary_desk = state
        .sessions.sessions().into_iter()
        .find(|session| session.token == token)
        .unwrap()
        .desk
        .id;

    let enabled = SoundToLightConfig {
        enabled: true,
        smoothing: 0.0,
        ..SoundToLightConfig::default()
    };
    let updated = app
        .clone()
        .oneshot(
            Request::post("/api/v2/speed-groups/A/settings/update")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "request_id":"sound-settings-1",
                        "source":{"type":"sound_to_light"},
                        "configuration":enabled
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(updated.status(), StatusCode::OK);

    let observation = serde_json::json!({
        "captured_at_millis": 1,
        "source_available": true,
        "usable_signal": true,
        "level": 0.8,
        "selected_band_level": 0.7,
        "detected_bpm": 120.0,
        "confidence": 0.95
    });
    let observed = post_sound_observation(&app, &token, &observation).await;
    assert_eq!(observed.status(), StatusCode::OK);
    let observed = json(observed).await;
    assert_eq!(observed["snapshot"]["source"], "sound");
    assert_eq!(observed["snapshot"]["effective_bpm"], 120.0);

    // Two browser sessions attached to one desk are alternate surfaces of that same desk and
    // may therefore feed the same analyzer lease.
    let same_desk_token = login_to_speed_group_desk(&app, primary_desk).await;
    let same_desk_observation =
        post_sound_observation(&app, &same_desk_token, &observation).await;
    assert_eq!(same_desk_observation.status(), StatusCode::OK);

    // A session logging in on a legacy desk record operates the same desk, so its observation is
    // the same authority's rather than a contending one's.
    let other_desk = state.installation.desk().unwrap();
    let other_token = login_to_speed_group_desk(&app, other_desk.id).await;
    let same_authority = post_sound_observation(&app, &other_token, &observation).await;
    assert_eq!(same_authority.status(), StatusCode::OK);

    // A direct/manual value from any attached surface takes ownership and remains the stable
    // fallback instead of silently retaining Sound mode.
    let direct_response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/speed-groups/A/actions")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"action":"set_bpm","bpm":111}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(direct_response.status(), StatusCode::OK);
    let current = app
        .oneshot(
            Request::get("/api/v2/speed-groups/A")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let current = json(current).await;
    assert_eq!(current["snapshot"]["source"], "manual");
    assert_eq!(current["snapshot"]["effective_bpm"], 111.0);
    assert_eq!(current["configuration"]["enabled"], false);
    assert!(state.output.sound_capture_active(0) == false);

    let persisted: DeskConfiguration = serde_json::from_str(
        &state
            .installation.setting("server_configuration")
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(persisted.speed_groups_bpm[0], 111.0);
    assert!(!persisted.speed_group_sound_to_light[0].enabled);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_speed_group_feedback_uses_effective_sound_rate_and_pause_state() {
    let mut controller = SpeedGroupController::new(
        96.0,
        SoundToLightConfig {
            enabled: true,
            smoothing: 0.0,
            multiplier: 2.0,
            ..SoundToLightConfig::default()
        },
    )
    .unwrap();
    controller.observe_sound(SoundObservation::tempo(1_000, 120.0, 0.95));

    let running = speed_group_osc_feedback(controller.snapshot(1_000));
    assert_eq!(running[0], OscArgument::Int(240));
    assert_eq!(running[4], OscArgument::String("on".into()));

    controller.set_paused(true);
    let paused = speed_group_osc_feedback(controller.snapshot(1_001));
    assert_eq!(paused[0], OscArgument::Int(240));
    assert_eq!(paused[4], OscArgument::String("off".into()));
}

#[test]
fn osc_speed_group_button_performs_the_authoritative_learn_action() {
    let (state, data_dir) = test_state();
    let enabled = SoundToLightConfig {
        enabled: true,
        ..SoundToLightConfig::default()
    };
    state
        .output
        .set_speed_group_sound_config(0, enabled.clone())
        .unwrap();
    state.installation.update_configuration(|configuration| {
        configuration.speed_group_sound_to_light[0] = enabled;
    });
    state.output.set_sound_capture_active(0, true);

    handle_timing_osc(
        &state,
        "/light/main/speed-group/1/button",
        &[OscArgument::Bool(true)],
        None,
    );

    assert!(!state.output.speed_group_sound_config(0).enabled);
    assert!(!state.installation.configuration().speed_group_sound_to_light[0].enabled);
    assert!(state.output.sound_capture_active(0) == false);
    let event = state.events.audit_events().last().cloned().unwrap();
    assert_eq!(event.kind, "speed_group_action");
    assert_eq!(event.payload["source"], "osc");
    assert_eq!(event.payload["action"], "learn");
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_release_fade_updates_and_persists_the_desk_timing() {
    let (state, data_dir) = test_state();

    handle_timing_osc(
        &state,
        "/light/main/programmer/release-fade",
        &[OscArgument::Float(0.25)],
        None,
    );

    assert_eq!(state.installation.configuration().release_fade_millis, 15_000);
    let persisted = state
        .installation
        .setting("server_configuration")
        .unwrap()
        .unwrap();
    let persisted: serde_json::Value = serde_json::from_str(&persisted).unwrap();
    assert_eq!(persisted["release_fade_millis"], 15_000);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn external_fades_publish_only_changed_finite_levels_and_recover_after_bad_input() {
    let (state, data_dir) = test_state();
    let changes = || state.events.audit_events().iter()
        .filter(|e| e.kind == "server_configuration_changed").count();
    let initial = changes();
    for key in ["prog-fade","cue-fade","release-fade"] {
        for value in [0.5, 0.25, 0.25, f32::NAN, f32::INFINITY] {
            osc_feedback::apply_fade(&state,key,value);
        }
    }
    assert_eq!(changes(), initial + 6);
    let config = state.installation.configuration();
    assert_eq!(config.programmer_fade_millis,5_000);
    assert_eq!(config.sequence_master_fade_millis,15_000);
    assert_eq!(config.release_fade_millis,15_000);
    osc_feedback::apply_fade(&state,"cue-fade",0.125);
    assert_eq!(state.installation.configuration().sequence_master_fade_millis,7_500);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn surface_rate_detaches_only_the_addressed_speed_group() {
    let (state, data_dir) = test_state();
    state.installation.update_configuration(|configuration| {
        configuration.speed_group_sources[0] = SpeedGroupSource::SpeedGroup { group: 2 };
        configuration.speed_group_sources[2] = SpeedGroupSource::SpeedGroup { group: 1 };
    });
    handle_timing_osc(&state,"/light/main/speed-group/1/encoder",&[OscArgument::Float(142.5)],None);
    let sources = state.installation.configuration().speed_group_sources;
    assert_eq!(sources[0], SpeedGroupSource::Manual);
    assert_eq!(sources[2], SpeedGroupSource::SpeedGroup { group: 1 });
    let groups = refresh_speed_group_engine(&state);
    assert_eq!(groups[0].effective_bpm,142.5);
    assert_eq!(groups[2].effective_bpm,142.5);
    let _ = std::fs::remove_dir_all(data_dir);
}
