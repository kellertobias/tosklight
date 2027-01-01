struct CommandContractScenario {
    state: AppState,
    session: Session,
    data_dir: PathBuf,
    show_path: PathBuf,
    show_id: light_core::ShowId,
}

impl CommandContractScenario {
    fn new() -> Self {
    let (state, data_dir) = test_state();
    let control_desk = state.installation.desk().unwrap();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "test".into(),
        connected: true,
        desk: control_desk,
    };
    state.sessions.insert_session(session.clone());
    state.programming.start(session.id);
    let show_path = data_dir.join("shows/commands.show");
    let show_id = initialise_show(&show_path, "Commands").unwrap();
    let entry = ShowEntry {
        is_base_show: false,
        id: show_id,
        name: "Commands".into(),
        path: show_path.display().to_string(),
        revision: 0,
        updated_at: String::new(),
        created_at: None,
        last_loaded_at: None,
        revision_copy: None,
    };
    let store = ActiveShowRepository::open(&show_path).unwrap();
    let group = light_programmer::GroupDefinition {
        id: "1".into(),
        name: "Group 1".into(),
        ..Default::default()
    };
    store
        .put_object("group", "1", &serde_json::to_value(group).unwrap(), 0)
        .unwrap();
    state.active_show.replace_current(Some(entry.clone()));
    state
        .output.replace_snapshot(load_engine_snapshot(&entry).unwrap())
        .unwrap();
        Self {
            state,
            session,
            data_dir,
            show_path,
            show_id,
        }
    }

    fn verify_group_and_preset_contract(&self) {
    execute_programmer_command(&self.state, &self.session, "GROUP 1 DIV 2 + 1").unwrap();
    execute_programmer_command(&self.state, &self.session, "GROUP 1 AT 50 DELAY 1 TIME 2")
        .unwrap();
    let programmer = self.state.programming.get(self.session.id).unwrap();
    let timed_group = &programmer.group_values["1"][&light_core::AttributeKey::intensity()];
    assert_eq!(timed_group.fade_millis, Some(2_000));
    assert_eq!(timed_group.delay_millis, Some(1_000));

    let preset_fixture = light_core::FixtureId::new();
    self.state.programming.set(
        self.session.id,
        preset_fixture,
        light_core::AttributeKey("gobo.1".into()),
        light_core::AttributeValue::Normalized(0.4),
    );
    execute_programmer_command(&self.state, &self.session, "RECORD 0.1").unwrap();
    execute_programmer_command(&self.state, &self.session, "RECORD 1.1").unwrap();
    let intensity_preset: light_programmer::Preset = serde_json::from_value(
        ActiveShowRepository::open(&self.show_path)
            .unwrap()
            .objects("preset")
            .unwrap()
            .into_iter()
            .find(|object| object.id == "1.1")
            .unwrap()
            .body,
    )
    .unwrap();
    assert_eq!(
        intensity_preset.family,
        light_programmer::PresetFamily::Intensity
    );
    assert!(intensity_preset.values.values().all(|attributes| {
        attributes
            .keys()
            .all(light_core::AttributeKey::is_intensity)
    }));
    execute_programmer_command(
        &self.state,
        &self.session,
        "DELETE INTENSITY PRESET 1",
    )
    .unwrap();
    execute_programmer_command(
        &self.state,
        &self.session,
        "COPY ALL PRESET 1 AT ALL PRESET 2",
    )
    .unwrap();
    execute_programmer_command(
        &self.state,
        &self.session,
        "MOVE ALL PRESET 2 AT ALL PRESET 3",
    )
    .unwrap();
    execute_programmer_command(&self.state, &self.session, "DELETE ALL PRESET 1").unwrap();
    let preset_ids = ActiveShowRepository::open(&self.show_path)
        .unwrap()
        .objects("preset")
        .unwrap()
        .into_iter()
        .map(|object| object.id)
        .collect::<Vec<_>>();
    assert_eq!(preset_ids, vec!["0.3"]);
    }

    fn verify_cue_creation_and_timing(&self) {
    execute_programmer_command(&self.state, &self.session, "RECORD CUELIST 25 TIME 3 DELAY 1.5")
        .unwrap();
    execute_programmer_command(&self.state, &self.session, "RECORD CUELIST 25 CUE 2.5").unwrap();
    let snapshot = self.state.output.snapshot();
    let (_, _, cue_list) =
        stored_cuelist_pool(&ActiveShowRepository::open(&self.show_path).unwrap(), &snapshot, 25).unwrap();
    assert_eq!(
        cue_list
            .cues
            .iter()
            .map(|cue| cue.number.to_string())
            .collect::<Vec<_>>(),
        vec!["1", "2.5"]
    );
    assert_eq!(cue_list.cues[0].fade_millis, 3_000);
    assert_eq!(cue_list.cues[0].delay_millis, 0);
    assert!(matches!(
        cue_list.cues[0].trigger,
        light_playback::CueTrigger::Wait {
            delay_millis: 1_500
        }
    ));
    assert_eq!(cue_list.cues[0].group_changes[0].fade_millis, Some(2_000));
    assert_eq!(cue_list.cues[0].group_changes[0].delay_millis, Some(1_000));
    execute_programmer_command(
        &self.state,
        &self.session,
        "RECORD CUELIST 25 CUE 2.5 DELAY 0",
    )
    .unwrap();
    let (_, _, cue_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&self.show_path).unwrap(),
        &self.state.output.snapshot(),
        25,
    )
    .unwrap();
    assert!(matches!(
        cue_list
            .cues
            .iter()
            .find(|item| item.number == cue("2.5"))
            .unwrap()
            .trigger,
        light_playback::CueTrigger::Follow { delay_millis: 0 }
    ));

    execute_programmer_command(&self.state, &self.session, "CUELIST 25").unwrap();
    execute_programmer_command(&self.state, &self.session, "RECORD CUE 7").unwrap();
    let (_, _, selected_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&self.show_path).unwrap(),
        &self.state.output.snapshot(),
        25,
    )
    .unwrap();
    assert!(selected_list.cues.iter().any(|item| item.number == cue("7")));
    }

    fn verify_record_modes(&self) {
    let color = light_core::AttributeKey("color.emitter.red".into());
    let set_only_color = || {
        let mut programmer = self.state.programming.get(self.session.id).unwrap();
        std::sync::Arc::make_mut(&mut programmer.values).clear();
        std::sync::Arc::make_mut(&mut programmer.group_values).clear();
        self.state.programming.restore(programmer);
        assert!(self.state.programming.set_group(
            self.session.id,
            "1".into(),
            color.clone(),
            light_core::AttributeValue::Normalized(0.5),
        ));
    };
    set_only_color();
    execute_programmer_command(&self.state, &self.session, "RECORD + CUELIST 25 CUE 2.5").unwrap();
    let (_, _, cue_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&self.show_path).unwrap(),
        &self.state.output.snapshot(),
        25,
    )
    .unwrap();
    let merged = cue_list.cues.iter().find(|item| item.number == cue("2.5")).unwrap();
    assert_eq!(merged.group_changes.len(), 2);

    execute_programmer_command(&self.state, &self.session, "RECORD - CUELIST 25 CUE 2.5").unwrap();
    let (_, _, cue_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&self.show_path).unwrap(),
        &self.state.output.snapshot(),
        25,
    )
    .unwrap();
    let subtracted = cue_list.cues.iter().find(|item| item.number == cue("2.5")).unwrap();
    assert_eq!(subtracted.group_changes.len(), 1);
    assert_eq!(
        subtracted.group_changes[0].attribute,
        light_core::AttributeKey::intensity()
    );

    set_only_color();
    execute_programmer_command(&self.state, &self.session, "RECORD CUELIST 25 CUE 2.5").unwrap();
    let (_, _, cue_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&self.show_path).unwrap(),
        &self.state.output.snapshot(),
        25,
    )
    .unwrap();
    let overwritten = cue_list.cues.iter().find(|item| item.number == cue("2.5")).unwrap();
    assert_eq!(overwritten.group_changes.len(), 1);
    assert_eq!(overwritten.group_changes[0].attribute, color);

    let mut programmer = self.state.programming.get(self.session.id).unwrap();
    std::sync::Arc::make_mut(&mut programmer.values).clear();
    std::sync::Arc::make_mut(&mut programmer.group_values).clear();
    self.state.programming.restore(programmer);
    execute_programmer_command(&self.state, &self.session, "RECORD - CUELIST 25 CUE 2.5").unwrap();
    let (_, _, cue_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&self.show_path).unwrap(),
        &self.state.output.snapshot(),
        25,
    )
    .unwrap();
    assert_eq!(
        cue_list
            .cues
            .iter()
            .map(|cue| cue.number.to_string())
            .collect::<Vec<_>>(),
        vec!["1", "7"]
    );
    }
}

