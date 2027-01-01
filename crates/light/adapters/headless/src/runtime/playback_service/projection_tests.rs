use super::*;
use light_playback::{
    ActiveDynamicPlayback, Cue, CueList, CueListMode, DynamicPlaybackAssignment,
    DynamicPlaybackFaderMode, DynamicPlaybackResumePolicy, FlashReleaseMode, IntensityPriorityMode,
    PlaybackButtonAction, PlaybackDefinition, PlaybackEngine, PlaybackFaderMode, RestartMode,
    WrapMode,
};

fn cue(value: &str) -> light_playback::CueNumber {
    value.parse().expect("test Cue number is canonical")
}

#[test]
fn automatic_follow_and_wait_publish_exact_direct_feedback_without_assignment_aliases() {
    let cue_list = cue_list();
    let id = cue_list.id;
    let previous = light_playback::PlaybackCueReference {
        id: cue_list.cues[0].id,
        number: cue_list.cues[0].number.clone(),
    };
    let current = light_playback::PlaybackCueReference {
        id: cue_list.cues[1].id,
        number: cue_list.cues[1].number.clone(),
    };
    let mut engine = PlaybackEngine::default();
    engine.register(cue_list).unwrap();
    engine
        .register_definition(address(1), definition(1, id))
        .unwrap();
    engine.go(id).unwrap();
    engine.go(id).unwrap();
    for cause in [
        light_playback::AutomaticPlaybackTransitionCause::Follow,
        light_playback::AutomaticPlaybackTransitionCause::Wait,
    ] {
        let transition = light_playback::AutomaticPlaybackTransition {
            playback_address: None,
            cue_list_id: id,
            previous: previous.clone(),
            current: current.clone(),
            cause,
            transition_ordinal: 2,
            advanced_steps: 1,
        };
        let status = engine.runtime_status_for_cue_list(id).unwrap();
        let exact = automatic_source_projection(test_scope(), &transition, Some(&status)).unwrap();
        assert_eq!(
            exact.projection.identity,
            PlaybackRuntimeIdentity::DirectCueList(id)
        );
        assert_eq!(
            exact.projection.cue_list_runtime().unwrap().owner,
            Some(PlaybackRuntimeIdentity::DirectCueList(id))
        );
        assert_eq!(
            exact.projection.current_cue().unwrap().number,
            current.number
        );
        engine.on(address(1)).unwrap();
        let reassigned = engine.runtime_status_for_cue_list(id).unwrap();
        let retired =
            automatic_source_projection(test_scope(), &transition, Some(&reassigned)).unwrap();
        assert!(retired.projection.cue_list_runtime().is_none());
        engine.release(id);
        engine.go(id).unwrap();
        engine.go(id).unwrap();
    }
}

#[test]
fn every_assignment_projects_one_shared_cuelist_runtime() {
    let cue_list = cue_list();
    let cue_list_id = cue_list.id;
    let first = definition(1, cue_list_id);
    let second = definition(2, cue_list_id);
    let mut engine = PlaybackEngine::default();
    engine.register(cue_list).unwrap();
    engine
        .register_definition(address(1), first.clone())
        .unwrap();
    engine
        .register_definition(address(2), second.clone())
        .unwrap();
    engine.goto_playback(address(1), cue("2")).unwrap();
    engine.goto_playback(address(2), cue("3")).unwrap();
    let scope = test_scope();
    let first = engine.runtime_status_for_playback(address(1)).unwrap();
    let second = engine.runtime_status_for_playback(address(2)).unwrap();
    let direct = engine.runtime_status_for_cue_list(cue_list_id).unwrap();
    for (requested, number, status) in [
        (
            PlaybackRuntimeIdentity::Playback(address(1)),
            Some(address(1)),
            &first,
        ),
        (
            PlaybackRuntimeIdentity::Playback(address(2)),
            Some(address(2)),
            &second,
        ),
        (PlaybackRuntimeIdentity::CueList(cue_list_id), None, &direct),
    ] {
        let projection =
            cue_list_projection(scope, requested.clone(), number, cue_list_id, Some(status));
        assert_eq!(projection.identity, requested);
        assert_eq!(
            projection.current_cue().map(|item| item.number.clone()),
            Some(cue("3"))
        );
    }
}

