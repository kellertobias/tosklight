use super::*;
use chrono::{Duration as ChronoDuration, TimeZone, Utc};
use light_core::{
    ApplicationClock, AttributeKey, AttributeValue, FixtureId, ManualClock, MergeMode,
    ProgrammerId, SessionId, SharedClock, TimedValue, Xyz,
};
use light_fixture::{
    ByteOrder, ChannelBehavior, ChannelComponent, ChannelFunction, ChannelResolution, ColorSystem,
    FixtureChannel, FixtureDefinition, FixtureFreezeState, FixtureHead, FixtureProfile,
    FixtureSplit, FreezeFamily, FrozenFixtureTarget, GeometryGraph, GeometryTemplate,
    MultiPatchInstance, Parameter, PatchedFixture, PatchedHead, SignalLossPolicy, SplitPatch,
};
use light_playback::{
    Cue, CueChange, CueList, CueListMode, IntensityPriorityMode, PlaybackButtonAction,
    PlaybackDefinition, PlaybackFaderMode, PlaybackTarget, RestartMode, WrapMode,
};
use light_programmer::{
    DerivedGroup, DynamicProgrammerValueMutation, FrozenGroup, GroupDefinition, GroupFixtureSource,
    GroupReference, ProgrammerRegistry, SelectionRule,
};
use std::{
    collections::{BTreeMap, HashMap},
    sync::Arc,
};

fn playback_address(page: u8, position: u16) -> light_playback::PlaybackAddress {
    light_playback::PlaybackAddress::new(page, position).unwrap()
}

pub(crate) fn test_control_source() -> light_playback::PlaybackControlSource {
    light_playback::PlaybackControlSource {
        surface_id: "main".into(),
        control_id: 1,
    }
}

fn execute_address(
    engine: &Engine,
    address: light_playback::PlaybackAddress,
    action: PlaybackAction,
) {
    engine
        .execute_playback(EnginePlaybackCommand::Playback {
            address,
            action,
            activation_origin: None,
            control_source: test_control_source(),
        })
        .unwrap();
}

fn playback_page(
    page: u8,
    assignments: impl IntoIterator<Item = (u16, PlaybackDefinition)>,
) -> light_playback::PlaybackPage {
    light_playback::PlaybackPage {
        number: page,
        name: format!("Page {page}"),
        assignments: assignments.into_iter().collect(),
    }
}

fn execute_cue_list(engine: &Engine, id: light_core::CueListId, action: CueListPlaybackAction) {
    engine
        .execute_playback(EnginePlaybackCommand::CueList { id, action })
        .unwrap();
}

/// Rename what a single-channel test fixture controls.
///
/// The profile snapshot is the authority, so the channel is renamed there and the definition is
/// derived again. Editing the derived projection alone would change nothing the engine reads.
fn retarget_only_channel(fixture: &mut PatchedFixture, attribute: &str) {
    let mut profile = fixture
        .definition
        .profile_snapshot
        .as_deref()
        .expect("a test fixture carries its profile")
        .clone();
    let mode_id = {
        let mode = &mut profile.modes[0];
        let key = AttributeKey(attribute.into());
        mode.channels[0].fixture_attribute = key.clone();
        mode.channels[0].attribute = key.clone();
        mode.channels[0].functions =
            vec![ChannelFunction::continuous(attribute, key, u8::MAX.into())];
        mode.id
    };
    fixture.definition = profile.resolved_definition(mode_id).unwrap();
}

/// One single-channel dimmer whose head is its own logical fixture, which is what most of these
/// tests address values to.
fn fixture() -> (PatchedFixture, FixtureId) {
    let logical = FixtureId::new();
    let mut profile = FixtureProfile::blank();
    profile.manufacturer = "Test".into();
    profile.name = "Cell".into();
    profile.short_name = "Cell".into();
    profile.revision = 1;
    let (mode_id, head_id) = {
        let mode = &mut profile.modes[0];
        mode.name = "1ch".into();
        mode.splits[0].footprint = 1;
        mode.heads[0].name = "Cell".into();
        mode.heads[0].master_shared = false;
        let head_id = mode.heads[0].id;
        mode.channels = vec![FixtureChannel {
            id: uuid::Uuid::new_v4(),
            head_id,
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
        }];
        (mode.id, head_id)
    };
    let definition = profile.resolved_definition(mode_id).unwrap();
    (
        PatchedFixture {
            stage_position_set: false,
            model_scale: None,
            scenery_options: Default::default(),
            scenery_size_metres: None,
            fixture_id: FixtureId::new(),
            fixture_number: None,
            virtual_fixture_number: None,
            name: "Cell".into(),
            layer_id: "default".into(),
            note: None,
            position_master: None,
            definition,
            universe: Some(1),
            address: Some(1),
            split_patches: Vec::new(),
            direct_control: None,
            internal_bindings: Default::default(),
            location: Default::default(),
            rotation: Default::default(),
            logical_heads: vec![PatchedHead {
                profile_head_id: Some(head_id),
                head_index: 0,
                fixture_id: logical,
            }],
            multipatch: Vec::new(),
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
        },
        logical,
    )
}

