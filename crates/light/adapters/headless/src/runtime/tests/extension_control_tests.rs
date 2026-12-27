use super::*;
use light_extensions_contract::{
    CanonicalControlIntent, ControlInput, ControlInputEvent, FeedbackControlState,
    HighlightControlAction, LampState, ModifierKey, NavigationAction, PlaybackControl,
    ProgrammerKey,
};
use light_extensions_host::{BoundControlInput, HostControlContext, TimecodeEnvelope};

#[test]
fn canonical_extension_highlight_feedback_tracks_active_navigation_state() {
    let active = light_programmer::HighlightState {
        active: true,
        mode: light_programmer::HighlightMode::Selection,
        output_enabled: true,
        capture_only: false,
        remembered: Vec::new(),
        active_index: None,
        active_fixture: None,
        can_previous: true,
        can_next: true,
        message: None,
    };
    for (action, expected_enabled, expected_selected, expected_lamp) in [
        (HighlightControlAction::Toggle, true, true, LampState::On),
        (HighlightControlAction::Previous, true, false, LampState::On),
        (HighlightControlAction::Next, true, false, LampState::On),
        (HighlightControlAction::All, true, true, LampState::On),
    ] {
        let mut feedback = FeedbackControlState::default();
        extensions_runtime::apply_highlight_feedback(&mut feedback, Some(&active), action);
        assert!(feedback.available);
        assert_eq!(feedback.enabled, expected_enabled, "{action:?}");
        assert_eq!(feedback.selected, expected_selected, "{action:?}");
        assert_eq!(feedback.lamp, expected_lamp, "{action:?}");
    }

    let inactive = light_programmer::HighlightState {
        active: false,
        output_enabled: false,
        mode: light_programmer::HighlightMode::Step,
        ..active
    };
    for (action, expected_lamp) in [
        (HighlightControlAction::Toggle, LampState::Off),
        (HighlightControlAction::Previous, LampState::On),
        (HighlightControlAction::Next, LampState::On),
        (HighlightControlAction::All, LampState::Off),
    ] {
        let mut feedback = FeedbackControlState::default();
        extensions_runtime::apply_highlight_feedback(&mut feedback, Some(&inactive), action);
        assert!(feedback.enabled, "{action:?}");
        assert!(!feedback.selected, "{action:?}");
        assert_eq!(feedback.lamp, expected_lamp, "{action:?}");
    }

    let empty = light_programmer::HighlightState {
        mode: light_programmer::HighlightMode::Selection,
        can_previous: false,
        can_next: false,
        ..inactive
    };
    for action in [
        HighlightControlAction::Previous,
        HighlightControlAction::Next,
        HighlightControlAction::All,
    ] {
        let mut feedback = FeedbackControlState::default();
        extensions_runtime::apply_highlight_feedback(&mut feedback, Some(&empty), action);
        assert!(!feedback.enabled, "{action:?} needs a selection");
        assert!(!feedback.selected, "{action:?}");
        assert_eq!(feedback.lamp, LampState::Off, "{action:?}");
    }
}

