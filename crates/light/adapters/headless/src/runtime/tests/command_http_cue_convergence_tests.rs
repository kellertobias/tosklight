#[tokio::test]
async fn command_keyboard_and_websocket_cue_recording_share_the_typed_action() {
    let scenario = CommandHttpScenario::new().await;
    let _show_id = scenario
        .create_and_open_show("Cue command convergence")
        .await;
    set_cue_record_value(&scenario);
    let initial_revision = active_show_revision(&scenario);
    let compatibility_baseline = scenario.cue_list_compatibility_payloads().len();

    let command = scenario
        .execute(
            "cue-command-record",
            Some("RECORD CUELIST 31 CUE 2.5 TIME 2 DELAY 1"),
        )
        .await;
    assert_eq!(command.status(), StatusCode::OK);
    let report = json(command).await;
    assert_eq!(report["outcome"], "accepted", "{report}");
    let (_, _, recorded) = stored_cue_list(&scenario, 31);
    let recorded_cue = recorded
        .cues
        .iter()
        .find(|item| item.number == cue("2.5"))
        .unwrap();
    assert_eq!(recorded_cue.fade_millis, 2_000);
    assert_eq!(
        recorded_cue.trigger,
        light_playback::CueTrigger::Wait {
            delay_millis: 1_000
        }
    );
    assert!(
        scenario
            .state
            .output.playback_runtime()
            .iter()
            .all(|runtime| runtime.cue_list_id != recorded.id),
        "command grammar uses Hold activation policy"
    );

    for (index, key) in ["REC", "CUE", "CUE", "3", "2", "CUE", "1", "ENT"]
        .into_iter()
        .enumerate()
    {
        let response = scenario
            .press_key(&scenario.token, key, &format!("cue-key-{index}"))
            .await;
        assert_eq!(response.status(), StatusCode::OK, "key {key} failed");
    }
    assert!(
        stored_cue_list(&scenario, 32)
            .2
            .cues
            .iter()
            .any(|item| item.number == cue("1"))
    );

    let source: SocketAddr = "127.0.0.1:9026".parse().unwrap();
    let path = "desk".to_owned();
    scenario.state.integrations.register_osc_subscriber(
        "cue-record-keys".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: path.clone(),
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
    for action in [
        "record", "cue", "cue", "digit-3", "digit-4", "cue", "digit-1", "enter",
    ] {
        let address = format!("/light/{path}/programmer/{action}");
        handle_programmer_osc(
            &scenario.state,
            &address,
            &[OscArgument::Bool(true)],
            Some("127.0.0.1:9026"),
        );
        // Record resolves on release: a bare press only starts the gesture.
        if action == "record" {
            handle_programmer_osc(
                &scenario.state,
                &address,
                &[OscArgument::Bool(false)],
                Some("127.0.0.1:9026"),
            );
        }
    }
    assert!(
        stored_cue_list(&scenario, 34)
            .2
            .cues
            .iter()
            .any(|item| item.number == cue("1"))
    );

    let ws_command = || {
        live_action_frame(
            &scenario.session,
            "cue-ws-record",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: "RECORD CUELIST 33 CUE 1".into(),
                },
            ),
        )
    };
    let ws = dispatch_live_action(&scenario.state, &scenario.session, ws_command());
    assert!(ws.ok, "{:?}", ws.error);
    assert!(
        stored_cue_list(&scenario, 33)
            .2
            .cues
            .iter()
            .any(|item| item.number == cue("1"))
    );
    let sequence = scenario.state.events.latest_sequence();
    let history = scenario.history_len();
    let compatibility_before_replay = scenario.cue_list_compatibility_payloads().len();
    let replay = dispatch_live_action(&scenario.state, &scenario.session, ws_command());
    assert!(replay.ok, "{:?}", replay.error);
    assert_eq!(
        scenario.state.events.latest_sequence(),
        sequence
    );
    assert_eq!(scenario.history_len(), history);
    assert_eq!(
        scenario.cue_list_compatibility_payloads().len(),
        compatibility_before_replay
    );
    assert_eq!(compatibility_before_replay, compatibility_baseline + 4);
    assert_eq!(active_show_revision(&scenario), initial_revision + 4);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn real_osc_record_touch_creates_exact_page_target_and_suppresses_control() {
    let scenario = CommandHttpScenario::new().await;
    scenario.state.installation.update_configuration(|configuration| {
        configuration.start_after_first_recording = true;
    });
    let _show_id = scenario.create_and_open_show("OSC Cue record").await;
    set_cue_record_value(&scenario);
    let source: SocketAddr = "127.0.0.1:9027".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "cue-record-touch".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "desk".to_owned(),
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
    assert_osc_surface_records(
        &scenario,
        7,
        "button/1",
        OscArgument::Bool(true),
        Some(OscArgument::Bool(false)),
    );
    assert_osc_surface_records(
        &scenario,
        8,
        "label",
        OscArgument::Bool(true),
        Some(OscArgument::Bool(false)),
    );
    assert_osc_surface_records(
        &scenario,
        9,
        "button/1",
        OscArgument::Bool(true),
        Some(OscArgument::Bool(false)),
    );
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "RECORD".into());
    let fader_address = "/light/desk/playback/4/9/fader";
    handle_playback_osc(
        &scenario.state,
        fader_address,
        &[OscArgument::Float(0.42), OscArgument::Int(101)],
        Some("127.0.0.1:9027"),
    );
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        "RECORD"
    );

    assert_osc_surface_records(
        &scenario,
        10,
        "button/1",
        OscArgument::Bool(true),
        Some(OscArgument::Bool(false)),
    );
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "RECORD".into());
    let flash_address = "/light/desk/playback/4/10/button/3";
    handle_playback_osc(
        &scenario.state,
        flash_address,
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9027"),
    );
    assert!(runtime_for_page_slot(&scenario, 10).flash);
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        "RECORD"
    );
    handle_playback_osc(
        &scenario.state,
        flash_address,
        &[OscArgument::Bool(false), OscArgument::Int(101)],
        Some("127.0.0.1:9027"),
    );
    assert!(!runtime_for_page_slot(&scenario, 10).flash);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn real_osc_assign_touch_selects_current_or_explicit_page_target_and_suppresses_control() {
    let scenario = CommandHttpScenario::new().await;
    let _show_id = scenario.create_and_open_show("OSC SET Playback target").await;
    set_cue_record_value(&scenario);
    let record = scenario.execute("set-target-record", Some("RECORD CUELIST 41 CUE 1")).await;
    assert_eq!(record.status(), StatusCode::OK);
    let report = json(record).await;
    assert_eq!(report["outcome"], "accepted", "{report}");
    let mapped = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "set-target-map",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: "ASSIGN CUELIST 41 AT PBK 4 . 7".into(),
                },
            ),
        ),
    );
    assert!(mapped.ok, "{:?}", mapped.error);
    scenario
        .state
        .installation
        .set_playback_surface_page(scenario.session.desk.id,"main",4)
        .unwrap();
    let source: SocketAddr = "127.0.0.1:9028".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "set-playback-touch".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "desk".to_owned(),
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

    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "ASSIGN CUELIST 41".into());
    let current_address = format!(
        "/light/{}/playback/4/7/button/1",
        "desk"
    );
    assert!(handle_playback_osc(
        &scenario.state,
        &current_address,
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9028"),
    ));
    let current = scenario
        .state
        .events
        .audit_events()
        .into_iter()
        .rev()
        .find(|event| event.kind == "playback_target_selected")
        .unwrap_or_else(|| {
            panic!(
                "missing SET target event; audit kinds: {:?}",
                scenario
                    .state
                    .events
                    .audit_events()
                    .iter()
                    .map(|event| (&event.kind, &event.payload))
                    .collect::<Vec<_>>()
            )
        });
    assert_eq!(
        current.payload["target"],
        serde_json::json!({"kind":"playback","page":4,"position":7})
    );
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        ""
    );
    assert!(!has_runtime_for_playback(&scenario, 41));
    let after_current_press = scenario.state.events.latest_sequence();
    handle_playback_osc(
        &scenario.state,
        &current_address,
        &[OscArgument::Bool(false), OscArgument::Int(101)],
        Some("127.0.0.1:9028"),
    );
    assert_eq!(scenario.state.events.latest_sequence(), after_current_press);

    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "ASSIGN CUELIST 41 AT".into());
    let explicit_address = "/light/desk/playback/4/7/fader";
    handle_playback_osc(
        &scenario.state,
        explicit_address,
        &[OscArgument::Float(0.25), OscArgument::Int(101)],
        Some("127.0.0.1:9028"),
    );
    let explicit = scenario
        .state
        .events
        .audit_events()
        .into_iter()
        .rev()
        .find(|event| event.kind == "playback_target_selected")
        .unwrap();
    assert_eq!(
        explicit.payload["target"],
        serde_json::json!({"kind":"playback","page":4,"position":7})
    );
    assert!(!has_runtime_for_playback(&scenario, 41));
    let after_explicit_sample = scenario.state.events.latest_sequence();
    handle_playback_osc(
        &scenario.state,
        explicit_address,
        &[OscArgument::Float(0.75), OscArgument::Int(101)],
        Some("127.0.0.1:9028"),
    );
    assert_eq!(scenario.state.events.latest_sequence(), after_explicit_sample);
    assert!(!has_runtime_for_playback(&scenario, 41));

    assert_eq!(
        scenario
            .execute("set-group-source", Some("RECORD GROUP 4"))
            .await
            .status(),
        StatusCode::OK
    );
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "ASSIGN GROUP 4".into());
    handle_playback_osc(
        &scenario.state,
        "/light/desk/playback/4/7/label",
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9028"),
    );
    let snapshot = scenario.state.output.snapshot();
    let group_master=&snapshot.playback_pages.iter().find(|page|page.number==4).unwrap().assignments[&7];
    assert!(matches!(&group_master.target,light_playback::PlaybackTarget::Group {group_id,..} if group_id.as_str()=="4"));

    assert_eq!(
        scenario
            .execute("set-cuelist-source", Some("RECORD CUELIST 42 CUE 1"))
            .await
            .status(),
        StatusCode::OK
    );
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "ASSIGN CUELIST 42 AT".into());
    handle_playback_osc(
        &scenario.state,
        "/light/desk/playback/4/8/label",
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9028"),
    );
    let snapshot = scenario.state.output.snapshot();
    let assigned_playback=&snapshot.playback_pages.iter().find(|page|page.number==4).unwrap().assignments[&8];
    assert!(matches!(assigned_playback.target,light_playback::PlaybackTarget::CueList {..}));

    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn real_osc_off_touch_uses_internal_off_for_current_and_explicit_page_targets() {
    let scenario = CommandHttpScenario::new().await;
    let show_id = scenario.create_and_open_show("OSC OFF Playback target").await;
    set_cue_record_value(&scenario);
    for (playback, page) in [(41, 4), (42, 5)] {
        assert_eq!(
            scenario
                .execute(
                    &format!("off-target-record-{playback}"),
                    Some(&format!("RECORD CUELIST {playback} CUE 1")),
                )
                .await
                .status(),
            StatusCode::OK
        );
        let mapped = dispatch_live_action(
            &scenario.state,
            &scenario.session,
            live_action_frame(
                &scenario.session,
                &format!("off-target-map-{playback}"),
                light_wire::v2::live_action::LiveAction::CommandLineExecute(
                    light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                        value: format!("ASSIGN CUELIST {playback} AT PBK {page} . 7"),
                    },
                ),
            ),
        );
        assert!(mapped.ok, "{:?}", mapped.error);
    }
    let snapshot = scenario.state.output.snapshot();
    let first_playback = cue_programming_test_address(4,7);
    assert!(snapshot.playback_pages.iter().find(|page|page.number==4).unwrap().assignments.contains_key(&7));
    let second_playback = cue_programming_test_address(5,7);
    assert!(snapshot.playback_pages.iter().find(|page|page.number==5).unwrap().assignments.contains_key(&7));
    assert_ne!(first_playback, second_playback);
    scenario
        .state
        .installation
        .set_playback_surface_page(scenario.session.desk.id,"main",4)
        .unwrap();
    let source: SocketAddr = "127.0.0.1:9030".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "off-playback-touch".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "desk".to_owned(),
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
    for playback in [first_playback, second_playback] {
        assert_eq!(
            scenario
                .playback_action_for(
                    &scenario.token,
                    scenario.session.desk.id,
                    serde_json::json!({

                        "address":{"kind":"playback","page":playback.page(),"position":playback.position()},
                        "action":{"type":"go","pressed":true},
                        "control_source":{"surface_id":"main","control_id":1},
                    }),
                )
                .await
                .status(),
            StatusCode::OK
        );
    }
    assert!(playback_is_enabled(&scenario, first_playback));
    assert!(playback_is_enabled(&scenario, second_playback));

    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "OFF".into());
    let current_address = format!(
        "/light/{}/playback/4/7/button/1",
        "desk"
    );
    assert!(handle_playback_osc(
        &scenario.state,
        &current_address,
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9030"),
    ));
    assert!(!playback_is_enabled(&scenario, first_playback));
    assert!(playback_is_enabled(&scenario, second_playback));
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        ""
    );
    let current = scenario
        .state
        .events
        .audit_events()
        .into_iter()
        .rev()
        .find(|event| event.kind == "playback_off_targeted")
        .unwrap();
    assert_eq!(
        current.payload["target"],
        serde_json::json!({"kind":"playback","page":4,"position":7})
    );

    assert_eq!(
        scenario
            .playback_action_for(
                &scenario.token,
                scenario.session.desk.id,
                serde_json::json!({

                    "address":{"kind":"playback","page":first_playback.page(),"position":first_playback.position()},
                    "action":{"type":"go","pressed":true},
                    "control_source":{"surface_id":"main","control_id":1},
                }),
            )
            .await
            .status(),
        StatusCode::OK
    );
    assert!(playback_is_enabled(&scenario, first_playback));
    scenario
        .state
        .installation
        .set_playback_surface_page(scenario.session.desk.id,"main",5)
        .unwrap();
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "OFF".into());
    assert!(handle_playback_osc(
        &scenario.state,
        "/light/desk/playback/4/7/fader",
        &[OscArgument::Float(0.25), OscArgument::Int(101)],
        Some("127.0.0.1:9030"),
    ));
    assert!(!playback_is_enabled(&scenario, first_playback));
    assert!(playback_is_enabled(&scenario, second_playback));
    let explicit = scenario
        .state
        .events
        .audit_events()
        .into_iter()
        .rev()
        .find(|event| event.kind == "playback_off_targeted")
        .unwrap();
    assert_eq!(
        explicit.payload["target"],
        serde_json::json!({"kind":"playback","page":4,"position":7})
    );
    let after_off = scenario.state.events.latest_sequence();
    handle_playback_osc(
        &scenario.state,
        "/light/desk/playback/4/7/fader",
        &[OscArgument::Float(0.75), OscArgument::Int(101)],
        Some("127.0.0.1:9030"),
    );
    assert_eq!(scenario.state.events.latest_sequence(), after_off);

    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "OFF".into());
    assert!(handle_playback_osc(
        &scenario.state,
        &format!(
            "/light/{}/playback/5/7/label",
            "desk"
        ),
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9030"),
    ));
    assert!(!playback_is_enabled(&scenario, second_playback));

    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "OFF".into());
    assert!(handle_playback_osc(
        &scenario.state,
        &format!(
            "/light/{}/playback/5/7/label",
            "desk"
        ),
        &[OscArgument::Bool(true), OscArgument::Int(101)],
        Some("127.0.0.1:9030"),
    ));
    assert!(!playback_is_enabled(&scenario, second_playback));
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        ""
    );
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