#[test]
fn dynamic_projection_reports_hidden_controller_identity_speed_and_coverage() {
    let fixture = light_core::FixtureId::new();
    let definition = dynamic_definition(fixture);
    let playback_controller = light_playback::dynamic_playback_controller_id(definition.id);
    let mut runtime = light_dynamics::DynamicRuntime::default();
    runtime.install_definitions([definition.clone()]).unwrap();
    let instance_id = runtime
        .start(light_dynamics::DynamicStartRequest {
            definition_id: definition.id,
            controller: light_dynamics::DynamicController {
                id: playback_controller,
                source: light_dynamics::DynamicControllerSource::playback(1, 7).unwrap(),
                priority: 0,
                activated_at_millis: 10,
                size: 0.75,
                speed_multiplier: 2.0,
                phase_offset_degrees: 0.0,
                paused: false,
            },
            target_scope: light_dynamics::DynamicTargetScope {
                ordered_targets: vec![fixture],
            },
            stage_positions: std::collections::HashMap::new(),
            inherited_spatial_mapping: None,
            now_millis: 10,
            activation_delay_millis: 0,
            activation_duration_millis: 0,
            activation_policy_override: None,
            reuse_matching_targetless: false,
        })
        .unwrap();
    let winning_controller = uuid::Uuid::new_v4();
    runtime
        .start(light_dynamics::DynamicStartRequest {
            definition_id: definition.id,
            controller: light_dynamics::DynamicController {
                id: winning_controller,
                source: light_dynamics::DynamicControllerSource::Programmer {
                    programmer_id: uuid::Uuid::new_v4(),
                    instance_link: None,
                },
                priority: 1,
                activated_at_millis: 11,
                size: 1.0,
                speed_multiplier: 1.0,
                phase_offset_degrees: 0.0,
                paused: false,
            },
            target_scope: light_dynamics::DynamicTargetScope {
                ordered_targets: vec![fixture],
            },
            stage_positions: std::collections::HashMap::new(),
            inherited_spatial_mapping: None,
            now_millis: 11,
            activation_delay_millis: 0,
            activation_duration_millis: 0,
            activation_policy_override: None,
            reuse_matching_targetless: false,
        })
        .unwrap();
    let assignment = DynamicPlaybackAssignment {
        dynamic: light_dynamics::DynamicReference {
            dynamic_id: Some(definition.id),
            last_known_pool_number: definition.pool_number,
            embedded_fallback: light_dynamics::DynamicDefinitionSnapshot {
                definition: Arc::new(definition.clone()),
            },
        },
        revision: 1,
        target_scope: None,
        fader_mode: DynamicPlaybackFaderMode::SizeAndMaster,
        priority: 0,
        activation_override: None,
        resume_policy: DynamicPlaybackResumePolicy::FollowDynamic,
        local_speed_multiplier: light_dynamics::Rational {
            numerator: 2,
            denominator: 1,
        },
        learned_duration_millis: None,
        crossfade_non_intensity: false,
        auto_off_at_zero: false,
        auto_off_flash_release: false,
        auto_off_full_control: true,
    };
    let active = ActiveDynamicPlayback {
        activation: None,
        start_state: Default::default(),
        dynamic_id: Some(definition.id),
        playback_address: address(7),
        enabled: true,
        paused: false,
        flash: false,
        flash_restore_off: false,
        activated_at: chrono::Utc::now(),
        fader_value: 1.0,
        fader_pickup_required: false,
        fader_pickup_target: None,
        size: 0.75,
        master: 0.8,
        master_transition: None,
        local_speed_multiplier: assignment.local_speed_multiplier,
        learned_duration_millis: None,
        last_learn_tap_millis: None,
        learn_intervals_millis: Vec::new(),
    };
    let snapshot = EngineSnapshot {
        dynamics: vec![definition].into(),
        fixtures: vec![projection_fixture(fixture, true, &["intensity"])].into(),
        ..EngineSnapshot::default()
    };

    let projection = dynamic_runtime_projection_from_snapshot(
        &snapshot,
        &assignment,
        active,
        &runtime.snapshot(),
        10,
    );

    assert_eq!(projection.state, DynamicPlaybackRuntimeState::Hidden);
    assert_eq!(projection.instance_id, Some(instance_id));
    assert_eq!(projection.controller_id, playback_controller);
    assert_eq!(projection.winning_controller_id, Some(winning_controller));
    assert_eq!(
        projection.controller_status,
        DynamicPlaybackControllerStatus::Losing
    );
    assert_eq!(projection.target_count, 1);
    assert_eq!(projection.compatible_target_count, 1);
    assert_eq!(projection.missing_target_count, 0);
    assert_eq!(projection.unpatched_target_count, 0);
    assert_eq!(projection.lane_count, 1);
    assert_eq!(projection.supported_address_count, 1);
    assert_eq!(projection.skipped_address_count, 0);
    assert!((projection.effective_speed_multiplier - 3.0).abs() < f32::EPSILON);
    assert_eq!(projection.effective_duration_millis, Some(400));
    assert_eq!(projection.warning, None);
}

