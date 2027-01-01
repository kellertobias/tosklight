#[test]
fn startup_rebases_show_paths_after_the_desk_data_directory_moves() {
    let root = std::env::temp_dir().join(format!("light-show-rebase-{}", Uuid::new_v4()));
    let legacy = root.join("legacy");
    let current = root.join("current");
    std::fs::create_dir_all(legacy.join("shows")).unwrap();
    std::fs::create_dir_all(&current).unwrap();
    let old_path = legacy.join("shows").join("Default Stage Show.show");
    default_show::initialise(&old_path).unwrap();
    let desk = DeskStore::open(current.join("desk.sqlite")).unwrap();
    let entry = desk
        .upsert_show(default_show::name(), &old_path.display().to_string(), false)
        .unwrap();
    std::fs::rename(legacy.join("shows"), current.join("shows")).unwrap();

    startup_state::rebase_desk_show_paths(&desk, &current).unwrap();

    let relocated = desk.show(entry.id).unwrap().unwrap();
    assert_eq!(
        FsPath::new(&relocated.path),
        current.join("shows").join("Default Stage Show.show")
    );
    validate_show_file(&relocated.path).unwrap();
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn startup_preserves_removed_midi_configuration_and_cleans_the_live_document() {
    let root = std::env::temp_dir().join(format!("light-midi-migration-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let desk = DeskStore::open(root.join("desk.sqlite")).unwrap();
    desk.set_setting(
        "server_configuration",
        &serde_json::json!({
            "midi_inputs": ["Launch Control XL", "DIN input"],
            "rtp_midi_bind": "0.0.0.0:5004",
            "osc_bind": "127.0.0.1:9100",
            "programmer_fade_millis": 275,
            "future_setting": {"preserved_by_tolerant_decode": true}
        })
        .to_string(),
    )
    .unwrap();

    let configuration = startup_state::load_configuration(&desk, None, None).unwrap();
    assert_eq!(configuration.osc_bind.unwrap().port(), 9100);
    assert_eq!(configuration.programmer_fade_millis, 275);
    assert_eq!(
        configuration.release_fade_millis,
        DeskConfiguration::default().release_fade_millis
    );
    let report: serde_json::Value = serde_json::from_str(
        &desk.setting("removed_midi_inputs_report").unwrap().unwrap(),
    )
    .unwrap();
    assert_eq!(report["midi_inputs"], serde_json::json!(["Launch Control XL", "DIN input"]));
    assert_eq!(report["rtp_midi_bind"], "0.0.0.0:5004");
    let cleaned: serde_json::Value = serde_json::from_str(
        &desk.setting("server_configuration").unwrap().unwrap(),
    )
    .unwrap();
    assert!(cleaned.get("midi_inputs").is_none());
    assert!(cleaned.get("rtp_midi_bind").is_none());
    assert_eq!(
        cleaned["future_setting"],
        serde_json::json!({"preserved_by_tolerant_decode": true})
    );
    assert_eq!(
        startup_state::load_configuration(&desk, None, None)
            .unwrap()
            .programmer_fade_millis,
        275
    );
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(
            &desk.setting("removed_midi_inputs_report").unwrap().unwrap()
        )
        .unwrap(),
        report
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn malformed_server_configuration_is_preserved_and_recovers_to_safe_defaults() {
    let root = std::env::temp_dir().join(format!("light-config-recovery-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let desk = DeskStore::open(root.join("desk.sqlite")).unwrap();
    desk.set_setting("server_configuration", "{not valid json").unwrap();

    let configuration = startup_state::load_configuration(&desk, None, None).unwrap();
    assert_eq!(configuration.programmer_fade_millis, DeskConfiguration::default().programmer_fade_millis);
    let report: serde_json::Value = serde_json::from_str(
        &desk
            .setting("server_configuration_recovery_report")
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(report["original"], "{not valid json");
    assert!(report["error"].as_str().is_some_and(|error| !error.is_empty()));
    assert!(serde_json::from_str::<serde_json::Value>(
        &desk.setting("server_configuration").unwrap().unwrap()
    )
    .is_ok());
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn clean_default_load_creates_a_pristine_copy_without_replacing_manual_changes() {
    let (state, data_dir) = test_state();
    let working = state
        .installation
        .ensure_default_show_available()
        .unwrap();
    let working_store = ShowStore::open(&working.path).unwrap();
    let hazer = working_store
        .objects("patched_fixture")
        .unwrap()
        .into_iter()
        .find(|object| object.body["name"] == "Hazer Stage Left")
        .unwrap();
    assert!(
        working_store
            .delete_object("patched_fixture", &hazer.id)
            .unwrap()
    );
    let source_id = "00000000-0000-4005-8000-000000000012";
    let source = working_store.object("media_source", source_id).unwrap().unwrap();
    let mut custom_source = source.body;
    custom_source["name"] = serde_json::json!("Operator custom wall feed");
    working_store.put_object("media_source", source_id, &custom_source, source.revision).unwrap();
    state.installation.set_active_show(Some(working.id)).unwrap();
    state.active_show.replace_current(Some(working.clone()));
    state
        .output.replace_snapshot(load_engine_snapshot(&working).unwrap())
        .unwrap();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;

    let response = app
        .oneshot(open_default_show_request(&token))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let opened = show_action_result(json(response).await, "show");
    assert_eq!(opened["name"], "Default Stage Show Clean Copy");
    let clean_store = ShowStore::open(opened["path"].as_str().unwrap()).unwrap();
    let clean_fixtures = clean_store.objects("patched_fixture").unwrap();
    let clean_source = clean_store.object("media_source", source_id).unwrap().unwrap();
    assert_eq!(clean_source.body["advertisedSourceId"], 513);
    assert_eq!(working_store.object("media_source", source_id).unwrap().unwrap().body, custom_source);

    assert_eq!(clean_fixtures.len(), 312);
    assert!(
        clean_fixtures
            .iter()
            .any(|object| object.body["name"] == "Hazer Stage Left")
    );
    assert_eq!(
        ShowStore::open(&working.path)
            .unwrap()
            .objects("patched_fixture")
            .unwrap()
            .len(),
        311
    );
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn command_history_is_desk_scoped_bounded_newest_first_and_redacted() {
    let (state, data_dir) = test_state();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "history-token".into(),
        connected: true,
        desk: test_control_desk(),
    };
    let other = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "other-history-token".into(),
        connected: true,
        desk: ControlDesk {
            show_compact_encoders: false,
            hardware_led_brightness: 100,
            hardware_gooseneck_brightness: 100,
            hardware_gooseneck_color: 100,
            id: Uuid::new_v4(),
            name: "Other desk".into(),
            ..test_control_desk()
        },
    };
    state.sessions.insert_session(session.clone());
    state.sessions.insert_session(other.clone());
    for number in 0..54 {
        record_command_history(
            &state,
            &session,
            &format!("GROUP 1 AT {number}"),
            "accepted",
            "Accepted",
            "software",
            None,
        );
    }
    record_command_history(
        &state,
        &session,
        "LOGIN TOKEN super-secret-value",
        "rejected",
        "parser included super-secret-value",
        "software",
        None,
    );
    record_command_history(
        &state,
        &other,
        "GROUP 2 AT 50",
        "accepted",
        "Accepted",
        "osc",
        None,
    );

    let mut headers = HeaderMap::new();
    headers.insert(
        header::AUTHORIZATION,
        "Bearer history-token".parse().unwrap(),
    );
    let Json(entries) = command_history(State(state), headers).await.unwrap();
    assert_eq!(entries.len(), COMMAND_HISTORY_LIMIT);
    assert_eq!(entries[0].command, "[REDACTED SENSITIVE COMMAND]");
    assert_eq!(entries[0].feedback, "Sensitive input omitted");
    assert_eq!(entries[49].command, "GROUP 1 AT 5");
    assert!(entries.iter().all(|entry| entry.desk_id == session.desk.id));
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn advancing_from_an_occupied_last_playback_page_creates_one_empty_page() {
    let (state, data_dir) = test_state();
    let show_path = data_dir.join("shows/page-advance.show");
    let show_id = initialise_show(&show_path, "Page advance").unwrap();
    let entry = ShowEntry {
        is_base_show: false,
        id: show_id,
        name: "Page advance".into(),
        path: show_path.display().to_string(),
        revision: 0,
        updated_at: String::new(),
        created_at: None,
        last_loaded_at: None,
        revision_copy: None,
    };
    let mut page = light_playback::PlaybackPage {
        number: 1,
        name: "Main".into(),
        assignments: HashMap::new(),
    };
    let playback = light_playback::PlaybackDefinition {
        name: "Grand Master".into(),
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
        flash_release: light_playback::FlashReleaseMode::ReleaseAll,
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    };
    let store = ShowStore::open(&entry.path).unwrap();
    page.assignments.insert(1, playback);
    store
        .put_object(
            "playback_page",
            "1",
            &serde_json::to_value(page).unwrap(),
            0,
        )
        .unwrap();
    state
        .output.replace_snapshot(load_engine_snapshot(&entry).unwrap())
        .unwrap();
    state.active_show.replace_current(Some(entry.clone()));

    let _activation = state.active_show.try_acquire().unwrap();
    let context = light_application::ActionContext::system(
        Uuid::nil(),
        light_application::ActionSource::Http,
    );
    let before_document = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap();
    let before_runtime = state.output.snapshot();
    let before_events = state.events.latest_sequence();
    let before_backups = startup_show_object_backup_count(&data_dir);
    let created = ensure_playback_page_for_advance(&state, &entry, 2, &context).unwrap();
    assert!(created.available());
    assert_eq!(created.event_sequence(), Some(before_events + 1));
    let after_create = ShowStore::open(&entry.path)
        .unwrap()
        .portable_document()
        .unwrap();
    assert_eq!(
        after_create.revision().value(),
        before_document.revision().value() + 1
    );
    assert_eq!(state.events.latest_sequence(), before_events + 1);
    assert_eq!(
        startup_show_object_backup_count(&data_dir),
        before_backups + 1
    );
    assert_eq!(state.output.snapshot().revision, after_create.revision().value());
    assert!(!Arc::ptr_eq(&state.output.snapshot(), &before_runtime));
    let missing = ensure_playback_page_for_advance(&state, &entry, 3, &context).unwrap();
    assert!(!missing.available());
    assert_eq!(missing.event_sequence(), None);
    assert_eq!(
        ShowStore::open(&entry.path)
            .unwrap()
            .portable_revision()
            .unwrap(),
        after_create.revision()
    );
    assert_eq!(state.events.latest_sequence(), before_events + 1);
    assert_eq!(
        startup_show_object_backup_count(&data_dir),
        before_backups + 1
    );
    let pages = ShowStore::open(&entry.path)
        .unwrap()
        .objects("playback_page")
        .unwrap();
    let created = pages.iter().find(|object| object.id == "2").unwrap();
    assert_eq!(
        serde_json::from_value::<light_playback::PlaybackPage>(created.body.clone())
            .unwrap()
            .name,
        "Page 2"
    );
    assert_eq!(pages.len(), 2);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn restored_solo_checkpoint_is_idempotent() {
    let (state, data_dir) = test_state();
    let show_id = light_core::ShowId::new();
    state.active_show.replace_current(Some(ShowEntry {
        is_base_show: false, id: show_id, name: "Restored Solo".into(),
        path: data_dir.join("shows/restored-solo.show").display().to_string(),
        revision: 7, updated_at: String::new(), created_at: None,
        last_loaded_at: None, revision_copy: None,
    }));
    let base = light_core::CueListId::new();
    let mut snapshot = restored_exclusion_snapshot(base);
    snapshot.playback_solo_regions = vec![startup_solo_region(&[1, 2]), startup_solo_region(&[2, 3])].into();
    state.output.replace_snapshot(snapshot).unwrap();
    let desk = state.installation.desk().unwrap();
    state.output.execute_playback(EnginePlaybackCommand::RestoreActive(
        (1..=4).map(|cell| restored_exclusion_active_with_origin(cell, base, u64::from(cell), desk.id)).collect()
    )).unwrap();
    persist_active_playbacks(&state).unwrap();
    let first = state.installation.setting(&active_playbacks_setting(show_id)).unwrap().unwrap();
    let checkpoint: Vec<light_playback::ActivePlayback> = serde_json::from_str(&first).unwrap();
    assert_eq!(checkpoint.iter().filter(|item| item.enabled).filter_map(|item| item.playback_address).collect::<HashSet<_>>(), HashSet::from([startup_playback_address(3), startup_playback_address(4)]));
    let ordinals = checkpoint.iter().map(|item| item.transition_ordinal).collect::<HashSet<_>>();
    assert_eq!(ordinals.len(), checkpoint.len());
    assert!(!ordinals.contains(&0));
    state.output.execute_playback(EnginePlaybackCommand::RestoreActive(checkpoint)).unwrap();
    persist_active_playbacks(&state).unwrap();
    let second: Vec<light_playback::ActivePlayback> = serde_json::from_str(&state.installation.setting(&active_playbacks_setting(show_id)).unwrap().unwrap()).unwrap();
    assert_eq!(second.iter().filter(|item| item.enabled).filter_map(|item| item.playback_address).collect::<HashSet<_>>(), HashSet::from([startup_playback_address(3), startup_playback_address(4)]));
    assert_eq!(state.events.latest_sequence(), 0, "restoration must not invent live operator actions");
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn automatic_chaser_transition_checkpoints_its_order_before_restart() {
    let started = "2026-01-01T00:00:00Z".parse().unwrap();
    let clock = Arc::new(ManualClock::new(started));
    let engine = Engine::new(ProgrammerRegistry::with_clock(clock.clone()));
    let (state, data_dir) = test_state();
    let show = ShowEntry {
        is_base_show: false,
        id: light_core::ShowId::new(),
        name: "Automatic transition persistence".into(),
        path: data_dir
            .join("shows/automatic-transition.show")
            .display()
            .to_string(),
        revision: 1,
        updated_at: String::new(),
        created_at: None,
        last_loaded_at: None,
        revision_copy: None,
    };
    state.active_show.replace_current(Some(show.clone()));
    let cue_list = light_playback::CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: light_core::CueListId::new(),
        name: "Automatic persistence Chaser".into(),
        priority: 0,
        mode: light_playback::CueListMode::Chaser,
        looped: true,
        chaser_step_millis: 100,
        speed_group: None,
        intensity_priority_mode: light_playback::IntensityPriorityMode::Htp,
        wrap_mode: Some(light_playback::WrapMode::Reset),
        restart_mode: light_playback::RestartMode::FirstCue,
        force_cue_timing: false,
        disable_cue_timing: false,
        auto_off_at_zero: false,
        auto_off_flash_release: false,
        chaser_xfade_millis: 0,
        chaser_xfade_percent: Some(0),
        speed_multiplier: 1.0,
        cues: vec![
            light_playback::Cue::new(cue("1")),
            light_playback::Cue::new(cue("2")),
        ],
    };
    let cue_list_id = cue_list.id;
    engine
        .replace_snapshot(EngineSnapshot {
            cue_lists: vec![cue_list].into(),
            ..EngineSnapshot::default()
        })
        .unwrap();
    engine
        .execute_playback(EnginePlaybackCommand::CueList {
            id: cue_list_id,
            action: light_engine::CueListPlaybackAction::GoAt(started),
        })
        .unwrap();

    clock.set(started + chrono::Duration::milliseconds(100));
    let playback_persistence =
        OutputPersistenceResource::open(&data_dir).expect("output persistence opens");
    let rendered = output_scheduler::render_with_playback_events(
        &engine,
        &state.active_show.output_projection(),
        &state.playback.render_capability(),
        RenderOptions::default(),
        &[],
        Some(&playback_persistence),
    )
    .unwrap();
    assert!(rendered.automatic_playback_transitions.is_empty());

    let serialized = state
        .installation
        .setting(&active_playbacks_setting(show.id))
        .unwrap()
        .expect("automatic transition should be checkpointed");
    let persisted: Vec<light_playback::ActivePlayback> =
        serde_json::from_str(&serialized).unwrap();
    assert_eq!(persisted.len(), 1);
    assert_eq!(persisted[0].cue_index, 1);
    assert!(persisted[0].transition_ordinal > 1);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn restored_solo_uses_activation_order_across_desks() {
    for first_cell in [1, 2] {
        let (state, data_dir) = test_state();
        let base = light_core::CueListId::new();
        let mut snapshot = restored_exclusion_snapshot(base);
        snapshot.playback_solo_regions = vec![startup_solo_region(&[1, 2])].into();
        state.output.replace_snapshot(snapshot).unwrap();
        let configured = state.installation.desk().unwrap().id;
        let unconfigured = Uuid::new_v4();
        let last_cell = 3 - first_cell;
        state.output.execute_playback(EnginePlaybackCommand::RestoreActive(vec![
            restored_exclusion_active_with_origin(last_cell, base, 2, unconfigured),
            restored_exclusion_active_with_origin(first_cell, base, 1, configured),
        ])).unwrap();
        let enabled = state.output.playback_runtime().into_iter().filter(|item| item.enabled).filter_map(|item| item.playback_address).collect::<HashSet<_>>();
        assert_eq!(enabled, HashSet::from([startup_playback_address(last_cell)]));
        let _ = std::fs::remove_dir_all(data_dir);
    }
}

#[test]
fn timed_preload_release_restart_keeps_the_original_activation_order() {
    let (state, data_dir) = test_state();
    let show = ShowEntry {
        is_base_show: false,
        id: light_core::ShowId::new(),
        name: "Timed Preload restart".into(),
        path: data_dir.join("shows/timed-preload.show").display().to_string(),
        revision: 1,
        updated_at: String::new(),
        created_at: None,
        last_loaded_at: None,
        revision_copy: None,
    };
    state.active_show.replace_current(Some(show.clone()));
    let cue_list_id = light_core::CueListId::new();
    state
        .output.replace_snapshot(restored_exclusion_snapshot(cue_list_id))
        .unwrap();
    let desk = state
        .installation.desk()
        .unwrap();


    let mut releasing = restored_exclusion_active_with_origin(1, cue_list_id, 1, desk.id);
    releasing.activation.as_mut().unwrap().at = "2026-01-01T00:00:01Z".parse().unwrap();
    releasing.activated_at = "2026-01-01T00:00:03Z".parse().unwrap();
    let mut later = restored_exclusion_active_with_origin(2, cue_list_id, 2, desk.id);
    later.activation = Some(light_playback::PlaybackActivationProvenance {
        ordinal: 2,
        at: "2026-01-01T00:00:02Z".parse().unwrap(),
        desk_id: None,
        surface: light_playback::PlaybackActivationSurface::Matter,
        exclusion_scope: light_playback::PlaybackExclusionScope::None,
    });
    state
        .output.execute_playback(EnginePlaybackCommand::RestoreActive(vec![releasing, later]))
        .unwrap();
    let prepared = state
        .output.prepare_playback_batch(
            &[light_engine::PlaybackBatchCommand {
                address: startup_playback_address(1),
                control_source: light_playback::PlaybackControlSource { surface_id: "startup-test".into(), control_id: 1 },
                action: light_engine::PlaybackBatchAction::Off,
                activation_origin: None,
            }],
            "2026-01-01T00:00:04Z".parse().unwrap(),
            1_000,
        )
        .unwrap();
    state
        .output.install_prepared_playback_batch(prepared)
        .unwrap();
    let active_release = state
        .output.playback_runtime()
        .into_iter()
        .find(|playback| playback.playback_address == Some(startup_playback_address(1)))
        .unwrap();
    assert!(active_release.enabled);
    assert_eq!(active_release.activation.unwrap().ordinal, 1);
    persist_active_playbacks(&state).unwrap();
    let checkpoint = state
        .installation.setting(&active_playbacks_setting(show.id))
        .unwrap()
        .unwrap();
    let restored = serde_json::from_str(&checkpoint).unwrap();
    let mut snapshot = restored_exclusion_snapshot(cue_list_id);
    snapshot.playback_solo_regions = vec![startup_solo_region(&[1, 2])].into();
    state.output.replace_snapshot(snapshot).unwrap();
    state
        .output.execute_playback(EnginePlaybackCommand::RestoreActive(restored))
        .unwrap();

    let enabled = state
        .output.playback_runtime()
        .into_iter()
        .filter(|playback| playback.enabled)
        .filter_map(|playback| playback.playback_address)
        .collect::<HashSet<_>>();
    assert_eq!(enabled, HashSet::from([startup_playback_address(2)]));
    let _ = std::fs::remove_dir_all(data_dir);
}

fn startup_playback_address(position: u16) -> light_playback::PlaybackAddress {
    light_playback::PlaybackAddress::new(1, position).unwrap()
}

fn startup_solo_region(cells: &[u16]) -> light_playback::PlaybackSoloRegion {
    light_playback::PlaybackSoloRegion { color: None, id: Uuid::new_v4(), name: "Restart Solo".into(), members: cells.iter().copied().map(startup_playback_address).collect() }
}

fn restored_exclusion_active_with_origin(
    number: u16,
    cue_list_id: light_core::CueListId,
    ordinal: u64,
    desk_id: Uuid,
) -> light_playback::ActivePlayback {
    let mut playback =
        restored_exclusion_active(number, cue_list_id, "2026-01-01T00:00:00Z");
    // Canonical runtime checkpoints carry a nonzero transition order from their live action.
    playback.transition_ordinal = ordinal;
    playback.activation = Some(light_playback::PlaybackActivationProvenance {
        ordinal,
        at: playback.activated_at,
        desk_id: Some(desk_id),
        surface: light_playback::PlaybackActivationSurface::Virtual,
        exclusion_scope: light_playback::PlaybackExclusionScope::Show,
    });
    playback
}

fn restored_exclusion_snapshot(cue_list_id: light_core::CueListId) -> EngineSnapshot {
    EngineSnapshot {
        revision: 7,
        cue_lists: (1..=4)
            .map(|cell| light_playback::CueList {
                pool_number: None,
                legacy_pool_aliases: Vec::new(),
                id: restored_exclusion_cue_list_id(cue_list_id, cell),
                name: format!("Restored exclusion look {cell}"),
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
            })
            .collect::<Vec<_>>()
            .into(),
        playback_pages: vec![light_playback::PlaybackPage {
            number: 1,
            name: "Page 1".into(),
            assignments: (1..=4)
                .map(|cell| {
                    let number = cell;
                    (
                        number,
                        restored_exclusion_playback(
                            number,
                            restored_exclusion_cue_list_id(cue_list_id, cell),
                        ),
                    )
                })
                .collect(),
        }].into(),
        ..EngineSnapshot::default()
    }
}

fn restored_exclusion_cue_list_id(
    base: light_core::CueListId,
    cell: u16,
) -> light_core::CueListId {
    light_core::CueListId(Uuid::from_u128(base.0.as_u128() ^ u128::from(cell)))
}

fn restored_exclusion_playback(
    number: u16,
    cue_list_id: light_core::CueListId,
) -> light_playback::PlaybackDefinition {
    let target = light_playback::PlaybackTarget::CueList { cue_list_id };
    light_playback::PlaybackDefinition {
        name: format!("Playback {number}"),
        buttons: light_playback::PlaybackDefinition::default_buttons(&target),
        target,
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
    }
}

fn restored_exclusion_active(
    cell: u16,
    cue_list_id: light_core::CueListId,
    activated_at: &str,
) -> light_playback::ActivePlayback {
    let cue_list_id = restored_exclusion_cue_list_id(cue_list_id, cell);
    serde_json::from_value(serde_json::json!({
        "playback_address": {"page":1,"position":cell},
        "cue_list_id": cue_list_id,
        "cue_index": 0,
        "previous_index": null,
        "paused": false,
        "activated_at": activated_at,
        "paused_at": null
    }))
    .expect("minimal restored Playback runtime must decode")
}

fn startup_show_object_backup_count(data_dir: &std::path::Path) -> usize {
    std::fs::read_dir(data_dir.join("backups"))
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().contains("show-object"))
        .count()
}

#[tokio::test]
async fn production_router_does_not_expose_test_clock_controls() {
    let (state, data_dir) = test_state();
    let app = router(state);
    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/test/clock/advance")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"millis":0}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/test/clock/free-run")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"millis":100}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let response = app
        .oneshot(
            Request::post(
                "/api/v2/test/shows/00000000-0000-4000-8000-000000000001/objects/group/1",
            )
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    r#"{"expected_revision":0,"action":{"type":"put","body":{}}}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn test_bench_router_seeds_show_objects_through_the_gated_v2_route() {
    let clock = Arc::new(ManualClock::new(fixed_test_time()));
    let (state, data_dir) = test_state_with_clock(clock);
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let show = create_show(&app, &token, "Test fixture seeding").await;
    let show_id = show["id"].as_str().unwrap();

    let response = app
        .oneshot(
            Request::post(format!(
                "/api/v2/test/shows/{show_id}/objects/group/1"
            ))
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::from(
                serde_json::json!({
                    "expected_revision": 0,
                    "action": {
                        "type": "put",
                        "body": {
                            "id": "1",
                            "name": "Seeded Group",
                            "fixtures": []
                        }
                    }
                })
                .to_string(),
            ))
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await["revision"], 1);

    let entry = state
        .installation.show(light_core::ShowId(Uuid::parse_str(show_id).unwrap()))
        .unwrap()
        .unwrap();
    let group = ShowStore::open(entry.path)
        .unwrap()
        .objects("group")
        .unwrap()
        .into_iter()
        .find(|object| object.id == "1")
        .unwrap();
    assert_eq!(group.revision, 1);
    assert_eq!(group.body["name"], "Seeded Group");
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn startup_mixed_solo_checkpoint_arbitrates_once_from_all_original_regions() {
    use semantic_contract_startup_support::ContractDesk;
    use sha2::{Digest, Sha256};
    use crate::runtime::output_scheduler::physical_adapters::color::profiles::{patched, rgbw};
    let desk = ContractDesk::new("mixed-solo-checkpoint");
    let show = desk.create_show("Mixed Solo");
    desk.activate(&show);
    let base = light_core::CueListId::new();
    let snapshot = restored_exclusion_snapshot(base);
    for list in snapshot.cue_lists.iter().take(2) {
        show.put("cue_list", &list.id.0.to_string(), serde_json::to_value(list).unwrap());
    }
    let fixture = light_core::FixtureId::new();
    show.patch(&patched(&rgbw(), fixture, 1));
    let mut dynamic_body = show_object_intents_v2_route_tests::dynamic_definition_json(17);
    // Already-bound canonical definitions must retain the checkpoint UUID through compilation.
    dynamic_body["target_binding"] = serde_json::json!({"type":"frozen_targets","targets":[fixture]});
    let dynamic: light_dynamics::DynamicDefinition = serde_json::from_value(dynamic_body.clone()).unwrap();
    show.put("dynamic", &dynamic.id.to_string(), dynamic_body);
    let assignment = light_playback::DynamicPlaybackAssignment {
        dynamic: light_dynamics::DynamicReference {dynamic_id:Some(dynamic.id),last_known_pool_number:17,embedded_fallback:light_dynamics::DynamicDefinitionSnapshot {definition:Arc::new(dynamic.clone())}},
        revision:1,target_scope:None,
        fader_mode:light_playback::DynamicPlaybackFaderMode::Master,priority:0,activation_override:None,
        resume_policy:light_playback::DynamicPlaybackResumePolicy::FollowDynamic,
        local_speed_multiplier:light_dynamics::Rational::ONE,learned_duration_millis:None,
        crossfade_non_intensity:false,auto_off_at_zero:false,auto_off_flash_release:false,auto_off_full_control:false,
    };
    let mut dynamic_definition = snapshot.playback_pages[0].assignments[&3].clone();
    dynamic_definition.target = light_playback::PlaybackTarget::Dynamic {assignment};
    dynamic_definition.buttons = light_playback::PlaybackDefinition::default_buttons(&dynamic_definition.target);
    let mut page = snapshot.playback_pages[0].clone();
    page.assignments.retain(|position,_| *position<=2);
    page.assignments.insert(3,dynamic_definition);
    show.put("playback_page", "1", serde_json::to_value(page).unwrap());
    show.put("playback_solo_regions", "global", serde_json::json!({
        "revision":1,"regions":[startup_solo_region(&[1,2]),startup_solo_region(&[2,3])]
    }));
    // Initialize a freshly authored portable show before installing private runtime checkpoints.
    // Byte preservation below concerns runtime restoration, after normal first-load setup.
    let initialized = startup_state::StartupState::load(desk.options()).unwrap();
    assert!(initialized.active_show_error.is_none(), "{:?}", initialized.active_show_error);
    let initialized_snapshot = initialized.engine.snapshot();
    let initialized_assignment = &initialized_snapshot.playback_pages.iter()
        .find(|page| page.number == 1).unwrap().assignments[&3];
    let light_playback::PlaybackTarget::Dynamic { assignment } = &initialized_assignment.target else {
        panic!("initial compiled assignment must remain Dynamic");
    };
    assert_eq!(assignment.dynamic.dynamic_id, Some(dynamic.id), "first load must preserve the authored UUID");
    drop(initialized_snapshot);
    drop(initialized);
    let desk_id = desk.desk().desk().unwrap().id;
    let cues = [restored_exclusion_active_with_origin(1,base,3,desk_id),restored_exclusion_active_with_origin(2,base,2,desk_id)];
    let cue_json = serde_json::to_string(&cues.iter().map(|cue| {
        let mut row=serde_json::to_value(cue).unwrap();
        row["activation"]=serde_json::to_value(&cue.activation).unwrap();
        row["transition_ordinal"]=serde_json::to_value(cue.transition_ordinal).unwrap();row
    }).collect::<Vec<_>>()).unwrap();
    let dynamic_runtime: light_playback::ActiveDynamicPlayback = serde_json::from_value(serde_json::json!({
        "dynamic_id":dynamic.id,"playback_address":{"page":1,"position":3},"enabled":true,"paused":false,
        "activated_at":"2026-01-01T00:00:00Z",
        "activation":{"ordinal":1,"at":"2026-01-01T00:00:00Z","desk_id":desk_id,"surface":"virtual","exclusion_scope":"show"}
    })).unwrap();
    assert!(dynamic_runtime.enabled, "the original checkpoint must contain an enabled Dynamic");
    assert_eq!(dynamic_runtime.dynamic_id, Some(dynamic.id));
    let output_json = serde_json::to_string(&PersistedOutputRuntime {
        dynamic_playbacks:vec![dynamic_runtime],..Default::default()
    }).unwrap();
    let cue_key=active_playbacks_setting(show.entry.id);
    let output_key=output_runtime_setting(show.entry.id);
    desk.desk().set_setting(&cue_key,&cue_json).unwrap();
    desk.desk().set_setting(&output_key,&output_json).unwrap();
    let original_show_digest = Sha256::digest(show.bytes());
    let loaded=startup_state::StartupState::load(desk.options()).unwrap();
    assert!(loaded.active_show_error.is_none(), "{:?}", loaded.active_show_error);
    let compiled = loaded.engine.snapshot();
    let assigned = &compiled.playback_pages.iter().find(|page| page.number == 1).unwrap().assignments[&3];
    let light_playback::PlaybackTarget::Dynamic { assignment } = &assigned.target else { panic!("saved Dynamic assignment must remain Dynamic"); };
    assert_eq!(assignment.dynamic.dynamic_id, Some(dynamic.id), "compilation must retain the saved Dynamic UUID");
    let restored = loaded.engine.active_dynamic_playbacks();
    assert!(restored.iter().any(|row| row.dynamic_id == Some(dynamic.id) && row.playback_address == startup_playback_address(3)),
        "the original Dynamic checkpoint must restore, rather than be discarded as an unmatched definition");
    assert!(loaded.engine.permanent_playback_enabled(startup_playback_address(1)));
    assert!(!loaded.engine.permanent_playback_enabled(startup_playback_address(2)));
    assert!(!loaded.engine.permanent_playback_enabled(startup_playback_address(3)),
        "oldest Dynamic loses region2 to saved Cue2 even when Cue2 already lost region1; premature Cue arbitration must not revive it");
    assert_eq!(loaded.persistent.desk.setting(&cue_key).unwrap().unwrap(),cue_json,"startup must retain the original Cue checkpoint");
    assert_eq!(loaded.persistent.desk.setting(&output_key).unwrap().unwrap(),output_json,"startup must retain the original Output checkpoint");
    drop(loaded);
    assert_eq!(Sha256::digest(show.bytes()), original_show_digest, "runtime restoration must not rewrite the portable show");
}