async fn playback_mutation_scenario() -> CommandHttpScenario {
    let scenario = CommandHttpScenario::new().await;
    let _show_id = scenario
        .create_and_open_show("OSC Playback button edits")
        .await;
    set_cue_record_value(&scenario);
    assert_eq!(
        scenario
            .execute("playback-target-record", Some("RECORD CUELIST 42 CUE 1"))
            .await
            .status(),
        StatusCode::OK
    );
    let mapped = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "playback-target-map",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: "ASSIGN CUELIST 42 AT PBK 4 . 8".into(),
                },
            ),
        ),
    );
    assert!(mapped.ok, "{:?}", mapped.error);
    let source: SocketAddr = "127.0.0.1:9029".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "playback-touch".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "desk".to_owned(),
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
    scenario
}

#[tokio::test]
async fn playback_mutation_keeps_faders_live() {
    let scenario = playback_mutation_scenario().await;
    for (index, operation) in ["COPY", "MOVE", "DELETE"].into_iter().enumerate() {
        scenario
            .state
            .programming
            .set_command_line(scenario.session.id, operation.into());
        let value = 0.2 + index as f32 * 0.2;
        handle_playback_osc(
            &scenario.state,
            "/light/desk/playback/4/8/fader",
            &[OscArgument::Float(value), OscArgument::Int(101)],
            Some("127.0.0.1:9029"),
        );
        assert_eq!(runtime_for_page_slot(&scenario, 8).master, value);
        assert_eq!(
            scenario
                .state
                .programming
                .get(scenario.session.id)
                .unwrap()
                .command_line,
            operation
        );
    }
    assert!(!scenario
        .state
        .events
        .audit_events()
        .iter()
        .any(|event| event.kind == "playback_target_selected"));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn playback_mutation_uses_every_osc_button_and_shares_sources_with_desktop() {
    use light_wire::v2::live_action::{
        CommandLineExecuteLiveActionRequest, CommandLineReplaceLiveActionRequest, LiveAction,
    };
    let scenario = playback_mutation_scenario().await;
    let line = || {
        scenario.state.programming.get(scenario.session.id).unwrap().command_line
    };
    let assigned = |page, slot| {
        scenario.state.output.snapshot().playback_pages.iter()
            .find(|item| item.number == page)
            .and_then(|item| item.assignments.get(&slot).cloned())
    };
    let original = assigned(4, 8).unwrap();
    let press = |page: u8, slot: u16, button: u8| {
        let address = format!("/light/desk/playback/{page}/{slot}/button/{button}");
        for pressed in [true, false] {
            assert!(handle_playback_osc(
                &scenario.state, &address,
                &[
                    OscArgument::Bool(pressed),
                    OscArgument::Int(i32::from(button)),
                    OscArgument::Int(1),
                ],
                Some("127.0.0.1:9029"),
            ), "{address} pressed={pressed}");
        }
    };
    let arm = |key: &str| {
        for pressed in [true, false] {
            handle_programmer_osc(
                &scenario.state, &format!("/light/desk/programmer/{key}"),
                &[OscArgument::Bool(pressed)], Some("127.0.0.1:9029"),
            );
        }
        assert_eq!(line(), key.to_ascii_uppercase());
    };
    arm("copy");
    press(4, 8, 2);
    assert_eq!(line(), "COPY PBK 4 . 8 AT");
    press(4, 9, 3);
    assert_eq!(line(), "");
    assert_eq!(assigned(4, 8), Some(original.clone()));
    assert_eq!(assigned(4, 9), Some(original.clone()));
    arm("move");
    press(4, 10, 4);
    assert_eq!(line(), "MOVE", "empty sources cannot start a transfer");
    press(4, 9, 4);
    assert_eq!(line(), "MOVE PBK 4 . 9 AT");
    press(5, 70, 5);
    assert_eq!(line(), "");
    assert_eq!(assigned(4, 9), None);
    assert_eq!(assigned(5, 70), Some(original.clone()));
    arm("delete");
    press(4, 9, 6);
    assert_eq!(line(), "DELETE", "empty sources cannot disarm Delete");
    press(5, 70, 6);
    assert_eq!(line(), "");
    assert_eq!(assigned(5, 70), None);
    assert_eq!(assigned(4, 8), Some(original));
    assert_eq!(stored_cue_list(&scenario, 42).2.cues.len(), 1);
    // Both directions use the same command line across software and hardware.
    let expected_revision = scenario.state.programming
        .command_line_state(scenario.session.id).unwrap().revision;
    let replaced = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "desktop-source",
            LiveAction::CommandLineReplace(CommandLineReplaceLiveActionRequest {
                text: "COPY PBK 4 . 8 AT".into(),
                expected_revision,
            }),
        ),
    );
    assert!(replaced.ok, "{:?}", replaced.error);
    press(4, 19, 1);
    assert_eq!(assigned(4, 19), assigned(4, 8));
    arm("move");
    press(4, 19, 1);
    let executed = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "desktop-destination",
            LiveAction::CommandLineExecute(CommandLineExecuteLiveActionRequest {
                value: format!("{} PBK 1 . 2", line()),
                pool_tap: None,
            }),
        ),
    );
    assert!(executed.ok, "{:?}", executed.error);
    assert_eq!(line(), "");
    assert_eq!(assigned(4, 19), None);
    assert_eq!(assigned(1, 2), assigned(4, 8));
    let rejected = json(
        scenario.execute("occupied", Some("MOVE PBK 2 AT PBK 4.8")).await,
    ).await;
    assert_eq!(rejected["outcome"], "rejected", "{rejected}");
    assert_eq!(assigned(1, 2), assigned(4, 8));
    scenario.state.installation
        .set_playback_surface_page(scenario.session.desk.id, "main", 4)
        .unwrap();
    let copied = json(
        scenario.execute("changed-page", Some("COPY PBK 8 AT PBK 2")).await,
    ).await;
    assert_eq!(copied["outcome"], "accepted", "{copied}");
    assert_eq!(assigned(4, 2), assigned(4, 8));
    let deleted = json(scenario.execute("undotted", Some("DELETE PBK 2")).await).await;
    assert_eq!(deleted["outcome"], "accepted", "{deleted}");
    assert_eq!(assigned(4, 2), None);
    assert!(assigned(1, 2).is_some());
    assert!(assigned(4, 8).is_some());
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

