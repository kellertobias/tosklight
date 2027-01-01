use super::*;

#[test]
fn mapped_cue_action_publishes_one_osc_transition_per_exact_and_aggregate_identity() {
    let (state, data_dir) = test_state();
    let cue_list = mapped_test_cue_list();
    let cue_list_id = cue_list.id;
    state
        .output
        .replace_snapshot(EngineSnapshot {
            cue_lists: vec![cue_list].into(),
            control_mappings: vec![osc_mapping(ControlAction::CueGo { cue_list_id })].into(),
            ..EngineSnapshot::default()
        })
        .unwrap();

    handle_control_event(
        &state,
        ControlEvent::Osc {
            address: "/mapped/cue".into(),
            arguments: Vec::new(),
            source: Some("127.0.0.1:19000".into()),
        },
    );

    let active = state.output.active_playbacks();
    assert_eq!(active.len(), 1);
    assert_eq!(active[0].current_cue_number, Some(cue("1")));
    let light_application::EventReplay::Events(events) = state.events.replay(
        0,
        &light_application::EventFilter::default()
            .with_object(light_application::EventObject::cue_list(cue_list_id.0)),
    ) else {
        panic!("mapped Cue event should be retained");
    };
    // The Cuelist aggregate and the exact direct owner are independent subscribers. One
    // OSC action publishes each identity once; only its primary event owns the GO.
    assert_eq!(events.len(), 2);
    let mut changes = Vec::new();
    for event in &events {
        assert_eq!(event.desk_id, None);
        assert_eq!(
            event.source,
            light_application::EventSource::Action(light_application::ActionSource::Osc)
        );
        assert_eq!(event.correlation_id, events[0].correlation_id);
        let light_application::ApplicationEvent::Playback(
            light_application::PlaybackEvent::RuntimeChanged(change),
        ) = &event.payload
        else {
            panic!("mapped Cue event must be a runtime projection");
        };
        changes.push(change.as_ref());
    }
    for identity in [
        light_application::PlaybackRuntimeIdentity::CueList(cue_list_id),
        light_application::PlaybackRuntimeIdentity::DirectCueList(cue_list_id),
    ] {
        assert_eq!(
            changes
                .iter()
                .filter(|change| change.projection.identity == identity)
                .count(),
            1,
            "each subscriber identity receives exactly one projection"
        );
    }
    let aggregate = changes
        .iter()
        .find(|change| {
            change.projection.identity
                == light_application::PlaybackRuntimeIdentity::CueList(cue_list_id)
        })
        .unwrap();
    let direct = changes
        .iter()
        .find(|change| {
            change.projection.identity
                == light_application::PlaybackRuntimeIdentity::DirectCueList(cue_list_id)
        })
        .unwrap();
    assert!(
        direct.transition.is_none(),
        "related owner feedback does not execute another GO"
    );
    let transition = aggregate.transition.as_ref().expect("GO advances one Cue");
    assert_eq!(transition.cue_list_id, cue_list_id.0);
    assert_eq!(
        transition.cause,
        light_application::PlaybackTransitionCause::Go
    );
    assert_eq!(transition.current.as_ref().unwrap().number, cue("1"));
    for change in &changes {
        let runtime = change.projection.cue_list_runtime().unwrap();
        assert!(runtime.enabled);
        assert_eq!(
            runtime.owner,
            Some(light_application::PlaybackRuntimeIdentity::DirectCueList(
                cue_list_id
            ))
        );
        assert_eq!(runtime.current, transition.current);
        assert_eq!(runtime.transition_ordinal, transition.transition_ordinal);
    }
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn mapped_global_output_respects_the_osc_desk_alias_lock() {
    let (state, data_dir) = test_state();
    // A legacy desk record; a session logging in on one joins the desk all the same.
    let _wing = state.installation.desk().unwrap();
    state
        .output
        .replace_snapshot(EngineSnapshot {
            control_mappings: vec![
                light_control::ControlMapping {
                    name: "Wing blackout".into(),
                    enabled: true,
                    trigger: light_control::ControlTrigger::Osc {
                        address: "/light/wing/mapped-blackout".into(),
                    },
                    action: ControlAction::Blackout { enabled: true },
                },
                light_control::ControlMapping {
                    name: "Wing Grand Master".into(),
                    enabled: true,
                    trigger: light_control::ControlTrigger::Osc {
                        address: "/light/wing/mapped-blackout".into(),
                    },
                    action: ControlAction::GrandMaster { level: 0.35 },
                },
            ]
            .into(),
            ..EngineSnapshot::default()
        })
        .unwrap();
    write_desk_lock(
        &state,
        &DeskLockConfiguration {
            locked: true,
            ..DeskLockConfiguration::default()
        },
    )
    .unwrap();

    let event = || ControlEvent::Osc {
        address: "/light/wing/mapped-blackout".into(),
        arguments: vec![OscArgument::Bool(true)],
        source: Some("127.0.0.1:19000".into()),
    };
    handle_control_event(&state, event());
    assert!(!state.output.control_projection().blackout);
    assert_eq!(state.events.latest_sequence(), 0);

    write_desk_lock(&state, &DeskLockConfiguration::default()).unwrap();
    handle_control_event(&state, event());
    assert!(state.output.control_projection().blackout);
    assert_eq!(state.output.control_projection().grand_master, 0.35);
    assert_eq!(state.events.latest_sequence(), 1);
    let light_application::EventReplay::Events(events) = state.events.replay(
        0,
        &light_application::EventFilter::default()
            .with_object(light_application::EventObject::global_output()),
    ) else {
        panic!("mapped output event should be retained");
    };
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].desk_id, None);
    assert_eq!(
        events[0].source,
        light_application::EventSource::Action(light_application::ActionSource::Osc)
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn configured_grand_master_playback_keeps_playback_and_output_events() {
    let (state, data_dir) = test_state();
    state
        .output
        .replace_snapshot(EngineSnapshot {
            playback_pages: vec![light_playback::PlaybackPage {
                number: 1,
                name: "Main".into(),
                assignments: std::collections::HashMap::from([(
                    7,
                    mapped_test_playback(7, light_playback::PlaybackTarget::GrandMaster),
                )]),
            }]
            .into(),
            ..EngineSnapshot::default()
        })
        .unwrap();
    let context =
        light_application::ActionContext::system(Uuid::nil(), light_application::ActionSource::Osc);
    playback_service::execute(
        &state,
        None,
        None,
        context.clone(),
        light_application::PlaybackCommand {
            address: light_application::PlaybackAddress::Playback(
                light_playback::PlaybackAddress::new(1, 7).unwrap(),
            ),
            action: light_application::PlaybackAction::Master(
                light_application::PlaybackLevel::new(0.6),
            ),
            control_source: light_playback::PlaybackControlSource {
                surface_id: "main".into(),
                control_id: 7,
            },
        },
    )
    .unwrap();

    let light_application::EventReplay::Events(events) = state.events.replay(
        0,
        &light_application::EventFilter::default().with_object(
            light_application::EventObject::playback(
                light_playback::PlaybackAddress::new(1, 7).unwrap(),
            ),
        ),
    ) else {
        panic!("Grand Master playback event should be retained");
    };
    assert_eq!(events.len(), 1);
    assert!(matches!(
        &events[0].payload,
        light_application::ApplicationEvent::Playback(_)
    ));
    let light_application::EventReplay::Events(output_events) = state.events.replay(
        0,
        &light_application::EventFilter::default()
            .with_object(light_application::EventObject::global_output()),
    ) else {
        panic!("complete retained history should replay");
    };
    assert_eq!(output_events.len(), 1);
    assert_eq!(
        output_events[0].source,
        light_application::EventSource::Action(light_application::ActionSource::Osc)
    );
    let light_application::ApplicationEvent::Output(
        light_application::OutputEvent::RuntimeChanged(change),
    ) = &output_events[0].payload
    else {
        panic!("expected output-runtime event");
    };
    assert_eq!(change.projection.revision, 1);
    assert_eq!(change.projection.grand_master, 0.6);

    playback_service::execute(
        &state,
        None,
        None,
        context,
        light_application::PlaybackCommand {
            address: light_application::PlaybackAddress::Playback(
                light_playback::PlaybackAddress::new(1, 7).unwrap(),
            ),
            action: light_application::PlaybackAction::Blackout { pressed: true },
            control_source: light_playback::PlaybackControlSource {
                surface_id: "main".into(),
                control_id: 7,
            },
        },
    )
    .unwrap();
    let light_application::EventReplay::Events(output_events) = state.events.replay(
        0,
        &light_application::EventFilter::default()
            .with_object(light_application::EventObject::global_output()),
    ) else {
        panic!("complete retained history should replay");
    };
    assert_eq!(output_events.len(), 2);
    let light_application::ApplicationEvent::Output(
        light_application::OutputEvent::RuntimeChanged(change),
    ) = &output_events[1].payload
    else {
        panic!("expected output-runtime event");
    };
    assert_eq!(change.projection.revision, 2);
    assert!(change.projection.blackout);
    let _ = std::fs::remove_dir_all(data_dir);
}

fn osc_mapping(action: ControlAction) -> light_control::ControlMapping {
    light_control::ControlMapping {
        name: "Mapped Cue".into(),
        enabled: true,
        trigger: light_control::ControlTrigger::Osc {
            address: "/mapped/cue".into(),
        },
        action,
    }
}

fn mapped_test_cue_list() -> light_playback::CueList {
    light_playback::CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: light_core::CueListId::new(),
        name: "Mapped".into(),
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
    }
}

fn mapped_test_playback(
    number: u16,
    target: light_playback::PlaybackTarget,
) -> light_playback::PlaybackDefinition {
    light_playback::PlaybackDefinition {
        name: format!("Playback {number}"),
        buttons: light_playback::PlaybackDefinition::default_buttons(&target),
        button_count: 3,
        fader: light_playback::PlaybackDefinition::default_fader(&target),
        has_fader: true,
        footprint: light_playback::PlaybackFootprint::Normal,
        go_activates: true,
        auto_off: true,
        xfade_millis: 0,
        color: "#20c997".into(),
        flash_release: light_playback::FlashReleaseMode::default(),
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
        target,
    }
}