#[test]
fn dynamic_coverage_reports_supported_skipped_missing_and_unpatched_addresses() {
    let supported = light_core::FixtureId::new();
    let unsupported = light_core::FixtureId::new();
    let missing = light_core::FixtureId::new();
    let mut definition = dynamic_definition(supported);
    definition.lanes.push(light_dynamics::DynamicLane {
        id: uuid::Uuid::new_v4(),
        body: light_dynamics::DynamicLaneBody::LegacyScalar(light_dynamics::LegacyScalarLaneBody {
            attribute: light_core::AttributeKey("pan".into()),
            ..definition.lanes[0].legacy().unwrap().clone()
        }),
        ..definition.lanes[0].clone()
    });
    let snapshot = EngineSnapshot {
        fixtures: vec![
            projection_fixture(supported, true, &["intensity", "pan"]),
            projection_fixture(unsupported, false, &["intensity"]),
        ]
        .into(),
        ..EngineSnapshot::default()
    };

    let coverage =
        dynamic_target_lane_coverage(&snapshot, &definition, &[supported, unsupported, missing]);

    assert_eq!(
        coverage,
        DynamicTargetLaneCoverage {
            compatible_target_count: 2,
            missing_target_count: 1,
            unpatched_target_count: 1,
            supported_address_count: 3,
            skipped_address_count: 3,
            total_address_count: 6,
        }
    );
}

#[test]
fn dynamic_coverage_resolves_persisted_logical_head_targets() {
    let fixture_id = light_core::FixtureId::new();
    let head_id = light_core::FixtureId::new();
    let mut fixture = projection_fixture(fixture_id, true, &["intensity"]);
    fixture.definition.heads[0].index = 7;
    fixture.logical_heads.push(light_fixture::PatchedHead {
        profile_head_id: None,
        head_index: 7,
        fixture_id: head_id,
    });
    let definition = dynamic_definition(head_id);
    let snapshot = EngineSnapshot {
        fixtures: vec![fixture].into(),
        ..EngineSnapshot::default()
    };

    let coverage = dynamic_target_lane_coverage(&snapshot, &definition, &[head_id]);

    assert_eq!(
        coverage,
        DynamicTargetLaneCoverage {
            compatible_target_count: 1,
            missing_target_count: 0,
            unpatched_target_count: 0,
            supported_address_count: 1,
            skipped_address_count: 0,
            total_address_count: 1,
        }
    );
}

fn test_scope() -> PlaybackShowScope {
    PlaybackShowScope {
        show_id: uuid::Uuid::from_u128(1),
        show_revision: 3,
    }
}

fn cue_list() -> CueList {
    CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: CueListId::new(),
        name: "Shared".into(),
        priority: 0,
        mode: CueListMode::Sequence,
        looped: false,
        chaser_step_millis: 1_000,
        speed_group: None,
        intensity_priority_mode: IntensityPriorityMode::Htp,
        wrap_mode: Some(WrapMode::Off),
        restart_mode: RestartMode::FirstCue,
        force_cue_timing: false,
        disable_cue_timing: false,
        auto_off_at_zero: false,
        auto_off_flash_release: false,
        chaser_xfade_millis: 0,
        chaser_xfade_percent: Some(0),
        speed_multiplier: 1.0,
        cues: vec![Cue::new(cue("1")), Cue::new(cue("2")), Cue::new(cue("3"))],
    }
}

