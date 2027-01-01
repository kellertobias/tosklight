use crate::light_benchmark::{
    arguments::{ProfileConfig, ProtocolSelection},
    scenario::{
        BenchmarkScenario, FixtureInventoryEntry, GROUP_ID, SLOTS_PER_UNIVERSE,
        ScenarioFixtureInventory,
    },
    semantic_programming::{
        SemanticBuild, intensity_starts, live_bench, set_semantic_bases, start_dynamics,
    },
    semantic_runner::{LiveScenario, LiveWorkloadDescription, PendingStart},
    semantic_workload::OMITTED,
};
use chrono::{TimeZone, Utc};
use light_core::{AttributeKey, AttributeValue, CueListId, FixtureId, ManualClock, SessionId};
use light_engine::{Engine, EnginePlaybackCommand, EngineSnapshot, PlaybackAction};
use light_fixture::{
    FixtureDefinition, PatchedFixture, PatchedHead, SplitPatch, read_fixture_package,
};
use light_output::{DeliveryMode, OutputRoute};
use light_playback::{
    Cue, CueList, CueListMode, CueTrigger, FlashReleaseMode, GroupCueChange, IntensityPriorityMode,
    PlaybackButtonAction, PlaybackDefinition, PlaybackFaderMode, PlaybackFootprint, PlaybackTarget,
    RestartMode, WrapMode,
};
use light_programmer::{GroupDefinition, MAX_GROUP_RESOLVED_FIXTURES, ProgrammerRegistry};
use std::{fs, net::SocketAddr, path::Path, sync::Arc};
use uuid::Uuid;

const UNIVERSES: usize = 32;
/// TL-639 round 8: the performance targets name 8, 16 and 24 universes (24 × 512 parameters is
/// the ceiling). A sustained show of 8, 16 or 24 universes keeps the 32-universe mix in
/// proportion: every manufacturer quantity scales by `universes / 32` (exactly, for multiples
/// of 8) and the RGB PARs fill each universe.
const SCALED_UNIVERSES: [usize; 3] = [8, 16, 24];
const SUNSTRIP_QUANTITY: usize = 20;
const LEDWASH_QUANTITY: usize = 40;
const DLS_QUANTITY: usize = 32;
const LEDBEAM_QUANTITY: usize = 32;

pub(super) struct FixtureTemplate {
    pub(super) manufacturer: &'static str,
    pub(super) name: &'static str,
    pub(super) mode: &'static str,
    pub(super) definition: Arc<FixtureDefinition>,
}

pub(super) struct DemoTemplates {
    pub(super) sunstrip: Arc<FixtureTemplate>,
    pub(super) ledwash: Arc<FixtureTemplate>,
    pub(super) dls: Arc<FixtureTemplate>,
    pub(super) ledbeam: Arc<FixtureTemplate>,
    pub(super) rgb_three: Arc<FixtureTemplate>,
    pub(super) rgb_four: Arc<FixtureTemplate>,
}

#[derive(Clone, Copy)]
struct Quantities {
    sunstrip: usize,
    ledwash: usize,
    dls: usize,
    ledbeam: usize,
}

impl Quantities {
    fn for_universes(universes: usize) -> Self {
        let scale = |quantity: usize| quantity * universes / UNIVERSES;
        Self {
            sunstrip: scale(SUNSTRIP_QUANTITY),
            ledwash: scale(LEDWASH_QUANTITY),
            dls: scale(DLS_QUANTITY),
            ledbeam: scale(LEDBEAM_QUANTITY),
        }
    }
}

struct DemoLayout {
    templates: DemoTemplates,
    universes: Vec<Vec<Arc<FixtureTemplate>>>,
    quantities: Quantities,
    manufacturer_fixture_slots: usize,
    rgb_three_count: usize,
    rgb_four_count: usize,
}

