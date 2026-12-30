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
fn shipped_colour_wheel_modes_show_their_native_defaults_with_dimmer_up() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library");
    let mut lit = 0;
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
            if values
                .emitters
                .iter()
                .any(|e| e.colour.iter().any(|c| *c > 0.01) && e.intensity > 0.)
            {
                lit += 1;
            } else {
                // A dimmer cannot open a closed wheel or supply a missing
                // filter measurement. Independently evaluate the profile so
                // missing head bindings cannot pass as an unknown colour.
                let model = p.color.as_ref().unwrap();
                let mut expected = model.create_output();
                model.evaluate(&raw, &mut expected).unwrap();
                assert!(!expected.is_empty());
                for lens in &values.emitters {
                    use light_fixture::forward::ColorForwardFlags as Flags;
                    let state = lens.physical_color.unwrap();
                    assert!(
                        expected.iter().any(|path| {
                            path.known_xyz.y == 0.
                                && u32::from(path.flags.0) == state.flags
                                && (path.visible_complete
                                    || path.flags.contains(Flags::UNKNOWN_FILTER)
                                    || path.flags.contains(Flags::UNMODELED_CONTROL))
                        }),
                        "{} {}: {state:?}",
                        profile.name,
                        mode.name
                    );
                }
            }
        }
    }
    assert!(checked >= 1866, "only checked {checked} wheel modes");
    assert!(lit >= 1749, "{lit} of {checked} wheel modes lit");
}

#[test]
fn shared_wheel_reaches_both_auxiliary_heads_and_a_closed_wheel_stays_dark_until_opened() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library");
    for (file, heads, changes) in [
        (
            "cameo--auro-spot-300.toskfixture",
            2,
            [(0, [1., 1., 1.]), (11, [1., 0., 0.]), (0, [1., 1., 1.])],
        ),
        (
            "abstract--twister-4.toskfixture",
            1,
            [(0, [0.; 3]), (10, [1.; 3]), (9, [0.; 3])],
        ),
    ] {
        let mut profile =
            light_fixture::read_fixture_package(&std::fs::read(dir.join(file)).unwrap()).unwrap();
        light_fixture::apply_runtime_profile_compatibility(&mut profile);
        let mode = &profile.modes[0];
        let wheel = mode
            .channels
            .iter()
            .position(|c| &*c.attribute.0 == "color.wheel.1")
            .unwrap();
        let mut raw: Vec<_> = mode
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
        let mut patch = fixture(profile.clone(), mode.id, 1.);
        patch.instances[0].split_patches = vec![(1, None)];
        let plan = crate::compile(&[patch]);
        let p = plan.bindings[0].physical.as_ref().unwrap().plan.clone();
        let mut decoder = crate::Decoder::new(plan.bindings);
        let mut values = SceneValues::default();
        for (slot, expected) in changes {
            raw[wheel] = slot;
            let sample = crate::NativeInstanceValues {
                fixture_id: p.fixture_id,
                instance_id: p.instance_id,
                native_identity: &p.native_identity,
                raw: &raw,
                owned_channels: None,
            };
            assert_eq!(
                decoder.apply_native(&plan.scene, [sample], false, &mut values, 0.),
                heads
            );
            for lens in &values.emitters {
                assert!(
                    lens.colour
                        .iter()
                        .zip(expected)
                        .all(|(v, e)| (v - e).abs() < 0.01),
                    "{file} at {slot}: {:?}",
                    lens.colour
                );
            }
        }
    }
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
                check_prism_dmx(&patch, mode, channel, index);
                check_native_prism(patch, mode, channel, index);
                checked += 1;
            }
        }
    }
    assert!(checked >= 15, "only tested {checked} prism channels");
}

// A head's own selection overrides the shared channel of the same name.
// Still drive the shared address to verify it leaves that head at home.
fn effective_prism<'a>(
    mode: &'a light_fixture::FixtureMode,
    channel: &'a light_fixture::FixtureChannel,
) -> &'a light_fixture::FixtureChannel {
    if mode
        .heads
        .iter()
        .any(|head| head.id == channel.head_id && head.master_shared)
    {
        let mut heads = mode.heads.iter().filter(|head| !head.master_shared);
        if let Some(head) = heads.next()
            && heads.next().is_none()
            && let Some(local) = mode
                .channels
                .iter()
                .find(|c| c.head_id == head.id && c.attribute == channel.attribute)
        {
            return local;
        }
    }
    channel
}

// Imported modes can repeat a wheel number on separately controlled heads.
fn prism_emitter(
    bindings: &[crate::EmitterBinding],
    channel: &light_fixture::FixtureChannel,
    index: usize,
    native: bool,
) -> usize {
    bindings
        .iter()
        .position(|binding| {
            let binding = if native {
                &*binding.physical.as_ref().unwrap().native_binding
            } else {
                binding
            };
            binding
                .prism_wheels
                .get(index)
                .and_then(|wheel| wheel.selection.as_ref())
                .and_then(|reference| reference.functions.first())
                .is_some_and(|function| function.id == channel.functions[0].id)
        })
        .unwrap_or_else(|| {
            panic!(
                "missing binding for {} ({})",
                channel.attribute.0, channel.id
            )
        })
}

