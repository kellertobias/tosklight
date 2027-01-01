use crate::light_benchmark::arguments::{ProfileConfig, ProtocolSelection};
use chrono::{TimeZone, Utc};
use light_core::{
    AttributeKey, AttributeValue, CueListId, FixtureId, FrameAddressResolver, ManualClock,
    MergeMode, SessionId, TimedValue,
};
use light_dynamics::{
    ActivationBoundary, ActivationPolicy, DynamicDefinition, DynamicEvaluationContext,
    DynamicEvaluator, DynamicKeyframe, DynamicLane, DynamicLaneBody, DynamicLaneMode,
    DynamicRandomGroup, DynamicRandomRange, DynamicSpeed, DynamicTargetBinding,
    KeyframeConfiguration, LegacyScalarLaneBody, MaxMinConfiguration, MiddleAmplitudeConfiguration,
    PeriodicFunction, PhaseDistribution, PhaseOrdering, PwmShape, Rational, ScalarInterpolation,
    ScalarSource, ScalarSourceResolver, SpeedGroup,
};
use light_engine::{
    ContributionBatch, ContributionSample, ContributionSourceId, Engine, EnginePlaybackCommand,
    EngineSnapshot, PlaybackAction,
};
use light_fixture::{
    ChannelBehavior, ChannelResolution, FixtureChannel, FixtureProfile, PatchedFixture, SplitPatch,
};
use light_output::{DeliveryMode, OutputRoute};
use light_playback::{
    Cue, CueList, CueListMode, CueTrigger, FlashReleaseMode, GroupCueChange, IntensityPriorityMode,
    PlaybackButtonAction, PlaybackDefinition, PlaybackFaderMode, PlaybackFootprint, PlaybackTarget,
    RestartMode, WrapMode,
};
use light_programmer::{GroupDefinition, ProgrammerRegistry};
use serde::Serialize;
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use uuid::Uuid;

pub const SLOTS_PER_UNIVERSE: u16 = 512;
pub const PROGRAMMER_ASSIGNMENT_DIVISOR: usize = 4;
pub const SAMPLED_ASSIGNMENT_DIVISOR: usize = 8;
pub const SAMPLED_BATCH_COUNT: usize = 4;
pub const GROUP_ID: &str = "benchmark.static-group";

#[derive(Clone, Debug, Serialize)]
pub struct FixtureInventoryEntry {
    pub manufacturer: String,
    pub name: String,
    pub mode: String,
    pub quantity: usize,
    pub footprint: u16,
    pub dmx_slots: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct ScenarioFixtureInventory {
    pub scenario: &'static str,
    pub entries: Vec<FixtureInventoryEntry>,
    pub manufacturer_fixture_slots: usize,
    pub rgb_par_fill_slots: usize,
    pub total_slots: usize,
}

pub struct BenchmarkScenario {
    pub engine: Arc<Engine>,
    pub clock: Arc<ManualClock>,
    pub logical_start: chrono::DateTime<Utc>,
    pub universes: u16,
    pub fixture_count: usize,
    pub fixture_footprint: Option<u16>,
    pub packet_count: usize,
    pub fixture_inventory: ScenarioFixtureInventory,
    pub expected_patched_slots: HashMap<u16, u16>,
    pub workload_tier: &'static str,
    pub physical_instance_count: usize,
    pub dynamic_definition_count: usize,
    pub animated_attribute_count: usize,
    pub dynamic_lane_attributes: &'static [&'static str],
    pub dynamic_excluded_fixture_count: usize,
    pub active_ui_surfaces: &'static [&'static str],
    pub visualization_enabled: bool,
    pub release_blocking: bool,
    pub(super) programmers: ProgrammerRegistry,
    pub(super) dynamic_attribute: AttributeKey,
    pub(super) dynamic_overlaps_static_or_programmer: bool,
    pub(super) programmer_assignment_fraction: &'static str,
    pub(super) dynamic: Option<BenchmarkDynamic>,
    /// TL-596: semantic scenarios render through the production Live transaction instead.
    pub live: Option<crate::light_benchmark::semantic_runner::LiveScenario>,
}