impl FixtureTemplate {
    /// `semantic` applies the runtime profile compatibility the real patch compiler applies, so
    /// derived Color and Position models exist exactly as on a desk. The legacy workloads keep
    /// the raw resolved definition they were baselined with.
    pub(super) fn load_with(
        package_dir: &Path,
        manufacturer: &'static str,
        name: &'static str,
        mode: &'static str,
        package: &'static str,
        semantic: bool,
    ) -> Result<Self, String> {
        let path = package_dir.join(package);
        let bytes = fs::read(&path)
            .map_err(|error| format!("read fixture package {}: {error}", path.display()))?;
        let mut profile = read_fixture_package(&bytes)
            .map_err(|error| format!("load fixture package {}: {error}", path.display()))?;
        if profile.manufacturer != manufacturer || profile.name != name {
            return Err(format!(
                "{} contains {} {} instead of {manufacturer} {name}",
                path.display(),
                profile.manufacturer,
                profile.name
            ));
        }
        profile.photograph_asset = None;
        profile.stage_icon_asset = None;
        profile.model_asset = None;
        if semantic {
            light_fixture::apply_runtime_profile_compatibility(&mut profile);
        }
        let mode_id = profile
            .modes
            .iter()
            .find(|candidate| candidate.name == mode)
            .map(|candidate| candidate.id)
            .ok_or_else(|| format!("{} has no mode named {mode}", path.display()))?;
        let definition = profile
            .resolved_definition(mode_id)
            .map_err(|error| format!("resolve {manufacturer} {name} {mode}: {error}"))?;
        Ok(Self {
            manufacturer,
            name,
            mode,
            definition: Arc::new(definition),
        })
    }

    pub(super) fn footprint(&self) -> u16 {
        self.definition.footprint
    }

    pub(super) fn inventory(&self, quantity: usize) -> FixtureInventoryEntry {
        FixtureInventoryEntry {
            manufacturer: self.manufacturer.into(),
            name: self.name.into(),
            mode: self.mode.into(),
            quantity,
            footprint: self.footprint(),
            dmx_slots: quantity * usize::from(self.footprint()),
        }
    }
}

pub(super) fn load_templates_with(
    package_dir: &Path,
    semantic: bool,
) -> Result<DemoTemplates, String> {
    Ok(DemoTemplates {
        sunstrip: Arc::new(FixtureTemplate::load_with(
            package_dir,
            "Showtec",
            "Sunstrip LED RGB 42206",
            "30 Channel",
            "showtec--sunstrip-led-rgb-42206.toskfixture",
            semantic,
        )?),
        ledwash: Arc::new(FixtureTemplate::load_with(
            package_dir,
            "ROBE",
            "Robin 600X LEDWash",
            "Mode 1",
            "robe--robin-600x-ledwash.toskfixture",
            semantic,
        )?),
        dls: Arc::new(FixtureTemplate::load_with(
            package_dir,
            "ROBE",
            "Robin DLS Profile",
            "Mode 1",
            "robe--robin-dls-profile.toskfixture",
            semantic,
        )?),
        ledbeam: Arc::new(FixtureTemplate::load_with(
            package_dir,
            "ROBE",
            "Robin LEDBeam 150",
            "Mode 1 – Standard 16-bit",
            "robe--robin-ledbeam-150.toskfixture",
            semantic,
        )?),
        rgb_three: Arc::new(FixtureTemplate::load_with(
            package_dir,
            "Generic",
            "RGB LED",
            "RGB virtual dimmer",
            "generic--rgb-led.toskfixture",
            semantic,
        )?),
        rgb_four: Arc::new(FixtureTemplate::load_with(
            package_dir,
            "Generic",
            "RGB LED",
            "RGBD 8-bit dimmer last",
            "generic--rgb-led.toskfixture",
            semantic,
        )?),
    })
}

