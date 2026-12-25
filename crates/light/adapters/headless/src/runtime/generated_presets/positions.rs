//! Automatic Position presets are static desk-space targets, not fitted Pan/Tilt channels.
//! The live resolver owns mount rotation, tracked points, calibration and physical copies.
use super::*;
use light_core::programming::{PositionIntent, ProgrammingOwner, TargetReference};

pub(super) fn positions(
    snapshot: &EngineSnapshot,
    selected: &HashSet<light_core::FixtureId>,
    engine: &light_engine::Engine,
) -> Result<Vec<GeneratedProfilePreset>, String> {
    let mut heads = Vec::new();
    for fixture in snapshot.fixtures.iter() {
        let whole = selected.is_empty() || selected.contains(&fixture.fixture_id);
        let owners = std::iter::once(fixture.fixture_id)
            .chain(fixture.logical_heads.iter().map(|head| head.fixture_id));
        for owner in owners {
            // Lens ownership can differ from the head holding the native Pan/Tilt channels.
            if !(whole || selected.contains(&owner))
                || !engine.position_has_native_controls(snapshot, owner)
            {
                continue;
            }
            // The show compiler includes the rotated local head offset in these desk metres.
            let position = snapshot
                .dynamic_stage_positions
                .get(&owner)
                .filter(|p| p.x.is_finite() && p.y.is_finite())
                .map(|p| [p.x, p.y])
                .unwrap_or_else(|| {
                    [fixture.location.x, fixture.location.y].map(|mm| mm as f32 / 1000.0)
                });
            heads.push((owner, position));
        }
    }
    // A generation change makes capability reads fail closed. Never store a partial set.
    if !std::ptr::eq(snapshot, engine.snapshot().as_ref()) {
        return Err("the patch changed; retry Position preset generation".into());
    }
    if heads.is_empty() {
        return Ok(Vec::new());
    }

    // There is no stage boundary object. Use the selected movers' footprint, with a nominal
    // 10 × 6 m stage about the desk origin on any axis lacking a span (e.g. one truss).
    let (left, right) = extent(heads.iter().map(|(_, p)| p[0]), 5.0);
    let (front, back) = extent(heads.iter().map(|(_, p)| p[1]), 3.0);
    let center = (left + right) / 2.0;
    let middle = (front + back) / 2.0;
    let audience = front - (back - front);
    let floor = |x, y| PositionIntent::target(TargetReference::Origin, [x, y, 0.0]);
    let preset = |id: &str, name: &str, aim: &dyn Fn(f32) -> PositionIntent| {
        let values = heads
            .iter()
            .map(|&(owner, [x, _])| {
                let position = light_core::AttributeValue::Position(Arc::new(aim(x)));
                (
                    owner,
                    HashMap::from([(ProgrammingOwner::Position.key(), position)]),
                )
            })
            .collect();
        GeneratedProfilePreset {
            semantic_id: format!("position.{id}"),
            name: name.into(),
            family: light_programmer::PresetFamily::Position,
            values,
            universal_values: Default::default(),
        }
    };

    Ok(vec![
        preset("stage_center", "Stage Center", &|_| floor(center, middle)),
        preset("stage_left", "Stage Left", &|_| floor(left, middle)),
        preset("stage_right", "Stage Right", &|_| floor(right, middle)),
        preset("stage_back_center", "Stage Back Center", &|_| {
            floor(center, back)
        }),
        preset("stage_back_left", "Stage Back Left", &|_| floor(left, back)),
        preset("stage_back_right", "Stage Back Right", &|_| {
            floor(right, back)
        }),
        preset("home", "Home (50/50)", &|_| {
            PositionIntent::angles(0.0, 0.0)
        }),
        preset("stage_back", "Stage Back", &|x| floor(x, back)),
        preset("stage_front", "Stage Front", &|x| floor(x, front)),
        preset("blind", "Blind", &|x| {
            PositionIntent::target(TargetReference::Origin, [x, audience, 1.6])
        }),
        preset("over_audience", "Over Audience", &|x| {
            PositionIntent::target(TargetReference::Origin, [x, audience, 4.6])
        }),
        preset("fan", "Fan", &|x| floor(fan(x, left, right), front)),
        preset("cross_1", "Cross 1", &|x| floor(2.0 * center - x, back)),
        preset("cross_2", "Cross 2", &|x| floor(2.0 * center - x, middle)),
        preset("cross_3", "Cross 3", &|x| floor(2.0 * center - x, front)),
    ])
}

fn extent(values: impl Iterator<Item = f32>, nominal_half: f32) -> (f32, f32) {
    let (min, max) = values.fold((f32::INFINITY, f32::NEG_INFINITY), |(min, max), value| {
        (min.min(value), max.max(value))
    });
    if min < max {
        (min, max)
    } else {
        (-nominal_half, nominal_half)
    }
}