impl BenchmarkScenario {
    pub fn build(
        config: ProfileConfig,
        protocol: ProtocolSelection,
        loopback_destination: Option<SocketAddr>,
    ) -> Result<Self, String> {
        let logical_start = Utc
            .with_ymd_and_hms(2026, 1, 1, 0, 0, 0)
            .single()
            .expect("benchmark timestamp is valid");
        let clock = Arc::new(ManualClock::new(logical_start));
        let programmers = ProgrammerRegistry::with_clock(clock.clone());
        let session = SessionId(fixed_uuid(0x20, 1));
        programmers.start(session);

        let fixture_footprint = SLOTS_PER_UNIVERSE / config.fixtures_per_universe;
        let fixture_count =
            usize::from(config.universes) * usize::from(config.fixtures_per_universe);
        let fixture_ids = (1..=fixture_count)
            .map(|number| FixtureId(fixed_uuid(0x30, number as u64)))
            .collect::<Vec<_>>();
        let definition = packed_definition(fixture_footprint)?;
        let fixtures = fixture_ids
            .iter()
            .enumerate()
            .map(|(index, fixture_id)| {
                let fixture_index = index as u16;
                let universe = fixture_index / config.fixtures_per_universe + 1;
                let index_in_universe = fixture_index % config.fixtures_per_universe;
                packed_fixture(
                    *fixture_id,
                    index as u32 + 1,
                    universe,
                    index_in_universe * fixture_footprint + 1,
                    &definition,
                )
            })
            .collect::<Vec<_>>();
        let group = static_group(&fixture_ids, fixture_footprint);
        let (cue_list, playback) = playback(fixture_footprint);
        let routes = routes(config.universes, protocol, loopback_destination);
        let packet_count = routes.len();
        let engine = Engine::new(programmers.clone());
        engine
            .replace_snapshot(EngineSnapshot {
                fixtures: fixtures.into(),
                cue_lists: vec![cue_list].into(),
                playback_pages: vec![light_playback::PlaybackPage {
                    number: 1,
                    name: "Benchmark".into(),
                    assignments: std::collections::HashMap::from([(1, playback)]),
                }]
                .into(),
                routes: routes.into(),
                groups: vec![group].into(),
                revision: 1,
                ..Default::default()
            })
            .map_err(|error| error.to_string())?;
        engine
            .execute_playback(EnginePlaybackCommand::Playback {
                address: light_playback::PlaybackAddress::new(1, 1)
                    .expect("valid benchmark address"),
                activation_origin: None,
                control_source: light_playback::PlaybackControlSource {
                    surface_id: "benchmark".into(),
                    control_id: 1,
                },
                action: PlaybackAction::Go,
            })
            .map_err(|error| format!("activate benchmark playback: {error}"))?;
        programmers.set_many(
            session,
            programmer_assignments(&fixture_ids, fixture_footprint),
        );
        let dynamic_attribute = AttributeKey::intensity();
        let dynamic =
            BenchmarkDynamic::for_attribute(&fixture_ids, dynamic_attribute.clone(), logical_start);
        Ok(Self {
            engine: Arc::new(engine),
            clock,
            logical_start,
            universes: config.universes,
            fixture_count,
            fixture_footprint: Some(fixture_footprint),
            packet_count,
            fixture_inventory: ScenarioFixtureInventory {
                scenario: "synthetic_equal_footprint",
                entries: vec![FixtureInventoryEntry {
                    manufacturer: "ToskLight Benchmark".into(),
                    name: format!("Packed {fixture_footprint}-slot fixture"),
                    mode: "Synthetic".into(),
                    quantity: fixture_count,
                    footprint: fixture_footprint,
                    dmx_slots: fixture_count * usize::from(fixture_footprint),
                }],
                manufacturer_fixture_slots: fixture_count * usize::from(fixture_footprint),
                rgb_par_fill_slots: 0,
                total_slots: fixture_count * usize::from(fixture_footprint),
            },
            expected_patched_slots: (1..=config.universes)
                .map(|universe| (universe, config.fixtures_per_universe * fixture_footprint))
                .collect(),
            workload_tier: "synthetic_release_floor",
            physical_instance_count: fixture_count,
            dynamic_definition_count: 4,
            animated_attribute_count: fixture_count,
            dynamic_lane_attributes: &["intensity"],
            dynamic_excluded_fixture_count: 0,
            active_ui_surfaces: &[],
            visualization_enabled: false,
            release_blocking: config.expectation
                == crate::light_benchmark::arguments::Expectation::RequiredFloor,
            programmers,
            dynamic_attribute,
            dynamic_overlaps_static_or_programmer: false,
            programmer_assignment_fraction: "1/4 of mapped slots",
            dynamic: Some(dynamic),
            live: None,
        })
    }