// Exercise both ends of every band, including repeated open ranges, with
// a return home after each. Continuous controls also need a mid-travel sample.
fn prism_samples(channel: &light_fixture::FixtureChannel) -> Vec<u32> {
    let mut samples = vec![channel.default_raw];
    for function in &channel.functions {
        samples.extend([
            function.dmx_from,
            function.dmx_from + (function.dmx_to - function.dmx_from) / 2,
            function.dmx_to,
            channel.default_raw,
        ]);
    }
    samples.dedup();
    samples
}

fn assert_prism(
    wheel: &viz_scene::OpticalWheelValues,
    channel: &light_fixture::FixtureChannel,
    raw: u32,
    name: &str,
) {
    let visible = wheel.wheel_motion.visible_slot();
    let function = channel
        .functions
        .iter()
        .find(|f| (f.dmx_from..=f.dmx_to).contains(&raw))
        .unwrap();
    if channel.functions.len() == 1
        && matches!(
            function.behavior,
            light_fixture::ChannelFunctionBehavior::Continuous { .. }
        )
    {
        assert_eq!(visible, None, "{name} proportional prism DMX {raw}");
        let level = raw as f32 / channel.resolution.max_raw() as f32;
        let expected = if channel.invert { 1. - level } else { level };
        assert!((wheel.position - expected).abs() < 1e-6, "{name} DMX {raw}");
        return;
    }
    let label = function.name.to_ascii_lowercase();
    let open = match label.as_str() {
        "open"
        | "open position (hole)"
        | "open (white)"
        | "open/hole"
        | "white"
        | "white light"
        | "white, no prism"
        | "off"
        | "none"
        | "nothing"
        | "no effect"
        | "no function"
        | "no prism"
        | "prism excluded"
        | "prism off"
        | "prism open"
        | "prism out"
        | "prism disabled"
        | "prism effect off"
        | "prism off, col 2 on"
        | "prism swing out"
        | "swing out"
        | "simple"
        | "single spot"
        | "unused"
        | "reserved" => true,
        // The Fuze's first range explicitly inserts the prism before its off range.
        "prism on" => false,
        _ => function.dmx_from == 0,
    };
    assert_eq!(
        visible.map(|slot| slot == 0),
        Some(open),
        "{name} {} DMX {raw} ({})",
        channel.attribute.0,
        function.name,
    );
}

fn check_prism_dmx(
    patch: &crate::PatchedFixture,
    mode: &light_fixture::FixtureMode,
    channel: &light_fixture::FixtureChannel,
    index: usize,
) {
    let plan = crate::compile(std::slice::from_ref(patch));
    let active = effective_prism(mode, channel);
    let emitter = prism_emitter(&plan.bindings, active, index, false);
    let i = mode
        .channels
        .iter()
        .position(|c| c.id == channel.id)
        .unwrap();
    let physical = plan.bindings[emitter].physical.as_ref().unwrap();
    let addresses = physical.plan.channels[i].as_ref().unwrap().slots.clone();
    let mut decoder = crate::Decoder::new(plan.bindings);
    let mut values = SceneValues::default();
    decoder.initialize_motion(&plan.scene, &mut values);
    values.apply_physical_motion(0.1);
    // Discrete wheels start parked. A profile that explicitly starts with
    // an inserted prism then travels to its declared initial position.
    if active.functions.len() > 1 {
        assert_eq!(
            values.emitters[emitter].prism_wheels[index]
                .wheel_motion
                .visible_slot(),
            Some(0),
            "{} at startup",
            patch.profile.name,
        );
    }
    for _ in 0..100 {
        values.apply_physical_motion(0.02);
    }
    assert_prism(
        &values.emitters[emitter].prism_wheels[index],
        active,
        active.default_raw,
        &patch.profile.name,
    );
    for raw in prism_samples(channel) {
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
        assert_prism(
            &values.emitters[emitter].prism_wheels[index],
            active,
            if active.id == channel.id {
                raw
            } else {
                active.default_raw
            },
            &patch.profile.name,
        );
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
    let active = effective_prism(mode, channel);
    let emitter = prism_emitter(&plan.bindings, active, index, true);
    let p = plan.bindings[emitter]
        .physical
        .as_ref()
        .unwrap()
        .plan
        .clone();
    let mut decoder = crate::Decoder::new(plan.bindings);
    let mut values = SceneValues::default();
    let mut raw: Vec<_> = mode.channels.iter().map(|c| c.default_raw).collect();
    let i = mode
        .channels
        .iter()
        .position(|c| c.id == channel.id)
        .unwrap();
    for value in prism_samples(channel) {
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
        assert_prism(
            &values.emitters[emitter].prism_wheels[index],
            active,
            if active.id == channel.id {
                value
            } else {
                active.default_raw
            },
            &mode.name,
        );
    }
}
