use super::*;

fn defaults(head: FixtureId, value: f32) -> Arc<FixtureDefaults> {
    Arc::new(FixtureDefaults {
        values: HashMap::from([(
            head,
            HashMap::from([(AttributeKey::intensity(), AttributeValue::Normalized(value))]),
        )]),
    })
}

#[test]
fn fixture_defaults_are_lowest_fallback_and_resume_after_programmer_clear() {
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let (patched, head) = fixture();
    let engine = Engine::new(programmers.clone());
    let list = test_cue_list(
        "Off",
        vec![CueChange::set(
            head,
            AttributeKey::intensity(),
            AttributeValue::Normalized(0.0),
        )],
    );
    let list_id = list.id;
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![patched].into(),
            fixture_defaults: defaults(head, 0.8),
            cue_lists: vec![list].into(),
            playback_pages: vec![playback_page(1, [(1, test_playback(1, list_id))])].into(),
            ..Default::default()
        })
        .unwrap();
    let output = || engine.render(Default::default()).unwrap().universes[&1][0];
    assert_eq!(output(), 204);
    assert_eq!(
        normalized(&engine.resolved_values(), head, "intensity"),
        0.8
    );
    programmers.set(
        session,
        head,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.0),
    );
    assert_eq!(output(), 0, "an explicit zero must beat a nonzero default");
    programmers.clear_values(session);
    assert_eq!(output(), 204);
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    assert_eq!(output(), 0, "HTP cue intensity zero must beat the fallback");
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Off);
    assert_eq!(output(), 204);
}

