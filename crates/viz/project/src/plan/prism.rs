//! A prism channel may have several DMX ranges for the same open beam, or use
//! a continuous range for the speed of an inserted prism. Resolve these once
//! at patch time, independently of any optional prism geometry.
use crate::binding::{ChannelRef, WheelTarget};
use light_fixture::{ChannelFunction, ChannelFunctionBehavior};
use viz_scene::OpticalWheelValues;

#[derive(Clone, Debug)]
pub(crate) struct PrismSlots(Box<[Band]>);

#[derive(Clone, Debug)]
struct Band {
    from: u32,
    to: u32,
    priority: i16,
    target: WheelTarget,
}

fn open_name(name: &str) -> bool {
    let name = name.trim().to_ascii_lowercase().replace(['_', '-'], " ");
    let name = name.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ');
    matches!(
        name,
        "off"
            | "open"
            | "clear"
            | "white"
            | "white light"
            | "white, no prism"
            | "open (white)"
            | "open/hole"
            | "nothing"
            | "none"
            | "out"
            | "swing out"
            | "single spot"
            | "simple"
            | "unused"
            | "reserved"
            | "excluded"
            | "no effect"
            | "no function"
            | "no prism"
            | "prism off"
            | "prism off, col 2 on"
            | "prism effect off"
            | "prism disabled"
            | "prism swing out"
            | "prism out"
            | "prism excluded"
            | "prism open"
            | "open position"
            | "open position (hole)"
    )
}

fn open(function: &ChannelFunction) -> bool {
    match &function.behavior {
        ChannelFunctionBehavior::Fixed {
            semantic_id, label, ..
        }
        | ChannelFunctionBehavior::Indexed {
            semantic_id, label, ..
        } => open_name(semantic_id) || open_name(label) || open_name(&function.name),
        ChannelFunctionBehavior::Continuous { .. } => open_name(&function.name),
        ChannelFunctionBehavior::Control { .. } => false,
    }
}

impl PrismSlots {
    pub(crate) fn compile(channel: &ChannelRef) -> Option<Self> {
        let mut functions: Vec<_> = channel
            .functions
            .iter()
            .filter(|f| !matches!(f.behavior, ChannelFunctionBehavior::Control { .. }))
            .map(|f| (f, open(f)))
            .collect();
        functions.sort_by_key(|(f, _)| f.dmx_from);
        if functions.len() > 1 {
            // Legacy selectors can start with an unnamed home band or a motor
            // stop instead of an explicit open slot. A stop later in a spin
            // range holds the inserted prism still and must not remove it.
            let explicit_open = functions.iter().any(|(_, open)| *open);
            let (first, parked) = &mut functions[0];
            if first.dmx_from == 0 && channel.default_raw <= first.dmx_to {
                *parked |= !explicit_open
                    || matches!(
                        first.name.trim().to_ascii_lowercase().as_str(),
                        "no rotation" | "no spin" | "stop"
                    );
            }
        }
        if !functions.iter().any(|(_, open)| *open) {
            // A single proportional control has no discrete slots.
            return None;
        }
        let count = 1 + functions.iter().filter(|(_, open)| !open).count();
        let motion = functions.iter().find_map(|(f, _)| f.angular_motion);
        let mut inserted = 0;
        let bands = functions
            .into_iter()
            .map(|(f, open)| {
                let slot = if open {
                    0
                } else {
                    inserted += 1;
                    inserted
                };
                Band {
                    from: f.dmx_from,
                    to: f.dmx_to,
                    priority: f.priority,
                    target: WheelTarget::new(slot, count, f.angular_motion.or(motion)),
                }
            })
            .collect();
        Some(Self(bands))
    }

    pub(crate) fn apply(&self, wheel: &mut OpticalWheelValues, raw: u32, channel: &ChannelRef) {
        let Some(band) = self
            .0
            .iter()
            .filter(|b| (b.from..=b.to).contains(&raw))
            .max_by_key(|b| b.priority)
        else {
            // A gap has no discrete target. Discard the previous band and use the raw control.
            wheel.position = channel.normalised_raw(raw);
            wheel.wheel_motion = Default::default();
            return;
        };
        let target = band.target;
        wheel.position = if target.index == 0 {
            0.
        } else {
            (target.index as f32 + 0.5) / target.count as f32
        };
        wheel.wheel_motion.set_target(
            target.index,
            target.count,
            target.max_speed,
            target.acceleration,
            target.deceleration,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use light_core::AttributeKey;

    #[test]
    fn explicit_open_wins_at_the_top_of_a_channel_and_in_an_overlapping_band() {
        let mut channel = ChannelRef {
            logical_universe: 1,
            slots: vec![1],
            max_raw: 255,
            invert: false,
            physical_min: 0.,
            physical_max: 1.,
            physical_unit: None,
            snap: true,
            default_raw: 255,
            functions: vec![],
        };
        let mut active =
            ChannelFunction::continuous("Prism inserted", AttributeKey("prism.2".into()), 255);
        active.dmx_to = 199;
        let mut open = active.clone();
        open.name = "Prism excluded".into();
        open.dmx_from = 200;
        open.dmx_to = 255;
        let mut other_open = open.clone();
        other_open.dmx_from = 40;
        other_open.dmx_to = 45;
        other_open.priority = 1;
        channel.functions = vec![open, other_open, active];
        let slots = PrismSlots::compile(&channel).unwrap();
        let mut wheel = OpticalWheelValues::default();
        for (raw, slot) in [
            (0, 1),
            (40, 0),
            (45, 0),
            (46, 1),
            (199, 1),
            (200, 0),
            (255, 0),
        ] {
            slots.apply(&mut wheel, raw, &channel);
            for _ in 0..100 {
                wheel.wheel_motion.advance(0.02);
            }
            assert_eq!(wheel.wheel_motion.visible_slot(), Some(slot), "DMX {raw}");
        }
    }
}