#[test]
fn command_line_contract_supports_subsets_preset_lifecycle_and_cue_list_creation() {
    let scenario = CommandContractScenario::new();
    scenario.verify_group_and_preset_contract();
    scenario.verify_cue_creation_and_timing();
    scenario.verify_record_modes();
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[test]
fn command_line_at_timing_defaults_to_immediate_and_preserves_explicit_time_semantics() {
    let scenario = CommandContractScenario::new();
    assert!(!scenario
        .state
        .installation.configuration()
        .command_line_at_uses_programmer_fade);

    scenario.state.installation.update_configuration(|configuration| {
        configuration.programmer_fade_millis = 5_000;
    });
    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 50 DELAY 1")
        .unwrap();
    let programmer = scenario.state.programming.get(scenario.session.id).unwrap();
    let immediate = &programmer.group_values["1"][&light_core::AttributeKey::intensity()];
    assert!(!immediate.fade);
    assert_eq!(immediate.fade_millis, None);
    assert_eq!(immediate.delay_millis, Some(1_000));

    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 75 TIME 2").unwrap();
    let programmer = scenario.state.programming.get(scenario.session.id).unwrap();
    let explicit = &programmer.group_values["1"][&light_core::AttributeKey::intensity()];
    assert!(explicit.fade);
    assert_eq!(explicit.fade_millis, Some(2_000));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[test]
fn standalone_cuelist_record_is_one_active_show_batch() {
    let scenario = CommandContractScenario::new();
    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 50").unwrap();
    let before = ActiveShowRepository::open(&scenario.show_path)
        .unwrap()
        .portable_document()
        .unwrap();
    let before_runtime = scenario.state.output.snapshot();
    let before_events = scenario.state.events.latest_sequence();
    let before_backups = command_show_object_backup_count(&scenario.data_dir);

    execute_programmer_command(
        &scenario.state,
        &scenario.session,
        "RECORD CUELIST 25 CUE 1",
    )
    .unwrap();

    let after = ActiveShowRepository::open(&scenario.show_path)
        .unwrap()
        .portable_document()
        .unwrap();
    assert_eq!(after.revision().value(), before.revision().value() + 1);
    assert_eq!(after.objects_of_kind("cue_list").count(), 1);
    assert!(after.objects_of_kind("playback_page").all(|page| page.body()["assignments"].get("25").is_none()));
    assert_eq!(
        command_show_object_backup_count(&scenario.data_dir),
        // One interval-gated recovery checkpoint per show (api-rules §8).
        before_backups.max(1)
    );
    assert_eq!(
        scenario.state.events.latest_sequence(),
        before_events + 3
    );
    let runtime = scenario.state.output.snapshot();
    assert_eq!(runtime.revision, after.revision().value());
    assert!(!Arc::ptr_eq(&runtime, &before_runtime));
    let light_application::EventReplay::Events(events) = scenario.state.events.replay(
        before_events,
        &light_application::EventFilter::default(),
    ) else {
        panic!("expected one active-show Record event");
    };
    assert_eq!(events.len(), 3);
    let show_event = events
        .iter()
        .find(|event| matches!(event.payload, light_application::ApplicationEvent::Show(_)))
        .expect("expected one active-show Record event");
    let light_application::ApplicationEvent::Show(
        light_application::ShowEvent::ObjectsChanged(change),
    ) = &show_event.payload
    else {
        panic!("expected one typed object batch");
    };
    assert_eq!(change.changes.len(), 1);
    assert_eq!(change.changes[0].kind, light_application::ActiveShowObjectKind::CueList);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[test]
fn assign_cuelist_page_assignment_is_one_lossless_active_show_batch() {
    let scenario = CommandContractScenario::new();
    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 50").unwrap();
    execute_programmer_command(
        &scenario.state,
        &scenario.session,
        "RECORD CUELIST 25 CUE 1",
    )
    .unwrap();
    let store = ActiveShowRepository::open(&scenario.show_path).unwrap();
    store
        .put_object(
            "playback_page",
            "1",
            &serde_json::json!({
                "number": 1,
                "name": "Main",
                "assignments": {},
                "future_layout": {"columns": 10}
            }),
            0,
        )
        .unwrap();
    let before = store.portable_document().unwrap();
    let before_runtime = scenario.state.output.snapshot();
    let before_events = scenario.state.events.latest_sequence();
    let before_backups = command_show_object_backup_count(&scenario.data_dir);

    assert_eq!(
        execute_programmer_command(
            &scenario.state,
            &scenario.session,
            "ASSIGN CUELIST 25 AT PBK 1.1",
        )
        .unwrap(),
        1
    );

    let after = ActiveShowRepository::open(&scenario.show_path)
        .unwrap()
        .portable_document()
        .unwrap();
    let page = after.object("playback_page", "1").unwrap();
    assert_eq!(after.revision().value(), before.revision().value() + 1);
    assert_eq!(page.body()["assignments"]["1"]["target"]["type"], "cue_list");
    assert_eq!(page.body()["future_layout"]["columns"], 10);
    assert_eq!(
        command_show_object_backup_count(&scenario.data_dir),
        // One interval-gated recovery checkpoint per show (api-rules §8).
        before_backups.max(1)
    );
    assert_eq!(
        scenario.state.events.latest_sequence(),
        before_events + 1
    );
    assert!(!Arc::ptr_eq(
        &scenario.state.output.snapshot(),
        &before_runtime
    ));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[test]
fn standalone_cuelist_record_preserves_same_number_special_playback() {
    let scenario = CommandContractScenario::new();
    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 50").unwrap();
    let conflicting = light_playback::PlaybackDefinition {
        name: "Concurrent playback".into(),
        target: light_playback::PlaybackTarget::GrandMaster,
        buttons: light_playback::PlaybackDefinition::default_buttons(
            &light_playback::PlaybackTarget::GrandMaster,
        ),
        button_count: 3,
        fader: light_playback::PlaybackFaderMode::Master,
        has_fader: true,
        footprint: light_playback::PlaybackFootprint::Normal,
        go_activates: true,
        auto_off: false,
        xfade_millis: 0,
        color: "#20c997".into(),
        flash_release: light_playback::FlashReleaseMode::default(),
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    };
    let store = ActiveShowRepository::open(&scenario.show_path).unwrap();
    store
        .put_object(
            "playback_page",
            "1",
            &serde_json::json!({"number":1,"name":"Main","assignments":{"25":conflicting}}),
            0,
        )
        .unwrap();
    let before = store.portable_document().unwrap();
    let runtime = scenario.state.output.snapshot();
    let event_sequence = scenario.state.events.latest_sequence();
    let backups = command_show_object_backup_count(&scenario.data_dir);

    execute_programmer_command(
        &scenario.state,
        &scenario.session,
        "RECORD CUELIST 25 CUE 1",
    )
    .unwrap();

    let after = ActiveShowRepository::open(&scenario.show_path)
        .unwrap()
        .portable_document()
        .unwrap();
    assert_eq!(after.revision().value(), before.revision().value() + 1);
    assert_eq!(after.objects_of_kind("cue_list").count(), 1);
    assert_eq!(after.object("playback_page", "1").unwrap().revision(), 1);
    assert!(!Arc::ptr_eq(&scenario.state.output.snapshot(), &runtime));
    assert_eq!(after.object("playback_page", "1").unwrap().body(), before.object("playback_page", "1").unwrap().body());
    assert_eq!(scenario.state.events.latest_sequence(), event_sequence + 3);
    let light_application::EventReplay::Events(events) = scenario.state.events.replay(
        event_sequence,
        &light_application::EventFilter::default(),
    ) else {
        panic!("expected one rejected command event");
    };
    assert_eq!(events.iter().filter(|event| matches!(
        event.payload,
        light_application::ApplicationEvent::Show(_)
    )).count(), 1);
    assert_eq!(
        command_show_object_backup_count(&scenario.data_dir),
        backups.max(1)
    );
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

fn command_show_object_backup_count(data_dir: &std::path::Path) -> usize {
    std::fs::read_dir(data_dir.join("backups"))
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().contains("show-object"))
        .count()
}

#[test]
fn spd_grp_commands_preserve_precision_mapping_relative_changes_and_phase_links() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "speed-command".into(),
        connected: true,
        desk: test_control_desk(),
    };

    execute_programmer_command(&state, &session, "SPD GRP 1 AT 120").unwrap();
    execute_programmer_command(&state, &session, "SPD GRP 2 AT 127,5").unwrap();
    execute_programmer_command(&state, &session, "SPD GRP 3 AT 130").unwrap();
    execute_programmer_command(&state, &session, "SPD GRP 4 AT 140").unwrap();
    execute_programmer_command(&state, &session, "SPD GRP 5 AT 150").unwrap();
    assert_eq!(
        state.installation.configuration().speed_groups_bpm,
        [120.0, 127.5, 130.0, 140.0, 150.0]
    );

    execute_programmer_command(&state, &session, "SPD GRP 1 AT + 5").unwrap();
    assert_eq!(state.installation.configuration().speed_groups_bpm[0], 125.0);
    execute_programmer_command(&state, &session, "SPD GRP 1 AT - 5").unwrap();
    assert_eq!(state.installation.configuration().speed_groups_bpm[0], 120.0);
    assert_eq!(state.installation.configuration().speed_groups_bpm[1], 127.5);

    execute_programmer_command(&state, &session, "SPD GRP 1 AT SPD GRP 3").unwrap();
    {
        let source_controller = state.output.speed_group_controller(0);
        let target_controller = state.output.speed_group_controller(2);
        assert_eq!(source_controller.manual_bpm(), 120.0);
        assert_eq!(target_controller.manual_bpm(), 120.0);
        assert_eq!(source_controller.synchronized_with(), Some(3));
        assert_eq!(target_controller.synchronized_with(), Some(1));
        let now = application_millis(&state).saturating_add(18_750);
        let source = source_controller.snapshot(now);
        let target = target_controller.snapshot(now);
        assert_eq!(source.phase_origin_millis, target.phase_origin_millis);
        assert!((source.beat_phase - target.beat_phase).abs() < f64::EPSILON);
    }

    execute_programmer_command(&state, &session, "SPD GRP 3 AT 90").unwrap();
    {
        let source = state.output.speed_group_controller(0);
        let target = state.output.speed_group_controller(2);
        assert_eq!(source.manual_bpm(), 120.0);
        assert_eq!(target.manual_bpm(), 90.0);
        assert_eq!(source.synchronized_with(), None);
        assert_eq!(target.synchronized_with(), None);
    }

    execute_programmer_command(&state, &session, "SPD GRP 1 AT SPD GRP 3").unwrap();
    let tap_start = application_millis(&state).saturating_add(1_000);
    {
        let retained_peer_bpm = state.output.speed_group_manual_bpm(2);
        assert!(matches!(
            state.output.tap_speed_group(0, tap_start),
            light_control::speed::LearnResult::Armed
        ));
        assert!(matches!(
            state.output.tap_speed_group(0, tap_start + 400),
            light_control::speed::LearnResult::Learned { .. }
        ));
        assert_eq!(state.output.speed_group_manual_bpm(0), 150.0);
        assert_eq!(state.output.speed_group_manual_bpm(2), retained_peer_bpm);
        assert_eq!(state.output.speed_group_controller(0).synchronized_with(), None);
        assert_eq!(state.output.speed_group_controller(2).synchronized_with(), None);
        copy_speed_group_runtime_to_configuration(&state, &[0]);
    }
    assert_eq!(state.installation.configuration().speed_groups_bpm[0], 150.0);
    assert_eq!(state.installation.configuration().speed_groups_bpm[2], 120.0);
    assert!(execute_programmer_command(&state, &session, "SPD GRP 0 AT 120").is_err());
    assert!(execute_programmer_command(&state, &session, "SPD GRP 6 AT 120").is_err());
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn typed_speed_execution_resets_the_authoritative_command_line() {
    let scenario = CommandContractScenario::new();
    assert!(scenario.state.programming.set_command_line(
        scenario.session.id,
        "SPD GRP 1 AT 120".into()
    ));

    let response = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "speed-reset",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: "SPD GRP 1 AT 120".into(),
                },
            ),
        ),
    );

    assert!(response.ok, "{:?}", response.error);
    let command = scenario
        .state
        .programming
        .command_line_state(scenario.session.id)
        .unwrap();
    assert_eq!(command.visible_text(), "FIXTURE");
    assert!(command.pristine);
    assert_eq!(scenario.state.installation.configuration().speed_groups_bpm[0], 120.0);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[test]
