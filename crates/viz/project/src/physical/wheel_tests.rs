use super::default_model_tests::fixture;
use std::path::Path;
use viz_scene::SceneValues;

#[test]
fn auro_default_open_beam_and_every_index_of_a_fixed_colour_reach_the_lens() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../assets/fixture-library/cameo--auro-spot-z300.toskfixture");
    let profile = light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
    for mode in &profile.modes {
        let plan = crate::compile(&[fixture(profile.clone(), mode.id, 1.)]);
        let mut decoder = crate::Decoder::new(plan.bindings);
        let mut values = SceneValues::default();
        for wheel in [0, 2, 5, 6, 8, 11, 0] {
            let mut slots = [0; viz_dmx::DMX_SLOTS];
            slots[4..6].fill(255);
            slots[7] = wheel;
            let frame = viz_dmx::UniverseFrame {
                logical_universe: 1,
                slots,
                received_micros: 1,
                stale: false,
            };
            decoder.apply(&plan.scene, &[frame], &mut values, 0.);
            let lens = &values.emitters[0];
            assert_eq!(lens.intensity, 1.);
            assert_eq!(lens.shutter, 1.);
            assert!(
                lens.physical_color.unwrap().visible_complete,
                "{} at {wheel}",
                mode.name
            );
            if wheel <= 5 {
                assert!(lens.colour.iter().all(|v| *v > 0.99));
            } else {
                assert!(lens.colour[0] > 0.3 && lens.colour[1] < 0.01 && lens.colour[2] < 0.01);
            }
        }
    }
}

#[test]
fn shipped_colour_wheel_modes_light_at_their_native_defaults_with_dimmer_up() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library");
    let mut dark = Vec::new();
    let mut checked = 0;
    for file in std::fs::read_dir(dir).unwrap() {
        let path = file.unwrap().path();
        if path.extension().is_none_or(|ext| ext != "toskfixture") {
            continue;
        }
        let mut profile =
            light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
        light_fixture::apply_runtime_profile_compatibility(&mut profile);
        for mode in &profile.modes {
            if !mode
                .channels
                .iter()
                .any(|c| c.attribute.0.starts_with("color.wheel"))
            {
                continue;
            }
            let mut patch = fixture(profile.clone(), mode.id, 1.);
            patch.instances[0].split_patches = vec![(1, None)];
            let plan = crate::compile(&[patch]);
            let p = plan.bindings[0].physical.as_ref().unwrap().plan.clone();
            let raw: Vec<_> = mode
                .channels
                .iter()
                .map(|c| {
                    if c.attribute.is_intensity() {
                        c.resolution.max_raw()
                    } else {
                        c.default_raw
                    }
                })
                .collect();
            let sample = crate::NativeInstanceValues {
                fixture_id: p.fixture_id,
                instance_id: p.instance_id,
                native_identity: &p.native_identity,
                raw: &raw,
                owned_channels: None,
            };
            let mut values = SceneValues::default();
            let mut decoder = crate::Decoder::new(plan.bindings);
            assert_eq!(
                decoder.apply_native(&plan.scene, [sample], false, &mut values, 0.),
                plan.scene.emitters.len()
            );
            checked += 1;
            if !values
                .emitters
                .iter()
                .any(|e| e.colour.iter().any(|c| *c > 0.01) && e.intensity > 0.)
            {
                let v = &values.emitters[0];
                dark.push(format!(
                    "{} {}: {:?} {} {:?}",
                    profile.name, mode.name, v.colour, v.intensity, v.physical_color
                ));
            }
        }
    }
    assert!(dark.is_empty(), "{checked} modes, dark: {dark:#?}");
    assert!(checked >= 37);
}

#[test]
fn unmeasured_wheel_preview_respects_cmy_and_excludes_uv_and_motion() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../assets/fixture-library/claypaky--stage-zoom-1200.toskfixture");
    let mut profile = light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
    light_fixture::apply_runtime_profile_compatibility(&mut profile);
    let id = profile
        .modes
        .iter()
        .find(|mode| mode.name == "16-Channel")
        .unwrap()
        .id;
    let plan = crate::compile(&[fixture(profile, id, 1.)]);
    let mut decoder = crate::Decoder::new(plan.bindings);
    let mut values = SceneValues::default();
    for (wheel, cmy, expected) in [
        (0, [0; 3], [1.; 3]),
        (7, [255, 0, 0], [0., 1., 1.]),
        (0, [255; 3], [0.; 3]),
        (8, [0; 3], [0.; 3]),
        (88, [0; 3], [0.; 3]),
        (230, [0; 3], [0.; 3]),
    ] {
        let mut slots = [0; viz_dmx::DMX_SLOTS];
        slots[1] = wheel;
        slots[3] = 255;
        slots[13..16].copy_from_slice(&cmy);
        let frame = viz_dmx::UniverseFrame {
            logical_universe: 1,
            slots,
            received_micros: 1,
            stale: false,
        };
        decoder.apply(&plan.scene, &[frame], &mut values, 0.);
        let lens = &values.emitters[0];
        assert!(!lens.physical_color.unwrap().visible_complete);
        assert!(
            lens.colour
                .iter()
                .zip(expected)
                .all(|(v, e)| (v - e).abs() < 0.001),
            "wheel {wheel}, CMY {cmy:?}: {:?}",
            lens.colour
        );
    }
}

