//! Some lamps declare a wheel and optional CMY flags but no source spectrum.
//! Estimate only recognizable, stationary filters for the picture. The physical
//! result stays incomplete, and unknown, moving and blackout slots stay dark.
use light_fixture::{ColorSystem, FixtureMode, OpticalSource, forward::ColorForwardResult};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub(super) struct PreviewWheel {
    channel: usize,
    slots: Vec<(u32, u32, [f32; 3])>,
}

pub(super) fn compile(mode: &FixtureMode, head: Uuid) -> Option<Box<[PreviewWheel]>> {
    let path = mode
        .color_physical
        .as_ref()?
        .paths
        .iter()
        .find(|p| p.head_id == head)?;
    if matches!(path.source, OpticalSource::Additive { .. }) {
        return None;
    }
    let systems = mode.intent_color_systems(head);
    let mut wheels = Vec::new();
    for id in &path.controls {
        let channel = mode.channels.iter().position(|c| c.id == *id)?;
        let native = &mode.channels[channel];
        if matches!(
            &*native.fixture_attribute.0,
            "color.cyan" | "color.magenta" | "color.yellow"
        ) {
            continue;
        }
        let slots = systems.iter().find_map(|s| match &s.system {
            ColorSystem::DiscreteWheel { channel_id, slots } if channel_id == id => Some(slots),
            _ => None,
        })?;
        let slots = slots
            .iter()
            .filter(|s| s.is_steady())
            .filter_map(|s| {
                let names = format!("{} {}", s.label, s.semantic_id).to_ascii_lowercase();
                if [
                    "+",
                    "blackout",
                    "closed",
                    "uv",
                    "u.v.",
                    "ultraviolet",
                    "with hole",
                ]
                .iter()
                .any(|token| names.contains(token))
                    || native.functions.iter().any(|f| {
                        f.dmx_from <= s.dmx_to
                            && s.dmx_from <= f.dmx_to
                            && f.angular_motion.is_some_and(|motion| {
                                motion.kind == light_fixture::AngularMotionKind::AngularVelocity
                            })
                    })
                {
                    return None;
                }
                let rgb = if let Some(xyz) = s.display_xyz() {
                    super::display_linear_rgb([xyz.x, xyz.y, xyz.z])
                } else {
                    // A neutral wheel can be explicitly parked without naming a filter.
                    match s.label.trim().to_ascii_lowercase().as_str() {
                        "no function" | "no color" | "no colour" | "neutral" => [1.; 3],
                        _ => return None,
                    }
                };
                Some((s.dmx_from, s.dmx_to, rgb))
            })
            .collect();
        wheels.push(PreviewWheel { channel, slots });
    }
    (!wheels.is_empty()).then(|| wheels.into_boxed_slice())
}

pub(super) fn estimate(
    wheels: &[PreviewWheel],
    raw: &[u32],
    color: &ColorForwardResult,
    mut rgb: [f32; 3],
) -> Option<[f32; 3]> {
    if color.visible_complete || color.known_xyz.y != 0. || wheels.is_empty() {
        return None;
    }
    for wheel in wheels {
        let value = raw[wheel.channel];
        let (_, _, filter) = wheel
            .slots
            .iter()
            .find(|(from, to, _)| (*from..=*to).contains(&value))?;
        for (c, transmission) in rgb.iter_mut().zip(filter) {
            *c *= transmission;
        }
    }
    Some(rgb)
}