fn typed_link_command_stores_the_destination_cue_identity() {
    let scenario = CommandContractScenario::new();
    execute_programmer_command(
        &scenario.state,
        &scenario.session,
        "GROUP 1 AT 50 DELAY 1 TIME 2",
    )
    .unwrap();
    scenario.verify_cue_creation_and_timing();
    execute_programmer_command(&scenario.state, &scenario.session, "ASSIGN CUELIST 25 AT PBK 25").unwrap();
    let command = "LINK SET 1 . 25 CUE 1 AT CUE 7 DELAY 0.25".to_string();
    assert!(
        scenario
            .state
            .programming
            .set_command_line(scenario.session.id, command.clone().into())
    );

    let response = dispatch_live_action(
        &scenario.state,
        &scenario.session,
        live_action_frame(
            &scenario.session,
            "link-cue",
            light_wire::v2::live_action::LiveAction::CommandLineExecute(
                light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                    value: command.clone().into(),
                },
            ),
        ),
    );

    assert!(response.ok, "{:?}", response.error);
    let (_, _, cue_list) = stored_cuelist_pool(
        &ActiveShowRepository::open(&scenario.show_path).unwrap(),
        &scenario.state.output.snapshot(),
        25,
    )
    .unwrap();
    let source = cue_list.cues.iter().find(|item| item.number == cue("1")).unwrap();
    let destination = cue_list.cues.iter().find(|item| item.number == cue("7")).unwrap();
    assert!(matches!(
        source.trigger,
        light_playback::CueTrigger::Link {
            cue_id,
            delay_millis: 250
        } if cue_id == destination.id
    ));
    let command_line = scenario
        .state
        .programming
        .command_line_state(scenario.session.id)
        .unwrap();
    assert_eq!(command_line.visible_text(), "FIXTURE");
    assert!(command_line.pristine);
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}