    pub fn dynamic_batch(&self, at: chrono::DateTime<Utc>) -> Option<ContributionBatch> {
        self.dynamic
            .as_ref()
            .map(|dynamic| dynamic.sample(at, &self.engine.frame_addresser()))
    }

    pub fn sampled_batches(&self, at: chrono::DateTime<Utc>) -> Vec<ContributionBatch> {
        sampled_batches(&self.engine, &self.programmers, at, &self.dynamic_attribute)
    }

    pub fn has_expected_patch(&self, patched_slots: &HashMap<u16, u16>) -> bool {
        patched_slots == &self.expected_patched_slots
    }
}

fn sampled_batches(
    engine: &Engine,
    programmers: &ProgrammerRegistry,
    at: chrono::DateTime<Utc>,
    dynamic_attribute: &AttributeKey,
) -> Vec<ContributionBatch> {
    let mut buckets = (0..SAMPLED_BATCH_COUNT)
        .map(|_| Vec::new())
        .collect::<Vec<_>>();
    let mut index = 0_usize;
    for programmer in programmers.active() {
        let source = ContributionSourceId::programmer(programmer.id);
        for value in programmer
            .values
            .iter()
            .cloned()
            .step_by(SAMPLED_ASSIGNMENT_DIVISOR)
        {
            buckets[index % SAMPLED_BATCH_COUNT]
                .push(ContributionSample::replacing(value, source.clone()));
            index += 1;
        }
    }
    for contribution in engine
        .playback_contributions_at(at)
        .into_iter()
        .filter(|contribution| contribution.value.attribute != *dynamic_attribute)
        .step_by(SAMPLED_ASSIGNMENT_DIVISOR)
    {
        buckets[index % SAMPLED_BATCH_COUNT].push(ContributionSample::replacing_playback(
            contribution.value,
            contribution.source,
            contribution.transition_ordinal,
        ));
        index += 1;
    }
    buckets.into_iter().map(ContributionBatch::new).collect()
}

fn packed_definition(footprint: u16) -> Result<light_fixture::FixtureDefinition, String> {
    let mut profile = FixtureProfile::blank();
    profile.id = FixtureId(fixed_uuid(0x40, 1));
    profile.revision = 1;
    profile.manufacturer = "ToskLight Benchmark".into();
    profile.name = format!("Packed {footprint}-slot fixture");
    profile.short_name = format!("Packed{footprint}");
    let mode_id = {
        let mode = &mut profile.modes[0];
        mode.id = fixed_uuid(0x41, 1);
        mode.splits[0].footprint = footprint;
        mode.heads[0].id = fixed_uuid(0x42, 1);
        let head_id = mode.heads[0].id;
        mode.channels = (0..footprint)
            .map(|slot| FixtureChannel {
                id: fixed_uuid(0x43, u64::from(slot) + 1),
                head_id,
                split: 1,
                fixture_attribute: if slot == animated_slot(footprint) {
                    AttributeKey::intensity()
                } else {
                    slot_attribute(slot)
                },
                attribute: if slot == animated_slot(footprint) {
                    AttributeKey::intensity()
                } else {
                    slot_attribute(slot)
                },
                canonical_transform: light_fixture::CanonicalTransform::Identity,
                resolution: ChannelResolution::U8,
                secondary_slots: vec![],
                default_raw: 1,
                highlight_raw: u8::MAX.into(),
                physical_min: None,
                physical_max: None,
                unit: None,
                invert: false,
                snap: false,
                reacts_to_virtual_intensity: false,
                virtual_intensity_inverted: false,
                behavior: ChannelBehavior::Controlled,
                functions: vec![],
            })
            .collect();
        mode.id
    };
    profile
        .resolved_definition(mode_id)
        .map_err(|error| error.to_string())
}

