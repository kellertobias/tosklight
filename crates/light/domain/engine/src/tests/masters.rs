use super::*;
use light_programmer::GroupMasterMode;

fn group_playback(number: u16, group_id: &str, initial_master: f32) -> PlaybackDefinition {
    let mut playback = test_group_playback(number, group_id);
    let PlaybackTarget::Group {
        initial_master: seed,
        ..
    } = &mut playback.target
    else {
        unreachable!()
    };
    *seed = Some(initial_master);
    playback
}

#[test]
fn portable_group_master_seed_uses_lowest_address_assignment() {
    let mut virtual_playback = group_playback(401, "front", 0.9);
    virtual_playback.has_fader = false;
    let engine = Engine::new(ProgrammerRegistry::default());
    engine
        .replace_snapshot(EngineSnapshot {
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "front".into(),
                name: "Front".into(),
                ..Default::default()
            }]
            .into(),
            playback_pages: vec![playback_page(
                1,
                [
                    (9, group_playback(9, "front", 0.7)),
                    (2, group_playback(2, "front", 0.3)),
                    (401, virtual_playback),
                ],
            )]
            .into(),
            ..Default::default()
        })
        .unwrap();

    assert_eq!(engine.group_master("front"), Some(0.3));
}

#[test]
fn grand_master_and_blackout_affect_intensity() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let (fixture, logical) = fixture();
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
            routes: vec![].into(),
            control_mappings: vec![].into(),
            groups: vec![].into(),
            revision: 1,
            playback_solo_regions: Default::default(),
            playback_preload_scope: Default::default(),
        })
        .unwrap();
    assert_eq!(
        engine
            .render(RenderOptions {
                grand_master: 0.5,
                blackout: false,
                control_loss_progress: None,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        128
    );
    assert_eq!(
        engine
            .render(RenderOptions {
                grand_master: 1.0,
                blackout: true,
                control_loss_progress: None,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        0
    );
}

#[test]
fn partial_intensity_freeze_is_not_changed_by_group_grand_master_or_blackout() {
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let (mut fixture, logical) = fixture();
    fixture.freeze = FixtureFreezeState {
        targets: HashMap::from([(
            logical,
            FrozenFixtureTarget {
                position_native: None,
                full: false,
                families: vec![FreezeFamily::Intensity],
                values: HashMap::from([(
                    AttributeKey::intensity(),
                    AttributeValue::Normalized(0.8),
                )]),
            },
        )]),
    };
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.1),
    );
    let engine = Engine::new(programmers.clone());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![fixture].into(),
            playback_pages: vec![playback_page(1, [(1, group_playback(1, "front", 0.5))])].into(),
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "front".into(),
                fixtures: vec![logical],
                ..Default::default()
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();

    // Masters never change a frozen parameter (2026-10-05): 0.8 stays 0.8 under a 50 % Group
    // Master and a 50 % Grand Master.
    assert_eq!(
        engine
            .render(RenderOptions {
                grand_master: 0.5,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        204
    );
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(1.0),
    );
    assert_eq!(
        engine
            .render(RenderOptions {
                blackout: true,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        204,
        "Blackout does not change a frozen Intensity either"
    );
}

#[test]
fn held_parameters_show_a_freeze_as_held_and_never_apply_a_master() {
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let (unfrozen, logical) = fixture();
    let mut frozen = unfrozen.clone();
    frozen.freeze = FixtureFreezeState {
        targets: HashMap::from([(
            logical,
            FrozenFixtureTarget {
                position_native: None,
                full: false,
                families: vec![FreezeFamily::Intensity],
                values: HashMap::from([(
                    AttributeKey::intensity(),
                    AttributeValue::Normalized(0.8),
                )]),
            },
        )]),
    };
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.1),
    );
    let engine = Engine::new(programmers.clone());
    let install = |fixture: PatchedFixture| {
        engine
            .replace_snapshot(EngineSnapshot {
                fixtures: vec![fixture].into(),
                playback_pages: vec![playback_page(1, [(1, group_playback(1, "front", 0.5))])]
                    .into(),
                groups: vec![GroupDefinition {
                    replacement_projections: Default::default(),
                    id: "front".into(),
                    fixtures: vec![logical],
                    ..Default::default()
                }]
                .into(),
                ..Default::default()
            })
            .unwrap();
    };
    let intensity =
        |values: &crate::ResolvedValues| values.get(&(logical, AttributeKey::intensity())).cloned();

    // The Fixture Sheet shows what the lamp holds: the frozen parameter, not the Programmer
    // value underneath it, which the raw resolution keeps for relative command-line edits.
    install(frozen);
    assert_eq!(
        intensity(&engine.held_parameter_values()),
        Some(AttributeValue::Normalized(0.8))
    );
    assert_eq!(
        intensity(&engine.resolved_values()),
        Some(AttributeValue::Normalized(0.1))
    );

    // Masters are output-only: the 50 % Group Master scales DMX, not the shown parameter.
    install(unfrozen);
    assert_eq!(
        intensity(&engine.held_parameter_values()),
        Some(AttributeValue::Normalized(0.1))
    );
}

#[test]
fn full_freeze_bypasses_every_master_and_resumes_underlying_state_when_removed() {
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let (mut fixture, logical) = fixture();
    fixture.freeze = FixtureFreezeState {
        targets: HashMap::from([(
            logical,
            FrozenFixtureTarget {
                position_native: None,
                full: true,
                families: Vec::new(),
                values: HashMap::from([(
                    AttributeKey::intensity(),
                    AttributeValue::Normalized(0.8),
                )]),
            },
        )]),
    };
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.1),
    );
    let engine = Engine::new(programmers.clone());
    let mut snapshot = EngineSnapshot {
        fixtures: vec![fixture].into(),
        playback_pages: vec![playback_page(1, [(1, group_playback(1, "front", 0.0))])].into(),
        groups: vec![GroupDefinition {
            replacement_projections: Default::default(),
            id: "front".into(),
            fixtures: vec![logical],
            ..Default::default()
        }]
        .into(),
        ..Default::default()
    };
    engine.replace_snapshot(snapshot.clone()).unwrap();

    assert_eq!(
        engine
            .render(RenderOptions {
                grand_master: 0.0,
                blackout: true,
                control_loss_progress: Some(1.0),
                ..Default::default()
            })
            .unwrap()
            .universes[&1][0],
        204
    );

    Arc::make_mut(&mut snapshot.fixtures)[0].freeze = FixtureFreezeState::default();
    Arc::make_mut(&mut snapshot.playback_pages)[0]
        .assignments
        .clear();
    Arc::make_mut(&mut snapshot.groups).clear();
    snapshot.revision += 1;
    engine.replace_snapshot(snapshot).unwrap();
    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        26
    );
}

