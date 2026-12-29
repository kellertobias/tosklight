//! Pan/Tilt have no universal encoder bounds. Offer an absolute slider only for
//! an unambiguous, calibrated degree range. Mixed rigs retain relative nudges.
use super::*;
use light_fixture::{
    AngularMotionKind, CompiledPhysicalMapping, PatchedFixture, PositionAxisRole,
    PositionCalibrationContext,
};

#[derive(Default)]
pub(super) struct Limits {
    owners: HashMap<Uuid, usize>,
    ranges: HashMap<(usize, PositionAxisRole), Option<[f32; 2]>>,
}

impl Limits {
    pub(super) fn with_fixtures(snapshot: &EngineSnapshot) -> Self {
        let mut limits = Self::default();
        for (index, fixture) in snapshot.fixtures.iter().enumerate() {
            limits.owners.insert(fixture.fixture_id.0, index);
            for head in &fixture.logical_heads {
                limits.owners.insert(head.fixture_id.0, index);
            }
        }
        limits
    }

    pub(super) fn range(
        &mut self,
        snapshot: &EngineSnapshot,
        owners: &[Uuid],
        name: &str,
    ) -> Option<[f32; 2]> {
        let role = match name {
            "pan" => PositionAxisRole::Pan,
            "tilt" => PositionAxisRole::Tilt,
            _ => return None,
        };
        let mut ranges = owners.iter().map(|id| {
            let index = *self.owners.get(id)?;
            *self
                .ranges
                .entry((index, role))
                .or_insert_with(|| calibrated_range(snapshot.fixtures.get(index)?, role))
        });
        let first = ranges.next()??;
        ranges.all(|other| other == Some(first)).then_some(first)
    }
}

fn calibrated_range(fixture: &PatchedFixture, role: PositionAxisRole) -> Option<[f32; 2]> {
    let profile = fixture.definition.profile_snapshot.as_deref()?;
    let mode = profile.mode(fixture.definition.mode_id?)?;
    let model = mode.position_physical.as_ref()?;
    let context = PositionCalibrationContext::new(profile, mode.id).ok()??;
    let mut bounds = None;
    for binding in model.bindings.iter().filter(|binding| binding.role == role) {
        let channel = mode.channels.iter().find(|c| c.id == binding.channel_id)?;
        let function = channel
            .functions
            .iter()
            .find(|f| f.id == binding.function_id)?;
        if function.angular_motion?.kind != AngularMotionKind::AbsolutePosition {
            continue;
        }
        let mapping = CompiledPhysicalMapping::compile(channel, function).ok()??;
        let endpoints =
            [function.dmx_from, function.dmx_to].map(|dmx| mapping.physical_for_raw(dmx).physical);
        let instances = std::iter::once((
            &fixture.position_calibration,
            fixture.invert_pan,
            fixture.invert_tilt,
        ))
        .chain(fixture.multipatch.iter().map(|copy| {
            (
                &copy.position_calibration,
                copy.invert_pan,
                copy.invert_tilt,
            )
        }));
        for (calibration, pan, tilt) in instances {
            let axis = calibration
                .as_ref()
                .unwrap_or(&Default::default())
                .effective_axis(&context, binding.node_id, role, pan, tilt)
                .ok()?;
            let [a, b] = endpoints.map(|end| axis.physical_to_calibrated(end) as f32);
            let range = [a.min(b), a.max(b)];
            if !a.is_finite()
                || !b.is_finite()
                || a == b
                || bounds.is_some_and(|prev| prev != range)
            {
                return None;
            }
            bounds = Some(range);
        }
    }
    bounds
}