fn packed_fixture(
    fixture_id: FixtureId,
    fixture_number: u32,
    universe: u16,
    address: u16,
    definition: &light_fixture::FixtureDefinition,
) -> PatchedFixture {
    PatchedFixture {
        stage_position_set: true,
        model_scale: None,
        scenery_options: Default::default(),
        scenery_size_metres: None,
        fixture_id,
        fixture_number: Some(fixture_number),
        virtual_fixture_number: None,
        name: format!("Packed fixture {fixture_number}"),
        definition: definition.clone(),
        universe: Some(universe),
        address: Some(address),
        split_patches: vec![SplitPatch {
            split: 1,
            universe: Some(universe),
            address: Some(address),
        }],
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
        move_in_black_enabled: false,
        move_in_black_delay_millis: 0,
        highlight_overrides: Default::default(),
        freeze: Default::default(),
    }
}

fn static_group(fixtures: &[FixtureId], fixture_footprint: u16) -> GroupDefinition {
    GroupDefinition {
        id: GROUP_ID.into(),
        name: "Benchmark static Group".into(),
        fixtures: fixtures.to_vec(),
        programming: static_slots(fixture_footprint)
            .map(|slot| {
                (
                    slot_attribute(slot),
                    AttributeValue::Normalized(0.20 + f32::from(slot % 7) * 0.01),
                )
            })
            .collect(),
        ..Default::default()
    }
}

fn playback(fixture_footprint: u16) -> (CueList, PlaybackDefinition) {
    let cue_list_id = CueListId(fixed_uuid(0x50, 1));
    let cue = Cue {
        id: fixed_uuid(0x51, 1),
        number: light_playback::CueNumber::from(1_u8),
        name: "Overlapping static and animated values".into(),
        information: String::new(),
        changes: vec![],
        fade_millis: 0,
        delay_millis: 0,
        out_fade_millis: None,
        out_delay_millis: None,
        out_fade_link: None,
        out_delay_link: None,
        trigger: CueTrigger::Manual,
        cue_only: false,
        actions: vec![],
        dynamic_changes: vec![],
        group_changes: static_slots(fixture_footprint)
            .map(|slot| GroupCueChange {
                preset_reference: None,
                replacement_projections: Default::default(),
                group_id: GROUP_ID.into(),
                attribute: slot_attribute(slot),
                value: Some(AttributeValue::Normalized(
                    0.50 + f32::from(slot % 11) * 0.01,
                )),
                automatic_restore: false,
                fade_millis: None,
                delay_millis: None,
            })
            .collect(),
    };
    let cue_list = CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: cue_list_id,
        name: "Benchmark playback".into(),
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
    };
    let playback = PlaybackDefinition {
        name: "Benchmark playback".into(),
        target: PlaybackTarget::CueList { cue_list_id },
        footprint: PlaybackFootprint::Normal,
        buttons: [
            PlaybackButtonAction::GoMinus,
            PlaybackButtonAction::Go,
            PlaybackButtonAction::Flash,
        ],
        button_count: 3,
        fader: PlaybackFaderMode::Master,
        has_fader: true,
        go_activates: true,
        auto_off: false,
        xfade_millis: 0,
        color: "#20c997".into(),
        flash_release: FlashReleaseMode::ReleaseAll,
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    };
    (cue_list, playback)
}

pub(super) struct BenchmarkDynamic {
    definitions: Vec<DynamicDefinition>,
    targets: Arc<[FixtureId]>,
    phase_degrees: Arc<[f32]>,
    instance_id: Uuid,
    started_at: chrono::DateTime<Utc>,
    partitioned: bool,
}

impl BenchmarkDynamic {
    pub(super) fn intensity(targets: &[FixtureId], started_at: chrono::DateTime<Utc>) -> Self {
        Self::for_attribute(targets, AttributeKey::intensity(), started_at)
    }

