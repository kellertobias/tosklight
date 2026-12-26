//! Portable Dynamic definitions and transport-safe reference projections.

use super::group_management::{
    GroupMappingProjectionKind, GroupMappingProjectionPreset, GroupMappingProvenanceProjection,
    GroupMappingRadarSweep, GroupMappingRadialDirection, GroupMappingRankDirection,
    GroupProjectedPositionProjection, GroupSpatialRankProjection, GroupSpatialSelectionMapping,
    GroupSpatialWarningProjection,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicDefinitionProjection {
    pub id: Uuid,
    pub pool_number: u16,
    #[ts(type = "number")]
    pub revision: u64,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub icon: Option<String>,
    pub target_binding: DynamicTargetBindingProjection,
    pub lanes: Vec<DynamicLaneProjection>,
    pub random_groups: Vec<DynamicRandomGroupProjection>,
    pub phase_mode: DynamicPhaseSpreadModeProjection,
    pub spatial_mapping: DynamicSpatialMappingOverrideProjection,
    pub phase: DynamicPhaseDistributionProjection,
    pub speed: DynamicSpeedProjection,
    pub overall_speed_multiplier: DynamicRationalProjection,
    pub run_mode: DynamicRunModeProjection,
    pub default_activation: DynamicActivationPolicyProjection,
    pub activation_boundary: DynamicActivationBoundaryProjection,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicSpatialProjectionStageProjection {
    Inherit {},
    Replace {
        value: DynamicSpatialProjectionProjection,
    },
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialPosition3dProjection {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialVector3Projection {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// One position and one direction place every projection kind.
///
/// `view_direction` is the viewing direction for planar, the central axis for cylindrical, and
/// the direction to the centre of the spread for spherical. `rotation_degrees` is the roll about
/// it: the turn of the viewing plane for planar and the start angle around the axis for
/// cylindrical. `anchor` is the plane origin for planar and the centre point for the other two.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialProjectionProjection {
    pub anchor: DynamicSpatialPosition3dProjection,
    pub view_direction: DynamicSpatialVector3Projection,
    pub rotation_degrees: f64,
    #[ts(optional = nullable)]
    pub preset: Option<GroupMappingProjectionPreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kind: Option<GroupMappingProjectionKind>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicSelectionShapeProjection {
    Grid {
        angle_degrees: f64,
        direction: GroupMappingRankDirection,
    },
    Radial {
        center_u: f64,
        center_v: f64,
        direction: GroupMappingRadialDirection,
    },
    Radar {
        center_u: f64,
        center_v: f64,
        start_angle_degrees: f64,
        sweep: GroupMappingRadarSweep,
    },
    Random {
        #[ts(type = "number")]
        seed: u64,
    },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicSpatialShapeStageProjection {
    Inherit {},
    Replace {
        value: DynamicSelectionShapeProjection,
    },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialMappingOverrideProjection {
    pub projection: DynamicSpatialProjectionStageProjection,
    pub shape: DynamicSpatialShapeStageProjection,
}

#[derive(Clone, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum DynamicSpatialPreviewBaseProjection {
    LiveGroup {
        group_id: String,
        mapping_provenance: GroupMappingProvenanceProjection,
    },
    FrozenTargets {},
    Targetless {},
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialPreviewRequest {
    #[schemars(range(max = 9007199254740991_u64))]
    #[ts(type = "number")]
    pub expected_dynamic_revision: u64,
    #[schemars(range(max = 9007199254740991_u64))]
    #[ts(type = "number")]
    pub expected_show_revision: u64,
    pub spatial_mapping: DynamicSpatialMappingOverrideProjection,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub phase_ordering: Option<DynamicPhaseOrderingProjection>,
}

/// Authoritative physical position, including logical-head aliases of one physical fixture.
/// Coordinates are resolved by the same server projection used to rank Group/Dynamic targets.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialFixturePositionProjection {
    pub fixture_id: Uuid,
    pub physical_fixture_id: Uuid,
    pub position: DynamicSpatialPosition3dProjection,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpatialPreviewResponse {
    /// Physical root and logical-head positions for the projection's rig context. Older
    /// responses may omit these; clients must not invent positions from legacy Stage maps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub fixture_positions: Option<Vec<DynamicSpatialFixturePositionProjection>>,
    pub show_id: Uuid,
    #[ts(type = "number")]
    pub show_revision: u64,
    pub dynamic_id: Uuid,
    #[ts(type = "number")]
    pub dynamic_revision: u64,
    pub target_binding: DynamicTargetBindingProjection,
    pub base: DynamicSpatialPreviewBaseProjection,
    #[ts(optional = nullable)]
    pub inherited_mapping: Option<GroupSpatialSelectionMapping>,
    pub draft: DynamicSpatialMappingOverrideProjection,
    pub source_order: Vec<Uuid>,
    pub ordered_fixture_ids: Vec<Uuid>,
    /// Where the effective projection puts each target on the plane it ranks in. Empty when
    /// nothing is projecting, which is the same case that ranks by source order.
    pub projected_positions: Vec<GroupProjectedPositionProjection>,
    pub ranks: Vec<GroupSpatialRankProjection>,
    pub rank_count: usize,
    pub warnings: Vec<GroupSpatialWarningProjection>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicTargetBindingProjection {
    LiveGroup { group_id: String },
    FrozenTargets { targets: Vec<Uuid> },
    Targetless,
}

#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicLaneProjection {
    pub id: Uuid,
    #[serde(flatten)]
    pub body: DynamicLaneBodyProjection,
    pub speed_multiplier: DynamicRationalProjection,
    pub width: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub random_group_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub phase: Option<DynamicPhaseDistributionProjection>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(untagged)]
pub enum DynamicLaneBodyProjection {
    LegacyScalar(DynamicLegacyScalarLaneProjection),
    Programming {
        programming: DynamicProgrammingLaneProjection,
    },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicLegacyScalarLaneProjection {
    pub attribute: String,
    pub mode: DynamicLaneModeProjection,
    pub keyframes: DynamicKeyframeConfigurationProjection,
    pub max_min: DynamicMaxMinConfigurationProjection,
    pub middle_amplitude: DynamicMiddleAmplitudeConfigurationProjection,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicLaneModeProjection {
    Keyframes,
    MaxMin,
    MiddleAmplitude,
    Random,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicPhaseSpreadModeProjection {
    #[default]
    Uniform,
    PerLane,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicKeyframeConfigurationProjection {
    pub points: Vec<DynamicKeyframeProjection>,
    #[serde(default = "default_lane_size")]
    pub size: f32,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicKeyframeProjection {
    pub position: f32,
    pub source: DynamicScalarSourceProjection,
    pub interpolation: DynamicScalarInterpolationProjection,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicMaxMinConfigurationProjection {
    pub minimum: DynamicScalarSourceProjection,
    pub maximum: DynamicScalarSourceProjection,
    pub function: DynamicPeriodicFunctionProjection,
    #[serde(default = "default_lane_size")]
    pub size: f32,
    #[serde(default)]
    pub pwm: DynamicPwmShapeProjection,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicMiddleAmplitudeConfigurationProjection {
    pub middle: DynamicScalarSourceProjection,
    pub amplitude: f32,
    pub function: DynamicPeriodicFunctionProjection,
    #[serde(default = "default_lane_size")]
    pub size: f32,
    #[serde(default)]
    pub pwm: DynamicPwmShapeProjection,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub invert_waveform: Option<bool>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicScalarSourceProjection {
    Current,
    Value {
        value: f32,
    },
    Preset {
        preset_id: String,
        attribute: String,
        #[serde(default)]
        last_valid_by_target: Vec<DynamicTargetScalarFallbackProjection>,
    },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicTargetScalarFallbackProjection {
    pub target: Uuid,
    pub value: f32,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicScalarInterpolationProjection {
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
    Hold,
    Drop,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicPeriodicFunctionProjection {
    Sinus,
    Cosinus,
    LinearUp,
    LinearDown,
    Pwm,
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicPwmShapeProjection {
    pub attack: f32,
    pub on: f32,
    pub decay: f32,
    pub off: f32,
    pub attack_interpolation: DynamicScalarInterpolationProjection,
    pub decay_interpolation: DynamicScalarInterpolationProjection,
}

#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicRandomGroupProjection {
    pub id: Uuid,
    #[ts(type = "number")]
    pub seed: u64,
    #[serde(flatten)]
    pub range: DynamicRandomRangeProjection,
    #[ts(type = "number")]
    pub decision_interval_millis: u64,
    pub start_probability: f32,
    #[ts(type = "number")]
    pub mean_duration_millis: u64,
    #[ts(type = "number")]
    pub duration_spread_millis: u64,
    pub attack_ratio: f32,
    pub decay_ratio: f32,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(untagged)]
pub enum DynamicRandomRangeProjection {
    LegacyScalar {
        low: DynamicScalarSourceProjection,
        high: DynamicScalarSourceProjection,
    },
    Programming {
        programming_range: DynamicProgrammingRandomRangeProjection,
    },
}

mod input;
mod programming;
pub use programming::*;

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicPhaseDistributionProjection {
    pub ordering: DynamicPhaseOrderingProjection,
    pub offset_degrees: f32,
    pub span_degrees: f32,
    pub block_size: u16,
    pub repeats: u16,
    pub wings: bool,
    #[serde(default)]
    pub anchors_degrees: Vec<f32>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicPhaseOrderingProjection {
    Selection,
    SourceOrder,
    Spatial {
        shape: DynamicSpatialShapeStageProjection,
    },
    GridLinear {
        angle_degrees: f32,
    },
    RadialOut {
        center_x: f32,
        center_z: f32,
    },
    RadialIn {
        center_x: f32,
        center_z: f32,
    },
    Axial {
        center_x: f32,
        center_z: f32,
    },
    RandomEachLoop {
        #[ts(type = "number")]
        seed: u64,
    },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DynamicSpeedProjection {
    Fixed {
        #[ts(type = "number")]
        duration_millis: u64,
    },
    SpeedGroup {
        group: DynamicSpeedGroupProjection,
        beats_per_cycle: DynamicRationalProjection,
    },
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
pub enum DynamicSpeedGroupProjection {
    A,
    B,
    C,
    D,
    E,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicRationalProjection {
    pub numerator: u32,
    pub denominator: u32,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicRunModeProjection {
    Loop,
    OneShot,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicActivationPolicyProjection {
    StartNow,
    JoinSyncNow,
    NextBoundary,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicActivationBoundaryProjection {
    Beat,
    Bar,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicReferenceProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub dynamic_id: Option<Uuid>,
    pub last_known_pool_number: u16,
    pub embedded_fallback_id: Uuid,
    #[ts(type = "number")]
    pub embedded_fallback_revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub embedded_fallback: Option<DynamicDefinitionProjection>,
}

#[derive(Clone, Copy, Debug, Deserialize, Default, Eq, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicValueTimingProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable, type = "number | null")]
    pub fade_millis: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable, type = "number | null")]
    pub delay_millis: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicInstanceOverridesProjection {
    pub size: f32,
    pub speed_multiplier: DynamicRationalProjection,
    pub phase_offset_degrees: f32,
}

impl Default for DynamicInstanceOverridesProjection {
    fn default() -> Self {
        Self {
            size: 1.0,
            speed_multiplier: DynamicRationalProjection {
                numerator: 1,
                denominator: 1,
            },
            phase_offset_degrees: 0.0,
        }
    }
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicStartActionRequest {
    #[schemars(length(min = 1, max = 128))]
    pub request_id: String,
    #[serde(default)]
    #[schemars(length(max = 10_000))]
    pub targets: Vec<Uuid>,
    #[serde(default)]
    pub overrides: DynamicInstanceOverridesProjection,
    #[serde(default)]
    pub timing: DynamicValueTimingProjection,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub undo_group: Option<String>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicOffActionRequest {
    #[schemars(length(min = 1, max = 128))]
    pub request_id: String,
    #[serde(default)]
    pub timing: DynamicValueTimingProjection,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicControllerValueActionRequest {
    #[schemars(length(min = 1, max = 128))]
    pub request_id: String,
    pub value: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub undo_group: Option<String>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicFixAtActionRequest {
    #[schemars(length(min = 1, max = 128))]
    pub request_id: String,
    #[schemars(length(max = 10_000))]
    pub targets: Vec<Uuid>,
    pub attribute: String,
    pub value: f32,
    #[serde(default)]
    pub timing: DynamicValueTimingProjection,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicInstanceActionOutcome {
    pub request_id: String,
    pub runtime_instance_id: Uuid,
    pub controller_id: Uuid,
    pub targets: Vec<Uuid>,
    pub started: bool,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicControllerActionOutcome {
    pub request_id: String,
    pub controller_id: Uuid,
    pub changed: bool,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicRuntimeSnapshotProjection {
    /// Programmer addressed by this desk/session; imported authored links need this scope.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub programmer_id: Option<Uuid>,
    pub global_paused: bool,
    pub instances: Vec<DynamicRuntimeInstanceProjection>,
    pub definitions: Vec<DynamicDefinitionStatusProjection>,
    /// The beat transport of every Speed Group A-E, sampled with the instances, so an editor
    /// can show the authoritative beat even while no instance of its Dynamic is running.
    #[serde(default)]
    pub speed_groups: Vec<DynamicSpeedGroupTransportProjection>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicSpeedGroupTransportProjection {
    pub group: DynamicSpeedGroupProjection,
    /// Effective rate after Sound and Speed Master; kept while paused.
    pub effective_bpm: f64,
    /// Normalized beat position in `[0, 1)`, frozen while the group does not advance.
    pub beat_phase: f64,
    pub phase_advancing: bool,
    pub paused: bool,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicDefinitionStatusProjection {
    pub dynamic_id: Uuid,
    pub target_count: usize,
    pub compatible_target_count: usize,
    pub missing_target_count: usize,
    pub unpatched_target_count: usize,
    pub lane_count: usize,
    pub supported_address_count: usize,
    pub skipped_address_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicRuntimeInstanceProjection {
    pub instance_id: Uuid,
    pub dynamic_id: Uuid,
    pub pool_number: u16,
    pub name: String,
    pub targets: Vec<Uuid>,
    pub pending: bool,
    pub pending_until_millis: Option<u64>,
    pub paused: bool,
    pub speed_source: String,
    pub activation_boundary: DynamicActivationBoundaryProjection,
    pub effective_cycle_millis: u64,
    pub effective_bpm: Option<f64>,
    pub beat_phase: Option<f64>,
    pub phase_advancing: bool,
    pub aliasing_warning: Option<String>,
    pub controllers: Vec<DynamicRuntimeControllerProjection>,
}

/// Current operational Playback owner; never inferred from display labels.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DynamicRuntimeStopOwner {
    Playback { page: u8, position: u16 },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicRuntimeControllerProjection {
    pub controller_id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub stop_owner: Option<DynamicRuntimeStopOwner>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub programmer_id: Option<Uuid>,
    /// Authored Programmer link, distinct from its scoped runtime controller ID.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub programmer_instance_link: Option<Uuid>,
    pub source: String,
    pub priority: i16,
    pub size: f32,
    pub speed_multiplier: f32,
    pub phase_offset_degrees: f32,
    pub paused: bool,
    pub winning: bool,
    pub releasing: bool,
    pub activation_mix: f32,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicStartLiveActionRequest {
    pub dynamic_id: Uuid,
    pub request: DynamicStartActionRequest,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicOffLiveActionRequest {
    pub controller_id: Uuid,
    pub request: DynamicOffActionRequest,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicControllerLiveActionRequest {
    pub controller_id: Uuid,
    pub request: DynamicControllerValueActionRequest,
}

#[cfg(test)]
mod spatial_mapping_tests {
    use super::*;

    #[test]
    fn override_stages_are_explicit_typed_and_random_is_dynamic_only() {
        let value = serde_json::json!({
            "projection":{"type":"inherit"},
            "shape":{"type":"replace","value":{"type":"random","seed":42}}
        });
        let decoded: DynamicSpatialMappingOverrideProjection =
            serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(decoded).unwrap(), value);
        assert!(
            serde_json::from_value::<DynamicSpatialMappingOverrideProjection>(serde_json::json!({
                "projection":null,
                "shape":{"type":"inherit"}
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<DynamicSpatialMappingOverrideProjection>(serde_json::json!({
                "projection":{"type":"inherit","future_stage":true},
                "shape":{"type":"replace","value":{"type":"random","seed":1,"future_shape":true}},
                "future_mapping":true
            }))
            .is_ok()
        );
    }

    #[test]
    fn preview_request_requires_both_observed_revisions() {
        let request = serde_json::json!({
            "expected_dynamic_revision":3,
            "expected_show_revision":8,
            "spatial_mapping":{
                "projection":{"type":"inherit"},
                "shape":{"type":"inherit"}
            }
        });
        assert!(serde_json::from_value::<DynamicSpatialPreviewRequest>(request.clone()).is_ok());
        let mut tolerant = request.clone();
        tolerant["future_request"] = serde_json::json!({"not_logged":"secret"});
        tolerant["spatial_mapping"]["future_mapping"] = serde_json::json!(true);
        assert!(serde_json::from_value::<DynamicSpatialPreviewRequest>(tolerant).is_ok());
        for field in ["expected_dynamic_revision", "expected_show_revision"] {
            let mut missing = request.clone();
            missing.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<DynamicSpatialPreviewRequest>(missing).is_err());
        }
    }
}

fn default_lane_size() -> f32 {
    1.0
}
impl Default for DynamicPwmShapeProjection {
    fn default() -> Self {
        Self {
            attack: 0.0,
            on: 0.5,
            decay: 0.0,
            off: 0.5,
            attack_interpolation: DynamicScalarInterpolationProjection::Linear,
            decay_interpolation: DynamicScalarInterpolationProjection::Linear,
        }
    }
}

/// A preview is owned by one open editor. Only Start can create it.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DynamicPreviewOperation {
    Start,
    Renew,
    Stop,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct DynamicPreviewRequest {
    pub show_id: Uuid,
    pub dynamic_id: Uuid,
    pub preview_id: Uuid,
    pub operation: DynamicPreviewOperation,
}