#[test]
fn patch_master_opt_outs_are_independent_and_blackout_remains_authoritative() {
    let programmers = ProgrammerRegistry::default();
    let session = SessionId::new();
    programmers.start(session);
    let (mut participating, participating_id) = fixture();
    let (mut ignores_grand, ignores_grand_id) = fixture();
    let (mut ignores_groups, ignores_groups_id) = fixture();
    participating.address = Some(1);
    ignores_grand.address = Some(2);
    ignores_grand.grand_master_enabled = false;
    ignores_groups.address = Some(3);
    ignores_groups.group_masters_enabled = false;
    for fixture_id in [participating_id, ignores_grand_id, ignores_groups_id] {
        programmers.set(
            session,
            fixture_id,
            AttributeKey::intensity(),
            AttributeValue::Normalized(1.0),
        );
    }
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![participating, ignores_grand, ignores_groups].into(),
            playback_pages: vec![playback_page(1, [(1, group_playback(1, "all", 0.25))])].into(),
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "all".into(),
                fixtures: vec![participating_id, ignores_grand_id, ignores_groups_id],
                ..Default::default()
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();

    let ordinary = engine
        .render(RenderOptions {
            grand_master: 0.5,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(&ordinary.universes[&1][..3], &[32, 64, 128]);

    engine.set_group_master_flash("all".into(), 1.0);
    let flashed = engine
        .render(RenderOptions {
            grand_master: 0.5,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(&flashed.universes[&1][..3], &[128, 255, 128]);

    let blackout = engine
        .render(RenderOptions {
            grand_master: 0.5,
            blackout: true,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(&blackout.universes[&1][..3], &[0, 0, 0]);
}

#[test]
fn group_masters_follow_real_assignments_and_resolve_overlap_by_htp() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let mut fixtures = Vec::new();
    let mut logical_ids = Vec::new();
    for address in 1..=6 {
        let (mut fixture, logical) = fixture();
        fixture.address = Some(address);
        programmers.set(
            session,
            logical,
            AttributeKey::intensity(),
            AttributeValue::Normalized(1.0),
        );
        fixtures.push(fixture);
        logical_ids.push(logical);
    }
    let engine = Engine::new(programmers);
    let groups = vec![
        GroupDefinition {
            replacement_projections: Default::default(),
            id: "all".into(),
            name: "All".into(),
            fixtures: logical_ids.clone(),
            ..Default::default()
        },
        GroupDefinition {
            replacement_projections: Default::default(),
            id: "odd".into(),
            name: "Odd".into(),
            derived_from: Some(DerivedGroup {
                source_group_id: "all".into(),
                rule: SelectionRule::Odd,
            }),
            ..Default::default()
        },
        GroupDefinition {
            replacement_projections: Default::default(),
            id: "even".into(),
            name: "Even".into(),
            fixtures: logical_ids.iter().skip(1).step_by(2).copied().collect(),
            frozen_from: Some(FrozenGroup {
                source_group_id: "all".into(),
                source_revision: 1,
                captured_at: chrono::Utc::now(),
            }),
            ..Default::default()
        },
    ];
    let mut snapshot = EngineSnapshot {
        fixtures: fixtures.into(),
        playback_pages: vec![playback_page(
            1,
            [
                (1, group_playback(1, "odd", 0.25)),
                (2, group_playback(2, "even", 0.75)),
            ],
        )]
        .into(),
        groups: groups.into(),
        revision: 1,
        ..Default::default()
    };
    engine.replace_snapshot(snapshot.clone()).unwrap();
    assert_eq!(
        &engine
            .render(RenderOptions {
                grand_master: 0.5,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][..6],
        &[32, 96, 32, 96, 32, 96]
    );
    for logical in &logical_ids {
        assert_eq!(
            normalized(&engine.resolved_values(), *logical, "intensity"),
            1.0
        );
    }

    Arc::make_mut(&mut snapshot.playback_pages)[0]
        .assignments
        .insert(3, group_playback(3, "all", 0.0));
    engine.replace_snapshot(snapshot).unwrap();
    assert!(engine.set_group_master("all", 0.9).unwrap());
    assert_eq!(
        &engine
            .render(RenderOptions {
                grand_master: 0.5,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][..6],
        &[115; 6]
    );

    assert!(engine.set_group_master("all", 0.1).unwrap());
    assert_eq!(
        &engine
            .render(RenderOptions {
                grand_master: 0.5,
                ..Default::default()
            })
            .unwrap()
            .universes[&1][..6],
        &[32, 96, 32, 96, 32, 96]
    );
}

#[test]
fn lotp_group_masters_limit_htp_levels_and_work_independently() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let fixtures = (1..=4)
        .map(|address| {
            let (mut fixture, logical) = fixture();
            fixture.address = Some(address);
            programmers.set(
                session,
                logical,
                AttributeKey::intensity(),
                AttributeValue::Normalized(0.8),
            );
            (fixture, logical)
        })
        .collect::<Vec<_>>();
    let group = |id: &str, members: &[usize], group_master_mode| GroupDefinition {
        id: id.into(),
        fixtures: members.iter().map(|&member| fixtures[member].1).collect(),
        group_master_mode,
        ..Default::default()
    };
    let groups = vec![
        group("audience", &[0, 1], GroupMasterMode::Htp),
        group("balcony", &[1, 2], GroupMasterMode::Lotp),
        group("back", &[1], GroupMasterMode::Lotp),
    ];
    let mut snapshot = EngineSnapshot {
        fixtures: fixtures
            .into_iter()
            .map(|(fixture, _)| fixture)
            .collect::<Vec<_>>()
            .into(),
        groups: groups.into(),
        playback_pages: vec![playback_page(
            1,
            [
                (1, group_playback(1, "audience", 0.75)),
                (2, group_playback(2, "balcony", 0.5)),
                (3, group_playback(3, "back", 0.25)),
                (4, group_playback(4, "balcony", 1.0)),
            ],
        )]
        .into(),
        ..Default::default()
    };
    let engine = Engine::new(programmers);
    engine.replace_snapshot(snapshot.clone()).unwrap();
    let assert_output = |levels: [u8; 4]| {
        let frame = engine.render(RenderOptions::default()).unwrap();
        assert_eq!(&frame.universes[&1][..4], &levels);
    };

    // Floor, overlap with two limits, Balcony on its own, and an unmastered fixture.
    assert_output([153, 51, 102, 204]);
    assert!(engine.set_group_master("back", 1.0).unwrap());
    assert_output([153, 102, 102, 204]);
    assert!(engine.set_group_master("audience", 0.25).unwrap());
    assert_output([51, 51, 102, 204]);
    assert!(engine.set_group_master("balcony", 0.0).unwrap());
    assert_output([51, 0, 0, 204]);

    // Flash temporarily releases only Balcony's limit and leaves its shared fader at zero.
    engine.set_group_master_flash("balcony".into(), 1.0);
    assert_output([51, 51, 204, 204]);
    assert_eq!(engine.group_master("balcony"), Some(0.0));
    engine.set_group_master_flash("balcony".into(), 0.0);
    assert_output([51, 0, 0, 204]);

    // A live mode edit changes the merge without resetting existing faders to their seeds.
    Arc::make_mut(&mut snapshot.groups)[1].group_master_mode = GroupMasterMode::Htp;
    engine.replace_snapshot(snapshot).unwrap();
    assert_output([51, 51, 0, 204]);
}

#[test]
fn group_master_runtime_update_is_targeted_idempotent_and_revision_neutral() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let (fixture, logical) = fixture();
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.8),
    );
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![fixture].into(),
            playback_pages: vec![playback_page(1, [(1, group_playback(1, "front", 0.25))])].into(),
            groups: vec![
                GroupDefinition {
                    replacement_projections: Default::default(),
                    id: "front".into(),
                    fixtures: vec![logical],
                    ..Default::default()
                },
                GroupDefinition {
                    replacement_projections: Default::default(),
                    id: "unassigned".into(),
                    fixtures: vec![logical],
                    ..Default::default()
                },
            ]
            .into(),
            revision: 7,
            ..Default::default()
        })
        .unwrap();

    assert!(engine.set_group_master("front", 0.75).unwrap());
    assert_eq!(engine.snapshot().revision, 7);
    assert_eq!(engine.group_master("front"), Some(0.75));
    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        153
    );
    assert!(!engine.set_group_master("front", 0.75).unwrap());
    let mut replacement = (*engine.snapshot()).clone();
    Arc::make_mut(&mut replacement.groups)[0].name = "Renamed".into();
    replacement.revision += 1;
    engine.replace_snapshot(replacement).unwrap();
    assert_eq!(engine.snapshot().groups[0].name, "Renamed");
    assert_eq!(engine.group_master("front"), Some(0.75));
    assert!(engine.set_group_master("unassigned", 0.5).is_err());
    assert!(engine.set_group_master("missing", 0.5).is_err());
    assert!(engine.set_group_master("front", f32::NAN).is_err());
}