    fn for_attribute(
        targets: &[FixtureId],
        attribute: AttributeKey,
        started_at: chrono::DateTime<Utc>,
    ) -> Self {
        let definition = benchmark_dynamic_definition(targets, attribute);
        let [pwm, middle, random] = benchmark_dynamic_variants(&definition);
        let count = targets.len().max(1) as f32;
        let phase_degrees = (0..targets.len())
            .map(|index| index as f32 / count * 360.0)
            .collect::<Vec<_>>();
        Self {
            definitions: vec![definition, pwm, middle, random],
            targets: Arc::from(targets),
            phase_degrees: Arc::from(phase_degrees),
            instance_id: fixed_uuid(0x5a, 3),
            started_at,
            partitioned: false,
        }
    }

    pub(super) fn production(
        targets: &[FixtureId],
        started_at: chrono::DateTime<Utc>,
        instance_count: usize,
    ) -> Result<Self, String> {
        let definitions = production_definitions(targets, instance_count)?
            .into_iter()
            .map(|(definition, _)| definition)
            .collect();
        let count = targets.len() as f32;
        Ok(Self {
            definitions,
            targets: Arc::from(targets),
            phase_degrees: Arc::from(
                (0..targets.len())
                    .map(|index| index as f32 / count * 360.0)
                    .collect::<Vec<_>>(),
            ),
            instance_id: fixed_uuid(0x5d, 1),
            started_at,
            partitioned: true,
        })
    }

    fn sample(
        &self,
        at: chrono::DateTime<Utc>,
        addresser: &dyn FrameAddressResolver,
    ) -> ContributionBatch {
        let elapsed_millis = at
            .signed_duration_since(self.started_at)
            .num_milliseconds()
            .max(0) as u64;
        let mut samples = Vec::with_capacity(self.targets.len() * 6);
        for (definition_index, definition) in self.definitions.iter().enumerate() {
            let evaluator = DynamicEvaluator::new(definition);
            // TL-553: one owner key per lane, borrowed per target as the pre-semantic harness
            // borrowed `lane.attribute`; a key per sample added two atomic Arc operations each.
            let owners = definition
                .lanes
                .iter()
                .map(|lane| lane.output_owner())
                .collect::<Vec<_>>();
            let cycle_duration_millis = match definition.speed {
                DynamicSpeed::Fixed { duration_millis } => duration_millis,
                DynamicSpeed::SpeedGroup {
                    beats_per_cycle, ..
                } => (beats_per_cycle.factor() * 500.0).round() as u64,
            };
            for (target_index, (target, phase_degrees)) in self
                .targets
                .iter()
                .zip(self.phase_degrees.iter())
                .enumerate()
            {
                let selected = if self.partitioned {
                    target_index % self.definitions.len() == definition_index
                } else {
                    definition_index == 0 || target_index % 4 == definition_index.saturating_sub(1)
                };
                if !selected {
                    continue;
                }
                for (lane, owner) in definition.lanes.iter().zip(&owners) {
                    // The desk's Dynamics runtime remembers these; the benchmark asks each tick,
                    // outside the timed path, and hands the engine the same numbers.
                    let address = addresser.frame_address(*target, owner);
                    let Some(mut value) = evaluator.sample_lane(
                        lane,
                        DynamicEvaluationContext {
                            instance_id: Uuid::from_u128(
                                self.instance_id.as_u128() + definition_index as u128,
                            ),
                            target: *target,
                            elapsed_millis,
                            cycle_duration_millis,
                            phase_degrees: (*phase_degrees + definition_index as f32 * 45.0)
                                % 360.0,
                            output_interval_millis: 8,
                            random_envelope: None,
                            sources: &BenchmarkSources,
                        },
                    ) else {
                        continue;
                    };
                    if definition_index % 4 == 2 {
                        let wet = ((elapsed_millis % 1_000) as f32 / 500.0 - 1.0).abs();
                        value = 0.5 + (value - 0.5) * wet;
                    }
                    let controller_switch = if definition_index % 4 == 1 {
                        ((elapsed_millis / 1_000) % 2) as i16
                    } else {
                        0
                    };
                    samples.push(
                        ContributionSample::independent(TimedValue {
                            fixture_id: *target,
                            attribute: owner.clone(),
                            value: AttributeValue::Normalized(value),
                            priority: 10 + definition_index as i16 + controller_switch,
                            changed_at: at,
                            programmer_order: definition_index as u64,
                            merge_mode: MergeMode::Ltp,
                            fade: false,
                            fade_millis: None,
                            delay_millis: None,
                        })
                        .at(address),
                    );
                    if target_index % 16 == 0 {
                        samples.push(
                            ContributionSample::independent(TimedValue {
                                fixture_id: *target,
                                attribute: owner.clone(),
                                value: AttributeValue::Normalized(0.65),
                                priority: 40,
                                changed_at: at,
                                programmer_order: 40,
                                merge_mode: MergeMode::Ltp,
                                fade: false,
                                fade_millis: None,
                                delay_millis: None,
                            })
                            .at(address),
                        );
                    }
                }
            }
        }
        ContributionBatch::new(samples)
    }
}

