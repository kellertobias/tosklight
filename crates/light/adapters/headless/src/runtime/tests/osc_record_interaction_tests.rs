use super::*;

fn setup() -> (AppState, PathBuf, Session, Session) {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-record-interaction".into(),
        connected: true,
        desk: test_control_desk(),
    };
    let peer = Session {
        id: SessionId::new(),
        token: "same-desk-peer".into(),
        ..session.clone()
    };
    for actor in [&session, &peer] {
        state.programming.start(actor.id);
        attach_session_command_context(&state, actor);
        state.sessions.insert_session(actor.clone());
    }
    let source: SocketAddr = "127.0.0.1:9027".parse().unwrap();
    state.integrations.register_osc_subscriber(
        "record-interaction".into(),
        OscSubscriber {
            capability: light_core::SurfaceCapability::Programming,
            path: "desk".into(),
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
    (state, data_dir, session, peer)
}

fn send(state: &AppState, key: &str, pressed: bool) {
    assert!(handle_programmer_osc(
        state,
        &format!("/light/desk/programmer/{key}"),
        &[OscArgument::Bool(pressed)],
        Some("127.0.0.1:9027")
    ));
}

fn assert_command_event(
    state: &AppState,
    session: &Session,
    after: u64,
    text: &str,
    revision: u64,
) {
    let filter = light_application::EventFilter::for_desk(session.desk.id).with_object(
        light_application::EventObject::programming_command_line(session.desk.id),
    );
    let light_application::EventReplay::Events(events) = state.events.replay(after, &filter) else {
        panic!("expected replayable scoped command event");
    };
    assert_eq!(
        events.len(),
        1,
        "the actual gesture must publish without another key or GUI echo"
    );
    let light_application::ApplicationEvent::Programming(
        light_application::ProgrammingEvent::InteractionChanged(change),
    ) = &events[0].payload
    else {
        panic!("expected typed Programming interaction");
    };
    let command = change.command_line().expect("changed command line");
    assert_eq!(command.visible_text(), text);
    assert_eq!(command.revision, revision);
    assert!(change.selection().is_none());
    assert_eq!(
        events[0].source,
        light_application::EventSource::Action(light_application::ActionSource::Osc)
    );
    let other_desk = Uuid::new_v4();
    let other_filter = light_application::EventFilter::for_desk(other_desk).with_object(
        light_application::EventObject::programming_command_line(other_desk),
    );
    let light_application::EventReplay::Events(other) = state.events.replay(after, &other_filter)
    else {
        panic!("peer desk replay");
    };
    assert!(other.is_empty(), "another desk cannot observe this change");
}

#[test]
fn actual_shift_record_arm_publishes_command_without_gui_echo_or_next_key() {
    let (state, data_dir, session, peer) = setup();
    let revision = state
        .programming
        .command_line_state(session.id)
        .unwrap()
        .revision;
    let sequence = state.events.latest_sequence();
    send(&state, "shift", true);
    send(&state, "record", true);
    send(&state, "record", false);
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "UPDATE"
    );
    assert_eq!(
        state.programming.get(peer.id).unwrap().command_line,
        "UPDATE"
    );
    assert_command_event(&state, &session, sequence, "UPDATE", revision + 1);
    let after = state.events.latest_sequence();
    send(&state, "record", false);
    assert_eq!(
        state.events.latest_sequence(),
        after,
        "unpaired release is not a replayed arm"
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn actual_shift_record_settings_publishes_reset_without_gui_echo() {
    let (state, data_dir, session, peer) = setup();
    send(&state, "shift", true);
    send(&state, "record", true);
    send(&state, "record", false);
    let revision = state
        .programming
        .command_line_state(session.id)
        .unwrap()
        .revision;
    let sequence = state.events.latest_sequence();
    send(&state, "record", true);
    send(&state, "record/hold", true);
    send(&state, "record", false);
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "");
    assert_eq!(state.programming.get(peer.id).unwrap().command_line, "");
    assert_command_event(&state, &session, sequence, "FIXTURE", revision + 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn locked_actual_shift_record_does_not_mutate_or_publish_command() {
    let (state, data_dir, session, _) = setup();
    let before = state.programming.command_line_state(session.id).unwrap();
    let sequence = state.events.latest_sequence();
    let configuration = DeskLockConfiguration {
        locked: true,
        ..DeskLockConfiguration::default()
    };
    write_desk_lock(&state, &configuration).unwrap();
    for (key, pressed) in [("shift", true), ("record", true), ("record", false)] {
        assert!(!handle_programmer_osc(
            &state,
            &format!("/light/desk/programmer/{key}"),
            &[OscArgument::Bool(pressed)],
            Some("127.0.0.1:9027")
        ));
    }
    assert_eq!(
        state.programming.command_line_state(session.id).unwrap(),
        before
    );
    assert_eq!(state.events.latest_sequence(), sequence);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn explicit_osc_hold_is_scoped_replay_safe_and_never_falls_through_to_a_tap() {
    let (state, data_dir, session, _) = setup();
    let before = state.programming.command_line_state(session.id).unwrap();
    let transmit = |path: &str, action: &str, pressed: bool, id: &str| {
        handle_control_event(
            &state,
            ControlEvent::Osc {
                address: format!("/light/{path}/programmer/{action}"),
                arguments: vec![OscArgument::Bool(pressed), OscArgument::String(id.into())],
                source: Some("127.0.0.1:9027".into()),
            },
        );
    };
    transmit("wrong-desk", "preload/hold", true, "wrong-path");
    transmit("desk", "preload/unknown", true, "malformed");
    transmit("desk", "preload/hold", false, "release-only");
    for (key, expected) in [
        ("preload/hold", "preload-inspect"),
        ("record/hold", "record-settings"),
        ("group/hold", "desk-groups"),
        ("group/hold", "desk-fixtures"),
    ] {
        if expected == "desk-fixtures" {
            send(&state, "shift", true);
        }
        transmit("desk", key, true, expected);
        transmit("desk", key, true, expected);
        transmit("desk", key, false, expected);
        assert_eq!(
            state
                .events
                .audit_events()
                .iter()
                .filter(|event| event.kind == "desk_action" && event.payload["action"] == expected)
                .count(),
            1,
            "{expected}"
        );
    }
    assert!(!state.programming.capture_mode(session.id).unwrap().blind);
    assert_eq!(
        state.programming.command_line_state(session.id).unwrap(),
        before
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_set_uses_one_operator_screen_then_returns_to_the_headless_prefix() {
    let (state, data_dir, session, peer) = setup();
    let another_desk = Session {
        id: SessionId::new(),
        desk: ControlDesk {
            id: Uuid::new_v4(),
            ..session.desk.clone()
        },
        ..peer.clone()
    };
    state.sessions.insert_session(another_desk.clone());
    let _unrelated = state.sessions.register_operator_socket(another_desk.id);
    let primary = state.sessions.register_operator_socket(peer.id);
    let attached = state.sessions.register_operator_socket(session.id);
    let pristine = state.programming.command_line_state(session.id).unwrap();
    send(&state, "set", true);
    drop(attached);
    send(&state, "set", true);
    assert_eq!(
        state.programming.command_line_state(session.id).unwrap(),
        pristine
    );
    drop(primary);
    send(&state, "set", true);
    assert_eq!(
        state
            .programming
            .get(session.id)
            .unwrap()
            .command_line
            .trim(),
        "SET"
    );
    let targets = state
        .events
        .audit_events()
        .iter()
        .filter(|e| e.kind == "desk_action" && e.payload["action"] == "set")
        .map(|e| {
            assert!(
                e.payload["desk_id"].is_null(),
                "never broadcast to peer screens"
            );
            e.payload["session_id"].clone()
        })
        .collect::<Vec<_>>();
    assert_eq!(
        targets,
        vec![serde_json::json!(session.id), serde_json::json!(peer.id)]
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn osc_shift_delete_and_escape_dispatch_once_without_editing_the_command() {
    let (state, data_dir, session, _) = setup();
    let _screen = state.sessions.register_operator_socket(session.id);
    state
        .programming
        .set_command_line(session.id, "FIXTURE 1".into());
    let before = state.programming.command_line_state(session.id).unwrap();
    send(&state, "shift", true);
    send(&state, "delete", true);
    send(&state, "shift", false);
    send(&state, "escape", true);
    for action in ["running-output", "escape"] {
        assert_eq!(
            state
                .events
                .audit_events()
                .iter()
                .filter(|e| e.kind == "desk_action" && e.payload["action"] == action)
                .count(),
            1
        );
    }
    assert_eq!(
        state.programming.command_line_state(session.id).unwrap(),
        before
    );
    let _ = std::fs::remove_dir_all(data_dir);
}