#[test]
fn undocumented_new_cuelist_rejects_without_authored_mutation() {
    let scenario = CommandContractScenario::new();
    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 50").unwrap();
    let before = ActiveShowRepository::open(&scenario.show_path).unwrap().portable_document().unwrap();
    let values = scenario.state.programming.get(scenario.session.id).unwrap().values;
    assert!(execute_programmer_command(&scenario.state, &scenario.session, "NEW CUELIST 101").is_err());
    let after = ActiveShowRepository::open(&scenario.show_path).unwrap().portable_document().unwrap();
    assert_eq!(before.revision(), after.revision());
    assert!(after.objects_of_kind("cue_list").next().is_none());
    assert_eq!(scenario.state.programming.get(scenario.session.id).unwrap().values, values);
}

#[test]
fn selected_link_uses_standalone_uuid_and_preserves_physical_set_target() {
    let scenario = CommandContractScenario::new();
    execute_programmer_command(&scenario.state, &scenario.session, "GROUP 1 AT 50").unwrap();
    execute_programmer_command(&scenario.state, &scenario.session, "RECORD CUELIST 101 CUE 1").unwrap();
    execute_programmer_command(&scenario.state, &scenario.session, "RECORD CUELIST 101 CUE 7").unwrap();
    let mut special = light_playback::PlaybackDefinition::new_cue_list("Special", light_core::CueListId::new());
    special.target = light_playback::PlaybackTarget::GrandMaster;
    special.reset_incompatible_layout();
    let raw = serde_json::to_value(special).unwrap();
    ActiveShowRepository::open(&scenario.show_path).unwrap().put_object("playback_page", "1", &serde_json::json!({"number":1,"name":"Main","assignments":{"101":raw}}), 0).unwrap();
    let entry = scenario.state.active_show.current().clone().unwrap();
    scenario.state.output.replace_snapshot(load_engine_snapshot(&entry).unwrap()).unwrap();
    let linked = dispatch_live_action(&scenario.state, &scenario.session, live_action_frame(
        &scenario.session, "standalone-link",
        light_wire::v2::live_action::LiveAction::CommandLineExecute(
            light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                value: "LINK CUE 1 AT CUE 7 DELAY 0.25".into(),
            }),
    ));
    assert!(linked.ok, "{:?}", linked.error);
    let store = ActiveShowRepository::open(&scenario.show_path).unwrap();
    let (_, _, list) = stored_cuelist_pool(&store, &scenario.state.output.snapshot(), 101).unwrap();
    let destination = list.cues.iter().find(|item| item.number == cue("7")).unwrap().id;
    assert!(matches!(list.cues.iter().find(|item| item.number == cue("1")).unwrap().trigger,
        light_playback::CueTrigger::Link { cue_id, delay_millis: 250 } if cue_id == destination));
    assert_eq!(store.objects("playback_page").unwrap().iter().find(|object| object.id == "1").unwrap().body["assignments"]["101"], raw);
    let before = store.portable_revision().unwrap();
    let rejected = dispatch_live_action(&scenario.state, &scenario.session, live_action_frame(
        &scenario.session, "physical-link-special",
        light_wire::v2::live_action::LiveAction::CommandLineExecute(
            light_wire::v2::live_action::CommandLineExecuteLiveActionRequest { pool_tap: None,
                value: "LINK SET 1 . 101 CUE 1 AT CUE 7".into(),
            }),
    ));
    assert!(!rejected.ok);
    assert!(rejected.error.as_deref().unwrap().contains("not assigned to a Cuelist"));
    assert_eq!(store.portable_revision().unwrap(), before);
}