/// The headless-stress Dynamics: `instance_count` partitions of `targets`, cycling the four
/// legacy variants, each with the six lanes Intensity, `color.red/green/blue`, `pan` and `tilt`.
/// Returns each definition with its target partition.
pub(super) fn production_definitions(
    targets: &[FixtureId],
    instance_count: usize,
) -> Result<Vec<(DynamicDefinition, Vec<FixtureId>)>, String> {
    if instance_count == 0 || targets.len() < instance_count {
        return Err(
            "production Dynamics require one nonempty target partition per instance".into(),
        );
    }
    let base = benchmark_dynamic_definition(targets, AttributeKey::intensity());
    let variants = {
        let [pwm, middle, random] = benchmark_dynamic_variants(&base);
        [base, pwm, middle, random]
    };
    let attributes = [
        AttributeKey::intensity(),
        AttributeKey("color.red".into()),
        AttributeKey("color.green".into()),
        AttributeKey("color.blue".into()),
        AttributeKey("pan".into()),
        AttributeKey("tilt".into()),
    ];
    Ok((0..instance_count)
        .map(|index| {
            let mut definition = variants[index % variants.len()].clone();
            definition.id = fixed_uuid(0x5b, index as u64 + 1);
            definition.pool_number = index as u16 + 1;
            definition.name = format!("Headless production Dynamic {}", index + 1);
            let partition = targets
                .iter()
                .enumerate()
                .filter(|(target_index, _)| target_index % instance_count == index)
                .map(|(_, target)| *target)
                .collect::<Vec<_>>();
            definition.target_binding = DynamicTargetBinding::FrozenTargets {
                targets: partition.clone(),
            };
            let seed = definition.lanes[0].clone();
            definition.lanes = attributes
                .iter()
                .enumerate()
                .map(|(lane_index, attribute)| {
                    let mut lane = seed.clone();
                    lane.id = fixed_uuid(0x5c + index as u64, lane_index as u64 + 1);
                    let body = lane.legacy_mut().expect("legacy benchmark fixture");
                    body.attribute = attribute.clone();
                    for point in &mut body.keyframes.points {
                        if let ScalarSource::Preset {
                            attribute: source_attribute,
                            ..
                        } = &mut point.source
                        {
                            *source_attribute = attribute.clone();
                        }
                    }
                    lane
                })
                .collect();
            (definition, partition)
        })
        .collect())
}

/// The sustained-show Intensity Dynamic and its three variants, as `BenchmarkDynamic::intensity`
/// samples them.
pub(super) fn intensity_definitions(targets: &[FixtureId]) -> [DynamicDefinition; 4] {
    let definition = benchmark_dynamic_definition(targets, AttributeKey::intensity());
    let [pwm, middle, random] = benchmark_dynamic_variants(&definition);
    [definition, pwm, middle, random]
}