pub fn build(
    config: ProfileConfig,
    protocol: ProtocolSelection,
    loopback_destination: Option<SocketAddr>,
    package_dir: &Path,
    semantic: Option<SemanticBuild>,
) -> Result<BenchmarkScenario, String> {
    let universes = usize::from(config.universes);
    if universes != UNIVERSES && !SCALED_UNIVERSES.contains(&universes) {
        return Err(
            "the sustained benchmark show requires 32 universes (the hard-floor profile) or 8, 16 or 24"
                .into(),
        );
    }
    let layout = prepare_layout(package_dir, semantic.is_some(), universes)?;

    let logical_start = benchmark_start();
    let clock = Arc::new(ManualClock::new(logical_start));
    let programmers = ProgrammerRegistry::with_clock(clock.clone());
    let session = SessionId(fixed_uuid(0x80, 1));
    programmers.start(session);
    let fixtures = patch_layout_fixtures(&layout.universes)?;
    let fixture_ids = fixtures
        .iter()
        .map(|fixture| fixture.fixture_id)
        .collect::<Vec<_>>();
    let programmable = fixtures
        .iter()
        .flat_map(|fixture| {
            std::iter::once(fixture.fixture_id)
                .chain(fixture.logical_heads.iter().map(|head| head.fixture_id))
        })
        .collect::<Vec<_>>();
    let starts = semantic.map(|_| intensity_starts(&fixture_ids));
    let groups = demo_groups(&fixture_ids);
    let group_ids = groups
        .iter()
        .map(|group| group.id.clone())
        .collect::<Vec<_>>();
    let (cue_list, playback) = demo_playback_for_groups(&group_ids);
    let output_routes = routes(config.universes, protocol, loopback_destination);
    let packet_count = output_routes.len();
    let engine = Arc::new(Engine::new(programmers.clone()));
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: fixtures.into(),
            dynamics: starts
                .iter()
                .flatten()
                .map(|start| start.definition.clone())
                .collect::<Vec<_>>()
                .into(),
            cue_lists: vec![cue_list].into(),
            playback_pages: vec![light_playback::PlaybackPage {
                number: 1,
                name: "Benchmark".into(),
                assignments: std::collections::HashMap::from([(1, playback)]),
            }]
            .into(),
            routes: output_routes.into(),
            groups: groups.into(),
            revision: 1,
            ..Default::default()
        })
        .map_err(|error| error.to_string())?;
    engine
        .execute_playback(EnginePlaybackCommand::Playback {
            address: light_playback::PlaybackAddress::new(1, 1).expect("valid benchmark address"),
            activation_origin: None,
            control_source: light_playback::PlaybackControlSource {
                surface_id: "benchmark".into(),
                control_id: 1,
            },
            action: PlaybackAction::Go,
        })
        .map_err(|error| format!("activate sustained-show playback: {error}"))?;
    programmers.set_many(
        session,
        fixture_ids
            .iter()
            .enumerate()
            .filter(|(index, _)| index % 4 == 0)
            .map(|(_, fixture_id)| {
                (
                    *fixture_id,
                    AttributeKey::intensity(),
                    AttributeValue::Normalized(0.9),
                )
            }),
    );
    let live = match (semantic, starts) {
        (Some(options), Some(starts)) => Some(sustained_live(
            &engine,
            &programmers,
            session,
            options,
            starts,
            (&programmable, &fixture_ids),
        )?),
        _ => None,
    };

    Ok(BenchmarkScenario {
        engine,
        clock,
        logical_start,
        universes: config.universes,
        fixture_count: fixture_ids.len(),
        fixture_footprint: None,
        packet_count,
        fixture_inventory: layout.fixture_inventory(),
        expected_patched_slots: (1..=config.universes)
            .map(|universe| (universe, SLOTS_PER_UNIVERSE))
            .collect(),
        workload_tier: "sustained_release_floor",
        physical_instance_count: fixture_ids.len(),
        dynamic_definition_count: 4,
        animated_attribute_count: fixture_ids.len(),
        dynamic_lane_attributes: &["intensity"],
        dynamic_excluded_fixture_count: 0,
        active_ui_surfaces: &[],
        visualization_enabled: false,
        release_blocking: true,
        programmers,
        dynamic_attribute: AttributeKey::intensity(),
        dynamic_overlaps_static_or_programmer: true,
        programmer_assignment_fraction: "1/4 of physical fixtures",
        dynamic: live
            .is_none()
            .then(|| super::scenario::BenchmarkDynamic::intensity(&fixture_ids, logical_start)),
        live,
    })
}