#[test]
fn same_length_dynamic_programmer_edit_invalidates_flattened_projection() {
    let registry = ProgrammerRegistry::default();
    let session = SessionId::new();
    let fixture = FixtureId::new();
    registry.start(session);
    let engine = Engine::new(registry.clone());
    let mutation = |value| DynamicProgrammerValueMutation::Set {
        fixture_id: fixture,
        attribute: AttributeKey::intensity(),
        value: light_dynamics::DynamicSemanticValue::FixAt {
            value,
            timing: light_dynamics::DynamicValueTiming::default(),
        },
    };

    assert!(registry.apply_dynamic_values(session, &[mutation(0.25)], None));
    let first = engine.dynamic_programmer_values();
    assert!(registry.apply_dynamic_values(session, &[mutation(0.75)], None));
    let second = engine.dynamic_programmer_values();

    assert!(!Arc::ptr_eq(&first, &second));
    assert!(matches!(
        &second[0].2.value,
        light_dynamics::DynamicSemanticValue::FixAt { value, .. }
            if (*value - 0.75).abs() < f32::EPSILON
    ));
}

#[test]
fn shared_programmer_sessions_contribute_dynamic_values_once() {
    let registry = ProgrammerRegistry::default();
    let first_session = SessionId::new();
    let second_session = SessionId::new();
    let fixture = FixtureId::new();
    registry.start(first_session);
    registry.start(second_session);
    let engine = Engine::new(registry.clone());

    assert!(registry.apply_dynamic_values(
        first_session,
        &[DynamicProgrammerValueMutation::Set {
            fixture_id: fixture,
            attribute: AttributeKey::intensity(),
            value: light_dynamics::DynamicSemanticValue::DynamicOff {
                instance_link: uuid::Uuid::new_v4(),
                timing: light_dynamics::DynamicValueTiming::default(),
            },
        }],
        None,
    ));

    let values = engine.dynamic_programmer_values();
    assert_eq!(values.len(), 1);
    assert_eq!(values[0].2.fixture_id, fixture);
}

fn schema_v2_fixture(channels: &[(&str, bool, bool)]) -> (PatchedFixture, FixtureId) {
    let mut profile = FixtureProfile::blank();
    profile.manufacturer = "Test".into();
    profile.name = "Semantic fixture".into();
    profile.short_name = "Semantic".into();
    profile.revision = 1;
    let mode = &mut profile.modes[0];
    let head_id = mode.heads[0].id;
    mode.splits[0].footprint = channels.len() as u16;
    mode.channels = channels
        .iter()
        .map(|(attribute, snap, virtual_intensity)| FixtureChannel {
            id: uuid::Uuid::new_v4(),
            head_id,
            split: 1,
            fixture_attribute: AttributeKey((*attribute).into()),
            attribute: AttributeKey((*attribute).into()),
            canonical_transform: light_fixture::CanonicalTransform::Identity,
            resolution: ChannelResolution::U8,
            secondary_slots: vec![],
            default_raw: 0,
            highlight_raw: u8::MAX.into(),
            physical_min: Some(0.0),
            physical_max: Some(1.0),
            unit: None,
            invert: false,
            snap: *snap,
            reacts_to_virtual_intensity: *virtual_intensity,
            virtual_intensity_inverted: false,
            behavior: ChannelBehavior::Controlled,
            functions: vec![ChannelFunction::continuous(
                *attribute,
                AttributeKey((*attribute).into()),
                u8::MAX.into(),
            )],
        })
        .collect();
    let mode_id = mode.id;
    let definition = profile.resolved_definition(mode_id).unwrap();
    let fixture_id = FixtureId::new();
    (
        PatchedFixture {
            stage_position_set: false,
            model_scale: None,
            scenery_options: Default::default(),
            scenery_size_metres: None,
            fixture_id,
            fixture_number: Some(1),
            virtual_fixture_number: None,
            name: "Semantic fixture".into(),
            definition,
            universe: Some(1),
            address: Some(1),
            split_patches: vec![],
            layer_id: "default".into(),
            note: None,
            position_master: None,
            direct_control: None,
            internal_bindings: Default::default(),
            location: Default::default(),
            rotation: Default::default(),
            logical_heads: vec![],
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
        },
        fixture_id,
    )
}

fn test_cue_list(name: &str, changes: Vec<CueChange>) -> CueList {
    let mut cue = Cue::new(1_u16.into());
    cue.changes = changes;
    CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: light_core::CueListId::new(),
        name: name.into(),
        priority: 10,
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
        cues: vec![cue],
    }
}

fn test_playback(number: u16, cue_list_id: light_core::CueListId) -> PlaybackDefinition {
    test_playback_for_target(number, PlaybackTarget::CueList { cue_list_id })
}