fn benchmark_dynamic_definition(
    targets: &[FixtureId],
    attribute: AttributeKey,
) -> DynamicDefinition {
    let lane = DynamicLane {
        id: fixed_uuid(0x5a, 2),
        body: DynamicLaneBody::LegacyScalar(LegacyScalarLaneBody {
            attribute: attribute.clone(),
            mode: DynamicLaneMode::Keyframes,
            keyframes: KeyframeConfiguration {
                points: vec![
                    DynamicKeyframe {
                        position: 0.0,
                        source: ScalarSource::Current,
                        interpolation: ScalarInterpolation::Linear,
                    },
                    DynamicKeyframe {
                        position: 0.5,
                        source: ScalarSource::Preset {
                            preset_id: "benchmark:1".into(),
                            attribute,
                            last_valid_by_target: Vec::new(),
                        },
                        interpolation: ScalarInterpolation::EaseInOut,
                    },
                ],
                size: 1.0,
            },
            max_min: MaxMinConfiguration {
                minimum: ScalarSource::Value { value: 0.1 },
                maximum: ScalarSource::Value { value: 0.9 },
                function: PeriodicFunction::Sinus,
                size: 1.0,
                pwm: PwmShape::default(),
            },
            middle_amplitude: MiddleAmplitudeConfiguration {
                middle: ScalarSource::Current,
                amplitude: 0.4,
                function: PeriodicFunction::Sinus,
                size: 1.0,
                pwm: PwmShape::default(),
                invert_waveform: false,
            },
        }),
        speed_multiplier: Rational::ONE,
        width: 1.0,
        phase: None,
        random_group_id: None,
    };
    DynamicDefinition {
        id: fixed_uuid(0x5a, 1),
        pool_number: 1,
        revision: 1,
        name: "Benchmark keyframe Current/Preset wave".into(),
        color: None,
        icon: None,
        target_binding: DynamicTargetBinding::FrozenTargets {
            targets: targets.to_vec(),
        },
        lanes: vec![lane],
        random_groups: vec![],
        phase_spread_mode: light_dynamics::DynamicPhaseSpreadMode::Uniform,
        spatial_mapping: light_dynamics::DynamicSpatialMappingOverride::default(),
        phase: PhaseDistribution {
            ordering: PhaseOrdering::Selection,
            offset_degrees: 0.0,
            span_degrees: 360.0,
            block_size: 1,
            repeats: 1,
            wings: false,
            anchors_degrees: vec![],
        },
        speed: DynamicSpeed::Fixed {
            duration_millis: 100,
        },
        overall_speed_multiplier: Rational::ONE,
        run_mode: light_dynamics::DynamicRunMode::Loop,
        default_activation: ActivationPolicy::StartNow,
        activation_boundary: ActivationBoundary::Beat,
    }
}