fn assert_osc_surface_records(
    scenario: &CommandHttpScenario,
    slot: u16,
    control: &str,
    press: OscArgument,
    release: Option<OscArgument>,
) {
    set_cue_record_value(scenario);
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "RECORD".into());
    let address = format!("/light/desk/playback/4/{slot}/{control}");
    let baseline = scenario.state.events.latest_sequence();
    handle_playback_osc(&scenario.state, &address, &[press, OscArgument::Int(i32::from(slot) * 8 + 1)], Some("127.0.0.1:9027"));
    let action_filter = light_application::EventFilter::default()
        .with_capability(light_application::EventCapability::Desk)
        .with_capability(light_application::EventCapability::Playback)
        .with_capability(light_application::EventCapability::Show);
    let light_application::EventReplay::Events(action_events) = scenario
        .state
        .events
        .replay(baseline, &action_filter)
    else {
        panic!("the focused OSC recording action events must remain replayable")
    };
    assert_eq!(action_events.len(), 4);
    let runtime = runtime_for_page_slot(scenario, slot);
    assert_eq!(runtime.current_cue_number, Some(cue("1")));
    assert_eq!(runtime.master, 1.0, "the fader action must be suppressed");
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        ""
    );
    assert_osc_record_event_order(&scenario.state, baseline);
    let after_press = scenario.state.events.latest_sequence();
    if let Some(release) = release {
        handle_playback_osc(
            &scenario.state,
            &address,
            &[release, OscArgument::Int(i32::from(slot) * 8 + 1)],
            Some("127.0.0.1:9027"),
        );
        assert_eq!(
            scenario.state.events.latest_sequence(),
            after_press
        );
    }
}

