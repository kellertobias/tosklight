use super::*;

#[test]
fn active_group_cue_survives_snapshot_swap_and_gains_new_members() {
    let programmers = ProgrammerRegistry::default();
    let (first, first_logical) = fixture();
    let (mut second, second_logical) = fixture();
    second.address = Some(2);
    let list_id = light_core::CueListId::new();
    let mut cue = light_playback::Cue::new(1_u16.into());
    cue.group_changes.push(light_playback::GroupCueChange {
        replacement_projections: Default::default(),
        preset_reference: None,
        group_id: "live".into(),
        attribute: AttributeKey::intensity(),
        value: Some(AttributeValue::Normalized(0.6)),
        fade_millis: None,
        delay_millis: None,
        automatic_restore: false,
    });
    let list = light_playback::CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: list_id,
        name: "Live group".into(),
        priority: 10,
        mode: light_playback::CueListMode::Sequence,
        looped: false,
        intensity_priority_mode: light_playback::IntensityPriorityMode::Htp,
        wrap_mode: Some(light_playback::WrapMode::Off),
        restart_mode: light_playback::RestartMode::FirstCue,
        force_cue_timing: false,
        disable_cue_timing: false,
        auto_off_at_zero: false,
        auto_off_flash_release: false,
        chaser_step_millis: 1_000,
        chaser_xfade_millis: 0,
        chaser_xfade_percent: Some(0),
        speed_group: None,
        speed_multiplier: 1.0,
        cues: vec![cue],
    };
    let engine = Engine::new(programmers);
    let snapshot = |members| EngineSnapshot {
        fixtures: vec![first.clone(), second.clone()].into(),
        cue_lists: vec![list.clone()].into(),
        playback_pages: vec![playback_page(
            1,
            [(1, test_group_playback_with_master(1, "live", 0.5))],
        )]
        .into(),
        groups: vec![GroupDefinition {
            replacement_projections: Default::default(),
            id: "live".into(),
            name: "Live".into(),
            fixtures: members,
            ..Default::default()
        }]
        .into(),
        ..Default::default()
    };
    engine
        .replace_snapshot(snapshot(vec![first_logical]))
        .unwrap();
    execute_cue_list(
        &engine,
        list_id,
        CueListPlaybackAction::GoAt(chrono::Utc::now() - chrono::Duration::milliseconds(1)),
    );
    let playback_values = engine
        .playback_contributions_at(chrono::Utc::now())
        .into_iter()
        .map(|contribution| contribution.value)
        .collect::<Vec<_>>();
    assert!(
        playback_values
            .iter()
            .any(|value| value.fixture_id == first_logical
                && value.attribute.is_intensity()
                && value.value.normalized().is_some_and(|level| level > 0.59))
    );
    let before = engine.render(RenderOptions::default()).unwrap();
    assert_eq!(before.universes[&1][0], 77);
    assert_eq!(before.universes[&1][1], 0);
    engine
        .replace_snapshot(snapshot(vec![first_logical, second_logical]))
        .unwrap();
    assert_eq!(engine.active_playbacks().len(), 1);
    let after = engine.render(RenderOptions::default()).unwrap();
    assert_eq!(after.universes[&1][0], 77);
    assert_eq!(after.universes[&1][1], 77);
    engine
        .replace_snapshot_releasing_playback(snapshot(vec![first_logical, second_logical]))
        .unwrap();
    assert!(engine.active_playbacks().is_empty());
}

#[test]
fn unpatched_group_member_keeps_programming_but_outputs_no_dmx() {
    let programmers = ProgrammerRegistry::default();
    let session = light_core::SessionId::new();
    programmers.start(session);
    programmers.set_group(
        session,
        "look".into(),
        AttributeKey::intensity(),
        AttributeValue::Normalized(0.5),
    );
    let (patched, patched_logical) = fixture();
    let (mut unpatched, unpatched_logical) = fixture();
    unpatched.universe = None;
    unpatched.address = None;
    let group = GroupDefinition {
        replacement_projections: Default::default(),
        id: "look".into(),
        name: "Look".into(),
        fixtures: vec![patched_logical, unpatched_logical],
        ..Default::default()
    };
    let snapshot = |unpatched_fixture: PatchedFixture| EngineSnapshot {
        required_programming_contract: 0,
        fixture_defaults: Default::default(),
        native_color_sources: Default::default(),
        fixtures: vec![patched.clone(), unpatched_fixture].into(),
        cue_lists: vec![].into(),
        dynamics: vec![].into(),
        dynamic_stage_positions: Default::default(),

        playback_pages: vec![].into(),
        routes: vec![].into(),
        control_mappings: vec![].into(),
        groups: vec![group.clone()].into(),
        revision: 1,
        playback_solo_regions: Default::default(),
        playback_preload_scope: Default::default(),
    };
    let engine = Engine::new(programmers);
    engine
        .replace_snapshot(snapshot(unpatched.clone()))
        .unwrap();
    let resolved = engine.resolved_values();
    assert_eq!(
        resolved
            .get(&(unpatched_logical, AttributeKey::intensity()))
            .and_then(AttributeValue::normalized),
        Some(0.5),
    );
    assert_eq!(group.fixtures, vec![patched_logical, unpatched_logical]);
    let rendered = engine.render(RenderOptions::default()).unwrap();
    assert_eq!(rendered.universes[&1][0], 128);
    assert_eq!(rendered.universes[&1][1], 0);

    unpatched.universe = Some(1);
    unpatched.address = Some(2);
    engine.replace_snapshot(snapshot(unpatched)).unwrap();
    let repatched = engine.render(RenderOptions::default()).unwrap();
    assert_eq!(repatched.universes[&1][0], 128);
    assert_eq!(repatched.universes[&1][1], 128);
}

#[test]
fn canonical_group_rules_and_spatial_mappings_are_validated() {
    let source = GroupDefinition {
        replacement_projections: Default::default(),
        id: "source".into(),
        name: "Source".into(),
        source: Some(GroupFixtureSource::Explicit {
            fixture_ids: Vec::new(),
        }),
        ..Default::default()
    };
    let mut derived = GroupDefinition {
        replacement_projections: Default::default(),
        id: "derived".into(),
        name: "Derived".into(),
        source: Some(GroupFixtureSource::References {
            references: vec![GroupReference {
                group_id: "source".into(),
                rule: SelectionRule::EveryNth { n: 0, offset: 0 },
            }],
        }),
        ..Default::default()
    };
    let snapshot = |derived: GroupDefinition| EngineSnapshot {
        groups: vec![source.clone(), derived].into(),
        ..Default::default()
    };

    assert!(
        snapshot(derived.clone())
            .validate()
            .unwrap_err()
            .to_string()
            .contains("at least 1")
    );

    derived.source = Some(GroupFixtureSource::References {
        references: vec![GroupReference {
            group_id: "source".into(),
            rule: SelectionRule::All,
        }],
    });
    derived.mapping = Some(light_dynamics::SpatialSelectionMapping {
        projection: light_dynamics::SpatialProjection {
            anchor: light_dynamics::Position3d::default(),
            view_direction: light_dynamics::Vector3::default(),
            rotation_degrees: 0.0,
            preset: None,
            kind: light_dynamics::ProjectionKind::Planar,
        },
        shape: light_dynamics::SpatialSelectionShape::Grid {
            angle_degrees: 0.0,
            direction: light_dynamics::RankDirection::Ascending,
        },
    });

    assert!(
        snapshot(derived)
            .validate()
            .unwrap_err()
            .to_string()
            .contains("view direction")
    );
}
