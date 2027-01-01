fn test_control_desk() -> ControlDesk {
    ControlDesk {
        show_compact_encoders: false,
        hardware_led_brightness: 100,
        hardware_gooseneck_brightness: 100,
        hardware_gooseneck_color: 100,
        id: Uuid::nil(),
        name: "Test desk".into(),
        columns: 8,
        rows: 1,
        buttons: 3,
        surface_id: "main".into(),
    }
}

fn preload_test_playback(
    buttons: [light_playback::PlaybackButtonAction; 3],
) -> light_playback::PlaybackDefinition {
    light_playback::PlaybackDefinition {
        name: "Preload test".into(),
        target: light_playback::PlaybackTarget::CueList {
            cue_list_id: light_core::CueListId::new(),
        },
        buttons,
        button_count: 3,
        fader: light_playback::PlaybackFaderMode::Master,
        has_fader: true,
        footprint: light_playback::PlaybackFootprint::Normal,
        go_activates: true,
        auto_off: true,
        xfade_millis: 0,
        color: "#20c997".into(),
        flash_release: light_playback::FlashReleaseMode::ReleaseAll,
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    }
}

fn preload_atomicity_test_snapshot() -> EngineSnapshot {
    let first_cue_list_id = light_core::CueListId::new();
    let second_cue_list_id = light_core::CueListId::new();
    let cue_list = |id, name: &str| light_playback::CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id,
        name: name.into(),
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
    let playback = |number, target| light_playback::PlaybackDefinition {
        name: format!("Atomic Preload {number}"),
        target,
        buttons: [light_playback::PlaybackButtonAction::None; 3],
        button_count: 3,
        fader: light_playback::PlaybackFaderMode::Master,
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
    };
    EngineSnapshot {
        groups: vec![light_programmer::GroupDefinition {
            id: "front".into(),
            name: "Front".into(),
            ..Default::default()
        }]
        .into(),
        cue_lists: vec![
            cue_list(first_cue_list_id, "Atomic Preload A"),
            cue_list(second_cue_list_id, "Atomic Preload B"),
        ]
        .into(),
        playback_pages: vec![light_playback::PlaybackPage {
            number: 1,
            name: "Preload".into(),
            assignments: HashMap::from([
                (1, playback(1, light_playback::PlaybackTarget::CueList { cue_list_id: first_cue_list_id })),
                (2, playback(2, light_playback::PlaybackTarget::CueList { cue_list_id: second_cue_list_id })),
                (3, playback(3, light_playback::PlaybackTarget::Group { group_id: "front".into(), initial_master: None })),
            ]),
        }].into(),
        ..Default::default()
    }
}

fn preload_auto_off_test_snapshot() -> EngineSnapshot {
    let fixture = light_core::FixtureId::new();
    let mut snapshot = preload_atomicity_test_snapshot();
    let cue_lists = std::sync::Arc::make_mut(&mut snapshot.cue_lists);
    cue_lists[0].cues[0]
        .changes
        .push(light_playback::CueChange::set(
            fixture,
            light_core::AttributeKey("pan".into()),
            light_core::AttributeValue::Normalized(0.2),
        ));
    cue_lists[1].cues[0]
        .changes
        .push(light_playback::CueChange::set(
            fixture,
            light_core::AttributeKey("pan".into()),
            light_core::AttributeValue::Normalized(0.8),
        ));
    std::sync::Arc::make_mut(&mut snapshot.playback_pages)[0].assignments.get_mut(&1).unwrap().auto_off = true;
    snapshot
}

fn matter_test_snapshot() -> EngineSnapshot {
    let cue_list_id = light_core::CueListId::new();
    let cue_list = light_playback::CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: cue_list_id,
        name: "Matter look".into(),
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
    let definition = |number, has_fader| light_playback::PlaybackDefinition {
        name: format!("Matter playback {number}"),
        target: light_playback::PlaybackTarget::CueList { cue_list_id },
        buttons: [light_playback::PlaybackButtonAction::None; 3],
        button_count: 3,
        fader: light_playback::PlaybackFaderMode::Master,
        has_fader,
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
    };
    EngineSnapshot {
        cue_lists: vec![cue_list].into(),
        playback_pages: vec![
            light_playback::PlaybackPage {
                number: 1,
                name: "Main".into(),
                assignments: HashMap::from([(7, definition(26,false))]),
            },
            light_playback::PlaybackPage {
                number: 4,
                name: "Matter".into(),
                assignments: HashMap::from([(7, definition(25,true))]),
            },
        ]
        .into(),
        ..Default::default()
    }
}

