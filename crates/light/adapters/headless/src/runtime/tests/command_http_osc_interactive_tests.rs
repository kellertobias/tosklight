use super::*;
use light_core::SurfaceCapability;

const SOURCE: &str = "127.0.0.1:19073";

fn subscribe(scenario: &CommandHttpScenario, capability: SurfaceCapability, path: &str) {
    let source = SOURCE.parse().unwrap();
    scenario.state.integrations.register_osc_subscriber(
        "target-test".into(),
        OscSubscriber {
            capability,
            path: path.into(),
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
}

fn arm(scenario: &CommandHttpScenario, command: &str) {
    scenario
        .state
        .programming
        .set_command_line(scenario.session.id, command.into());
}

fn line(scenario: &CommandHttpScenario) -> String {
    scenario
        .state
        .programming
        .get(scenario.session.id)
        .unwrap()
        .command_line
}

fn button(scenario: &CommandHttpScenario, route: &str, number: i32) {
    let address = format!("/light/{route}/button/{number}");
    for pressed in [true, false] {
        assert!(
            handle_playback_osc(
                &scenario.state,
                &address,
                &[
                    OscArgument::Bool(pressed),
                    OscArgument::Int(100 + number),
                    OscArgument::Int(1)
                ],
                Some(SOURCE),
            ),
            "{address}, pressed={pressed}"
        );
    }
}

async fn setup() -> CommandHttpScenario {
    let scenario = CommandHttpScenario::new().await;
    scenario
        .create_and_open_show("Interactive Playback targets")
        .await;
    set_cue_record_value(&scenario);
    for (id, command) in [
        ("interactive-record", "RECORD CUELIST 41 CUE 1"),
        ("interactive-assign", "ASSIGN CUELIST 41 AT PBK 4 . 7"),
    ] {
        let report = json(scenario.execute(id, Some(command)).await).await;
        assert_eq!(report["outcome"], "accepted", "{report}");
    }
    scenario
        .state
        .installation
        .set_playback_surface_page(scenario.session.desk.id, "main", 4)
        .unwrap();
    subscribe(&scenario, SurfaceCapability::Programming, "desk");
    scenario
}

#[tokio::test]
async fn interactive_set_and_button_are_ordered_even_with_an_operator_screen() {
    let scenario = setup().await;
    let state = &scenario.state;
    let _screen = state.sessions.register_operator_socket(scenario.session.id);
    arm(&scenario, "");
    let press = [
        OscArgument::Bool(true),
        OscArgument::String("interactive-set".into()),
        OscArgument::Int(1),
    ];
    assert!(handle_programmer_osc(
        state,
        "/light/desk/programmer/set",
        &press,
        Some(SOURCE)
    ));
    assert_eq!(line(&scenario), "SET");
    button(&scenario, "desk/playback/4/73", 2);
    assert_eq!(line(&scenario), "");
    let events = state.events.audit_events();
    assert!(
        events
            .iter()
            .any(|event| event.kind == "playback_configuration_requested"
                && event.payload["address"] == serde_json::json!({"page":4,"position":73}))
    );
    assert!(
        !events
            .iter()
            .any(|event| event.kind == "desk_action" && event.payload["action"] == "set")
    );
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn interactive_record_delegates_every_button_once_and_keeps_the_armed_option() {
    let scenario = setup().await;
    let state = &scenario.state;
    let screen = Session {
        id: SessionId::new(),
        token: "target-screen".into(),
        ..scenario.session.clone()
    };
    state.sessions.insert_session(screen.clone());
    let _operator = state.sessions.register_operator_socket(screen.id);
    let before = active_show_revision(&scenario);
    arm(&scenario, "RECORD MERGE");
    for number in 1..=6 {
        button(&scenario, "desk/playback/7", number);
        assert_eq!(line(&scenario), "RECORD MERGE");
    }
    state
        .installation
        .set_playback_surface_page(scenario.session.desk.id, "main", 5)
        .unwrap();
    button(&scenario, "desk/playback/71", 3);
    button(&scenario, "desk/playback/4/7", 6);
    let events = state.events.audit_events();
    let requests: Vec<_> = events
        .iter()
        .filter(|event| event.kind == "desk_action" && event.payload["action"] == "record-playback")
        .collect();
    assert_eq!(requests.len(), 8);
    for (index, request) in requests.iter().enumerate() {
        let (page, position) = if index == 6 { ("5", "71") } else { ("4", "7") };
        assert_eq!(request.payload["control"], page);
        assert_eq!(request.payload["value"], position);
        assert_eq!(
            request.payload["desk_id"],
            scenario.session.desk.id.to_string()
        );
        assert_eq!(request.payload["session_id"], serde_json::json!(screen.id));
    }
    assert_eq!(active_show_revision(&scenario), before);
    assert!(!has_runtime_for_playback(&scenario, 41));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn interactive_targets_use_commands_before_lookup_and_never_run_the_bound_button() {
    let scenario = setup().await;
    let state = &scenario.state;
    for (number, command) in [
        (1, "SET"),
        (3, "ASSIGN"),
        (6, "ASSIGN CUELIST 41 AT"),
        (4, "SELECT"),
        (5, "UPDATE"),
    ] {
        arm(&scenario, command);
        button(&scenario, "desk/playback/4/7", number);
        assert_eq!(line(&scenario), "", "{command}");
        assert!(
            !playback_is_enabled(&scenario, cue_programming_test_address(4, 7)),
            "{command}"
        );
    }
    let events = state.events.audit_events();
    let editors: Vec<_> = events
        .iter()
        .filter(|event| event.kind == "playback_configuration_requested")
        .collect();
    assert_eq!(editors.len(), 2);
    for editor in editors {
        assert_eq!(
            editor.payload["address"],
            serde_json::json!({"page":4,"position":7})
        );
    }
    let selected = state
        .installation
        .selected_playback(
            scenario.session.desk.id,
            state.active_show.current().unwrap().id,
        )
        .unwrap()
        .unwrap();
    assert_eq!((selected.page, selected.position), (4, 7));
    assert_eq!(
        events
            .iter()
            .filter(|event| event.kind == "update_target_requested")
            .count(),
        1
    );
    assert!(handle_playback_osc(
        state,
        "/light/desk/playback/4/7/go",
        &[OscArgument::Int(1)],
        Some(SOURCE)
    ));
    assert!(playback_is_enabled(
        &scenario,
        cue_programming_test_address(4, 7)
    ));
    arm(&scenario, "OFF");
    button(&scenario, "desk/playback/7", 6);
    assert_eq!(line(&scenario), "");
    assert!(!playback_is_enabled(
        &scenario,
        cue_programming_test_address(4, 7)
    ));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn remote_opt_in_never_takes_over_desk_record_or_update() {
    let scenario = setup().await;
    subscribe(&scenario, SurfaceCapability::PlaybackOnly, "remote");
    for command in ["RECORD", "UPDATE", "SELECT", "SET", "ASSIGN", "OFF"] {
        arm(&scenario, command);
        button(&scenario, "remote/playback/4/7", 2);
        assert_eq!(line(&scenario), command);
    }
    assert!(!scenario.state.events.audit_events().iter().any(|event| {
        event.payload["action"] == "record-playback" || event.kind == "update_target_requested"
    }));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[tokio::test]
async fn consumed_button_releases_follow_the_control_id_and_skip_custom_mappings() {
    let scenario = setup().await;
    let state = &scenario.state;
    let first = "/light/desk/playback/4/7/button/2";
    let next = "/light/desk/playback/5/7/button/2";
    let mut snapshot = (*state.output.snapshot()).clone();
    snapshot.control_mappings = [first, next]
        .into_iter()
        .map(|address| light_control::ControlMapping {
            name: address.into(),
            enabled: true,
            trigger: light_control::ControlTrigger::Osc {
                address: address.into(),
            },
            action: ControlAction::DeskSet,
        })
        .collect::<Vec<_>>()
        .into();
    state.output.replace_snapshot(snapshot).unwrap();
    let send = |address: &str, id: i32, pressed: bool| {
        handle_control_event(
            state,
            ControlEvent::Osc {
                address: address.into(),
                arguments: vec![
                    OscArgument::Bool(pressed),
                    OscArgument::Int(id),
                    OscArgument::Int(1),
                ],
                source: Some(SOURCE.into()),
            },
        );
    };
    let mapped = || {
        state
            .events
            .audit_events()
            .iter()
            .filter(|event| event.kind == "desk_action" && event.payload["action"] == "set")
            .count()
    };
    arm(&scenario, "RECORD");
    send(first, 201, true);
    arm(&scenario, "");
    assert_eq!(mapped(), 0);
    assert!(!playback_is_enabled(
        &scenario,
        cue_programming_test_address(4, 7)
    ));
    send(first, 202, true);
    assert_eq!(mapped(), 1);
    send(next, 201, false);
    assert_eq!(mapped(), 1);
    send(first, 202, false);
    assert_eq!(mapped(), 2);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}