#[test]
fn fixture_defaults_obey_group_and_grand_masters_and_blackout() {
    let (patched, head) = fixture();
    let engine = Engine::new(ProgrammerRegistry::default());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![patched].into(),
            fixture_defaults: defaults(head, 0.8),
            groups: vec![GroupDefinition {
                id: "all".into(),
                fixtures: vec![head],
                ..Default::default()
            }]
            .into(),
            playback_pages: vec![playback_page(1, [(1, test_group_playback(1, "all"))])].into(),
            ..Default::default()
        })
        .unwrap();
    engine.set_group_master("all".into(), 0.5).unwrap();
    assert_eq!(
        engine
            .render(RenderOptions {
                grand_master: 0.5,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        51
    );
    assert_eq!(
        engine
            .render(RenderOptions {
                blackout: true,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        0
    );
    assert_eq!(
        normalized(&engine.held_parameter_values(), head, "intensity"),
        0.8
    );
}

#[test]
fn fixture_defaults_follow_only_stable_heads_and_survive_unpatching() {
    let (mut first, first_head) = fixture();
    let (mut second, second_head) = fixture();
    second.address = Some(2);
    let engine = Engine::new(ProgrammerRegistry::default());
    let mut snapshot = EngineSnapshot {
        fixtures: vec![first.clone(), second].into(),
        fixture_defaults: defaults(first_head, 0.8),
        ..Default::default()
    };
    engine.replace_snapshot(snapshot.clone()).unwrap();
    assert_eq!(
        &engine.render(Default::default()).unwrap().universes[&1][..2],
        &[204, 0]
    );
    first.universe = None;
    first.address = None;
    Arc::make_mut(&mut snapshot.fixtures)[0] = first;
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot.clone()).unwrap();
    assert_eq!(
        normalized(&engine.resolved_values(), first_head, "intensity"),
        0.8
    );
    Arc::make_mut(&mut snapshot.fixtures).remove(0);
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot).unwrap();
    assert!(
        !engine
            .resolved_values()
            .contains_key(&(first_head, AttributeKey::intensity()))
    );
    assert!(
        !engine
            .resolved_values()
            .contains_key(&(second_head, AttributeKey::intensity()))
    );
    assert_eq!(
        engine
            .snapshot()
            .fixture_defaults
            .value(first_head, &AttributeKey::intensity()),
        Some(&AttributeValue::Normalized(0.8)),
        "deleted head values remain dormant, without bleeding to another head"
    );
}

#[test]
fn fixture_defaults_validate_materialized_complete_family_values() {
    let head = FixtureId::new();
    let invalid = FixtureDefaults {
        values: HashMap::from([(
            head,
            HashMap::from([(
                light_core::programming::ProgrammingOwner::Position.key(),
                AttributeValue::Position(Arc::new(
                    light_core::programming::PositionIntent::Angles {
                        pan_degrees: light_core::programming::ScalarIntent::Spread(vec![0.0, 90.0]),
                        tilt_degrees: light_core::programming::ScalarIntent::Value(0.0),
                    },
                )),
            )]),
        )]),
    };
    assert!(invalid.validate().is_err());
    assert!(defaults(head, f32::NAN).validate().is_err());
    assert!(defaults(head, 0.8).validate().is_ok());
}

#[test]
fn fixture_default_complete_families_never_mask_live_component_edits() {
    let (mut patched, head) = fixture();
    retarget_only_channel(&mut patched, "pan");
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let position = AttributeValue::Position(Arc::new(
        light_core::programming::PositionIntent::angles(30.0, -20.0),
    ));
    let engine = Engine::new(programmers.clone());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![patched].into(),
            fixture_defaults: Arc::new(FixtureDefaults {
                values: HashMap::from([(
                    head,
                    HashMap::from([(
                        light_core::programming::ProgrammingOwner::Position.key(),
                        position.clone(),
                    )]),
                )]),
            }),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(
        engine.resolved_values().get(&(
            head,
            light_core::programming::ProgrammingOwner::Position.key()
        )),
        Some(&position)
    );
    assert_eq!(
        engine.declared_default_family(
            &engine.snapshot(),
            head,
            light_core::programming::ProgrammingOwner::Position
        ),
        Some(position)
    );
    assert_eq!(
        engine.declared_default_position(&engine.snapshot(), head),
        Some(light_core::programming::JointAngles {
            pan_degrees: 30.0,
            tilt_degrees: -20.0
        })
    );
    programmers.set(
        session,
        head,
        AttributeKey("pan".into()),
        AttributeValue::Normalized(0.0),
    );
    let values = engine.resolved_values();
    assert_eq!(normalized(&values, head, "pan"), 0.0);
    assert!(
        !values.contains_key(&(
            head,
            light_core::programming::ProgrammingOwner::Position.key()
        )),
        "a live component must beat the complete fallback family"
    );
}

#[test]
fn fixture_default_intensity_blocks_move_in_black_until_an_explicit_off() {
    let (patched, head) = moving_fixture(1, true, 0);
    let mut snapshot = mib_snapshot(vec![patched], &[head]);
    snapshot.fixture_defaults = defaults(head, 0.8);
    // No intensity source in either of the first two Cues: the head holds its show default.
    for cue in Arc::make_mut(&mut snapshot.cue_lists)[0]
        .cues
        .iter_mut()
        .take(2)
    {
        cue.changes
            .retain(|change| !change.attribute.is_intensity());
    }
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let engine = Engine::new(programmers.clone());
    engine.replace_snapshot(snapshot).unwrap();
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    engine.render(Default::default()).unwrap();
    let state = || {
        engine
            .move_in_black_runtime()
            .iter()
            .find(|state| state.fixture_id == head)
            .unwrap()
            .state
    };
    assert_eq!(state(), MoveInBlackState::Blocked);
    programmers.set(
        session,
        head,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.0),
    );
    engine.render(Default::default()).unwrap();
    assert_ne!(
        state(),
        MoveInBlackState::Blocked,
        "an explicit zero restores the dark underlay"
    );
    programmers.clear_values(session);
    engine.render(Default::default()).unwrap();
    assert_eq!(state(), MoveInBlackState::Blocked);
}

#[test]
fn fixture_default_scalar_cue_fade_starts_from_authored_default_without_changing_legacy_start() {
    let started = Utc.with_ymd_and_hms(2026, 12, 16, 12, 0, 0).unwrap();
    let clock = Arc::new(ManualClock::new(started));
    let programmers = ProgrammerRegistry::with_clock(clock.clone());
    let (patched, head) = fixture();
    let (mut legacy, legacy_head) = fixture();
    legacy.address = Some(2);
    let mut list = test_cue_list(
        "Fade",
        [head, legacy_head]
            .into_iter()
            .map(|head| {
                CueChange::set(
                    head,
                    AttributeKey::intensity(),
                    AttributeValue::Normalized(0.2),
                )
            })
            .collect(),
    );
    list.cues[0].fade_millis = 1_000;
    let id = list.id;
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![patched, legacy].into(),
            fixture_defaults: defaults(head, 0.8),
            cue_lists: vec![list].into(),
            playback_pages: vec![playback_page(1, [(1, test_playback(1, id))])].into(),
            ..Default::default()
        })
        .unwrap();
    execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    let levels = || {
        let values = engine.render(Default::default()).unwrap().resolved_values;
        [
            normalized(&values, head, "intensity"),
            normalized(&values, legacy_head, "intensity"),
        ]
    };
    assert_eq!(levels(), [0.8, 0.0]);
    clock.set(started + ChronoDuration::milliseconds(500));
    assert_eq!(levels(), [0.5, 0.1]);
    clock.set(started + ChronoDuration::milliseconds(1_000));
    assert_eq!(levels(), [0.2, 0.2]);
}