#[test]
fn default_preset_record_preserves_other_values_and_explicit_smart_overwrites() {
    let scenario = CommandContractScenario::new();
    let run = |command: &str| {
        let context = operator_action_context(&scenario.session, light_application::ActionSource::Http);
        let execution = command_http::execute_manual_command_without_line_cleanup(
            &scenario.state, &scenario.session, &context, command,
        );
        assert!(matches!(execution, Some(light_application::ProgrammingExecution::Accepted { applied: 1, .. })), "{execution:?}");
    };
    // Capture must use fixtures present in the authoritative engine snapshot.
    let first = schema_v2_direct_fixture().0;
    let mut second = first.clone();
    second.fixture_id = light_core::FixtureId::new();
    second.fixture_number = Some(2);
    second.address = Some(100);
    let fixture = first.fixture_id;
    let additional_fixture = second.fixture_id;
    scenario.state.output.replace_snapshot(EngineSnapshot {
        fixtures: vec![first, second].into(),
        revision: 1,
        ..EngineSnapshot::default()
    }).unwrap();
    let attribute = light_core::AttributeKey::intensity();
    let programmers = &scenario.state.programming;
    programmers.set(scenario.session.id, fixture, attribute.clone(), light_core::AttributeValue::Normalized(0.4));
    run("RECORD 0.1");
    programmers.clear(scenario.session.id);
    programmers.start(scenario.session.id);
    programmers.set(scenario.session.id, additional_fixture, attribute.clone(), light_core::AttributeValue::Normalized(0.8));
    let read = || -> light_programmer::Preset {
        // Mixed-family presets use the bare storage address, also for explicit 0.n commands.
        serde_json::from_value(ActiveShowRepository::open(&scenario.show_path).unwrap().objects("preset").unwrap().into_iter().find(|object| object.id == "1").unwrap().body).unwrap()
    };
    run("RECORD 0.1");
    let merged = read();
    assert_eq!(merged.values[&fixture][&attribute], light_core::AttributeValue::Normalized(0.4));
    assert_eq!(merged.values[&additional_fixture][&attribute], light_core::AttributeValue::Normalized(0.8));
    run("RECORD SMART 0.1");
    let replaced = read();
    assert!(!replaced.values.contains_key(&fixture));
    assert_eq!(replaced.values[&additional_fixture][&attribute], light_core::AttributeValue::Normalized(0.8));
    let _ = std::fs::remove_dir_all(scenario.data_dir);
}