fn test_group_playback(number: u16, group_id: &str) -> PlaybackDefinition {
    test_playback_for_target(
        number,
        PlaybackTarget::Group {
            group_id: group_id.into(),
            initial_master: None,
        },
    )
}

fn test_group_playback_with_master(
    number: u16,
    group_id: &str,
    initial_master: f32,
) -> PlaybackDefinition {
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

fn test_playback_for_target(number: u16, target: PlaybackTarget) -> PlaybackDefinition {
    PlaybackDefinition {
        name: format!("Playback {number}"),
        buttons: PlaybackDefinition::default_buttons(&target),
        target,
        button_count: 3,
        fader: PlaybackFaderMode::Master,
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

fn moving_fixture(address: u16, enabled: bool, delay_millis: u64) -> (PatchedFixture, FixtureId) {
    let (mut fixture, logical) = fixture();
    fixture.address = Some(address);
    fixture.definition.footprint = 2;
    fixture.definition.heads[0].parameters.push(Parameter {
        attribute: AttributeKey("pan".into()),
        components: vec![ChannelComponent {
            offset: 1,
            byte_order: ByteOrder::MsbFirst,
        }],
        default: 0.0,
        virtual_dimmer: false,
        metadata: light_fixture::ParameterMetadata::default(),
        capabilities: vec![],
    });
    fixture.move_in_black_enabled = enabled;
    fixture.move_in_black_delay_millis = delay_millis;
    (fixture, logical)
}

fn mib_snapshot(fixtures: Vec<PatchedFixture>, fixture_ids: &[FixtureId]) -> EngineSnapshot {
    let mut first = Cue::new(1_u16.into());
    let mut dark = Cue::new(2_u16.into());
    dark.fade_millis = 2_000;
    let mut lit = Cue::new(3_u16.into());
    for fixture_id in fixture_ids {
        first.changes.push(CueChange::set(
            *fixture_id,
            AttributeKey::intensity(),
            AttributeValue::Normalized(1.0),
        ));
        first.changes.push(CueChange::set(
            *fixture_id,
            AttributeKey("pan".into()),
            AttributeValue::Normalized(0.2),
        ));
        dark.changes.push(CueChange::set(
            *fixture_id,
            AttributeKey::intensity(),
            AttributeValue::Normalized(0.0),
        ));
        lit.changes.push(CueChange::set(
            *fixture_id,
            AttributeKey::intensity(),
            AttributeValue::Normalized(1.0),
        ));
        let mut position = CueChange::set(
            *fixture_id,
            AttributeKey("pan".into()),
            AttributeValue::Normalized(0.8),
        );
        position.fade_millis = Some(3_000);
        lit.changes.push(position);
    }
    let cue_list = CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: light_core::CueListId::new(),
        name: "MIB".into(),
        priority: 10,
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
        cues: vec![first, dark, lit],
    };
    let playback = PlaybackDefinition {
        name: "MIB".into(),
        target: PlaybackTarget::CueList {
            cue_list_id: cue_list.id,
        },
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
        flash_release: light_playback::FlashReleaseMode::ReleaseAll,
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    };
    EngineSnapshot {
        required_programming_contract: 0,
        fixture_defaults: Default::default(),
        native_color_sources: Default::default(),
        fixtures: fixtures.into(),
        cue_lists: vec![cue_list].into(),
        dynamics: vec![].into(),
        dynamic_stage_positions: Default::default(),
        playback_pages: vec![playback_page(1, [(1, playback)])].into(),
        playback_solo_regions: vec![].into(),
        playback_preload_scope: Default::default(),
        routes: vec![].into(),
        control_mappings: vec![].into(),
        groups: vec![].into(),
        revision: 1,
    }
}

fn normalized(values: &crate::ResolvedValues, fixture_id: FixtureId, attribute: &str) -> f32 {
    values[&(fixture_id, AttributeKey(attribute.into()))]
        .normalized()
        .unwrap()
}

mod profile_head_colors;
mod profile_visualization;

mod patch_and_heads;
mod replacement_projection;

mod fixture_defaults;
mod masters;

mod group_colors;

mod programmer_groups;
mod programmer_htp_priority;

mod snapshot_groups;

mod spread_recall;

mod move_in_black;
mod refresh_resolved;

mod programmer_fades;
mod programmer_memo;

mod schema_v2;

mod highlight_masters;

mod highlight_looks;

mod activation_group_masters;
mod lifecycle;
mod lifecycle_dependencies;

mod color_intent;
mod contribution_batches;

mod declared_family_starts;
mod family_evidence;
mod frame_addresses;
mod frame_reuse;
mod position_adoption;
mod prepared_frames;
mod prepared_geometry;
mod prepared_static_family;

mod playback_batch_dynamic;
mod playback_batch_jump;
mod playback_boundary;

mod frame_token;
mod mount_projection;
mod tracked_positions;