/// Each third spans the whole stage from left to right. At the two exact boundaries
/// favour the middle third so the boundary pair also fans out symmetrically.
fn fan(x: f32, left: f32, right: f32) -> f32 {
    let center = (left + right) / 2.0;
    let width = right - left;
    let spread = 3.0 * (x.clamp(left, right) - center);
    if spread.abs() <= width / 2.0 {
        center + spread
    } else {
        center + spread - spread.signum() * width
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::output_scheduler::physical_adapters::{
        color::profiles::{patched, rgbw},
        position::tests::{angles, moving_head, target},
    };
    use light_core::FixtureId;

    #[test]
    fn fan_spreads_each_third_left_to_right_and_keeps_center() {
        // An offset stage [-4, 8] with thirds centred on -2, 2 and 6.
        for center in [-2.0, 2.0, 6.0] {
            assert_eq!(fan(center - 1.0, -4.0, 8.0), -1.0);
            assert_eq!(fan(center, -4.0, 8.0), 2.0);
            assert_eq!(fan(center + 1.0, -4.0, 8.0), 5.0);
        }
        assert_eq!(fan(-4.0, -4.0, 8.0), -4.0);
        assert_eq!(fan(0.0, -4.0, 8.0), -4.0);
        assert_eq!(fan(4.0, -4.0, 8.0), 8.0);
        assert_eq!(fan(8.0, -4.0, 8.0), 8.0);
    }

    #[test]
    fn positions_use_selected_movers_only_and_store_semantic_targets() {
        let [left, right, ignored, fixed] = std::array::from_fn(|_| FixtureId::new());
        let mover = moving_head();
        let mut fixtures = vec![
            patched(&mover, left, 1),
            patched(&mover, right, 10),
            patched(&mover, ignored, 20),
            patched(&rgbw(), fixed, 30),
        ];
        for (index, fixture) in fixtures.iter_mut().enumerate() {
            fixture.fixture_number = Some(index as u32 + 1);
            fixture.location.x = [-4000, 8000, 30000, -30000][index];
            fixture.location.y = [-1000, 5000, 30000, -30000][index];
            fixture.location.z = 6000;
        }
        fixtures[0].universe = None;
        fixtures[0].address = None;
        let engine = Engine::new(ProgrammerRegistry::default());
        engine
            .replace_snapshot(EngineSnapshot {
                fixtures: fixtures.into(),
                ..Default::default()
            })
            .unwrap();
        let snapshot = engine.snapshot();
        let selected = HashSet::from([fixed, right, left]);
        let presets = positions(&snapshot, &selected, &engine).unwrap();
        assert_eq!(presets.len(), 15);
        let key = ProgrammingOwner::Position.key();
        for preset in &presets {
            assert_eq!(preset.family, light_programmer::PresetFamily::Position);
            assert!(preset.universal_values.is_empty());
            assert_eq!(preset.values.len(), 2);
            for owner in [left, right] {
                assert_eq!(preset.values[&owner].len(), 1);
                assert!(matches!(
                    preset.values[&owner][&key],
                    light_core::AttributeValue::Position(_)
                ));
            }
        }
        let value =
            |name, owner| &presets.iter().find(|p| p.name == name).unwrap().values[&owner][&key];
        for (name, point) in [
            ("Stage Center", [2., 2., 0.]),
            ("Stage Left", [-4., 2., 0.]),
            ("Stage Right", [8., 2., 0.]),
            ("Stage Back Center", [2., 5., 0.]),
            ("Stage Back Left", [-4., 5., 0.]),
            ("Stage Back Right", [8., 5., 0.]),
            ("Stage Back", [-4., 5., 0.]),
            ("Stage Front", [-4., -1., 0.]),
            ("Blind", [-4., -7., 1.6]),
            ("Over Audience", [-4., -7., 4.6]),
            ("Fan", [-4., -1., 0.]),
            ("Cross 1", [8., 5., 0.]),
            ("Cross 2", [8., 2., 0.]),
            ("Cross 3", [8., -1., 0.]),
        ] {
            assert_eq!(
                value(name, left),
                &target(TargetReference::Origin, point),
                "{name}"
            );
        }
        assert_eq!(value("Home (50/50)", left), &angles(0., 0.));
        assert_eq!(
            value("Cross 2", right),
            &target(TargetReference::Origin, [-4., 2., 0.])
        );
        assert!(
            positions(&snapshot, &HashSet::from([fixed]), &engine)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn logical_head_uses_its_own_stage_offset_and_single_row_fallback() {
        let mut profile = moving_head();
        profile.modes[0].heads[0].master_shared = false;
        let root = FixtureId::new();
        let child = FixtureId::new();
        let mut fixture = patched(&profile, root, 1);
        fixture.logical_heads.push(light_fixture::PatchedHead {
            profile_head_id: Some(profile.modes[0].heads[0].id),
            head_index: fixture.definition.heads[0].index,
            fixture_id: child,
        });
        let engine = Engine::new(ProgrammerRegistry::default());
        engine
            .replace_snapshot(EngineSnapshot {
                fixtures: vec![fixture].into(),
                dynamic_stage_positions: HashMap::from([(
                    child,
                    light_dynamics::SpatialPosition {
                        x: 1.,
                        y: 0.,
                        z: 5.,
                    },
                )])
                .into(),
                ..Default::default()
            })
            .unwrap();
        let snapshot = engine.snapshot();
        for id in [root, child] {
            let presets = positions(&snapshot, &HashSet::from([id]), &engine).unwrap();
            let fan = presets.iter().find(|p| p.name == "Fan").unwrap();
            assert_eq!(fan.values.len(), 1);
            assert_eq!(
                fan.values[&child][&ProgrammingOwner::Position.key()],
                target(TargetReference::Origin, [3., -3., 0.])
            );
        }
        engine.replace_snapshot(EngineSnapshot::default()).unwrap();
        assert!(positions(&snapshot, &HashSet::from([child]), &engine).is_err());
    }
}