#[test]
fn canonical_extension_controls_use_authoritative_output_and_playback_services() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "main-surface".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };

    extensions_runtime::apply_bound_control(
        &state,
        &host,
        &BoundControlInput {
            input: ControlInputEvent {
                input_id: 1,
                occurred_at_micros: 100,
                control: ControlInput::Absolute {
                    control_id: "grand-master".into(),
                    value: 0.42,
                },
            },
            intent: CanonicalControlIntent::GrandMaster,
        },
    )
    .unwrap();
    assert_eq!(state.output.control_projection().grand_master, 0.42);

    extensions_runtime::apply_bound_control(
        &state,
        &host,
        &BoundControlInput {
            input: ControlInputEvent {
                input_id: 2,
                occurred_at_micros: 101,
                control: ControlInput::Button {
                    control_id: "blackout".into(),
                    pressed: true,
                },
            },
            intent: CanonicalControlIntent::Blackout,
        },
    )
    .unwrap();
    assert!(state.output.control_projection().blackout);

    let cue_list = light_playback::CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: light_core::CueListId::new(),
        name: "Extension CueList".into(),
        priority: 0,
        mode: light_playback::CueListMode::Sequence,
        looped: false,
        chaser_step_millis: 1_000,
        speed_group: None,
        intensity_priority_mode: light_playback::IntensityPriorityMode::Htp,
        wrap_mode: Some(light_playback::WrapMode::Off),
        restart_mode: light_playback::RestartMode::FirstCue,
        force_cue_timing: false,
        disable_cue_timing: false,
        auto_off_at_zero: false,
        auto_off_flash_release: false,
        chaser_xfade_millis: 0,
        chaser_xfade_percent: Some(0),
        speed_multiplier: 1.0,
        cues: vec![light_playback::Cue::new(cue("1"))],
    };
    let cue_list_id = cue_list.id;
    let playback =
        light_playback::PlaybackDefinition::new_cue_list("Extension playback", cue_list_id);
    let page = light_playback::PlaybackPage {
        number: 2,
        name: "Extension page".into(),
        assignments: HashMap::from([(3, playback)]),
    };
    state
        .output
        .replace_snapshot(EngineSnapshot {
            cue_lists: vec![cue_list].into(),
            playback_pages: vec![page].into(),
            ..EngineSnapshot::default()
        })
        .unwrap();
    extensions_runtime::apply_bound_control(
        &state,
        &host,
        &BoundControlInput {
            input: ControlInputEvent {
                input_id: 3,
                occurred_at_micros: 102,
                control: ControlInput::Button {
                    control_id: "page-two-go".into(),
                    pressed: true,
                },
            },
            intent: CanonicalControlIntent::PlaybackExplicit {
                page: 2,
                slot: 3,
                control: PlaybackControl::ButtonTwo,
            },
        },
    )
    .unwrap();
    assert_eq!(
        state.output.active_playbacks()[0].current_cue_number,
        Some(cue("1"))
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn canonical_extension_surface_events_match_the_attached_hardware_desk_action_shape() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "main-surface".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };
    let apply = |input_id, control, intent| {
        extensions_runtime::apply_bound_control(
            &state,
            &host,
            &BoundControlInput {
                input: ControlInputEvent {
                    input_id,
                    occurred_at_micros: 100 + input_id,
                    control,
                },
                intent,
            },
        )
        .unwrap();
    };

    apply(
        1,
        ControlInput::Button {
            control_id: "nav-down".into(),
            pressed: true,
        },
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Down,
        },
    );
    apply(
        2,
        ControlInput::Relative {
            control_id: "encoder-two".into(),
            delta: 1,
        },
        CanonicalControlIntent::Encoder { index: 2 },
    );
    apply(
        3,
        ControlInput::Button {
            control_id: "nav-down".into(),
            pressed: false,
        },
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Down,
        },
    );
    for id in 4..=5 {
        for pressed in [true, false] {
            apply(
                id,
                ControlInput::Button {
                    control_id: "navigation-press".into(),
                    pressed,
                },
                CanonicalControlIntent::Navigation {
                    action: NavigationAction::Press,
                },
            );
        }
    }
    for (id, delta) in [(6, 1), (7, -1)] {
        apply(
            id,
            ControlInput::Relative {
                control_id: "encoder-2-secondary".into(),
                delta,
            },
            CanonicalControlIntent::SecondaryEncoder { index: 2 },
        );
    }
    let events = state
        .events
        .audit_events()
        .into_iter()
        .filter(|event| event.kind == "desk_action")
        .collect::<Vec<_>>();
    assert_eq!(events.len(), 6);
    for (event, expected) in events[2..].iter().zip(["press", "press", "right", "left"]) {
        assert_eq!(event.payload["value"], expected);
    }
    assert_eq!(events[0].payload["control"], "nav");
    assert_eq!(events[0].payload["value"], "down");
    assert_eq!(events[1].payload["control"], "encode/2");
    assert_eq!(events[1].payload["value"], "up");
    for event in events {
        assert_eq!(event.payload["path"], "desk");
        assert_eq!(event.payload["desk_id"], serde_json::json!(desk.id));
        assert_eq!(event.payload["source"], "extension");
        assert!(
            event.payload["value"].is_null() || event.payload["value"].is_string(),
            "DeskActionNotification only accepts string values"
        );
    }
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn canonical_extension_programmer_highlight_and_speed_controls_use_server_authority() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: light_core::SessionId::new(),
        token: "extension-controls".into(),
        connected: true,
        desk: desk.clone(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "main-surface".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };
    let apply = |input_id, control, intent| {
        extensions_runtime::apply_bound_control(
            &state,
            &host,
            &BoundControlInput {
                input: ControlInputEvent {
                    input_id,
                    occurred_at_micros: 200 + input_id,
                    control,
                },
                intent,
            },
        )
        .unwrap();
    };

    let _screen = state.sessions.register_operator_socket(session.id);
    apply(
        0,
        ControlInput::Button {
            control_id: "set".into(),
            pressed: true,
        },
        CanonicalControlIntent::ProgrammerKey {
            key: ProgrammerKey::Set,
        },
    );
    assert!(state.events.audit_events().iter().any(|event| {
        event.kind == "desk_action"
            && event.payload["action"] == "set"
            && event.payload["source"] == "extension"
    }));
    apply(
        1,
        ControlInput::Button {
            control_id: "one".into(),
            pressed: true,
        },
        CanonicalControlIntent::ProgrammerKey {
            key: ProgrammerKey::One,
        },
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "F1"
    );
    apply(
        2,
        ControlInput::Button {
            control_id: "shift".into(),
            pressed: true,
        },
        CanonicalControlIntent::Modifier {
            modifier: ModifierKey::Shift,
        },
    );
    apply(
        3,
        ControlInput::Button {
            control_id: "clear".into(),
            pressed: true,
        },
        CanonicalControlIntent::ProgrammerKey {
            key: ProgrammerKey::Clear,
        },
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "FREEZE"
    );
    apply(
        4,
        ControlInput::Button {
            control_id: "clear".into(),
            pressed: true,
        },
        CanonicalControlIntent::ProgrammerKey {
            key: ProgrammerKey::Clear,
        },
    );
    assert_eq!(
        state.programming.get(session.id).unwrap().command_line,
        "UNFREEZE"
    );
    apply(
        5,
        ControlInput::Button {
            control_id: "shift".into(),
            pressed: false,
        },
        CanonicalControlIntent::Modifier {
            modifier: ModifierKey::Shift,
        },
    );
    let key_phases = state
        .events
        .audit_events()
        .into_iter()
        .filter(|event| {
            event.kind == "command_key_phase"
                && event.payload["source"] == "extension"
                && event.payload["key"] == "SHIFT"
        })
        .map(|event| event.payload["phase"].as_str().unwrap().to_owned())
        .collect::<Vec<_>>();
    assert_eq!(key_phases, ["press", "release"]);
    apply(
        6,
        ControlInput::Button {
            control_id: "clear".into(),
            pressed: true,
        },
        CanonicalControlIntent::ProgrammerKey {
            key: ProgrammerKey::Clear,
        },
    );
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "");

    for (offset, action) in [
        HighlightControlAction::Toggle,
        HighlightControlAction::Next,
        HighlightControlAction::Previous,
        HighlightControlAction::All,
    ]
    .into_iter()
    .enumerate()
    {
        let input_id = 4 + (offset as u64 * 2);
        let control_id = format!("highlight-{action:?}").to_ascii_lowercase();
        apply(
            input_id,
            ControlInput::Button {
                control_id: control_id.clone(),
                pressed: true,
            },
            CanonicalControlIntent::Highlight { action },
        );
        apply(
            input_id + 1,
            ControlInput::Button {
                control_id,
                pressed: false,
            },
            CanonicalControlIntent::Highlight { action },
        );
    }
    let highlight_actions = state
        .events
        .audit_events()
        .into_iter()
        .filter(|event| event.kind == "highlight_changed" && event.payload["source"] == "extension")
        .map(|event| event.payload["action"].as_str().unwrap().to_owned())
        .collect::<Vec<_>>();
    assert_eq!(
        highlight_actions,
        ["toggle", "next", "previous", "all"],
        "only pressed edges route the four canonical Highlight actions"
    );

    apply(
        12,
        ControlInput::Absolute {
            control_id: "speed-a-level".into(),
            value: 0.25,
        },
        CanonicalControlIntent::SpeedGroup {
            group: 'A',
            control: light_extensions_contract::SpeedGroupControl::Level,
        },
    );
    assert_eq!(
        state
            .output
            .speed_group_snapshot(0, application_millis(&state))
            .speed_master_scale,
        0.25
    );
    assert!(state.events.audit_events().iter().any(|event| {
        event.kind == "speed_group_action"
            && event.payload["source"] == "extension"
            && event.payload["action"] == "level"
    }));
    for (index, group) in "ABCDE".chars().enumerate() {
        state.output.set_speed_group_scale_for_test(index, 0.25);
        for bpm in [1.0, 127.5, 500.0, 999.0] {
            apply(
                13,
                ControlInput::Absolute {
                    control_id: format!("speed-group-{}-encoder", index + 1),
                    value: ((bpm - 1.0) / 998.0) as f32,
                },
                CanonicalControlIntent::SpeedGroup {
                    group,
                    control: light_extensions_contract::SpeedGroupControl::Bpm,
                },
            );
            let snapshot = state
                .output
                .speed_group_snapshot(index, application_millis(&state));
            assert_eq!(snapshot.manual_bpm, bpm);
            assert_eq!(snapshot.speed_master_scale, 0.25);
        }
    }
    use light_extensions_contract::FadeTarget;
    for target in [FadeTarget::Programmer, FadeTarget::Cue, FadeTarget::Release] {
        apply(
            14,
            ControlInput::Absolute {
                control_id: target.path().into(),
                value: 0.25,
            },
            CanonicalControlIntent::FadeTime { target },
        );
    }
    let config = state.installation.configuration();
    assert_eq!(config.programmer_fade_millis, 5000);
    assert_eq!(config.sequence_master_fade_millis, 15000);
    assert_eq!(config.release_fade_millis, 15000);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn extension_programmer_keys_do_not_cross_an_active_show_transition() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: light_core::SessionId::new(),
        token: "extension-transition".into(),
        connected: true,
        desk: desk.clone(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "main-surface".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };
    let transition = state.active_show.acquire().await;

    let error = extensions_runtime::apply_bound_control(
        &state,
        &host,
        &BoundControlInput {
            input: ControlInputEvent {
                input_id: 1,
                occurred_at_micros: 200,
                control: ControlInput::Button {
                    control_id: "one".into(),
                    pressed: true,
                },
            },
            intent: CanonicalControlIntent::ProgrammerKey {
                key: ProgrammerKey::One,
            },
        },
    )
    .unwrap_err();

    assert!(error.detail.contains("active show is changing"));
    assert_eq!(state.programming.get(session.id).unwrap().command_line, "");
    drop(transition);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn extension_timecode_uses_the_exact_selected_authoritative_source() {
    let (state, data_dir) = test_state();
    let mut configuration = DeskConfiguration::default();
    configuration.timecode_source = TimecodeSourceSelection::External {
        source: "extension:de.tosklight.timecode:mtc-one".into(),
    };
    configuration.timecode_frame_rate = Some(DeskTimecodeFrameRate {
        numerator: 25,
        denominator: 1,
        drop_frame: false,
    });
    state
        .output
        .configure_timecode(configuration.timecode_router_config());
    extensions_runtime::ingest_extension_timecode(
        &state,
        &TimecodeEnvelope {
            extension_id: "de.tosklight.timecode".into(),
            extension_instance_id: "mtc-one".into(),
            received_at_micros: 1_800_000_000_000_000,
            sample: light_extensions_contract::TimecodeSample {
                sample_id: 1,
                observed_at_micros: 100,
                hours: 1,
                minutes: 2,
                seconds: 3,
                frames: 4,
                rate: light_extensions_contract::TimecodeRate::Fps25,
                drop_frame: false,
            },
        },
    )
    .unwrap();

    let (source, timecode) = state.output.timecode_status();
    assert_eq!(
        source.as_deref(),
        Some("extension:de.tosklight.timecode:mtc-one")
    );
    assert_eq!(timecode.unwrap().frames, 4);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn extension_feedback_context_reaches_the_desk_and_carries_show_generation() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let show = ShowEntry {
        is_base_show: false,
        id: light_core::ShowId::new(),
        name: "Feedback show".into(),
        path: data_dir.join("feedback.show").display().to_string(),
        revision: 19,
        updated_at: String::new(),
        created_at: None,
        last_loaded_at: None,
        revision_copy: None,
    };
    state.active_show.replace_current(Some(show.clone()));
    let context = |named: uuid::Uuid| HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: format!("{named}-surface"),
        desk_id: named.to_string(),
        source: "native_extension",
    };

    // A saved extension configuration naming a desk from before the collapse reaches this desk
    // rather than a missing one.
    let own = extensions_runtime::feedback_context(Some(&state), &context(desk.id));
    let legacy = extensions_runtime::feedback_context(Some(&state), &context(uuid::Uuid::new_v4()));
    assert_eq!(own.desk_id, desk.id.to_string());
    assert_eq!(legacy.desk_id, desk.id.to_string());
    let show_id = show.id.0.to_string();
    for feedback in [own, legacy] {
        assert_eq!(feedback.show_id.as_deref(), Some(show_id.as_str()));
        assert_eq!(feedback.show_generation, 19);
    }
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn canonical_extension_controls_never_act_through_a_read_only_visualizer_session() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    // A Hardware Controls app in Native Hardware mode watches extension health with a
    // read-only session; that session has no Programmer and must not own device input.
    let watcher = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: light_core::SessionId::new(),
        token: "native-hardware-watcher".into(),
        connected: true,
        desk: desk.clone(),
    };
    state.sessions.insert_session(watcher.clone());
    state.sessions.set_role(
        watcher.id,
        light_wire::v2::runtime::RuntimeSessionRole::Visualizer,
    );
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "main-surface".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };
    let press = |input_id, control_id: &str, key| {
        extensions_runtime::apply_bound_control(
            &state,
            &host,
            &BoundControlInput {
                input: ControlInputEvent {
                    input_id,
                    occurred_at_micros: 300 + input_id,
                    control: ControlInput::Button {
                        control_id: control_id.into(),
                        pressed: true,
                    },
                },
                intent: CanonicalControlIntent::ProgrammerKey { key },
            },
        )
    };

    let refused = press(1, "set", ProgrammerKey::Set).unwrap_err();
    assert!(
        refused
            .to_string()
            .contains("requires a connected desk session"),
        "{refused}"
    );

    let operator = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: light_core::SessionId::new(),
        token: "native-hardware-operator".into(),
        connected: true,
        desk: desk.clone(),
    };
    state.programming.start(operator.id);
    state.sessions.insert_session(operator.clone());
    let _screen = state.sessions.register_operator_socket(operator.id);
    press(2, "set", ProgrammerKey::Set).unwrap();
    press(3, "one", ProgrammerKey::One).unwrap();
    assert_eq!(
        state.programming.get(operator.id).unwrap().command_line,
        "F1"
    );
    assert!(state.programming.get(watcher.id).is_none());
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn extension_master_controls_cannot_cross_show_activation_commit() {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "activation-check".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };
    let master = BoundControlInput {
        input: ControlInputEvent {
            input_id: 1,
            occurred_at_micros: 100,
            control: ControlInput::Absolute {
                control_id: "grand-master".into(),
                value: 0.42,
            },
        },
        intent: CanonicalControlIntent::GrandMaster,
    };
    let blackout = BoundControlInput {
        input: ControlInputEvent {
            input_id: 2,
            occurred_at_micros: 101,
            control: ControlInput::Button {
                control_id: "blackout".into(),
                pressed: true,
            },
        },
        intent: CanonicalControlIntent::Blackout,
    };
    let before = state.output.control_projection();
    let events = state.events.audit_events().len();
    let commit = state.active_show.acquire_blocking();
    assert!(extensions_runtime::apply_bound_control(&state, &host, &master).is_err());
    assert!(extensions_runtime::apply_bound_control(&state, &host, &blackout).is_err());
    let rejected = state.output.control_projection();
    assert_eq!(rejected.revision, before.revision);
    assert_eq!(rejected.grand_master, before.grand_master);
    assert_eq!(rejected.blackout, before.blackout);
    assert_eq!(state.events.audit_events().len(), events);
    drop(commit);
    extensions_runtime::apply_bound_control(&state, &host, &master).unwrap();
    extensions_runtime::apply_bound_control(&state, &host, &blackout).unwrap();
    assert_eq!(state.output.control_projection().grand_master, 0.42);
    assert!(state.output.control_projection().blackout);
    drop(state);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn native_programmer_gestures_keep_the_down_modifier_and_cancel_unfinished_keys() {
    use CanonicalControlIntent::{CancelKey, Modifier, ProgrammerKey as Press};
    use ProgrammerKey::*;
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: light_core::SessionId::new(),
        token: "native-gestures".into(),
        connected: true,
        desk: desk.clone(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let host = HostControlContext {
        extension_id: "de.tosklight.surface".into(),
        extension_instance_id: "gesture-test".into(),
        desk_id: desk.id.to_string(),
        source: "native_extension",
    };
    let edge = |intent, pressed| {
        extensions_runtime::apply_bound_control(
            &state,
            &host,
            &BoundControlInput {
                input: ControlInputEvent {
                    input_id: 1,
                    occurred_at_micros: 0,
                    control: ControlInput::Button {
                        control_id: "key".into(),
                        pressed,
                    },
                },
                intent,
            },
        )
        .unwrap();
    };
    let button = |key, down| edge(Press { key }, down);
    let shift = |down| {
        edge(
            Modifier {
                modifier: ModifierKey::Shift,
            },
            down,
        )
    };
    let tap = |key| {
        button(key, true);
        button(key, false);
    };
    let text = || state.programming.get(session.id).unwrap().command_line;
    let count = |name: &str| {
        state
            .events
            .audit_events()
            .iter()
            .filter(|e| e.kind == "desk_action" && e.payload["action"] == name)
            .count()
    };
    let hold = |key| {
        button(key, true);
        state.extensions.expire_pending_keys();
        button(key, false);
        button(key, false);
    };
    hold(Record);
    hold(Group);
    assert_eq!(count("record-settings"), 1);
    assert_eq!(count("desk-groups"), 1);
    button(Preload, true);
    edge(CancelKey { key: Preload }, true);
    button(Preload, false);
    button(Preload, false);
    assert!(!state.programming.capture_mode(session.id).unwrap().blind);
    button(Preload, true);
    state.integrations.replace_osc_playback_runtime();
    button(Preload, false);
    assert!(!state.programming.capture_mode(session.id).unwrap().blind);
    shift(true);
    hold(Group);
    hold(Record);
    assert_eq!(count("desk-fixtures"), 1);
    assert_eq!(
        state
            .events
            .audit_events()
            .iter()
            .filter(|e| e.kind == "update_settings_requested")
            .count(),
        1
    );
    tap(Set);
    assert_eq!(text(), "ASSIGN");
    state
        .programming
        .set_command_line(session.id, String::new());
    button(Group, true);
    shift(false);
    button(Group, false);
    assert_eq!(text(), "FIXTURE");
    shift(true);
    tap(Group);
    shift(false);
    assert_eq!(text(), "DMX");
    state
        .programming
        .set_command_line(session.id, String::new());
    tap(Record);
    tap(Record);
    assert_eq!(text(), "RECORD ");
    assert_eq!(count("record-choice"), 1);
    let _screen = state.sessions.register_operator_socket(session.id);
    tap(Escape);
    tap(EncoderPlayback);
    tap(PageUp);
    tap(PageDown);
    for action in ["escape", "prog-playback"] {
        assert_eq!(count(action), 1);
    }
    for action in ["page-up", "page-down", "shift-down", "shift-up"] {
        assert_eq!(count(action), 2, "{action}");
    }
    let _ = std::fs::remove_dir_all(data_dir);
}