#[test]
fn preload_capture_resolves_real_buttons_canonicalizes_temp_and_excludes_live_controls() {
    use light_playback::PlaybackButtonAction as Action;
    let playback = preload_test_playback([Action::Toggle, Action::Flash, Action::Go]);
    let button = |number, pressed| PoolPlaybackInput {
        button: Some(number),
        pressed: Some(pressed),
        ..PoolPlaybackInput::default()
    };
    assert_eq!(
        preload_capture_action(&playback, "button", &button(1, true)).unwrap(),
        Some("toggle")
    );
    assert_eq!(
        preload_capture_action(&playback, "button", &button(2, true)).unwrap(),
        None
    );
    assert_eq!(
        preload_capture_action(&playback, "button", &button(3, true)).unwrap(),
        Some("go")
    );
    assert_eq!(
        preload_capture_action(&playback, "button", &button(1, false)).unwrap(),
        None
    );
    let temp_playback = preload_test_playback([Action::Temp, Action::Flash, Action::Go]);
    assert_eq!(
        preload_capture_action_with_temp_state(&temp_playback, "button", &button(1, true), false,)
            .unwrap(),
        Some("temp-on")
    );
    assert_eq!(
        preload_capture_action_with_temp_state(&temp_playback, "button", &button(1, true), true,)
            .unwrap(),
        Some("temp-off")
    );
    assert_eq!(
        preload_capture_action(&playback, "temp-off", &button(1, false)).unwrap(),
        Some("temp-off")
    );
    for action in ["master", "master-absolute", "fader"] {
        assert_eq!(
            preload_capture_action(
                &playback,
                action,
                &PoolPlaybackInput {
                    value: Some(0.5),
                    ..PoolPlaybackInput::default()
                }
            )
            .unwrap(),
            None,
            "{action} must stay live",
        );
    }
    for (requested, retained) in [
        ("toggle", "toggle"),
        ("go", "go"),
        ("go-minus", "go-minus"),
        ("back", "go-minus"),
        ("off", "off"),
        ("on", "on"),
        ("temp-on", "temp-on"),
        ("temp-off", "temp-off"),
    ] {
        assert_eq!(
            preload_capture_action(&playback, requested, &PoolPlaybackInput::default()).unwrap(),
            Some(retained)
        );
    }
}

#[test]
fn preload_batch_keeps_permanent_dynamic_controls_in_operator_order() {
    use light_programmer::PreloadPlaybackQueueAction as Action;
    let address = light_playback::PlaybackAddress::new(2, 401).unwrap();
    let control_source = light_playback::PlaybackControlSource { surface_id: "pane:preload-test".into(), control_id: 7 };
    let pending = [Action::DynamicPause, Action::DynamicRestart, Action::DynamicDoubleSpeed, Action::DynamicHalfSpeed, Action::DynamicLearnSpeed]
        .into_iter().map(|action| light_programmer::PreloadPlaybackAction {
            address, origin_desk_id: None, action, control_source: control_source.clone(),
        }).collect::<Vec<_>>();
    let commands = preload_batch_commands(&pending).unwrap();
    assert!(commands.iter().all(|command| command.address == address && command.control_source == control_source));
    assert_eq!(commands.iter().map(|command| command.action).collect::<Vec<_>>(), vec![
        light_engine::PlaybackBatchAction::TogglePause,
        light_engine::PlaybackBatchAction::DynamicRestart,
        light_engine::PlaybackBatchAction::DynamicDoubleSpeed,
        light_engine::PlaybackBatchAction::DynamicHalfSpeed,
        light_engine::PlaybackBatchAction::DynamicLearnSpeed,
    ]);
}

