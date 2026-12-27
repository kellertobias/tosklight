//! Only the Fixture Sheet reader decodes wheel positions. No work is added to output ticks.
use super::*;
use light_core::FixtureId;
use light_engine::{Engine, EngineSnapshot, PhysicalForwardFrame};
use light_fixture::{ColorSystem, ColorWheelSlot, FixtureMode};
use light_wire::v2::visualization::FixtureSheetColorWheelSlot;

pub(super) fn slots(
    engine: &Engine,
    snapshot: &EngineSnapshot,
    generation: u64,
    physical: &PhysicalForwardFrame,
    ids: &HashSet<Uuid>,
) -> Vec<FixtureSheetColorWheelSlot> {
    let wanted = ids.iter().copied().map(FixtureId).collect();
    let (active, heads) = engine.color_report_heads(Some(&wanted));
    if generation != active {
        return Vec::new();
    }
    let roots: HashSet<_> = heads.iter().map(|head| head.fixture_id).collect();
    if roots.is_empty() {
        return Vec::new();
    }
    let modes: HashMap<_, _> = snapshot
        .fixtures
        .iter()
        .filter(|fixture| roots.contains(&fixture.fixture_id))
        .filter_map(|fixture| {
            let profile = fixture.definition.profile_snapshot.as_deref()?;
            let mode = profile.mode(fixture.definition.mode_id?)?;
            Some((fixture.fixture_id, mode))
        })
        .collect();
    let mut instances = HashMap::<_, Vec<&[u32]>>::new();
    for instance in &physical.instances {
        if roots.contains(&instance.fixture_id) {
            let copies = instances.entry(instance.fixture_id).or_default();
            if instance.complete {
                copies.push(instance.native_raw.as_ref());
            } else {
                // Incomplete copies cannot confirm a common slot.
                copies.push(&[]);
            }
        }
    }
    let mut rows = Vec::new();
    for head in heads {
        if !ids.contains(&head.owner.0) {
            continue;
        }
        let (Some(mode), Some(copies)) =
            (modes.get(&head.fixture_id), instances.get(&head.fixture_id))
        else {
            continue;
        };
        // Do not infer the parked slot from the requested XYZ. Only show a slot
        // all physical copies agree on, using the accepted native channel values.
        rows.extend(head_slots(mode, head.head_id, head.owner.0, copies));
    }
    rows
}

fn head_slots(
    mode: &FixtureMode,
    head_id: Uuid,
    owner: Uuid,
    copies: &[&[u32]],
) -> Vec<FixtureSheetColorWheelSlot> {
    if !mode
        .channels
        .iter()
        .any(|channel| channel.head_id == head_id && channel.attribute.0.starts_with("color.wheel"))
        && !mode.color_systems.iter().any(|system| {
            system.head_id == head_id && matches!(system.system, ColorSystem::DiscreteWheel { .. })
        })
    {
        return Vec::new();
    }
    let systems = mode.intent_color_systems(head_id);
    // RGB fixtures often use color.wheel.1 for a macro selector. Its parked
    // "No function" or "Colour mixing with RGB" range is not a physical filter.
    let inferred_macro = !mode
        .color_systems
        .iter()
        .any(|system| system.head_id == head_id)
        && systems
            .iter()
            .any(|system| matches!(system.system, ColorSystem::Additive { .. }));
    let mut rows = Vec::new();
    let mut ordinal = 0;
    for system in systems.iter() {
        let ColorSystem::DiscreteWheel { channel_id, slots } = &system.system else {
            continue;
        };
        ordinal += 1;
        let Some((index, channel)) = mode
            .channels
            .iter()
            .enumerate()
            .find(|(_, c)| c.id == *channel_id)
        else {
            continue;
        };
        let Some(raw) = copies.first().and_then(|copy| copy.get(index)) else {
            continue;
        };
        let Some((slot, filter)) = slots
            .iter()
            .enumerate()
            .find(|(_, s)| (s.dmx_from..=s.dmx_to).contains(raw))
        else {
            continue;
        };
        let hex = swatch(filter);
        if !filter.is_steady()
            || (inferred_macro && hex.is_none())
            || !copies.iter().all(|copy| {
                copy.get(index)
                    .is_some_and(|v| (filter.dmx_from..=filter.dmx_to).contains(v))
            })
        {
            continue;
        }
        let wheel = channel
            .attribute
            .0
            .strip_prefix("color.wheel.")
            .and_then(|suffix| suffix.parse().ok())
            .filter(|n| *n > 0)
            .unwrap_or(ordinal);
        rows.push(FixtureSheetColorWheelSlot {
            fixture_id: owner,
            wheel,
            slot: slot as u32 + 1,
            name: filter.label.clone(),
            hex,
        });
    }
    rows
}

