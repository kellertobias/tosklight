use super::*;

#[test]
fn hazardous_fixture_defaults_to_immediate_safe_on_control_loss() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let (mut fixture, logical) = fixture();
    fixture.definition.hazardous = true;
    fixture
        .definition
        .safe_values
        .insert(AttributeKey::intensity(), AttributeValue::Normalized(0.0));
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(1.0),
    );
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            required_programming_contract: 0,
            fixture_defaults: Default::default(),
            native_color_sources: Default::default(),
            fixtures: vec![fixture].into(),
            cue_lists: vec![].into(),
            dynamics: vec![].into(),
            dynamic_stage_positions: Default::default(),
            playback_pages: vec![].into(),
            playback_solo_regions: vec![].into(),
            playback_preload_scope: Default::default(),
            routes: vec![].into(),
            control_mappings: vec![].into(),
            groups: vec![].into(),
            revision: 1,
        })
        .unwrap();
    let rendered = engine
        .render(RenderOptions {
            grand_master: 1.0,
            blackout: false,
            control_loss_progress: Some(0.0),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(rendered.universes[&1][0], 0);
}

#[test]
fn move_in_black_waits_for_resolved_darkness_then_prepositions_only_enabled_fixture() {
    let started = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    let clock = Arc::new(ManualClock::new(started));
    let shared: SharedClock = clock.clone();
    let programmers = ProgrammerRegistry::with_clock(shared);
    let (enabled_fixture, enabled) = moving_fixture(1, true, 1_000);
    let (disabled_fixture, disabled) = moving_fixture(10, false, 1_000);
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(mib_snapshot(
            vec![enabled_fixture, disabled_fixture],
            &[enabled, disabled],
        ))
        .unwrap();
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);

    clock.set(started + ChronoDuration::milliseconds(1_999));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert!(normalized(&values, enabled, "intensity") > 0.0);
    assert_eq!(normalized(&values, enabled, "pan"), 0.2);
    let runtime = engine.move_in_black_runtime();
    assert_eq!(
        runtime
            .iter()
            .find(|item| item.fixture_id == enabled)
            .unwrap()
            .state,
        MoveInBlackState::Blocked
    );

    clock.set(started + ChronoDuration::milliseconds(2_000));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert_eq!(normalized(&values, enabled, "intensity"), 0.0);
    let runtime = engine.move_in_black_runtime();
    let enabled_runtime = runtime
        .iter()
        .find(|item| item.fixture_id == enabled)
        .unwrap();
    assert_eq!(enabled_runtime.state, MoveInBlackState::Delaying);
    assert_eq!(enabled_runtime.dark_since, Some(clock.now()));
    assert_eq!(
        enabled_runtime.delay_deadline,
        Some(started + ChronoDuration::milliseconds(3_000))
    );
    assert_eq!(
        runtime
            .iter()
            .find(|item| item.fixture_id == disabled)
            .unwrap()
            .state,
        MoveInBlackState::Disabled
    );

    clock.set(started + ChronoDuration::milliseconds(2_999));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert_eq!(normalized(&values, enabled, "pan"), 0.2);
    clock.set(started + ChronoDuration::milliseconds(3_000));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert_eq!(normalized(&values, enabled, "pan"), 0.2);
    assert_eq!(
        engine
            .move_in_black_runtime()
            .iter()
            .find(|item| item.fixture_id == enabled)
            .unwrap()
            .movement_started_at,
        Some(started + ChronoDuration::milliseconds(3_000))
    );

    clock.set(started + ChronoDuration::milliseconds(4_500));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert!((normalized(&values, enabled, "pan") - 0.5).abs() < 0.001);
    assert_eq!(normalized(&values, disabled, "pan"), 0.2);

    clock.set(started + ChronoDuration::milliseconds(6_000));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert!((normalized(&values, enabled, "pan") - 0.8).abs() < 0.001);
    assert_eq!(normalized(&values, disabled, "pan"), 0.2);
    assert_eq!(
        engine
            .move_in_black_runtime()
            .iter()
            .find(|item| item.fixture_id == enabled)
            .unwrap()
            .state,
        MoveInBlackState::Completed
    );

    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert!(
        (normalized(&values, enabled, "pan") - 0.8).abs() < 0.001,
        "the completed hidden move must hand off without jumping back"
    );
    assert_eq!(normalized(&values, disabled, "pan"), 0.2);
}

