use super::*;
use crate::forward::CompiledColorForward;

#[test]
fn shipped_steady_wheel_slots_predict_the_same_colour_at_both_edges_and_at_default() {
    let dir =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library");
    let mut checked = 0;
    for file in std::fs::read_dir(dir).unwrap() {
        let file = file.unwrap().path();
        if file.extension().is_none_or(|ext| ext != "toskfixture") {
            continue;
        }
        let mut profile = crate::read_fixture_package(&std::fs::read(file).unwrap()).unwrap();
        apply_runtime_profile_compatibility(&mut profile);
        for mode in &profile.modes {
            let Some(model) = &mode.color_physical else {
                continue;
            };
            for (head, path) in model.paths.iter().enumerate() {
                if !matches!(path.source, OpticalSource::Fixed { .. }) {
                    continue;
                }
                for system in mode.intent_color_systems(path.head_id).iter() {
                    let ColorSystem::DiscreteWheel { channel_id, slots } = &system.system else {
                        continue;
                    };
                    checked += check_wheel(&profile, mode, head, path, *channel_id, slots);
                }
            }
        }
    }
    assert!(checked >= 100, "checked {checked} wheel values");
}

fn check_wheel(
    profile: &FixtureProfile,
    mode: &FixtureMode,
    head: usize,
    path: &HeadOpticalPath,
    channel_id: uuid::Uuid,
    slots: &[ColorWheelSlot],
) -> usize {
    let mut checked = 0;
    let channel = mode
        .channels
        .iter()
        .position(|c| c.id == channel_id)
        .unwrap();
    let forward = CompiledColorForward::compile(profile, mode.id, None)
        .unwrap()
        .unwrap();
    let mut output = forward.create_output();
    for measurement in &path.measurements {
        let Some(wheel) = measurement
            .recipe
            .iter()
            .find(|r| r.channel_id == channel_id)
        else {
            continue;
        };
        let Some(slot) = slots
            .iter()
            .find(|s| s.is_steady() && (s.dmx_from..=s.dmx_to).contains(&wheel.raw))
        else {
            continue;
        };
        let mut raw: Vec<_> = mode.channels.iter().map(|c| c.default_raw).collect();
        for v in &measurement.recipe {
            raw[mode
                .channels
                .iter()
                .position(|c| c.id == v.channel_id)
                .unwrap()] = v.raw;
        }
        for value in [
            slot.dmx_from,
            slot.dmx_to,
            mode.channels[channel].default_raw,
        ] {
            if !(slot.dmx_from..=slot.dmx_to).contains(&value) {
                continue;
            }
            raw[channel] = value;
            forward.evaluate(&raw, &mut output).unwrap();
            let context = format!("{} {} {} at {}", profile.name, mode.name, slot.label, value);
            assert!(output[head].visible_complete, "{context}");
            assert_eq!(output[head].known_xyz, measurement.xyz, "{context}");
            assert_eq!(
                output[head].data_quality, measurement.provenance.quality,
                "{context}"
            );
            checked += 1;
        }
    }
    checked
}