fn prepare_layout(
    package_dir: &Path,
    semantic: bool,
    universe_count: usize,
) -> Result<DemoLayout, String> {
    let templates = load_templates_with(package_dir, semantic)?;
    let quantities = Quantities::for_universes(universe_count);
    let mut universes = (0..universe_count)
        .map(|_| Vec::<Arc<FixtureTemplate>>::new())
        .collect::<Vec<_>>();
    distribute(
        &mut universes,
        Arc::clone(&templates.sunstrip),
        quantities.sunstrip,
    );
    distribute(
        &mut universes,
        Arc::clone(&templates.ledwash),
        quantities.ledwash,
    );
    distribute(&mut universes, Arc::clone(&templates.dls), quantities.dls);
    distribute(
        &mut universes,
        Arc::clone(&templates.ledbeam),
        quantities.ledbeam,
    );
    let manufacturer_fixture_slots = universes
        .iter()
        .flatten()
        .map(|fixture| usize::from(fixture.footprint()))
        .sum::<usize>();
    let mut rgb_three_count = 0;
    let mut rgb_four_count = 0;
    for universe in &mut universes {
        let used = used_slots(universe);
        let remaining = usize::from(SLOTS_PER_UNIVERSE)
            .checked_sub(used)
            .ok_or_else(|| format!("sustained show overfilled a universe with {used} slots"))?;
        let (three_count, four_count) = rgb_fill_counts(remaining)?;
        rgb_three_count += three_count;
        rgb_four_count += four_count;
        universe.extend(std::iter::repeat_n(
            Arc::clone(&templates.rgb_three),
            three_count,
        ));
        universe.extend(std::iter::repeat_n(
            Arc::clone(&templates.rgb_four),
            four_count,
        ));
        if used_slots(universe) != usize::from(SLOTS_PER_UNIVERSE) {
            return Err("RGB PAR fill did not complete a universe".into());
        }
    }
    Ok(DemoLayout {
        templates,
        universes,
        quantities,
        manufacturer_fixture_slots,
        rgb_three_count,
        rgb_four_count,
    })
}

fn patch_layout_fixtures(
    universes: &[Vec<Arc<FixtureTemplate>>],
) -> Result<Vec<PatchedFixture>, String> {
    let mut fixture_number = 0_u32;
    let mut fixtures = Vec::new();
    for (universe_index, templates) in universes.iter().enumerate() {
        let universe = universe_index as u16 + 1;
        let mut address = 1_u16;
        for template in templates {
            fixture_number += 1;
            fixtures.push(patched_fixture(
                FixtureId(fixed_uuid(0x82, u64::from(fixture_number))),
                fixture_number,
                universe,
                address,
                template,
            ));
            address += template.footprint();
        }
        if address != SLOTS_PER_UNIVERSE + 1 {
            return Err(format!(
                "sustained show universe {universe} ended at address {address}"
            ));
        }
    }
    Ok(fixtures)
}

impl DemoLayout {
    fn fixture_inventory(&self) -> ScenarioFixtureInventory {
        let rgb_par_fill_slots = self.rgb_three_count
            * usize::from(self.templates.rgb_three.footprint())
            + self.rgb_four_count * usize::from(self.templates.rgb_four.footprint());
        ScenarioFixtureInventory {
            scenario: "mixed_manufacturer_sustained_show",
            entries: vec![
                self.templates.sunstrip.inventory(self.quantities.sunstrip),
                self.templates.ledwash.inventory(self.quantities.ledwash),
                self.templates.dls.inventory(self.quantities.dls),
                self.templates.ledbeam.inventory(self.quantities.ledbeam),
                self.templates.rgb_three.inventory(self.rgb_three_count),
                self.templates.rgb_four.inventory(self.rgb_four_count),
            ],
            manufacturer_fixture_slots: self.manufacturer_fixture_slots,
            rgb_par_fill_slots,
            total_slots: self.manufacturer_fixture_slots + rgb_par_fill_slots,
        }
    }
}

pub(super) fn benchmark_start() -> chrono::DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0)
        .single()
        .expect("benchmark timestamp is valid")
}

fn distribute(
    universes: &mut [Vec<Arc<FixtureTemplate>>],
    fixture: Arc<FixtureTemplate>,
    quantity: usize,
) {
    for index in 0..quantity {
        universes[index % universes.len()].push(Arc::clone(&fixture));
    }
}

fn used_slots(fixtures: &[Arc<FixtureTemplate>]) -> usize {
    fixtures
        .iter()
        .map(|fixture| usize::from(fixture.footprint()))
        .sum()
}

fn rgb_fill_counts(remaining: usize) -> Result<(usize, usize), String> {
    for four_count in 0..=remaining / 4 {
        let after_four = remaining - four_count * 4;
        if after_four.is_multiple_of(3) {
            return Ok((after_four / 3, four_count));
        }
    }
    Err(format!(
        "{remaining} remaining slots cannot be filled with 3- and 4-channel RGB PARs"
    ))
}