#[test]
fn move_in_black_is_blocked_and_restarts_its_delay_after_intensity_returns() {
    let started = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    let clock = Arc::new(ManualClock::new(started));
    let shared: SharedClock = clock.clone();
    let programmers = ProgrammerRegistry::with_clock(shared);
    let session = SessionId::new();
    programmers.start(session);
    let (fixture, logical) = moving_fixture(1, true, 1_000);
    let engine = Engine::new(programmers.clone());
    engine
        .replace_snapshot(mib_snapshot(vec![fixture], &[logical]))
        .unwrap();
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.2),
    );

    clock.set(started + ChronoDuration::milliseconds(5_000));
    engine.render(RenderOptions::default()).unwrap();
    let runtime = engine.move_in_black_runtime();
    let runtime = runtime
        .iter()
        .find(|item| item.fixture_id == logical)
        .unwrap();
    assert_eq!(runtime.state, MoveInBlackState::Blocked);
    assert_eq!(runtime.dark_since, None);

    programmers.clear(session);
    engine.render(RenderOptions::default()).unwrap();
    let runtime = engine.move_in_black_runtime();
    let runtime = runtime
        .iter()
        .find(|item| item.fixture_id == logical)
        .unwrap();
    assert_eq!(runtime.dark_since, Some(clock.now()));
    assert_eq!(
        runtime.delay_deadline,
        Some(started + ChronoDuration::milliseconds(6_000))
    );

    clock.set(started + ChronoDuration::milliseconds(5_500));
    programmers.start(session);
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.2),
    );
    engine.render(RenderOptions::default()).unwrap();
    assert_eq!(
        engine
            .move_in_black_runtime()
            .iter()
            .find(|item| item.fixture_id == logical)
            .unwrap()
            .state,
        MoveInBlackState::Blocked
    );

    clock.set(started + ChronoDuration::milliseconds(6_000));
    programmers.clear(session);
    engine.render(RenderOptions::default()).unwrap();
    let runtime = engine.move_in_black_runtime();
    let runtime = runtime
        .iter()
        .find(|item| item.fixture_id == logical)
        .unwrap();
    assert_eq!(runtime.dark_since, Some(clock.now()));
    assert_eq!(
        runtime.delay_deadline,
        Some(started + ChronoDuration::milliseconds(7_000)),
        "returning to dark starts a fresh complete delay"
    );
}

#[test]
fn move_in_black_obeys_same_priority_ltp_and_numeric_priority() {
    let started = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    let clock = Arc::new(ManualClock::new(started));
    let shared: SharedClock = clock.clone();
    let programmers = ProgrammerRegistry::with_clock(shared);
    let (fixture, logical) = moving_fixture(1, true, 0);
    let mut snapshot = mib_snapshot(vec![fixture], &[logical]);
    Arc::make_mut(&mut snapshot.playback_pages)[0]
        .assignments
        .get_mut(&1)
        .unwrap()
        .auto_off = false;

    let mut newer_list = snapshot.cue_lists[0].clone();
    newer_list.id = light_core::CueListId::new();
    newer_list.name = "Newer MIB".into();
    newer_list.cues[2]
        .changes
        .iter_mut()
        .find(|change| change.attribute == AttributeKey("pan".into()))
        .unwrap()
        .value = Some(AttributeValue::Normalized(0.4));
    let mut newer_playback = snapshot.playback_pages[0].assignments[&1].clone();
    newer_playback.name = "Newer MIB".into();
    newer_playback.target = PlaybackTarget::CueList {
        cue_list_id: newer_list.id,
    };
    Arc::make_mut(&mut snapshot.cue_lists).push(newer_list);
    Arc::make_mut(&mut snapshot.playback_pages)[0]
        .assignments
        .insert(2, newer_playback);

    let engine = Engine::new(programmers);
    engine.replace_snapshot(snapshot.clone()).unwrap();
    for playback in [1, 2] {
        execute_address(&engine, playback_address(1, playback), PlaybackAction::Go);
        execute_address(&engine, playback_address(1, playback), PlaybackAction::Go);
    }

    clock.set(started + ChronoDuration::milliseconds(2_000));
    engine.render(RenderOptions::default()).unwrap();
    clock.set(started + ChronoDuration::milliseconds(5_000));
    engine.render(RenderOptions::default()).unwrap();

    Arc::make_mut(&mut snapshot.cue_lists)[1].cues[2]
        .changes
        .iter_mut()
        .find(|change| change.attribute == AttributeKey("pan".into()))
        .unwrap()
        .value = Some(AttributeValue::Normalized(0.6));
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot.clone()).unwrap();
    engine.render(RenderOptions::default()).unwrap();

    clock.set(started + ChronoDuration::milliseconds(6_500));
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    assert!(
        (normalized(&values, logical, "pan") - 0.5).abs() < 0.001,
        "the recalculated same-priority MIB target is the newer LTP source"
    );

    Arc::make_mut(&mut snapshot.cue_lists)[0].priority = 20;
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot).unwrap();
    let values = engine
        .render(RenderOptions::default())
        .unwrap()
        .resolved_values;
    let pan = normalized(&values, logical, "pan");
    assert!(
        (pan - 0.8).abs() < 0.001,
        "numeric priority overrides a newer lower-priority MIB source: {pan}"
    );
}