#[test]
fn group_master_transition_advances_on_render_without_scheduler_updates() {
    let started = Utc::now();
    let clock = Arc::new(ManualClock::new(started));
    let shared: SharedClock = clock.clone();
    let programmers = ProgrammerRegistry::with_clock(shared);
    let session = SessionId::new();
    programmers.start(session);
    let (fixture, logical) = fixture();
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.8),
    );
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![fixture].into(),
            playback_pages: vec![playback_page(1, [(1, group_playback(1, "front", 0.25))])].into(),
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "front".into(),
                fixtures: vec![logical],
                ..Default::default()
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();

    assert!(
        engine
            .set_group_master_transition("front", 0.75, 1_000)
            .unwrap()
    );
    assert_eq!(engine.group_master("front"), Some(0.25));
    assert_eq!(engine.group_master_for_persistence("front"), Some(0.75));
    clock.advance_millis(500);
    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        102
    );
    assert_eq!(engine.group_master_for_persistence("front"), Some(0.75));
    clock.advance_millis(500);
    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        153
    );
}

#[test]
fn group_master_flash_is_temporary_and_does_not_move_the_fader() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let (fixture, logical) = fixture();
    programmers.set(
        session,
        logical,
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.8),
    );
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![fixture].into(),
            playback_pages: vec![playback_page(1, [(1, group_playback(1, "front", 0.25))])].into(),
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "front".into(),
                name: "Front".into(),
                fixtures: vec![logical],
                ..Default::default()
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();

    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        51
    );
    engine.set_group_master_flash("front".into(), 1.0);
    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        204
    );
    engine.set_group_master_flash("front".into(), 0.0);
    assert_eq!(
        engine.render(RenderOptions::default()).unwrap().universes[&1][0],
        51
    );
}
#[test]
fn logical_head_master_does_not_limit_sibling_heads() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    let physical = FixtureId::new();
    let first = FixtureId::new();
    let second = FixtureId::new();
    // Two cells, each its own head, each one dimmer channel.
    let mut profile = FixtureProfile::blank();
    profile.manufacturer = "Test".into();
    profile.name = "Two cell".into();
    profile.short_name = "Two cell".into();
    profile.revision = 1;
    let (mode_id, head_ids) = {
        let mode = &mut profile.modes[0];
        mode.name = "2ch".into();
        mode.splits[0].footprint = 2;
        mode.heads = ["One", "Two"]
            .into_iter()
            .map(|name| light_fixture::FixtureHead {
                id: uuid::Uuid::new_v4(),
                name: name.into(),
                master_shared: false,
            })
            .collect();
        let head_ids = mode.heads.iter().map(|head| head.id).collect::<Vec<_>>();
        mode.channels = head_ids
            .iter()
            .map(|head_id| FixtureChannel {
                id: uuid::Uuid::new_v4(),
                head_id: *head_id,
                split: 1,
                fixture_attribute: AttributeKey::intensity(),
                attribute: AttributeKey::intensity(),
                canonical_transform: light_fixture::CanonicalTransform::Identity,
                resolution: ChannelResolution::U8,
                secondary_slots: vec![],
                default_raw: 0,
                highlight_raw: u8::MAX.into(),
                physical_min: Some(0.0),
                physical_max: Some(1.0),
                unit: None,
                invert: false,
                snap: false,
                reacts_to_virtual_intensity: false,
                virtual_intensity_inverted: false,
                behavior: ChannelBehavior::Controlled,
                functions: vec![ChannelFunction::continuous(
                    "intensity",
                    AttributeKey::intensity(),
                    u8::MAX.into(),
                )],
            })
            .collect();
        (mode.id, head_ids)
    };
    let fixture = PatchedFixture {
        stage_position_set: false,
        model_scale: None,
        scenery_options: Default::default(),
        scenery_size_metres: None,
        fixture_id: physical,
        fixture_number: None,
        virtual_fixture_number: None,
        name: "Two cell".into(),
        layer_id: "default".into(),
        note: None,
        position_master: None,
        definition: profile.resolved_definition(mode_id).unwrap(),
        universe: Some(1),
        address: Some(1),
        split_patches: Vec::new(),
        direct_control: None,
        internal_bindings: Default::default(),
        location: Default::default(),
        rotation: Default::default(),
        logical_heads: vec![
            PatchedHead {
                profile_head_id: Some(head_ids[0]),
                head_index: 0,
                fixture_id: first,
            },
            PatchedHead {
                profile_head_id: Some(head_ids[1]),
                head_index: 1,
                fixture_id: second,
            },
        ],
        multipatch: vec![],
        group_masters_enabled: true,
        grand_master_enabled: true,
        invert_pan: false,
        invert_tilt: false,
        position_calibration: None,
        color_calibration: None,
        bracket_angle: 0.0,
        shaper_angle: None,
        installed_appearance: Default::default(),
        move_in_black_enabled: true,
        move_in_black_delay_millis: 0,
        highlight_overrides: BTreeMap::new(),
        freeze: Default::default(),
    };
    for fixture_id in [first, second] {
        programmers.set(
            session,
            fixture_id,
            AttributeKey::intensity(),
            AttributeValue::Normalized(0.8),
        );
    }
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![fixture].into(),
            playback_pages: vec![playback_page(1, [(1, group_playback(1, "first", 0.5))])].into(),
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "first".into(),
                name: "First".into(),
                fixtures: vec![first],
                ..Default::default()
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();
    let rendered = engine.render(RenderOptions::default()).unwrap();
    let frame = &rendered.universes[&1];
    assert_eq!(frame[0], 102);
    assert_eq!(frame[1], 204);
}