fn benchmark_dynamic_variants(definition: &DynamicDefinition) -> [DynamicDefinition; 3] {
    let mut pwm = definition.clone();
    pwm.id = fixed_uuid(0x5a, 4);
    pwm.pool_number = 2;
    pwm.name = "Benchmark PWM Speed Group".into();
    let body = pwm.lanes[0].legacy_mut().expect("legacy benchmark fixture");
    body.mode = DynamicLaneMode::MaxMin;
    body.max_min.function = PeriodicFunction::Pwm;
    body.max_min.pwm = PwmShape {
        attack: 0.1,
        on: 0.35,
        decay: 0.15,
        off: 0.4,
        attack_interpolation: ScalarInterpolation::EaseIn,
        decay_interpolation: ScalarInterpolation::EaseOut,
    };
    pwm.speed = DynamicSpeed::SpeedGroup {
        group: SpeedGroup::A,
        beats_per_cycle: Rational {
            numerator: 2,
            denominator: 1,
        },
    };
    pwm.default_activation = ActivationPolicy::JoinSyncNow;
    pwm.phase.ordering = PhaseOrdering::GridLinear {
        angle_degrees: 45.0,
    };

    let mut middle = definition.clone();
    middle.id = fixed_uuid(0x5a, 5);
    middle.pool_number = 3;
    middle.name = "Benchmark Current wet/dry wave".into();
    let body = middle.lanes[0]
        .legacy_mut()
        .expect("legacy benchmark fixture");
    body.mode = DynamicLaneMode::MiddleAmplitude;
    body.middle_amplitude.middle = ScalarSource::Current;
    body.middle_amplitude.amplitude = 0.45;
    middle.speed = DynamicSpeed::Fixed {
        duration_millis: 180,
    };
    middle.phase.ordering = PhaseOrdering::RadialOut {
        center_x: 0.5,
        center_z: 0.5,
    };

    let random_group_id = fixed_uuid(0x5a, 6);
    let mut random = definition.clone();
    random.id = fixed_uuid(0x5a, 7);
    random.pool_number = 4;
    random.name = "Benchmark seeded Random pulses".into();
    random.lanes[0]
        .legacy_mut()
        .expect("legacy benchmark fixture")
        .mode = DynamicLaneMode::Random;
    random.lanes[0].random_group_id = Some(random_group_id);
    random.random_groups = vec![DynamicRandomGroup {
        id: random_group_id,
        seed: 0x5a17,
        range: DynamicRandomRange::LegacyScalar {
            low: ScalarSource::Value { value: 0.05 },
            high: ScalarSource::Value { value: 0.95 },
        },
        decision_interval_millis: 80,
        start_probability: 0.55,
        mean_duration_millis: 160,
        duration_spread_millis: 40,
        attack_ratio: 0.15,
        decay_ratio: 0.25,
    }];
    random.speed = DynamicSpeed::Fixed {
        duration_millis: 640,
    };
    random.phase.ordering = PhaseOrdering::RandomEachLoop { seed: 0x5a18 };
    [pwm, middle, random]
}

struct BenchmarkSources;

impl ScalarSourceResolver for BenchmarkSources {
    fn current(&self, _: FixtureId, _: &AttributeKey) -> Option<f32> {
        Some(0.5)
    }

    fn preset(&self, preset_id: &str, _: FixtureId, _: &AttributeKey) -> Option<f32> {
        (preset_id == "benchmark:1").then_some(0.72)
    }
}

fn programmer_assignments(
    fixtures: &[FixtureId],
    fixture_footprint: u16,
) -> impl Iterator<Item = (FixtureId, AttributeKey, AttributeValue)> + '_ {
    let animated_slot = animated_slot(fixture_footprint);
    fixtures
        .iter()
        .enumerate()
        .flat_map(move |(fixture_index, fixture_id)| {
            (0..fixture_footprint)
                .filter(move |slot| {
                    *slot != animated_slot
                        && (fixture_index + usize::from(*slot)) % PROGRAMMER_ASSIGNMENT_DIVISOR == 0
                })
                .map(move |slot| {
                    (
                        *fixture_id,
                        slot_attribute(slot),
                        AttributeValue::Normalized(0.9),
                    )
                })
        })
}

fn static_slots(fixture_footprint: u16) -> impl Iterator<Item = u16> {
    let animated_slot = animated_slot(fixture_footprint);
    (0..fixture_footprint).filter(move |slot| *slot != animated_slot)
}

pub(super) const fn animated_slot(fixture_footprint: u16) -> u16 {
    fixture_footprint - 1
}

fn routes(
    universes: u16,
    selection: ProtocolSelection,
    loopback_destination: Option<SocketAddr>,
) -> Vec<OutputRoute> {
    (1..=universes)
        .flat_map(|universe| {
            selection
                .protocols()
                .iter()
                .map(move |protocol| OutputRoute {
                    target: Default::default(),
                    protocol: *protocol,
                    logical_universe: universe,
                    destination_universe: universe,
                    delivery_mode: loopback_destination.map(|_| DeliveryMode::Unicast),
                    destination: loopback_destination,
                    enabled: true,
                    minimum_slots: SLOTS_PER_UNIVERSE,
                })
        })
        .collect()
}

pub fn slot_attribute(slot: u16) -> AttributeKey {
    AttributeKey(format!("benchmark.slot.{slot:03}").into())
}

fn fixed_uuid(namespace: u64, value: u64) -> Uuid {
    Uuid::from_u128((u128::from(namespace) << 64) | u128::from(value))
}

#[cfg(test)]
#[path = "scenario_tests.rs"]
mod tests;