pub(super) fn patched_fixture(
    fixture_id: FixtureId,
    fixture_number: u32,
    universe: u16,
    address: u16,
    template: &FixtureTemplate,
) -> PatchedFixture {
    let logical_heads = template
        .definition
        .heads
        .iter()
        .filter(|head| !head.shared)
        .map(|head| PatchedHead {
            profile_head_id: None,
            head_index: head.index,
            fixture_id: FixtureId(fixed_uuid(
                0x85 + u64::from(head.index),
                u64::from(fixture_number),
            )),
        })
        .collect();
    let mut fixture = patched_definition(
        fixture_id,
        Some(fixture_number),
        format!("{} {}", template.name, fixture_number),
        template.definition.as_ref().clone(),
    );
    fixture.universe = Some(universe);
    fixture.address = Some(address);
    fixture.split_patches = vec![SplitPatch {
        split: 1,
        universe: Some(universe),
        address: Some(address),
    }];
    fixture.logical_heads = logical_heads;
    fixture
}

/// An unpatched fixture of `definition` at the stage origin, with every option at its default.
pub(super) fn patched_definition(
    fixture_id: FixtureId,
    fixture_number: Option<u32>,
    name: String,
    definition: FixtureDefinition,
) -> PatchedFixture {
    PatchedFixture {
        stage_position_set: true,
        model_scale: None,
        scenery_options: Default::default(),
        scenery_size_metres: None,
        fixture_id,
        fixture_number,
        virtual_fixture_number: None,
        name,
        definition,
        universe: None,
        address: None,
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
        move_in_black_enabled: false,
        move_in_black_delay_millis: 0,
        highlight_overrides: Default::default(),
        freeze: Default::default(),
    }
}

pub(super) fn demo_group(fixtures: &[FixtureId]) -> GroupDefinition {
    demo_group_with_id(GROUP_ID, fixtures)
}

fn demo_groups(fixtures: &[FixtureId]) -> Vec<GroupDefinition> {
    fixtures
        .chunks(MAX_GROUP_RESOLVED_FIXTURES)
        .enumerate()
        .map(|(index, fixtures)| {
            let id = if index == 0 {
                GROUP_ID.to_owned()
            } else {
                format!("{GROUP_ID}.{}", index + 1)
            };
            demo_group_with_id(&id, fixtures)
        })
        .collect()
}

fn demo_group_with_id(id: &str, fixtures: &[FixtureId]) -> GroupDefinition {
    GroupDefinition {
        id: id.into(),
        name: "Sustained benchmark-show fixtures".into(),
        fixtures: fixtures.to_vec(),
        programming: [(AttributeKey::intensity(), AttributeValue::Normalized(0.2))].into(),
        ..Default::default()
    }
}

pub(super) fn demo_playback() -> (CueList, PlaybackDefinition) {
    demo_playback_for_groups(&[GROUP_ID.to_owned()])
}