/// An unprogrammed lamp holds its profile defaults, and the masters act on its level parameters
/// all the same (2026-10-05): a conventional dimmer and the virtual dimmer of an RGB head whose
/// emitters Follow it.
#[test]
fn masters_scale_the_default_level_of_an_unprogrammed_dimmer_and_virtual_dimmer_head() {
    fn redefine(fixture: &mut PatchedFixture, edit: impl FnOnce(&mut FixtureProfile)) {
        let mut profile = fixture
            .definition
            .profile_snapshot
            .as_deref()
            .unwrap()
            .clone();
        let mode = fixture.definition.mode_id.unwrap();
        edit(&mut profile);
        fixture.definition = profile.resolved_definition(mode).unwrap();
    }
    let (mut dimmer, dimmer_id) = schema_v2_fixture(&[("intensity", false, false)]);
    redefine(&mut dimmer, |profile| {
        profile.modes[0].channels[0].default_raw = 204;
    });
    let (mut rgb, rgb_id) = schema_v2_fixture(&[
        ("color.red", false, true),
        ("color.green", false, true),
        ("color.blue", false, true),
    ]);
    redefine(&mut rgb, |profile| {
        for channel in &mut profile.modes[0].channels {
            channel.default_raw = 255;
        }
    });
    rgb.fixture_number = Some(2);
    rgb.address = Some(10);
    assert!(
        rgb.definition.heads[0]
            .parameters
            .iter()
            .any(|parameter| parameter.virtual_dimmer && parameter.attribute.is_intensity()),
        "the RGB head carries the abstract virtual-dimmer Intensity"
    );
    let engine = Engine::new(ProgrammerRegistry::default());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![dimmer, rgb].into(),
            playback_pages: vec![playback_page(
                1,
                [(3, test_group_playback_with_master(3, "front", 0.5))],
            )]
            .into(),
            groups: vec![GroupDefinition {
                replacement_projections: Default::default(),
                id: "front".into(),
                name: "Front".into(),
                fixtures: vec![dimmer_id, rgb_id],
                ..Default::default()
            }]
            .into(),
            revision: 1,
            ..Default::default()
        })
        .unwrap();
    let near = |actual: u8, expected: u8, what: &str| {
        assert!(
            (i16::from(actual) - i16::from(expected)).abs() <= 1,
            "{what}: DMX {actual}, expected {expected}"
        );
    };
    for (options, dimmer_dmx, rgb_dmx, what) in [
        (RenderOptions::default(), 102, 128, "Group Master 0.5"),
        (
            RenderOptions {
                grand_master: 0.5,
                ..Default::default()
            },
            51,
            64,
            "Group Master 0.5 x Grand Master 0.5",
        ),
        (
            RenderOptions {
                blackout: true,
                ..Default::default()
            },
            0,
            0,
            "Blackout",
        ),
    ] {
        let frame = engine.render(options).unwrap();
        let universe = &frame.universes[&1];
        near(universe[0], dimmer_dmx, what);
        for emitter in 9..12 {
            near(universe[emitter], rgb_dmx, what);
        }
        for owner in [dimmer_id, rgb_id] {
            let values = &frame.resolved_values;
            assert!(
                values
                    .value(owner, &AttributeKey::intensity())
                    .is_some_and(|value| value.normalized().is_some()),
                "{what}: the mastered default is the level parameter"
            );
            assert!(
                values
                    .contribution_origin(owner, &AttributeKey::intensity())
                    .is_none(),
                "{what}: a mastered default has no source"
            );
            assert!(
                values
                    .changed_at(owner, &AttributeKey::intensity())
                    .is_none(),
                "{what}: a mastered default was never changed by anyone"
            );
        }
    }
}

