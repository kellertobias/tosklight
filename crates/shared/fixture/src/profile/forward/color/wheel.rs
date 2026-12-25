//! A steady slot describes one filter over a range of native values. Profile recipes
//! commonly sample just its midpoint. Keep the actual DMX and fitter candidates intact.
use super::{Measurement, Path, recipe_hash};
use crate::{ColorSystem, FixtureMode, HeadOpticalPath};
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Clone, Debug)]
pub(super) struct Wheel {
    channel: usize,
    slots: Box<[(u32, u32, u32)]>,
}

impl Path {
    pub(super) fn compile_wheels(
        mode: &FixtureMode,
        path: &HeadOpticalPath,
        ids: &HashMap<Uuid, usize>,
    ) -> Box<[Wheel]> {
        if path.measurements.is_empty() || path.filters.is_empty() {
            return Box::default();
        }
        let systems = mode.intent_color_systems(path.head_id);
        let mut wheels = Vec::new();
        for system in systems.iter() {
            let ColorSystem::DiscreteWheel { channel_id, slots } = &system.system else {
                continue;
            };
            let Some(&channel) = ids.get(channel_id) else {
                continue;
            };
            let mut ranges = Vec::new();
            for slot in slots
                .iter()
                .filter(|s| s.is_steady() && s.dmx_from < s.dmx_to)
            {
                let center = slot.dmx_from + (slot.dmx_to - slot.dmx_from) / 2;
                // Only extend a whole-slot observation. A partial overlap with a different
                // function, split colour, wheel rotation or control never borrows its colour.
                let Some(function) = mode.channels[channel].functions.iter().find(|f| {
                    f.dmx_from <= slot.dmx_from
                        && slot.dmx_to <= f.dmx_to
                        && f.angular_motion
                            .is_none_or(|m| m.kind != crate::AngularMotionKind::AngularVelocity)
                }) else {
                    continue;
                };
                let sample = path
                    .measurements
                    .iter()
                    .flat_map(|m| &m.recipe)
                    .filter(|v| {
                        v.channel_id == *channel_id
                            && v.function_id == function.id
                            && (slot.dmx_from..=slot.dmx_to).contains(&v.raw)
                    })
                    .min_by_key(|v| (v.raw.abs_diff(center), v.raw));
                if let Some(sample) = sample {
                    ranges.push((slot.dmx_from, slot.dmx_to, sample.raw));
                }
            }
            if !ranges.is_empty() {
                ranges.sort_unstable();
                wheels.push(Wheel {
                    channel,
                    slots: ranges.into_boxed_slice(),
                });
            }
        }
        wheels.into_boxed_slice()
    }

    fn observation(&self, value: impl Fn(usize) -> u32) -> Option<&Measurement> {
        let hash = recipe_hash(self.controls.iter().map(|&i| (i, value(i))));
        self.measurements
            .get(&hash)?
            .iter()
            .find(|m| m.recipe.iter().all(|&(i, v)| value(i) == v))
    }

    pub(super) fn observed_color(&self, raw: &[u32], complete: bool) -> Option<&Measurement> {
        if self.measurements.is_empty() {
            return None;
        }
        // An exact recipe, including an installed calibration, always wins. Only fill
        // missing predictions. Preserve the other controls of a hybrid head verbatim.
        self.observation(|i| raw[i]).or_else(|| {
            if complete || self.wheels.is_empty() {
                return None;
            }
            self.observation(|i| {
                let value = raw[i];
                let Some(wheel) = self.wheels.iter().find(|w| w.channel == i) else {
                    return value;
                };
                let index = wheel.slots.partition_point(|&(_, end, _)| end < value);
                match wheel.slots.get(index) {
                    Some(&(start, _, sample)) if start <= value => sample,
                    _ => value,
                }
            })
        })
    }
}