fn definition(number: u16, cue_list_id: CueListId) -> PlaybackDefinition {
    PlaybackDefinition {
        name: format!("Playback {number}"),
        target: light_playback::PlaybackTarget::CueList { cue_list_id },
        buttons: [
            PlaybackButtonAction::GoMinus,
            PlaybackButtonAction::Go,
            PlaybackButtonAction::Flash,
        ],
        button_count: 3,
        fader: PlaybackFaderMode::Master,
        has_fader: true,
        footprint: light_playback::PlaybackFootprint::Normal,
        go_activates: true,
        auto_off: true,
        xfade_millis: 0,
        color: "#20c997".into(),
        flash_release: FlashReleaseMode::default(),
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    }
}

fn dynamic_definition(fixture: light_core::FixtureId) -> light_dynamics::DynamicDefinition {
    serde_json::from_value(serde_json::json!({
        "id": uuid::Uuid::new_v4(),
        "pool_number": 7,
        "revision": 1,
        "name": "Projection wave",
        "color": null,
        "icon": null,
        "target_binding": {"type": "frozen_targets", "targets": [fixture]},
        "lanes": [{
            "id": uuid::Uuid::new_v4(),
            "attribute": "intensity",
            "mode": "keyframes",
            "keyframes": {
                "points": [
                    {"position": 0.0, "source": {"type": "value", "value": 0.25}, "interpolation": "linear"},
                    {"position": 0.5, "source": {"type": "value", "value": 0.75}, "interpolation": "linear"}
                ],
                "size": 1.0
            },
            "max_min": {
                "minimum": {"type": "value", "value": 0.25},
                "maximum": {"type": "value", "value": 0.75},
                "function": "sinus",
                "size": 1.0,
                "pwm": {
                    "attack": 0.0, "on": 0.5, "decay": 0.0, "off": 0.5,
                    "attack_interpolation": "linear", "decay_interpolation": "linear"
                }
            },
            "middle_amplitude": {
                "middle": {"type": "current"},
                "amplitude": 0.25,
                "function": "sinus",
                "size": 1.0,
                "pwm": {
                    "attack": 0.0, "on": 0.5, "decay": 0.0, "off": 0.5,
                    "attack_interpolation": "linear", "decay_interpolation": "linear"
                }
            },
            "speed_multiplier": {"numerator": 1, "denominator": 1},
            "width": 1.0,
            "random_group_id": null
        }],
        "random_groups": [],
        "phase": {
            "ordering": {"type": "selection"},
            "offset_degrees": 0.0,
            "span_degrees": 360.0,
            "block_size": 1,
            "repeats": 1,
            "wings": false,
            "anchors_degrees": []
        },
        "speed": {"type": "fixed", "duration_millis": 1200},
        "overall_speed_multiplier": {"numerator": 3, "denominator": 2},
        "default_activation": "start_now"
    }))
    .unwrap()
}

fn projection_fixture(
    fixture_id: light_core::FixtureId,
    patched: bool,
    attributes: &[&str],
) -> light_fixture::PatchedFixture {
    serde_json::from_value(serde_json::json!({
        "fixture_id": fixture_id,
        "definition": {
            "schema_version": 1,
            "id": uuid::Uuid::new_v4(),
            "revision": 1,
            "manufacturer": "Test",
            "name": "Projection fixture",
            "model": "Projection fixture",
            "mode": "Test",
            "footprint": attributes.len().max(1),
            "heads": [{
                "index": 0,
                "name": "Main",
                "parameters": attributes.iter().enumerate().map(|(index, attribute)| serde_json::json!({
                    "attribute": attribute,
                    "components": [{"offset": index, "byte_order": "msb_first"}],
                    "default": 0.0,
                    "virtual_dimmer": false
                })).collect::<Vec<_>>()
            }],
            "color_calibration": null,
            "hazardous": false,
            "safe_values": {}
        },
        "universe": patched.then_some(1),
        "address": patched.then_some(1)
    }))
    .unwrap()
}

fn address(position: u16) -> light_playback::PlaybackAddress {
    light_playback::PlaybackAddress::new(1, position).unwrap()
}