/// With every master at full an unprogrammed level stays absent: nothing is written.
#[test]
fn full_masters_leave_an_unprogrammed_level_absent() {
    let (mut dimmer, dimmer_id) = schema_v2_fixture(&[("intensity", false, false)]);
    let mut profile = dimmer
        .definition
        .profile_snapshot
        .as_deref()
        .unwrap()
        .clone();
    profile.modes[0].channels[0].default_raw = 204;
    dimmer.definition = profile.resolved_definition(profile.modes[0].id).unwrap();
    let engine = Engine::new(ProgrammerRegistry::default());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![dimmer].into(),
            revision: 1,
            ..Default::default()
        })
        .unwrap();
    let frame = engine.render(RenderOptions::default()).unwrap();
    assert_eq!(frame.universes[&1][0], 204);
    assert!(
        frame
            .resolved_values
            .value(dimmer_id, &AttributeKey::intensity())
            .is_none()
    );
}

/// A head with an Intensity channel whose default is not full, and a colour channel following its
/// virtual intensity. Unprogrammed, the virtual intensity is the Intensity default whether the
/// masters are full (nothing written) or a hair below (the mastered default is written): no jump.
#[test]
fn unprogrammed_virtual_intensity_is_continuous_between_full_and_almost_full_masters() {
    let (mut fixture, _) =
        schema_v2_fixture(&[("intensity", false, false), ("color.red", false, true)]);
    let mut profile = fixture
        .definition
        .profile_snapshot
        .as_deref()
        .unwrap()
        .clone();
    profile.modes[0].channels[0].default_raw = 128;
    profile.modes[0].channels[1].default_raw = 255;
    fixture.definition = profile.resolved_definition(profile.modes[0].id).unwrap();
    let engine = Engine::new(ProgrammerRegistry::default());
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![fixture].into(),
            revision: 1,
            ..Default::default()
        })
        .unwrap();
    let full = engine.render(RenderOptions::default()).unwrap();
    let almost = engine
        .render(RenderOptions {
            grand_master: 0.999,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(full.universes[&1][0], 128);
    assert!((i16::from(almost.universes[&1][0]) - 128).abs() <= 1);
    // Red follows the Intensity default (128/255), not a full virtual intensity.
    assert!(
        (i16::from(full.universes[&1][1]) - 128).abs() <= 1,
        "Red at full masters: {}",
        full.universes[&1][1]
    );
    assert!(
        (i16::from(full.universes[&1][1]) - i16::from(almost.universes[&1][1])).abs() <= 1,
        "Red jumps from {} to {}",
        full.universes[&1][1],
        almost.universes[&1][1]
    );
}