#[test]
fn preload_rejects_a_late_invalid_action_without_publishing_earlier_actions() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "atomic-preload".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state
        .output
        .replace_snapshot(preload_atomicity_test_snapshot())
        .unwrap();
    assert!(state.programming.arm_preload(session.id, true));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 1).unwrap(), light_programmer::PreloadPlaybackQueueAction::Go, light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 }, None));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 3).unwrap(), light_programmer::PreloadPlaybackQueueAction::On, light_playback::PlaybackControlSource { surface_id: "pane:preload-test".into(), control_id: 3 }, None));
    let programmer_before = state.programming.get(session.id).unwrap();

    let error = commit_preload(&state, &session).unwrap_err();

    assert!(error.contains("group playback"), "{error}");
    assert!(state.output.playback_runtime().is_empty());
    let programmer_after = state.programming.get(session.id).unwrap();
    assert_eq!(
        programmer_after.preload_playback_pending,
        programmer_before.preload_playback_pending
    );
    assert_eq!(programmer_after.blind, programmer_before.blind);
    assert!(
        state
            .events
            .audit_events()
            .iter()
            .all(|event| event.kind != "preload_committed")
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn committed_preload_publishes_the_exact_typed_playback_change() {
    assert_preload_typed_exclusion_change(1, 402);
}

#[test]
fn committed_preload_publishes_cross_page_exclusion_release_before_activation() {
    assert_preload_typed_exclusion_change(2, 402);
}

fn assert_preload_typed_exclusion_change(peer_page: u8, peer_number: u16) {
    let (state, data_dir) = test_state();
    let desk = state.installation.desk().unwrap();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "typed-preload".into(),
        connected: true,
        desk,
    };
    state.programming.start(session.id);
    let mut snapshot = preload_atomicity_test_snapshot();
    let incoming = snapshot.playback_pages[0].assignments[&1].clone();
    let peer = snapshot.playback_pages[0].assignments[&2].clone();
    std::sync::Arc::make_mut(&mut snapshot.playback_pages)[0].assignments.insert(401, incoming);
    if peer_page == 1 {
        std::sync::Arc::make_mut(&mut snapshot.playback_pages)[0].assignments.insert(peer_number, peer);
    } else {
        std::sync::Arc::make_mut(&mut snapshot.playback_pages).push(light_playback::PlaybackPage {
            number: peer_page, name: "Peer page".into(), assignments: HashMap::from([(peer_number, peer)]),
        });
    }
    snapshot.playback_solo_regions = vec![light_playback::PlaybackSoloRegion {
        color: None,
        id: Uuid::new_v4(), name: "Preload Solo".into(),
        members: vec![light_playback::PlaybackAddress::new(1, 401).unwrap(), light_playback::PlaybackAddress::new(peer_page, peer_number).unwrap()],
    }].into();
    state.output.replace_snapshot(snapshot).unwrap();
    let show = state.installation.upsert_show("Preload Solo", &data_dir.join("shows/preload-solo.show").display().to_string(), false).unwrap();
    state.active_show.replace_current(Some(show));
    let prepared = state
        .output
        .prepare_playback_batch(
            &[light_engine::PlaybackBatchCommand {
                address: light_playback::PlaybackAddress::new(peer_page, peer_number).unwrap(),
                control_source: light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 },
                action: light_engine::PlaybackBatchAction::On,
                activation_origin: None,
            }],
            chrono::Utc::now(),
            0,
        )
        .unwrap();
    state
        .output
        .install_prepared_playback_batch(prepared)
        .unwrap();
    assert!(state.programming.arm_preload(session.id, true));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 401).unwrap(), light_programmer::PreloadPlaybackQueueAction::On, light_playback::PlaybackControlSource { surface_id: "pane:preload-test".into(), control_id: 401 }, None));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 401).unwrap(), light_programmer::PreloadPlaybackQueueAction::Go, light_playback::PlaybackControlSource { surface_id: "pane:preload-test".into(), control_id: 401 }, None));

    let response = commit_preload(&state, &session).unwrap();

    assert_eq!(
        response["playback_actions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|action| action["action"].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["on", "go"]
    );
    assert_eq!(
        response["playback_event_sequences"],
        serde_json::json!([1, 2, 3, 4])
    );
    let light_application::EventReplay::Events(events) = state
        .events
        .replay(0, &light_application::EventFilter::default())
    else {
        panic!("committed Preload should retain its semantic event");
    };
    assert_eq!(events.len(), 4);
    let identity = |page, position| light_application::PlaybackRuntimeIdentity::Playback(light_playback::PlaybackAddress::new(page, position).unwrap());
    for (event, (expected_identity, expected_enabled)) in events.iter().zip([
        (
            identity(1, 2),
            false,
        ),
        (identity(peer_page, peer_number), false),
        (
            identity(1, 1),
            true,
        ),
        (identity(1, 401), true),
    ]) {
        assert_eq!(
            event.source,
            light_application::EventSource::Action(light_application::ActionSource::UserInterface)
        );
        let light_application::ApplicationEvent::Playback(
            light_application::PlaybackEvent::RuntimeChanged(change),
        ) = &event.payload
        else {
            panic!("expected a typed Playback runtime change");
        };
        assert_eq!(change.projection.identity, expected_identity);
        if expected_identity == identity(1, 401) {
            assert_eq!(
                change.transition.as_ref().unwrap().cause,
                light_application::PlaybackTransitionCause::Go
            );
        }
        assert_eq!(
            change.projection.cue_list_runtime().unwrap().enabled,
            expected_enabled
        );
    }
    assert!(
        events
            .iter()
            .all(|event| event.correlation_id == events[0].correlation_id)
    );
    assert_eq!(
        state
            .events
            .audit_events()
            .iter()
            .filter(|event| event.kind == "playback_exclusion_applied")
            .count(),
        1
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn staged_preload_applies_solo_without_mutating_the_source_engine() {
    let (state, data_dir) = test_state();
    let first = light_playback::PlaybackAddress::new(1, 1).unwrap();
    let second = light_playback::PlaybackAddress::new(1, 2).unwrap();
    let source = light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 };
    let mut snapshot = preload_atomicity_test_snapshot();
    snapshot.playback_solo_regions = vec![light_playback::PlaybackSoloRegion {
        color: None,
        id: Uuid::new_v4(), name: "Preload Solo".into(), members: vec![first, second],
    }].into();
    state.output.replace_snapshot(snapshot).unwrap();
    state.output.execute_playback(EnginePlaybackCommand::Playback {
        address: second, action: light_engine::PlaybackAction::On, control_source: source.clone(), activation_origin: None,
    }).unwrap();
    let pending = vec![light_programmer::PreloadPlaybackAction {
        address: first, origin_desk_id: None, action: light_programmer::PreloadPlaybackQueueAction::On, control_source: source,
    }];
    let commands = preload_batch_commands(&pending).unwrap();
    let prepared = state.output.prepare_playback_batch(&commands, chrono::Utc::now(), 0).unwrap();
    let actions = staged_preload_actions(&pending, &prepared, 0);
    let unchanged = state.output.playback_runtime();
    assert!(unchanged.iter().any(|runtime| runtime.playback_address == Some(second) && runtime.enabled));
    assert!(unchanged.iter().all(|runtime| runtime.playback_address != Some(first)));
    state.output.install_prepared_playback_batch(prepared).unwrap();
    let result = state.output.playback_runtime();
    assert!(result.iter().any(|runtime| runtime.playback_address == Some(first) && runtime.enabled));
    assert!(result.iter().all(|runtime| runtime.playback_address != Some(second) || !runtime.enabled));
    assert_eq!(actions[0].released_playbacks, vec![second]);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn committed_preload_publishes_auto_off_before_the_activating_playback() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "preload-auto-off".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    state
        .output
        .replace_snapshot(preload_auto_off_test_snapshot())
        .unwrap();
    let show = state
        .installation
        .upsert_show(
            "Preload auto-off",
            &data_dir
                .join("shows/preload-auto-off.show")
                .display()
                .to_string(),
            false,
        )
        .unwrap();
    state.active_show.replace_current(Some(show));
    state
        .output
        .execute_playback(EnginePlaybackCommand::Playback {
            address: light_playback::PlaybackAddress::new(1, 1).unwrap(),
            action: light_engine::PlaybackAction::On,
            control_source: light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 },
            activation_origin: None,
        })
        .unwrap();
    assert!(state.programming.arm_preload(session.id, true));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 2).unwrap(), light_programmer::PreloadPlaybackQueueAction::Go, light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 2 }, None));

    let response = commit_preload(&state, &session).unwrap();

    assert_eq!(
        response["playback_event_sequences"],
        serde_json::json!([1, 2])
    );
    let light_application::EventReplay::Events(events) = state
        .events
        .replay(0, &light_application::EventFilter::default())
    else {
        panic!("committed Preload should retain auto-off and target events");
    };
    let states = events
        .iter()
        .map(|event| {
            let light_application::ApplicationEvent::Playback(
                light_application::PlaybackEvent::RuntimeChanged(change),
            ) = &event.payload
            else {
                panic!("expected Playback runtime events");
            };
            (
                match change.projection.identity { light_application::PlaybackRuntimeIdentity::Playback(address) => address.position(), _ => panic!("expected exact playback address") },
                change.projection.cue_list_runtime().unwrap().enabled,
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(states, vec![(1, false), (2, true)]);
    assert_eq!(events[0].correlation_id, events[1].correlation_id);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn explicit_page_preload_keeps_captured_address_after_selected_page_changes() {
    let (state, data_dir) = test_state();
    let session = Session { capability: light_core::SurfaceCapability::Programming, id: SessionId::new(), token: "explicit-preload-page".into(), connected: true, desk: state.installation.desk().unwrap() };
    state.programming.start(session.id);
    let mut snapshot = preload_atomicity_test_snapshot();
    let mut independent = snapshot.cue_lists[0].clone();
    independent.id = light_core::CueListId::new();
    let target = independent.id;
    std::sync::Arc::make_mut(&mut snapshot.cue_lists).push(independent);
    let incoming = light_playback::PlaybackAddress::new(2, 1).unwrap();
    let peer = light_playback::PlaybackAddress::new(1, 2).unwrap();
    std::sync::Arc::make_mut(&mut snapshot.playback_pages).push(light_playback::PlaybackPage {
        number: 2, name: "Explicit".into(), assignments: HashMap::from([(1, light_playback::PlaybackDefinition::new_cue_list("Independent", target))]),
    });
    snapshot.playback_solo_regions = vec![light_playback::PlaybackSoloRegion {
        color: None,
        id: Uuid::new_v4(), name: "Main only".into(), members: vec![light_playback::PlaybackAddress::new(1, 1).unwrap(), peer],
    }].into();
    state.output.replace_snapshot(snapshot).unwrap();
    let show = state.installation.upsert_show("Explicit Preload page", &data_dir.join("shows/explicit-preload-page.show").display().to_string(), false).unwrap();
    state.active_show.replace_current(Some(show));
    let source = light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 };
    state.output.execute_playback(EnginePlaybackCommand::Playback { address: peer, action: light_engine::PlaybackAction::On, control_source: source.clone(), activation_origin: None }).unwrap();
    assert!(state.programming.arm_preload(session.id, true));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, incoming, light_programmer::PreloadPlaybackQueueAction::Go, source.clone(), None));
    state.installation.set_playback_surface_page(session.desk.id, "main", 3).unwrap();
    let response = commit_preload(&state, &session).unwrap();
    assert_eq!(response["playback_actions"][0]["address"], serde_json::json!({"page": 2, "position": 1}));
    assert_eq!(response["playback_actions"][0]["control_source"], serde_json::to_value(source).unwrap());
    assert_eq!(response["playback_event_sequences"], serde_json::json!([1]));
    let enabled = state.output.playback_runtime().into_iter().filter(|runtime| runtime.enabled).filter_map(|runtime| runtime.playback_address).collect::<std::collections::BTreeSet<_>>();
    assert_eq!(enabled, std::collections::BTreeSet::from([incoming, peer]));
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn real_go_queue_only_dynamic_on_is_immediately_active_and_persists_without_sampling() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "go-queue-only-dynamic".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    let fixture = light_core::FixtureId::new();
    let mut dynamic = command_test_dynamic(Uuid::new_v4(), 1);
    dynamic.target_binding = light_dynamics::DynamicTargetBinding::FrozenTargets {
        targets: vec![fixture],
    };
    let controller_id = light_playback::dynamic_playback_controller_id(dynamic.id);
    let mut playback = preload_test_playback([light_playback::PlaybackButtonAction::None; 3]);
    playback.target = light_playback::PlaybackTarget::Dynamic {
        assignment: light_playback::DynamicPlaybackAssignment {
            dynamic: light_dynamics::DynamicReference {
                dynamic_id: Some(dynamic.id),
                last_known_pool_number: dynamic.pool_number,
                embedded_fallback: light_dynamics::DynamicDefinitionSnapshot {
                    definition: Arc::new(dynamic.clone()),
                },
            },
            revision: 1,
            target_scope: None,
            fader_mode: light_playback::DynamicPlaybackFaderMode::SizeAndMaster,
            priority: 0,
            activation_override: None,
            resume_policy: light_playback::DynamicPlaybackResumePolicy::FollowDynamic,
            local_speed_multiplier: light_dynamics::Rational::ONE,
            learned_duration_millis: None,
            crossfade_non_intensity: false,
            auto_off_at_zero: false,
            auto_off_flash_release: false,
            auto_off_full_control: true,
        },
    };
    state
        .output
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![operational_fixture(fixture)].into(),
            dynamics: vec![dynamic].into(),
            playback_pages: vec![light_playback::PlaybackPage { number: 1, name: "Dynamic".into(), assignments: HashMap::from([(1, playback)]) }].into(),
            ..Default::default()
        })
        .unwrap();
    let show = state
        .installation
        .upsert_show(
            "GO queue-only Dynamic",
            &data_dir
                .join("shows/go-queue-only-dynamic.show")
                .display()
                .to_string(),
            false,
        )
        .unwrap();
    state.active_show.replace_current(Some(show.clone()));
    assert!(state.programming.arm_preload(session.id, true));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 1).unwrap(), light_programmer::PreloadPlaybackQueueAction::On, light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 }, None));
    assert!(
        state
            .programming
            .get(session.id)
            .unwrap()
            .preload_dynamic_pending
            .is_empty(),
        "the old pending-Programmer-row detector would classify this GO as no Dynamic change"
    );
    assert!(state.output.dynamic_runtime_snapshot().instances.is_empty());
    let persistence_before = state.output.runtime_persistence_attempts();
    commit_preload(&state, &session).unwrap();
    // No output tick, render or warm reconciliation is performed between GO and these reads.
    let runtime = state.output.dynamic_runtime_snapshot();
    assert_eq!(runtime.instances.len(), 1);
    assert_eq!(runtime.instances[0].controllers[0].id, controller_id);
    assert_eq!(
        state.output.runtime_persistence_attempts(),
        persistence_before + 1
    );
    let persisted = state
        .installation
        .setting(&output_runtime_setting(show.id))
        .unwrap()
        .unwrap();
    assert!(persisted.contains(&controller_id.to_string()));
    let light_application::EventReplay::Events(events) = state
        .events
        .replay(0, &light_application::EventFilter::default())
    else {
        panic!("GO event history should be retained")
    };
    let projected = events
        .iter()
        .filter_map(|event| match &event.payload {
            light_application::ApplicationEvent::Playback(
                light_application::PlaybackEvent::RuntimeChanged(change),
            ) if change.projection.identity == light_application::PlaybackRuntimeIdentity::Playback(light_playback::PlaybackAddress::new(1, 1).unwrap()) => Some(&change.projection),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(projected.len(), 1);
    let light_application::PlaybackTargetProjection::Dynamic {
        runtime: Some(projected),
        ..
    } = &projected[0].target
    else {
        panic!("queue-only GO must publish actual Dynamic runtime feedback")
    };
    assert_eq!(
        projected.state,
        light_application::DynamicPlaybackRuntimeState::Active
    );
    assert_eq!(projected.controller_id, controller_id);
    assert_eq!(projected.instance_id, Some(runtime.instances[0].id));
    assert!(
        state
            .programming
            .get(session.id)
            .unwrap()
            .preload_playback_pending
            .is_empty()
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn real_go_rejects_invalid_pending_owner_after_activation_and_restores_programmer_queue_and_live() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "go-invalid-final-owner".into(),
        connected: true,
        desk: test_control_desk(),
    };
    state.programming.start(session.id);
    let definition = command_test_dynamic(Uuid::new_v4(), 1);
    let mut snapshot = preload_atomicity_test_snapshot();
    snapshot.dynamics = vec![definition.clone()].into();
    state.output.replace_snapshot(snapshot).unwrap();
    assert!(state.programming.arm_preload(session.id, true));
    assert!(state.programming.queue_preload_playback_action_with_origin(session.id, light_playback::PlaybackAddress::new(1, 1).unwrap(), light_programmer::PreloadPlaybackQueueAction::Go, light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 }, None));
    // Restore a legacy retained row directly. The queue itself is valid; only the new strict
    // final-owner reconciliation after activation can reject this negative Dynamic size.
    let mut programmer = state.programming.get(session.id).unwrap();
    programmer.preload_dynamic_pending = Arc::new(vec![light_dynamics::DynamicAddressValue {
        fixture_id: light_core::FixtureId::new(),
        attribute: light_core::AttributeKey::intensity(),
        value: light_dynamics::DynamicSemanticValue::DynamicOn {
            instance_link: Uuid::new_v4(),
            dynamic: light_dynamics::DynamicReference {
                dynamic_id: Some(definition.id),
                last_known_pool_number: 1,
                embedded_fallback: light_dynamics::DynamicDefinitionSnapshot {
                    definition: Arc::new(definition.clone()),
                },
            },
            lane_id: definition.lanes[0].id,
            overrides: light_dynamics::DynamicInstanceOverrides {
                size: -1.0,
                speed_multiplier: light_dynamics::Rational::ONE,
                phase_offset_degrees: 0.0,
            },
            timing: light_dynamics::DynamicValueTiming::default(),
        },
        programmer_order: 1,
        changed_at_millis: 1,
    }]);
    state.programming.programmers().restore(programmer);
    let before = state.programming.get(session.id).unwrap();
    let programmer_before = serde_json::to_value(&before).unwrap();
    let runtime_before = state.output.dynamic_runtime_snapshot();
    let playback_before = serde_json::to_value(state.output.playback_runtime()).unwrap();
    let persistence_before = state.output.runtime_persistence_attempts();
    let events_before = state.events.audit_events().len();
    // Prove the ordinary prepared Playback batch is valid, so this is not the existing
    // early-invalid-queue regression. This preparation has no publication side effects.
    let _validated_queue = state
        .output
        .prepare_playback_batch(
            &[light_engine::PlaybackBatchCommand {
                address: light_playback::PlaybackAddress::new(1, 1).unwrap(),
                control_source: light_playback::PlaybackControlSource { surface_id: "main".into(), control_id: 1 },
                action: light_engine::PlaybackBatchAction::Go,
                activation_origin: None,
            }],
            state.programming.clock().now(),
            0,
        )
        .unwrap();
    let error = commit_preload(&state, &session).unwrap_err();
    assert!(
        error.contains("size") || error.contains("controller"),
        "strict final owner error: {error}"
    );
    assert_eq!(
        serde_json::to_value(state.programming.get(session.id).unwrap()).unwrap(),
        programmer_before
    );
    assert_eq!(state.output.dynamic_runtime_snapshot(), runtime_before);
    assert_eq!(
        serde_json::to_value(state.output.playback_runtime()).unwrap(),
        playback_before
    );
    assert_eq!(
        state.output.runtime_persistence_attempts(),
        persistence_before
    );
    assert_eq!(state.events.audit_events().len(), events_before);
    let after = state.programming.get(session.id).unwrap();
    assert_eq!(
        after.preload_dynamic_pending,
        before.preload_dynamic_pending
    );
    assert_eq!(
        after.preload_playback_pending,
        before.preload_playback_pending
    );
    assert!(after.blind);
    assert!(after.preload_dynamic_active.is_empty());
    let _ = std::fs::remove_dir_all(data_dir);
}

#[path = "preload_solo_timecode_tests.rs"]
mod preload_solo_timecode_tests;
