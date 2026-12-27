#[test]
fn local_desk_lock_keys_require_a_programming_session_and_preserve_pin_lock() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "local-lock-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9052".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "local-lock-test".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    let local = "127.0.0.1:9052";
    let scroll = |control: &str| {
        handle_control_event(
            &state,
            ControlEvent::Osc {
                address: format!("/light/main/{control}"),
                arguments: vec![
                    OscArgument::String("scroll-down".into()),
                    OscArgument::String("scroll-1".into()),
                ],
                source: Some(local.into()),
            },
        );
    };
    let scroll_events = || {
        state.events.audit_events().iter()
            .filter(|event| event.kind == "desk_action" && event.payload["value"] == "scroll-down")
            .count()
    };
    scroll("encode/1");
    assert_eq!(scroll_events(), 0);
    scroll("nav");
    assert_eq!(scroll_events(), 1);
    let key = |path: &str, action: &str, down: bool, addr: &str| {
        handle_control_event(
            &state,
            ControlEvent::Osc {
                address: format!("/light/{path}/programmer/{action}"),
                arguments: vec![OscArgument::Bool(down), OscArgument::String("key-press".into())],
                source: Some(addr.into()),
            },
        );
    };
    key("main", "desk-lock", false, local);
    key("other", "desk-lock", true, local);
    key("main", "desk-lock", true, "127.0.0.1:9053");
    assert!(!read_desk_lock(&state).locked);
    key("main", "desk-lock", true, local);
    key("main", "desk-lock", true, local);
    key("main", "desk-unlock", false, local);
    key("main", "desk-unlock", true, "127.0.0.1:9053");
    assert!(read_desk_lock(&state).locked);
    scroll("nav");
    assert_eq!(scroll_events(), 1);
    key("main", "desk-unlock", true, local);
    assert!(!read_desk_lock(&state).locked);
    let mut lock = read_desk_lock(&state);
    lock.unlock_mode = "pin".into();
    lock.pin_hash = Some("configured".into());
    write_desk_lock(&state, &lock).unwrap();
    key("main", "desk-lock", true, local);
    key("main", "desk-unlock", true, local);
    assert!(read_desk_lock(&state).locked);
    assert_eq!(read_desk_lock(&state).unlock_mode, "pin");
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn focused_macro_editor_routes_attached_keypad_input_without_mutating_command_line() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "macro-editor-osc-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9018".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "macro-editor-test".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    state
        .programming
        .set_command_line(session.id, "FIXTURE 99".into());
    file_manager::try_claim_input_context(
        &state,
        file_manager::FileInputContext {
            instance_id: "macro-editor:acceptance".into(),
            action: file_manager::FileInputAction::MacroEdit,
            session_id: session.id,
            desk_id: session.desk.id,
            expires_at: Instant::now() + Duration::from_secs(120),
        },
        || Ok(()),
    )
    .unwrap();

    assert!(handle_programmer_osc(
        &state,
        "/light/main/programmer/digit-7",
        &[OscArgument::Bool(true)],
        Some("127.0.0.1:9018"),
    ));
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "FIXTURE 99"
    );
    assert!(state.events.audit_events().iter().any(|event| {
        event.kind == "file_input_action"
            && event.payload["operation"] == "macro_edit"
            && event.payload["action"] == "digit-7"
            && event.payload["instance_id"] == "macro-editor:acceptance"
            && event.payload["source"] == "osc"
    }));

    state.programming.set_command_line(session.id, String::new());
    assert!(handle_programmer_osc(&state, "/light/main/programmer/set",
        &[OscArgument::Bool(true)], Some("127.0.0.1:9018")));
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "",
        "claimed file-input context has priority over the empty SET editor prefix");
    assert!(state.events.audit_events().iter().any(|event| event.kind == "file_input_action"
        && event.payload["action"] == "set" && event.payload["instance_id"] == "macro-editor:acceptance"));

    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_shifted_group_dmx_command_executes_the_same_physical_address_selection() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-dmx-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9019".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "dmx-test".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    let mut fixture = schema_v2_direct_fixture().0;
    fixture.universe = Some(2);
    fixture.address = Some(100);
    let fixture_id = fixture.fixture_id;
    state.output.replace_snapshot(EngineSnapshot {
        fixtures: vec![fixture].into(),
        revision: 1,
        ..EngineSnapshot::default()
    }).unwrap();
    let pressed = [OscArgument::Bool(true)];
    let released = [OscArgument::Bool(false)];
    let send = |action: &str, arguments: &[OscArgument]| {
        handle_programmer_osc(
            &state,
            &format!("/light/main/programmer/{action}"),
            arguments,
            Some("127.0.0.1:9019"),
        )
    };

    send("shift", &pressed);
    send("group", &pressed);
    send("group", &pressed);
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "DMX");
    send("shift", &released);
    for action in ["digit-2", "dot", "digit-1", "digit-0", "digit-1"] {
        send(action, &pressed);
    }
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "DMX 2.101");
    send("enter", &pressed);
    assert_eq!(state.programming.selection(session.id).unwrap().selected, vec![fixture_id]);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_exposes_time_minus_and_latched_shift_shortcuts() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9010".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "test".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    // A literal selection context keeps bare SET as a contextual configuration action.
    // Empty SET is covered separately as the authoritative editor-command prefix.
    state.programming.set_command_line(session.id, "GROUP".into());
    let pressed = [OscArgument::Bool(true)];
    handle_control_event(
        &state,
        ControlEvent::Osc {
            address: "/light/main/programmer/set".into(),
            arguments: vec![
                OscArgument::Bool(true),
                OscArgument::String("hardware-set-1".into()),
            ],
            source: Some("127.0.0.1:9010".into()),
        },
    );
    let timing = state.action_timing.snapshot();
    assert_eq!(timing.len(), 1);
    assert_eq!(timing[0].source, "osc");
    assert_eq!(timing[0].request_id, "hardware-set-1");
    assert!(!timing[0].requires_output_frame);
    assert!(timing[0].acknowledgement_within_budget);
    assert!(state.integrations.captured_osc_feedback().iter().any(
        |(_, address, arguments)| {
            address == "/light/main/feedback/action"
                && arguments.first()
                    == Some(&OscArgument::String("hardware-set-1".into()))
        }
    ));
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "GROUP");
    assert!(state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["action"] == "set"
            && event.payload["session_id"] == serde_json::json!(session.id)
            && event.payload["request_id"] == "hardware-set-1"
    }));
    handle_control_event(
        &state,
        ControlEvent::Osc {
            address: "/light/main/encode/2".into(),
            arguments: vec![
                OscArgument::String("up".into()),
                OscArgument::String("hardware-encoder-1".into()),
            ],
            source: Some("127.0.0.1:9010".into()),
        },
    );
    assert_eq!(
        state.action_timing.snapshot().len(),
        1,
        "encoder timing remains pending until its correlated WebSocket action"
    );
    assert!(state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["control"] == "encode/2"
            && event.payload["request_id"] == "hardware-encoder-1"
            && event.payload["session_id"] == serde_json::json!(session.id)
            && event.payload["desk_id"] == serde_json::json!(session.desk.id)
    }));
    handle_control_event(
        &state,
        ControlEvent::Osc {
            address: "/light/main/programmer/align".into(),
            arguments: vec![
                OscArgument::Bool(true),
                OscArgument::String("hardware-align-1".into()),
            ],
            source: Some("127.0.0.1:9010".into()),
        },
    );
    assert!(!state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["action"] == "align"
            && event.payload["request_id"] == "hardware-align-1"
            && event.payload["session_id"] == serde_json::json!(session.id)
    }));
    assert_eq!(state.programming.alignment_projection().mode, None);
    let timings_before_release = state.action_timing.snapshot().len();
    handle_control_event(
        &state,
        ControlEvent::Osc {
            address: "/light/main/programmer/set".into(),
            arguments: vec![
                OscArgument::Bool(false),
                OscArgument::String("hardware-set-1".into()),
            ],
            source: Some("127.0.0.1:9010".into()),
        },
    );
    assert_eq!(
        state.action_timing.snapshot().len(),
        timings_before_release,
        "Programmer key release is not measured as another action"
    );
    state.programming.set_command_target(session.id, "GROUP".into());
    state.programming.set_command_line(session.id, "FIXTURE".into());
    let contextual_before = state.events.audit_events().iter()
        .filter(|event| event.kind == "desk_action" && event.payload["action"] == "set").count();
    handle_programmer_osc(&state, "/light/main/programmer/set", &pressed, Some("127.0.0.1:9010"));
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "FIXTURE");
    state.programming.set_command_target(session.id, "FIXTURE".into());
    assert_eq!(state.events.audit_events().iter()
        .filter(|event| event.kind == "desk_action" && event.payload["action"] == "set").count(), contextual_before + 1);
    state
        .programming
        .set_command_line(session.id, "COPY".into());
    handle_programmer_osc(
        &state,
        "/light/main/programmer/set",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "COPY SET"
    );
    state
        .programming
        .set_command_line(session.id, String::new());
    handle_programmer_osc(
        &state,
        "/light/main/programmer/time",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    let interaction_event = state
        .events.audit_events()
        .iter()
        .rev()
        .find(|event| event.kind == "programmer_changed")
        .cloned()
        .unwrap();
    assert_eq!(interaction_event.payload["command"], "programmer.command_line");
    assert_eq!(interaction_event.payload["changes"], serde_json::json!(["interaction"]));
    state
        .programming
        .set_command_line(session.id, String::new());
    handle_programmer_osc(
        &state,
        "/light/main/programmer/record",
        &pressed,
        Some("127.0.0.1:9010"),
    );
	handle_programmer_osc(
		&state,
		"/light/main/programmer/record",
		&[OscArgument::Bool(false)],
		Some("127.0.0.1:9010"),
	);
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "RECORD "
    );
    assert!(!state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["action"] == "record"
            && event.payload["session_id"] == serde_json::json!(session.id)
    }));
    // RECORD RECORD keeps Record armed and asks how to store the programmer.
    handle_programmer_osc(
        &state,
        "/light/main/programmer/record",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    handle_programmer_osc(
        &state,
        "/light/main/programmer/record",
        &[OscArgument::Bool(false)],
        Some("127.0.0.1:9010"),
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "RECORD "
    );
    assert!(state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["action"] == "record-choice"
            && event.payload["session_id"] == serde_json::json!(session.id)
    }));
	handle_programmer_osc(
		&state,
		"/light/main/programmer/record",
		&pressed,
		Some("127.0.0.1:9010"),
	);
    handle_programmer_osc(
        &state,
        "/light/main/programmer/record/hold",
        &pressed,
        Some("127.0.0.1:9010"),
    );
	handle_programmer_osc(
		&state,
		"/light/main/programmer/record",
		&[OscArgument::Bool(false)],
		Some("127.0.0.1:9010"),
	);
	assert!(state.events.audit_events().iter().any(|event| {
		event.kind == "desk_action"
			&& event.payload["action"] == "record-settings"
			&& event.payload["session_id"] == serde_json::json!(session.id)
	}));
    state
        .programming
        .set_command_line(session.id, "TIME".into());
    handle_programmer_osc(
        &state,
        "/light/main/programmer/minus",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "TIME -"
    );
    handle_programmer_osc(
        &state,
        "/light/main/programmer/shift",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    assert!(state.integrations.osc_subscriber("test").unwrap().shift_held);
    handle_programmer_osc(
        &state,
        "/light/main/programmer/digit-1",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    assert!(!state.integrations.osc_subscriber("test").unwrap().shifted);
	assert!(state.integrations.osc_subscriber("test").unwrap().shift_held);
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "TIME - INTENSITY"
    );
    handle_programmer_osc(
        &state,
        "/light/main/programmer/shift",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    handle_programmer_osc(
        &state,
        "/light/main/programmer/clear",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    assert!(!state.integrations.osc_subscriber("test").unwrap().shifted);
	assert!(state.integrations.osc_subscriber("test").unwrap().shift_held);
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "FREEZE"
    );
    handle_programmer_osc(
        &state,
        "/light/main/programmer/clear",
        &pressed,
        Some("127.0.0.1:9010"),
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "UNFREEZE"
    );
	state
		.programming
		.set_command_line(session.id, "FIXTURE".into());
	for expected in ["FIXTURE", "DMX"] {
		handle_programmer_osc(
			&state,
			"/light/main/programmer/group",
			&pressed,
			Some("127.0.0.1:9010"),
		);
		assert_eq!(
			state.programming.get(session.id).unwrap().command_line,
			expected
		);
	}
	handle_programmer_osc(
		&state,
		"/light/main/programmer/shift",
		&[OscArgument::Bool(false)],
		Some("127.0.0.1:9010"),
	);
	assert!(!state.integrations.osc_subscriber("test").unwrap().shift_held);
	state
		.programming
		.set_command_line(session.id, "FIXTURE".into());
	for expected in ["CUE", "CUELIST"] {
		handle_programmer_osc(
			&state,
			"/light/main/programmer/cue",
			&pressed,
			Some("127.0.0.1:9010"),
		);
		assert_eq!(
			state.programming.get(session.id).unwrap().command_line,
			expected
		);
	}
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_align_executes_once_without_a_browser_and_projects_the_same_desk_to_two_surfaces() {
    let (state, data_dir) = test_state();
    state.active_show.replace_current(Some(ShowEntry {
        is_base_show: false,
        id: light_core::ShowId::new(),
        name: "OSC Align".into(),
        path: data_dir.join("shows/align.toskshow").display().to_string(),
        revision: 0,
        updated_at: String::new(),
        created_at: None,
        last_loaded_at: None,
        revision_copy: None,
    }));
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "align-osc-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let mut second = session.clone();
    second.id = SessionId::new();
    second.token = "align-second-surface".into();
    state.programming.start(second.id);
    state.sessions.insert_session(second.clone());
    state.programming.select(session.id, [light_core::FixtureId::new(), light_core::FixtureId::new()]);
    let source: SocketAddr = "127.0.0.1:9027".parse().unwrap();
    state.integrations.register_osc_subscriber("align-test".into(), OscSubscriber {
        capability: light_core::SurfaceCapability::Programming,
        path: "main".into(), target: source, command_source: source,
        session_id: session.id, last_seen: Instant::now(), shifted: false, shift_held: false,
        record_shifted: None, last_highlight_action: None,
    });
    let send = |action: &str, down: bool, id: &str| handle_control_event(&state, ControlEvent::Osc {
        address: format!("/light/main/programmer/{action}"),
        arguments: vec![OscArgument::Bool(down), OscArgument::String(id.into())],
        source: Some(source.to_string()),
    });
    send("align", true, "align-1");
    let first = state.programming.alignment_projection();
    assert_eq!(first.mode, Some(light_programmer::ProgrammerAlignmentMode::Left));
    send("align", false, "align-1");
    assert_eq!(state.programming.alignment_projection(), first);
    send("align", true, "align-2");
    assert_eq!(state.programming.alignment_projection().mode, Some(light_programmer::ProgrammerAlignmentMode::Right));
    send("align", false, "align-2");
    send("shift", true, "shift-1");
    send("align", true, "align-off");
    assert_eq!(state.programming.alignment_projection().mode, None);
    assert!(!state.events.audit_events().iter().any(|event| event.kind == "desk_action" && (event.payload["action"] == "align" || event.payload["action"] == "shift-align")));
    let feedback = state.integrations.captured_osc_feedback();
    for active in [true, false] {
        assert!(feedback.iter().any(|(_, address, arguments)| address == "/light/main/feedback/programmer/align/active" && arguments.first() == Some(&OscArgument::Bool(active))));
    }
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn held_shift_all_previous_and_next_are_unassigned_without_leaking_highlight_actions() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-grid-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9014".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "grid-test".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    let send_programmer = |action: &str, pressed: bool| {
        handle_programmer_osc(
            &state,
            &format!("/light/main/programmer/{action}"),
            &[OscArgument::Bool(pressed)],
            Some("127.0.0.1:9014"),
        );
    };
    let send_highlight = |action: &str, pressed: bool| {
        handle_highlight_osc(
            &state,
            &format!("/light/main/highlight/{action}"),
            &[OscArgument::Bool(pressed)],
            Some("127.0.0.1:9014"),
        );
    };
    let ordinary_all_count = || {
        state
            .events
            .audit_events()
            .iter()
            .filter(|event| {
                event.kind == "highlight_changed" && event.payload["action"] == "all"
            })
            .count()
    };

    for action in ["all", "next", "prev"] {
        send_programmer("shift", true);
		assert!(state.integrations.osc_subscriber("grid-test").unwrap().shift_held);
        send_highlight(action, true);
        send_highlight(action, false);
		send_programmer("shift", false);
        assert!(!state.integrations.osc_subscriber("grid-test").unwrap().shifted);
		assert!(!state.integrations.osc_subscriber("grid-test").unwrap().shift_held);
    }
    assert_eq!(ordinary_all_count(), 0);
    assert!(!state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["action"].as_str().is_some_and(|action| action.contains("grid"))
    }));

    // Unshifted ALL retains the original Highlight behavior.
    send_highlight("all", true);
    assert_eq!(ordinary_all_count(), 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn an_osc_source_cannot_send_on_a_path_it_did_not_subscribe_to() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-alias-isolation".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9011".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "cross-desk".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::PlaybackOnly,
            path: "remote".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );

    // The path is the capability, so a guest cannot reach a desk-button route by addressing it.
    assert!(
        osc_playback_session(
            &state,
            Some("127.0.0.1:9011"),
            "desk",
            Some(&session.desk),
        )
        .is_err()
    );
    // Its own path still works. The desk it addresses is the only one there is, whatever the
    // session's stored desk record happens to be called.
    assert!(
        osc_playback_session(
            &state,
            Some("127.0.0.1:9011"),
            "remote",
            Some(&session.desk),
        )
        .is_ok_and(|resolved| resolved.is_some())
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn held_shift_record_short_double_and_long_gestures_are_mutually_distinct() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-update-test".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let source: SocketAddr = "127.0.0.1:9011".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "update-test".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "main".into(),
            target: source,
            command_source: source,
            session_id: session.id,
            last_seen: Instant::now(),
            shifted: false,
            shift_held: false,
            record_shifted: None,
            last_highlight_action: None,
        },
    );
    let pressed = [OscArgument::Bool(true)];
    let released = [OscArgument::Bool(false)];
    let send = |action: &str, arguments: &[OscArgument]| {
        handle_programmer_osc(
            &state,
            &format!("/light/main/programmer/{action}"),
            arguments,
            Some("127.0.0.1:9011"),
        );
    };

    send("shift", &pressed);
    send("record", &pressed);
    send("record", &released);
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "UPDATE"
    );

    send("record", &pressed);
    send("record", &released);

    send("record", &pressed);
    send("record/hold", &pressed);
    send("record", &released);
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "");

    let kinds = state
        .events.audit_events()
        .iter()
        .map(|event| event.kind.clone())
        .filter(|kind| kind.starts_with("update_"))
        .collect::<Vec<_>>();
    assert_eq!(
        kinds,
        vec![
            "update_armed".to_string(),
            "update_targets_requested".to_string(),
            "update_settings_requested".to_string(),
            "update_armed".to_string()
        ]
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn software_update_armed_state_is_shared_across_the_desk() {
    let (state, data_dir) = test_state();
    let front = test_control_desk();
    let mut wing = test_control_desk();
    wing.id = Uuid::new_v4();
    let first = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "update-front-one".into(),
        connected: true,
        desk: front.clone(),
    };
    let second = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "update-front-two".into(),
        connected: true,
        desk: front,
    };
    let other = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "update-wing".into(),
        connected: true,
        desk: wing,
    };
    for session in [&first, &second, &other] {
        state.programming.start(session.id);
        attach_session_command_context(&state, session);
        state.sessions.insert_session(session.clone());
    }

    let armed = dispatch_live_action(
        &state,
        &first,
        live_action_frame(
            &first,
            "arm-update",
            light_wire::v2::live_action::LiveAction::CommandLineSet(
                light_wire::v2::live_action::CommandLineSetLiveActionRequest {
                    value: "UPDATE ".into(),
                },
            ),
        ),
    );
    assert!(armed.ok);
    assert_eq!(
        state.programming.get(second.id).unwrap().command_line,
        "UPDATE "
    );
    // One desk, one command line: the surface that logged in on a legacy second desk record
    // shows the armed Update too.
    assert_eq!(
        state.programming.get(other.id).unwrap().command_line,
        "UPDATE "
    );
    let event = state
        .events.audit_events()
        .iter()
        .rev()
        .find(|event| event.kind == "update_armed")
        .cloned()
        .unwrap();
    assert_eq!(event.payload["desk_id"], first.desk.id.to_string());
    assert_eq!(event.payload["armed"], true);

    let disarmed = dispatch_live_action(
        &state,
        &second,
        live_action_frame(
            &second,
            "disarm-update",
            light_wire::v2::live_action::LiveAction::CommandLineSet(
                light_wire::v2::live_action::CommandLineSetLiveActionRequest {
                    value: String::new(),
                },
            ),
        ),
    );
    assert!(disarmed.ok);
    assert!(
        state
            .programming
            .get(first.id)
            .unwrap()
            .command_line
            .is_empty()
    );
    let events = state
        .events.audit_events()
        .iter()
        .filter(|event| event.kind == "update_armed")
        .map(|event| event.payload["armed"].as_bool())
        .collect::<Vec<_>>();
    assert_eq!(events, vec![Some(true), Some(false)]);
    let _ = std::fs::remove_dir_all(data_dir);
}
#[test]
fn hardware_status_feedback_tracks_authoritative_values_modes_and_assignment() {
    let registry = ProgrammerRegistry::default();
    let (state, data_dir) = test_state_with_programmers(registry.clone(), None);
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(), token: "hardware-feedback".into(), connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let subscriber = OscSubscriber {
        capability: light_core::SurfaceCapability::Programming,
        path: "hardware-status".into(), target: "127.0.0.1:19139".parse().unwrap(),
        command_source: "127.0.0.1:19139".parse().unwrap(), session_id: session.id,
        last_seen: Instant::now(), shifted: false, shift_held: false,
        record_shifted: None, last_highlight_action: None,
    };
    let assert_status = |clear: &str, align: bool, preload: bool| {
        send_programmer_osc_feedback(&state, &subscriber, &session.desk, 1, &[], &HashMap::new());
        let messages = state.integrations.captured_osc_feedback();
        for (suffix, value) in [
            ("clear/state", OscArgument::String(clear.into())),
            ("align/active", OscArgument::Bool(align)),
            ("preload/active", OscArgument::Bool(preload)),
        ] {
            let address = format!("/light/hardware-status/feedback/programmer/{suffix}");
            let actual = messages.iter().rev().find(|(_, path, _)| path == &address).unwrap();
            assert_eq!(actual.2, vec![value], "{suffix}");
        }
    };
    assert_status("off", false, false);
    let fixture = light_core::FixtureId::new();
    registry.select(session.id, [fixture]);
    registry.activate_alignment(session.id, light_programmer::ProgrammerAlignmentMode::Left).unwrap();
    assert_status("on", true, false);
    registry.set_many(session.id, [(fixture, light_core::AttributeKey::intensity(), light_core::AttributeValue::Normalized(0.5))]);
    registry.select(session.id, []);
    registry.deactivate_alignment(session.id);
    assert_status("slow", false, false);
    let mut programmer = registry.get(session.id).unwrap();
    programmer.blind = true;
    registry.restore(programmer);
    // Normal values do not light Clear while the empty Preload authority is selected.
    assert_status("off", false, true);
    let mut programmer = registry.get(session.id).unwrap();
    programmer.preload_pending = programmer.values.as_ref().clone();
    registry.restore(programmer);
    assert_status("slow", false, true);
    let mut programmer = registry.get(session.id).unwrap();
    programmer.blind = false;
    programmer.values = Arc::new(Vec::new());
    programmer.preload_pending.clear();
    programmer.preload_playback_active = true;
    registry.restore(programmer);
    assert_status("off", false, true);
    let mut programmer = registry.get(session.id).unwrap();
    programmer.preload_playback_active = false;
    registry.restore(programmer);
    assert_status("off", false, false);

    let snapshot = light_engine::EngineSnapshot::default();
    let speed_groups = state.output.speed_group_snapshots(0);
    send_playback_osc_feedback(OscPlaybackFeedback {
        state: &state, subscriber: &subscriber, desk: &session.desk, page: 1,
        selected_playback: None, snapshot: &snapshot, runtime: &[], speed_groups: &speed_groups,
    });
    let messages = state.integrations.captured_osc_feedback();
    for suffix in ["assigned", "selected"] {
        let address = format!("/light/hardware-status/feedback/playback/1/1/{suffix}");
        assert_eq!(messages.iter().rev().find(|(_, path, _)| path == &address).unwrap().2, vec![OscArgument::Bool(false)]);
    }
    let mut assigned = snapshot;
    let definition: light_playback::PlaybackDefinition = serde_json::from_value(serde_json::json!({
        "name":"Assigned", "target":{"type":"grand_master"}
    })).unwrap();
    assigned.playback_pages = vec![light_playback::PlaybackPage {
        number:1, name:"Page one".into(),
        assignments: [1,9,21,39].into_iter().map(|position| (position,definition.clone())).collect(),
    }].into();
    for (page, expected) in [(1, true), (2, false)] {
        send_playback_osc_feedback(OscPlaybackFeedback {
            state: &state, subscriber: &subscriber, desk: &session.desk, page,
            selected_playback: Some(light_playback::PlaybackAddress::new(1, 1).unwrap()), snapshot: &assigned, runtime: &[], speed_groups: &speed_groups,
        });
        let messages = state.integrations.captured_osc_feedback();
        for slot in [1, 9, 21, 39] {
            for suffix in ["assigned", "selected"] {
                let address = format!("/light/hardware-status/feedback/playback/{page}/{slot}/{suffix}");
                assert_eq!(messages.iter().rev().find(|(_, path, _)| path == &address).unwrap().2, vec![OscArgument::Bool(expected && (suffix == "assigned" || slot == 1))]);
            }
        }
    }
    let _ = std::fs::remove_dir_all(data_dir);
}
