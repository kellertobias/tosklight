use super::*;

// Only normalized physical playback levels are replaceable. A custom OSC
// mapping can fire a discrete action on every packet, even on a fader route.
pub(super) struct Sample {
    admission: osc_playback::OscInputAdmission,
    source: String,
    address: String,
    level: f32,
}

impl Sample {
    pub(super) fn read(
        state: &AppState,
        event: &ControlEvent,
        admission: &osc_playback::OscInputAdmission,
    ) -> Option<Self> {
        let ControlEvent::Osc {
            source: Some(source),
            address,
            arguments,
        } = event
        else {
            return None;
        };
        let [OscArgument::Float(level)] = arguments.as_slice() else {
            return None;
        };
        if !address.ends_with("/fader") || !(0.0..=1.0).contains(level) {
            return None;
        }
        let parts = address.trim_matches('/').split('/').collect::<Vec<_>>();
        let (_, index) = osc_playback::osc_playback_address(&parts)?;
        if parts[index] != "fader"
            || state
                .output
                .snapshot()
                .control_mappings
                .iter()
                .any(|m| m.matches(event))
        {
            return None;
        }
        Some(Self {
            admission: admission.clone(),
            source: source.clone(),
            address: address.clone(),
            level: *level,
        })
    }

    pub(super) fn same_control(&self, other: &Self) -> bool {
        self.admission.same_epoch(&other.admission)
            && self.source == other.source
            && self.address == other.address
    }

    pub(super) fn is_endpoint(&self) -> bool {
        self.level == 0.0 || self.level == 1.0
    }
}