#[test]
fn consecutive_fixture_default_updates_survive_clear_with_shared_fixture_projection() {
    let (patched, head) = fixture();
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let position_key = light_core::programming::ProgrammingOwner::Position.key();
    let position = AttributeValue::Position(Arc::new(
        light_core::programming::PositionIntent::angles(35.0, 20.0),
    ));
    let color =
        AttributeValue::ColorProgram(Arc::new(light_core::programming::ColorProgram::Semantic {
            intent: Default::default(),
        }));
    programmers.set(session, head, position_key.clone(), position.clone());
    programmers.set(session, head, AttributeKey::color(), color.clone());
    let engine = Engine::new(programmers.clone());
    let mut snapshot = EngineSnapshot {
        fixtures: vec![patched].into(),
        ..Default::default()
    };
    engine.replace_snapshot(snapshot.clone()).unwrap();
    snapshot.fixture_defaults = Arc::new(FixtureDefaults {
        values: HashMap::from([(
            head,
            HashMap::from([(position_key.clone(), position.clone())]),
        )]),
    });
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot.clone()).unwrap();
    Arc::make_mut(&mut snapshot.fixture_defaults)
        .values
        .get_mut(&head)
        .unwrap()
        .insert(AttributeKey::color(), color.clone());
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot).unwrap();
    programmers.clear_values(session);
    let frame = engine.prepare_observer_frame(Default::default());
    let values = engine.observe_prepared_values(&frame, &[]);
    assert_eq!(values.value(head, &position_key), Some(&position));
    assert_eq!(values.value(head, &AttributeKey::color()), Some(&color));
    assert_eq!(
        engine.held_parameter_values().get(&(head, position_key)),
        Some(&position)
    );
}

#[test]
fn fixture_defaults_insert_missing_unnumbered_pairs_after_clear() {
    let (patched, head) = fixture();
    let key = AttributeKey("unlisted.custom.control".into());
    let engine = Engine::new(ProgrammerRegistry::default());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![patched].into(),
            fixture_defaults: Arc::new(FixtureDefaults {
                values: HashMap::from([(
                    head,
                    HashMap::from([(key.clone(), AttributeValue::Normalized(0.7))]),
                )]),
            }),
            ..Default::default()
        })
        .unwrap();
    let frame = engine.observe_source_frame(&[]);
    assert!(frame.values().has_unnumbered_values());
    assert_eq!(
        frame.values().value(head, &key),
        Some(&AttributeValue::Normalized(0.7))
    );
    assert_eq!(
        engine.held_parameter_values().get(&(head, key)),
        Some(&AttributeValue::Normalized(0.7))
    );
}

#[test]
fn fixture_default_baseline_stamp_is_stable_across_differently_used_frame_buffers() {
    let (patched, head) = fixture();
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let engine = Engine::new(programmers.clone());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![patched].into(),
            fixture_defaults: defaults(head, 0.8),
            ..Default::default()
        })
        .unwrap();
    programmers.set(
        session,
        head,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.5),
    );
    let source = engine.observe_source_frame(&[]);
    programmers.clear_values(session);
    // One fresh buffer and one previously carrying an authored timestamp both resolve the
    // same empty-source fallback. The scheduler requires exactly equal static baselines.
    let capture = engine.prepare_observer_frame(Default::default());
    let first = engine.prepare_static_family_frame(&capture, &[]);
    drop(source);
    let second = engine.prepare_static_family_frame(&capture, &[]);
    let first_stamp = first
        .static_winner(head, &AttributeKey::intensity())
        .unwrap()
        .changed_at();
    let second_stamp = second
        .static_winner(head, &AttributeKey::intensity())
        .unwrap()
        .changed_at();
    assert_eq!(first_stamp, Some(chrono::DateTime::<Utc>::MIN_UTC));
    assert_eq!(first_stamp, second_stamp);
}