fn runtime_for_page_slot(scenario:&CommandHttpScenario,position:u16)->light_playback::ActivePlayback {
    scenario.state.output.playback_runtime_status_at(cue_programming_test_address(4,position)).unwrap().playback
}
fn has_runtime_for_playback(scenario:&CommandHttpScenario,number:u16)->bool {
    let (_,_,list)=stored_cue_list(scenario,number);
    scenario.state.output.playback_runtime_status_for_cue_list(list.id).is_some()
}
fn playback_is_enabled(scenario:&CommandHttpScenario,address:light_playback::PlaybackAddress)->bool {
    scenario.state.output.playback_runtime_status_at(address).is_some_and(|runtime|runtime.playback.enabled)
}

fn stored_cue_list(
    scenario: &CommandHttpScenario,
    playback: u16,
) -> (
    Option<light_playback::PlaybackDefinition>,
    light_show::VersionedObject,
    light_playback::CueList,
) {
    let entry = scenario.state.active_show.current().clone().unwrap();
    stored_cuelist_pool(
        &ActiveShowRepository::open(&entry.path).unwrap(),
        &scenario.state.output.snapshot(),
        playback,
    )
    .unwrap()
}

fn assert_osc_record_event_order(state: &AppState, baseline: u64) {
    let filter = light_application::EventFilter::default()
        .with_capability(light_application::EventCapability::Show)
        .with_capability(light_application::EventCapability::Playback)
        .with_capability(light_application::EventCapability::Desk);
    let light_application::EventReplay::Events(events) = state
        .events
        .replay(baseline, &filter)
    else {
        panic!("OSC Cue record events must remain replayable")
    };
    assert_eq!(events.len(), 4);
    crate::runtime::tests::playback_v2_route_tests::cuelist_feedback_route_tests::assert_aggregate_feedback_matches_aliases(&events, 1);
    assert!(matches!(
        events[0].payload,
        light_application::ApplicationEvent::Show(_)
    ));
    assert!(matches!(
        events[1].payload,
        light_application::ApplicationEvent::Playback(_)
    ));
    assert!(matches!(
        events[3].payload,
        light_application::ApplicationEvent::Programming(
            light_application::ProgrammingEvent::InteractionChanged(_)
        )
    ));
}

