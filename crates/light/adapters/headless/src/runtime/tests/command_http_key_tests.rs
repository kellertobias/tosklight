async fn login_to_existing_desk(scenario: &CommandHttpScenario) -> String {
    let response = scenario
        .app
        .clone()
        .oneshot(
            Request::post("/api/v2/sessions")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "username": "Operator",
                        "desk_id": scenario.session.desk.id,
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    json(response).await["token"].as_str().unwrap().to_owned()
}

async fn verify_key_replay_scope(scenario: &CommandHttpScenario) {
    let pressed = scenario.press_key(&scenario.token, "7", "digit-7").await;
    assert_eq!(pressed.status(), StatusCode::OK);
    let pressed = json(pressed).await;
    assert_eq!(pressed["outcome"], "accepted");
    assert_eq!(pressed["action"], "edited");
    assert_eq!(pressed["command_line"]["text"], "F7");
    assert_eq!(pressed["command_line"]["revision"], 1);

    let replayed = scenario.press_key(&scenario.token, "7", "digit-7").await;
    assert_eq!(json(replayed).await["command_line"]["revision"], 1);
    let second_token = login_to_existing_desk(scenario).await;
    let second_session = scenario.press_key(&second_token, "7", "digit-7").await;
    let second_session = json(second_session).await;
    assert_eq!(second_session["command_line"]["text"], "F77");
    assert_eq!(second_session["command_line"]["revision"], 2);
}

async fn verify_command_payload_limit(scenario: &CommandHttpScenario) {
    let response = scenario
        .execute("oversized", Some(&"X".repeat(40 * 1024)))
        .await;
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
}

async fn verify_atomic_put_boundary(scenario: &CommandHttpScenario) {
    let first = scenario.put("FIXTURE 1", 2);
    let second = scenario.put("FIXTURE 2", 2);
    let (first, second) = tokio::join!(first, second);
    let statuses = [first.status(), second.status()];
    assert_eq!(
        statuses
            .iter()
            .filter(|status| **status == StatusCode::OK)
            .count(),
        1
    );
    assert_eq!(
        statuses
            .iter()
            .filter(|status| **status == StatusCode::CONFLICT)
            .count(),
        1
    );
    assert_eq!(
        scenario
            .state
            .programming
            .command_line_state(scenario.session.id)
            .unwrap()
            .revision,
        3
    );
}

#[tokio::test]
async fn command_line_v2_keys_are_replay_safe_and_put_writers_use_one_atomic_boundary() {
    let scenario = CommandHttpScenario::new().await;
    verify_key_replay_scope(&scenario).await;
    verify_command_payload_limit(&scenario).await;
    verify_atomic_put_boundary(&scenario).await;
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn command_line_v2_accepts_transport_neutral_shift_and_double_gestures() {
    let scenario = CommandHttpScenario::new().await;
    let shifted = scenario
        .gesture_key("CUE", "regular", true, "shift-cue")
        .await;
    assert_eq!(shifted.status(), StatusCode::OK);
    assert_eq!(json(shifted).await["command_line"]["text"], "TIMECODE");

    let reset = scenario.put("FIXTURE", 1).await;
    assert_eq!(reset.status(), StatusCode::OK);
    let double = scenario
        .gesture_key("PBK", "double", false, "double-pbk")
        .await;
    assert_eq!(double.status(), StatusCode::OK);
    assert_eq!(json(double).await["command_line"]["text"], "PBK");
    let repeated = scenario.gesture_key("PBK", "double", false, "repeat-double-pbk").await;
    assert_eq!(repeated.status(), StatusCode::OK);
    assert_eq!(json(repeated).await["command_line"]["text"], "PBK");
    for (key, expected) in [("4", "PBK 4"), (".", "PBK 4."), ("6", "PBK 4.6")] {
        let response = scenario.press_key(&scenario.token, key, &format!("page-address-{key}")).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(json(response).await["command_line"]["text"], expected);
    }

    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn desk_key_actions_replay_once_without_inserting_empty_tokens() {
    let scenario = CommandHttpScenario::new().await;
    let before = scenario.state.programming.command_line_state(scenario.session.id).unwrap();
    for (key, kind, shifted, action) in [
        ("PRE", "hold", false, "preload-inspect"),
        ("GRP", "hold", false, "desk-groups"),
        ("GRP", "hold", true, "desk-fixtures"),
        ("REC", "hold", false, "record-settings"),
        ("REC", "double", false, "record-choice"),
        ("ENC", "regular", false, "prog-playback"),
        ("PGUP", "regular", false, "page-up"),
        ("PGDN", "regular", false, "page-down"),
    ] {
        for _ in 0..2 {
            let response = scenario.gesture_key(key, kind, shifted, action).await;
            assert_eq!(response.status(), StatusCode::OK, "{key}");
        }
        let count = scenario.state.events.audit_events().iter()
            .filter(|event| event.kind == "desk_action" && event.payload["action"] == action)
            .count();
        assert_eq!(count, 1, "{action}");
    }
    let initial = scenario.state.installation.configuration().programmer_fade_millis;
    for (id, expected) in [("disable", 0), ("disable", 0), ("restore", initial)] {
        let response = scenario.press_key(&scenario.token, "FADE", id).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(scenario.state.installation.configuration().programmer_fade_millis, expected);
    }
    assert_eq!(scenario.state.programming.command_line_state(scenario.session.id).unwrap(), before);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn typed_set_dispatches_context_once_and_leaves_shift_set_as_assign() {
    let scenario = CommandHttpScenario::new().await;
    let _screen = scenario.state.sessions.register_operator_socket(scenario.session.id);
    for _ in 0..2 {
        let response = scenario.press_key(&scenario.token, "SET", "contextual-set").await;
        assert_eq!(response.status(), StatusCode::OK);
    }
    assert!(scenario.state.programming.command_line_state(scenario.session.id).unwrap().pristine);
    let response = scenario.gesture_key("SET", "regular", true, "assign-set").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await["command_line"]["text"], "ASSIGN");
    for _ in 0..2 {
        let response = scenario.press_key(&scenario.token, "ESC", "contextual-escape").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(json(response).await["command_line"]["text"], "ASSIGN");
    }
    let events = scenario.state.events.audit_events();
    for action in ["set", "escape"] {
        assert_eq!(events.iter().filter(|e| e.kind == "desk_action" && e.payload["action"] == action).count(), 1);
    }
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}