#[test]
fn shipped_prism_modes_park_open_at_home_and_through_every_off_range() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library");
    let mut checked = 0;
    for file in std::fs::read_dir(dir).unwrap() {
        let path = file.unwrap().path();
        if path.extension().is_none_or(|ext| ext != "toskfixture") {
            continue;
        }
        let mut profile =
            light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
        light_fixture::apply_runtime_profile_compatibility(&mut profile);
        for mode in &profile.modes {
            for channel in &mode.channels {
                let Some(number) = channel
                    .attribute
                    .0
                    .strip_prefix("prism.")
                    .and_then(|s| s.parse::<usize>().ok())
                else {
                    continue;
                };
                let patch = fixture(profile.clone(), mode.id, 1.);
                let index = number - 1;
                check_prism_dmx(&patch, channel, index);
                check_native_prism(patch, mode, channel, index);
                checked += 1;
            }
        }
    }
    assert!(checked >= 15, "only tested {checked} prism channels");
}

fn check_prism_dmx(
    patch: &crate::PatchedFixture,
    channel: &light_fixture::FixtureChannel,
    index: usize,
) {
    let plan = crate::compile(std::slice::from_ref(patch));
    let selection = plan.bindings[0].prism_wheels[index]
        .selection
        .as_ref()
        .unwrap();
    let addresses = selection.slots.clone();
    let mut decoder = crate::Decoder::new(plan.bindings);
    let mut values = SceneValues::default();
    decoder.initialize_motion(&plan.scene, &mut values);
    values.apply_physical_motion(0.1);
    assert_eq!(
        values.emitters[0].prism_wheels[index]
            .wheel_motion
            .visible_slot(),
        Some(0)
    );
    for function in &channel.functions {
        let inserted = match function.name.as_str() {
            "Open position (hole)" | "White" | "PRISM EXCLUDED" | "Prism off" => false,
            name if name.starts_with("Macro") => continue,
            _ => true,
        };
        for raw in [function.dmx_from, function.dmx_to, channel.default_raw] {
            let mut slots = [0; viz_dmx::DMX_SLOTS];
            for (slot, byte) in addresses.iter().rev().zip(raw.to_le_bytes()) {
                slots[usize::from(*slot) - 1] = byte;
            }
            let frame = viz_dmx::UniverseFrame {
                logical_universe: 1,
                slots,
                received_micros: 1,
                stale: false,
            };
            decoder.apply(&plan.scene, &[frame], &mut values, 0.);
            for _ in 0..100 {
                values.apply_physical_motion(0.02);
            }
            let slot = values.emitters[0].prism_wheels[index]
                .wheel_motion
                .visible_slot()
                .unwrap();
            assert_eq!(
                slot != 0,
                inserted && raw != channel.default_raw,
                "{} DMX {raw} ({})",
                patch.profile.name,
                function.name
            );
        }
    }
}

fn check_native_prism(
    mut patch: crate::PatchedFixture,
    mode: &light_fixture::FixtureMode,
    channel: &light_fixture::FixtureChannel,
    index: usize,
) {
    patch.instances[0].split_patches = vec![(1, None)];
    let plan = crate::compile(&[patch]);
    let p = plan.bindings[0].physical.as_ref().unwrap().plan.clone();
    let mut decoder = crate::Decoder::new(plan.bindings);
    let mut values = SceneValues::default();
    let mut raw: Vec<_> = mode.channels.iter().map(|c| c.default_raw).collect();
    let i = mode
        .channels
        .iter()
        .position(|c| c.id == channel.id)
        .unwrap();
    let inserted = channel.functions[1].dmx_from;
    for value in [channel.default_raw, inserted, channel.default_raw] {
        raw[i] = value;
        let sample = crate::NativeInstanceValues {
            fixture_id: p.fixture_id,
            instance_id: p.instance_id,
            native_identity: &p.native_identity,
            raw: &raw,
            owned_channels: None,
        };
        assert!(decoder.apply_native(&plan.scene, [sample], false, &mut values, 0.) > 0);
        for _ in 0..100 {
            values.apply_physical_motion(0.02);
        }
        let slot = values.emitters[0].prism_wheels[index]
            .wheel_motion
            .visible_slot()
            .unwrap();
        assert_eq!(slot != 0, value == inserted, "{} DMX {value}", mode.name);
    }
}