#[tokio::test]
async fn a_guest_runs_playback_while_the_programming_user_holds_a_record() {
    let scenario = CommandHttpScenario::new().await;
    scenario
        .state
        .installation
        .update_configuration(|configuration| {
            configuration.start_after_first_recording = true;
        });
    let _show_id = scenario.create_and_open_show("Guest playback").await;
    set_cue_record_value(&scenario);

    // The operator's desk-button wing, and a guest phone on the remote-control-only path.
    let desk_source: SocketAddr = "127.0.0.1:9027".parse().unwrap();
    let guest_source: SocketAddr = "127.0.0.1:9037".parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "operator-wing".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "desk".to_owned(),
            target: desk_source,
            command_source: desk_source,
            session_id: scenario.session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    // The guest is its own transport session; it is not a second Programmer, but it is a
    // separate connection with its own input state.
    let guest = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "guest-phone".into(),
        connected: true,
        desk: scenario.session.desk.clone(),
    };
    scenario.state.programming.start(guest.id);
    scenario.state.sessions.insert_session(guest.clone());
    scenario.state.integrations.register_osc_subscriber(
        "guest-phone".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::PlaybackOnly,
            path: "remote".into(),
            target: guest_source,
            command_source: guest_source,
            session_id: guest.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );

    // The operator records a playback, leaving RECORD armed on the command line.
    assert_osc_surface_records(
        &scenario,
        11,
        "button/1",
        OscArgument::Bool(true),
        Some(OscArgument::Bool(false)),
    );
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, "RECORD".into());

    // The guest raises that playback's fader. It runs, and the operator's armed Record is
    // untouched — which is the whole reason the guest role exists.
    handle_control_event(
        &scenario.state,
        ControlEvent::Osc {
            address: "/light/remote/playback/4/11/fader".into(),
            arguments: vec![OscArgument::Float(0.6), OscArgument::Int(101)],
            source: Some(guest_source.to_string()),
        },
    );
    let runtime = runtime_for_page_slot(&scenario, 11);
    assert!(
        (runtime.fader_position - 0.6).abs() < 0.001,
        "the guest's fader reached the playback"
    );
    assert!(
        runtime.fader_pickup_required,
        "ordinary fader pickup still applies to a guest surface"
    );

    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        "RECORD",
        "a guest must not disturb the programming user's Programmer"
    );

    // The same guest pressing a programmer key changes nothing.
    handle_control_event(
        &scenario.state,
        ControlEvent::Osc {
            address: "/light/remote/programmer/clear".into(),
            arguments: vec![OscArgument::Bool(true)],
            source: Some(guest_source.to_string()),
        },
    );
    assert_eq!(
        scenario
            .state
            .programming
            .get(scenario.session.id)
            .unwrap()
            .command_line,
        "RECORD"
    );

    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

include!("playback_off_command_tests.rs");