fn swatch(slot: &ColorWheelSlot) -> Option<String> {
    let (r, g, b) = light_core::xyz_to_srgb(slot.display_xyz()?);
    let [r, g, b] = [r, g, b].map(|n| (n * 255.).round() as u8);
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::output_scheduler::physical_adapters::color::profiles::patched;

    fn cameo() -> light_fixture::FixtureProfile {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../assets/fixture-library/cameo--auro-spot-z300.toskfixture");
        let mut profile =
            light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
        profile.modes.retain(|mode| mode.name == "17-Channel");
        light_fixture::apply_runtime_profile_compatibility(&mut profile);
        profile
    }

    #[test]
    fn reads_accepted_wheel_channels_only_for_current_and_watched_owners() {
        let profile = cameo();
        let root = FixtureId::new();
        let engine = Engine::new(light_programmer::ProgrammerRegistry::default());
        engine
            .replace_snapshot(EngineSnapshot {
                fixtures: vec![patched(&profile, root, 1)].into(),
                ..Default::default()
            })
            .unwrap();
        let frame = engine.render(Default::default()).unwrap();
        let read = |generation, id| {
            slots(
                &engine,
                &frame.source_snapshot,
                generation,
                &frame.physical,
                &HashSet::from([id]),
            )
        };
        let rows = read(frame.generation, root.0);
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].wheel, rows[0].slot), (1, 1));
        assert_eq!(rows[0].name, "Open");
        assert!(read(frame.generation + 1, root.0).is_empty());
        assert!(read(frame.generation, Uuid::new_v4()).is_empty());
    }

    #[test]
    fn inferred_color_macro_in_rgb_mode_does_not_claim_a_filter() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../assets/fixture-library/robe--robin-600x-ledwash.toskfixture");
        let profile = light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
        let mode = profile
            .modes
            .iter()
            .find(|mode| mode.name == "Mode 3")
            .unwrap();
        let raw = vec![0; mode.channels.len()];
        assert!(head_slots(mode, mode.heads[0].id, Uuid::new_v4(), &[&raw]).is_empty());
    }

    #[test]
    fn reports_one_based_profile_slot_and_withholds_motion_or_disagreeing_copies() {
        let profile = cameo();
        let mode = &profile.modes[0];
        let wheel = mode
            .channels
            .iter()
            .position(|c| &*c.attribute.0 == "color.wheel.1")
            .unwrap();
        let native = |raw| {
            let mut values = vec![0; mode.channels.len()];
            values[wheel] = raw;
            values
        };
        let owner = Uuid::new_v4();
        let read = |a, b| head_slots(mode, mode.heads[0].id, owner, &[&native(a), &native(b)]);
        let rows = read(24, 29);
        assert_eq!(
            rows,
            vec![FixtureSheetColorWheelSlot {
                fixture_id: owner,
                wheel: 1,
                slot: 5,
                name: "Yellow".into(),
                hex: Some("#ffff00".into()),
            }]
        );
        assert!(read(23, 24).is_empty());
        assert!(read(255, 255).is_empty());
    }
}