fn demo_playback_for_groups(group_ids: &[String]) -> (CueList, PlaybackDefinition) {
    let cue_list_id = CueListId(fixed_uuid(0x83, 1));
    let cue = Cue {
        id: fixed_uuid(0x84, 1),
        number: light_playback::CueNumber::from(1_u8),
        name: "Overlapping sustained-show intensity and Dynamic".into(),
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
        group_changes: group_ids
            .iter()
            .map(|group_id| GroupCueChange {
                preset_reference: None,
                replacement_projections: Default::default(),
                group_id: group_id.clone(),
                attribute: AttributeKey::intensity(),
                value: Some(AttributeValue::Normalized(0.6)),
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
        name: "Sustained benchmark-show playback".into(),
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
        name: "Sustained benchmark-show playback".into(),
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

pub(super) fn routes(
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

pub(super) fn fixed_uuid(namespace: u64, value: u64) -> Uuid {
    Uuid::from_u128((u128::from(namespace) << 64) | u128::from(value))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rgb_par_modes_fill_the_evenly_distributed_sustained_show() {
        assert_eq!(rgb_fill_counts(339).unwrap(), (113, 0));
        assert_eq!(rgb_fill_counts(376).unwrap(), (124, 1));
        assert_eq!(rgb_fill_counts(406).unwrap(), (134, 1));
        assert!(rgb_fill_counts(5).is_err());
    }

    #[test]
    fn shipped_profiles_build_the_exact_fully_packed_sustained_show() {
        let package_dir =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/fixture-library");
        let scenario = build(
            crate::light_benchmark::arguments::BenchmarkProfile::HardFloor.config(),
            ProtocolSelection::ArtNet,
            None,
            &package_dir,
            None,
        )
        .unwrap();

        assert_eq!(scenario.fixture_count, 4_148);
        assert_eq!(scenario.fixture_inventory.manufacturer_fixture_slots, 4_288);
        assert_eq!(scenario.fixture_inventory.rgb_par_fill_slots, 12_096);
        assert_eq!(scenario.fixture_inventory.total_slots, 32 * 512);
        let quantities = scenario
            .fixture_inventory
            .entries
            .iter()
            .map(|entry| (entry.name.as_str(), entry.mode.as_str(), entry.quantity))
            .collect::<Vec<_>>();
        assert_eq!(
            quantities,
            vec![
                ("Sunstrip LED RGB 42206", "30 Channel", 20),
                ("Robin 600X LEDWash", "Mode 1", 40),
                ("Robin DLS Profile", "Mode 1", 32),
                ("Robin LEDBeam 150", "Mode 1 – Standard 16-bit", 32),
                ("RGB LED", "RGB virtual dimmer", 4_000),
                ("RGB LED", "RGBD 8-bit dimmer last", 24),
            ]
        );
    }

    #[test]
    fn the_scaled_sustained_shows_keep_the_mix_in_proportion() {
        let package_dir =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/fixture-library");
        let mut config = crate::light_benchmark::arguments::BenchmarkProfile::HardFloor.config();
        config.universes = 24;
        let scenario = build(config, ProtocolSelection::ArtNet, None, &package_dir, None).unwrap();

        assert_eq!(scenario.fixture_count, 3_111);
        assert_eq!(scenario.fixture_inventory.total_slots, 24 * 512);
        let quantities = scenario
            .fixture_inventory
            .entries
            .iter()
            .map(|entry| entry.quantity)
            .collect::<Vec<_>>();
        assert_eq!(quantities, vec![15, 30, 24, 24, 3_000, 18]);
        for (universes, fixtures) in [(8, 1_037), (16, 2_074)] {
            config.universes = universes;
            let scenario =
                build(config, ProtocolSelection::ArtNet, None, &package_dir, None).unwrap();
            assert_eq!(scenario.fixture_count, fixtures);
            assert_eq!(
                scenario.fixture_inventory.total_slots,
                usize::from(universes) * 512
            );
        }
        config.universes = 12;
        assert!(build(config, ProtocolSelection::ArtNet, None, &package_dir, None).is_err());
    }
}

/// The typed-lane Live lane: semantic bases on every fixture and head, then the Intensity
/// Dynamics started, or (TL-641 `--start-latency`) left for the probe to start the first of them
/// on every fixture and logical head.
fn sustained_live(
    engine: &Arc<Engine>,
    programmers: &ProgrammerRegistry,
    session: SessionId,
    options: SemanticBuild,
    mut starts: Vec<crate::light_benchmark::semantic_programming::DynamicStart>,
    (programmable, fixture_ids): (&[FixtureId], &[FixtureId]),
) -> Result<LiveScenario, String> {
    set_semantic_bases(programmers, session, programmable)?;
    let pending_start = if options.defer_starts {
        // The show's keyframe wave runs from Current to a preset the Live lane has no source
        // for, so it never moves DMX. The probe's Start Now Dynamic is that wave's own Max/Min
        // sine (10-90 %), which changes every target from its first frame.
        for lane in &mut starts[0].definition.lanes {
            lane.legacy_mut()
                .ok_or("the sustained-show Dynamic has a legacy Intensity lane")?
                .mode = light_dynamics::DynamicLaneMode::MaxMin;
        }
        Some(PendingStart {
            session,
            definition: starts[0].definition.clone(),
            targets: fixture_ids.to_vec(),
        })
    } else {
        start_dynamics(programmers, session, &starts)?;
        None
    };
    let description = LiveWorkloadDescription {
        kind: "sustained_show_live_transaction",
        typed_lane_attributes: vec!["intensity".into()],
        semantic_base_targets: programmable.len(),
        started_dynamics: starts.len(),
        animated_targets: fixture_ids.len(),
        manifest_sha256: None,
        workload_id: None,
        expected_dirty_targets: None,
        expected_moving_points: None,
        harness_rig_height_mm: None,
        omitted_from_live_transaction: OMITTED,
    };
    let bench = live_bench(
        Arc::clone(engine),
        starts.into_iter().map(|start| start.definition),
        options.rate_hz,
        options.publish,
    )?;
    Ok(LiveScenario {
        bench,
        tracking: None,
        description,
        pending_start,
    })
}
