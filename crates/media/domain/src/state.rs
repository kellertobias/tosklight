//! The authoritative state model and its reducer.
//!
//! The reducer is the only writer. Readers take immutable snapshots; nothing else mutates state,
//! and no adapter holds a lock on it.

use serde::{Deserialize, Serialize};

use crate::command::{
    Command, CommandKind, CommandSource, ControlOwnership, DMX_OWNERSHIP_TIMEOUT, Timestamp,
};
use crate::layer::LayerState;
use crate::master::MasterState;
use crate::output::OutputId;
use crate::personality::LayerPersonality;

/// One output's layers, master, and control ownership.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputState {
    pub id: OutputId,
    pub personality: LayerPersonality,
    /// Exactly as many layers as the personality controls. The legacy renderer always held eight
    /// while a flag changed how many DMX updated; here rendering, the API, the UI, CITP, and
    /// GDTF all read the same count.
    pub layers: Vec<LayerState>,
    pub master: MasterState,
    pub ownership: ControlOwnership,
    #[serde(skip)]
    local_dmx_master: Option<LocalDmxMaster>,
    #[serde(skip)]
    master_before_desk_playback: Option<MasterState>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct LocalDmxMaster {
    dimmer: f32,
    received_at: Timestamp,
}

impl OutputState {
    pub fn new(id: OutputId, personality: LayerPersonality) -> Self {
        Self {
            id,
            personality,
            layers: vec![LayerState::default(); usize::from(personality.layer_count())],
            master: MasterState::default(),
            ownership: ControlOwnership::default(),
            local_dmx_master: None,
            master_before_desk_playback: None,
        }
    }

    /// Composites the desk's temporary trim with the level authored by local playback.
    pub fn effective_master(&self, now: Timestamp) -> MasterState {
        let mut master = self.master;
        if !self.ownership.web_takeover
            && let Some(local) = self.local_dmx_master
            && now.since(local.received_at) < DMX_OWNERSHIP_TIMEOUT
        {
            master.dimmer *= local.dimmer;
        }
        master
    }

    fn is_stale_playback_frame(&self, command: &Command) -> bool {
        let changes_playback = matches!(
            command.kind,
            CommandKind::SetDmxMasterDimmer { .. } | CommandKind::SetDeskPlaybackFrame { .. }
        ) || (self.local_dmx_master.is_some()
            && matches!(command.kind, CommandKind::SetDmxFrame { .. }));
        changes_playback
            && command.source.is_external_dmx()
            && self
                .ownership
                .dmx
                .map(|activity| activity.last_seen)
                .into_iter()
                .chain(self.local_dmx_master.map(|local| local.received_at))
                .max()
                .is_some_and(|last| command.at < last)
    }

    pub fn layer(&self, index: usize) -> Option<&LayerState> {
        self.layers.get(index)
    }
}

/// Every output this process hosts.
///
/// The first release ships one output and this is still a collection, so adding output two never
/// means replacing singleton state.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub outputs: Vec<OutputState>,
}

impl MediaState {
    pub fn with_outputs(outputs: Vec<OutputState>) -> Self {
        Self { outputs }
    }

    pub fn output(&self, id: OutputId) -> Option<&OutputState> {
        self.outputs.iter().find(|output| output.id == id)
    }

    fn output_mut(&mut self, id: OutputId) -> Option<&mut OutputState> {
        self.outputs.iter_mut().find(|output| output.id == id)
    }
}

/// What the reducer did with a command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Applied {
    /// The command changed state.
    Changed,
    /// The command was valid and accepted, but state already said this.
    Unchanged,
    /// A live external DMX source owns the values this command wanted to write.
    RejectedNotOwner,
    /// The command addresses an output this process does not host.
    RejectedUnknownOutput,
    /// The command addresses a layer this output's personality does not have.
    RejectedUnknownLayer,
}

impl Applied {
    pub const fn is_accepted(self) -> bool {
        matches!(self, Self::Changed | Self::Unchanged)
    }
}

/// Applies one command. The single write path into [`MediaState`].
pub fn apply(state: &mut MediaState, command: &Command) -> Applied {
    let id = command.kind.output();

    // Ownership is decided before the state is touched, so a rejected command leaves no trace.
    let Some(output) = state.output(id) else {
        return Applied::RejectedUnknownOutput;
    };
    if !output.ownership.accepts(command) {
        return Applied::RejectedNotOwner;
    }

    let output = state.output_mut(id).expect("looked up immediately above");

    if output.is_stale_playback_frame(command) {
        return Applied::Unchanged;
    }
    let previous_ownership = output.ownership;
    if command.source.is_external_dmx()
        && !matches!(command.kind, CommandKind::SetDmxMasterDimmer { .. })
    {
        observe_external_owner(output, command);
    }

    match &command.kind {
        CommandKind::SetDmxFrame { frame, .. } => {
            apply_dmx_frame(output, frame, previous_ownership, false)
        }
        CommandKind::SetDeskPlaybackFrame { frame, .. } => {
            apply_dmx_frame(output, frame, previous_ownership, true)
        }
        CommandKind::SetDmxMasterDimmer { dimmer, .. } => {
            apply_local_master_trim(output, *dimmer, command.at)
        }
        CommandKind::SelectMedia { layer, address, .. } => {
            let Some(target) = output.layers.get_mut(*layer) else {
                return Applied::RejectedUnknownLayer;
            };
            changed_or_not(replace(&mut target.address, *address))
        }
        CommandKind::SetLayerDimmer { layer, dimmer, .. } => {
            let Some(target) = output.layers.get_mut(*layer) else {
                return Applied::RejectedUnknownLayer;
            };
            changed_or_not(replace(&mut target.dimmer, dimmer.clamp(0.0, 1.0)))
        }
        CommandKind::SetLayerControls {
            layer, controls, ..
        } => {
            let Some(target) = output.layers.get_mut(*layer) else {
                return Applied::RejectedUnknownLayer;
            };
            let mut changed = false;
            macro_rules! assign {
                ($field:ident) => {
                    if let Some(value) = controls.$field {
                        changed |= replace(&mut target.$field, value);
                    }
                };
            }
            assign!(address);
            assign!(play_mode);
            assign!(scale_x);
            assign!(scale_y);
            assign!(scaling_mode);
            assign!(position_x);
            assign!(position_y);
            assign!(rotation);
            assign!(dimmer);
            assign!(volume);
            assign!(tint);
            assign!(grayscale);
            assign!(speed_multiplier);
            assign!(playback_bpm);
            if let Some(value) = controls.blur {
                changed |= replace(&mut target.blur, value.clamp(0.0, 1.0));
            }
            if let Some(value) = controls.effects.clone() {
                changed |= replace(&mut target.effects, value);
            }
            if let Some(value) = controls.effect_banks {
                changed |= replace(&mut target.effect_banks, value);
            }
            assign!(blend);
            assign!(strobe_hz);
            assign!(in_point);
            assign!(out_point);
            assign!(visualizer_controls);
            assign!(visualizer_tuning);
            assign!(model);
            if let Some(value) = controls.mask_address {
                changed |= replace(&mut target.mask.address, value);
            }
            if let Some(value) = controls.mask_scale_x {
                changed |= replace(&mut target.mask.scale_x, value);
            }
            if let Some(value) = controls.mask_scale_y {
                changed |= replace(&mut target.mask.scale_y, value);
            }
            if let Some(value) = controls.mask_position_x {
                changed |= replace(&mut target.mask.position_x, value.clamp(-2.0, 2.0));
            }
            if let Some(value) = controls.mask_position_y {
                changed |= replace(&mut target.mask.position_y, value.clamp(-2.0, 2.0));
            }
            if let Some(value) = controls.mask_invert {
                changed |= replace(&mut target.mask.invert, value);
            }
            if let Some(value) = controls.mask_opacity {
                changed |= replace(&mut target.mask.opacity, value);
            }
            changed_or_not(changed)
        }
        CommandKind::ConfigureLayerEffects { layer, effects, .. } => {
            let Some(target) = output.layers.get_mut(*layer) else {
                return Applied::RejectedUnknownLayer;
            };
            changed_or_not(replace(&mut target.effects, effects.as_ref().clone()))
        }
        CommandKind::SetMasterControls { controls, .. } => apply_master_controls(output, controls),
        CommandKind::ResetLayer { layer, .. } => {
            let Some(target) = output.layers.get_mut(*layer) else {
                return Applied::RejectedUnknownLayer;
            };
            target.reset_trigger_id = target.reset_trigger_id.wrapping_add(1);
            Applied::Changed
        }
        CommandKind::TakeOverPlayback { take_over, .. } => apply_takeover(output, *take_over),
        CommandKind::SetSchedulerOwnership {
            active,
            dmx_silence_millis,
            ..
        } => apply_scheduler_ownership(output, *active, *dmx_silence_millis),
        CommandKind::ReportSourceStatus { layer, status, .. } => {
            let Some(target) = output.layers.get_mut(*layer) else {
                return Applied::RejectedUnknownLayer;
            };
            changed_or_not(replace(&mut target.source_status, *status))
        }
    }
}

fn observe_external_owner(output: &mut OutputState, command: &Command) {
    output.ownership.observe_dmx(command.source, command.at);
    if output.ownership.scheduler_active {
        output.ownership.scheduler_active = false;
        output.ownership.generation = output.ownership.generation.wrapping_add(1);
    }
}

fn apply_dmx_frame(
    output: &mut OutputState,
    frame: &crate::personality::DecodedFrame,
    previous_ownership: ControlOwnership,
    preserve_local_master: bool,
) -> Applied {
    let mut changed = output.ownership != previous_ownership;
    changed |= output.local_dmx_master.take().is_some();
    if preserve_local_master {
        if output.master_before_desk_playback.is_none() {
            output.master_before_desk_playback = Some(output.master);
            changed = true;
        }
    } else {
        changed |= output.master_before_desk_playback.take().is_some();
    }

    // Keep source progress and configured effects when the desk repeats the layer's address.
    for (existing, incoming) in output.layers.iter_mut().zip(&frame.layers) {
        let mut effects = existing.effects.clone();
        for (configured, wire) in effects.iter_mut().zip(&incoming.effects) {
            configured.mix = wire.mix;
        }
        let incoming = LayerState {
            source_status: existing.source_status,
            reset_trigger_id: existing.reset_trigger_id,
            effects,
            ..incoming.clone()
        };
        changed |= replace(existing, incoming);
    }
    changed |= replace(&mut output.master, frame.master);
    changed_or_not(changed)
}

fn apply_local_master_trim(output: &mut OutputState, dimmer: f32, at: Timestamp) -> Applied {
    if output.master_before_desk_playback.is_some() {
        restore_local_playback_homes(output);
    }
    let was_desk = output.ownership.dmx.take().is_some();
    let changed = replace(
        &mut output.local_dmx_master,
        Some(LocalDmxMaster {
            dimmer: dimmer.clamp(0.0, 1.0),
            received_at: at,
        }),
    );
    changed_or_not(was_desk || changed)
}

fn apply_scheduler_ownership(output: &mut OutputState, active: bool, silence: u64) -> Applied {
    if active && !output.ownership.scheduler_active {
        restore_local_playback_homes(output);
    }
    let previous = output.ownership;
    if output.ownership.scheduler_active != active {
        output.ownership.generation = output.ownership.generation.wrapping_add(1);
    }
    output.ownership.scheduler_active = active;
    output.ownership.scheduler_dmx_silence_millis = silence.max(2_500);
    changed_or_not(previous != output.ownership)
}

fn apply_takeover(output: &mut OutputState, take_over: bool) -> Applied {
    let previous = output.ownership;
    if take_over && output.ownership.scheduler_active {
        output.ownership.scheduler_active = false;
    }
    if take_over != output.ownership.web_takeover {
        output.ownership.generation = output.ownership.generation.wrapping_add(1);
    }
    if take_over && !output.ownership.web_takeover {
        restore_local_playback_homes(output);
    }
    output.ownership.web_takeover = take_over;
    changed_or_not(previous != output.ownership)
}

fn restore_local_playback_homes(output: &mut OutputState) {
    restore_empty_desk_homes(output);
    if let Some(authored) = output.master_before_desk_playback.take() {
        output.master = authored;
    }
}

fn restore_empty_desk_homes(output: &mut OutputState) {
    if output.ownership.dmx.is_some()
        && output.master.dimmer == 0.0
        && output.master.scale_x == -4.0
        && output.master.scale_y == -4.0
        && output.layers.iter().all(|layer| {
            layer.address == crate::address::MediaAddress::BLANK
                && layer.dimmer == 0.0
                && layer.scale_x == 0.0
                && layer.scale_y == 0.0
                && layer.position_x == -2.0
                && layer.position_y == -2.0
        })
    {
        // An empty desk universe overwrites the startup homes with invisible geometry.
        // Local playback should start from usable homes when no media look exists.
        output.master = MasterState::default();
        output.layers.fill(LayerState::default());
    }
}

/// Reduces a complete command batch without publishing a partially accepted action.
pub fn reduce_commands(
    current: &MediaState,
    commands: &[Command],
) -> Result<Option<MediaState>, Applied> {
    let mut next = current.clone();
    let mut changed = false;
    for command in commands {
        match apply(&mut next, command) {
            Applied::Changed => changed = true,
            Applied::Unchanged => {}
            refusal => return Err(refusal),
        }
    }
    Ok(changed.then_some(next))
}

fn apply_master_controls(
    output: &mut OutputState,
    controls: &crate::command::MasterControls,
) -> Applied {
    let mut next: MasterState = output.master;
    macro_rules! assign {
        ($field:ident) => {
            if let Some(value) = controls.$field {
                next.$field = value;
            }
        };
    }
    assign!(dimmer);
    assign!(volume);
    assign!(tint);
    assign!(flip_mirror);
    assign!(mask);
    assign!(scale_x);
    assign!(scale_y);
    assign!(scaling_mode);
    assign!(position_x);
    assign!(position_y);
    assign!(rotation);
    assign!(shaper);
    assign!(opacity_cycle);
    if let Some(value) = controls.mask_position_x {
        next.mask_position_x = value.clamp(-2.0, 2.0);
    }
    if let Some(value) = controls.mask_position_y {
        next.mask_position_y = value.clamp(-2.0, 2.0);
    }
    changed_or_not(replace(&mut output.master, next))
}

fn replace<T: PartialEq>(slot: &mut T, value: T) -> bool {
    if *slot == value {
        false
    } else {
        *slot = value;
        true
    }
}

const fn changed_or_not(changed: bool) -> Applied {
    if changed {
        Applied::Changed
    } else {
        Applied::Unchanged
    }
}

/// Marks the source unused when nothing external is sending, so the reducer's caller can tell a
/// quiet desk from a missing one.
pub const fn describe_source(source: CommandSource) -> &'static str {
    match source {
        CommandSource::ArtNet => "art-net",
        CommandSource::Sacn => "sacn",
        CommandSource::Web => "web",
        CommandSource::Scheduler => "scheduler",
        CommandSource::Internal => "internal",
        CommandSource::Recovery => "recovery",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::address::MediaAddress;
    use crate::command::Timestamp;
    use crate::layer::{EffectBankState, EffectSlot, SourceFailure, SourceStatus};
    use crate::master::BeatRatio;
    use crate::personality::decode::DecodedFrame;

    fn state(personality: LayerPersonality) -> (MediaState, OutputId) {
        let id = OutputId::new();
        (
            MediaState::with_outputs(vec![OutputState::new(id, personality)]),
            id,
        )
    }

    fn command(kind: CommandKind, source: CommandSource, millis: u64) -> Command {
        Command::new(kind, source, Timestamp::from_millis(millis))
    }

    #[test]
    fn local_takeover_homes_an_empty_dmx_frame_and_release_returns_to_dmx() {
        let (mut media, id) = state(LayerPersonality::EightLayers);
        let decoded =
            crate::personality::decode::frame(LayerPersonality::EightLayers, 1, &[0; 512]).unwrap();
        let packet = command(
            CommandKind::SetDmxFrame {
                output: id,
                frame: Box::new(decoded),
            },
            CommandSource::Sacn,
            1_000,
        );
        assert_eq!(apply(&mut media, &packet), Applied::Changed);
        let takeover = command(
            CommandKind::TakeOverPlayback {
                output: id,
                take_over: true,
            },
            CommandSource::Web,
            1_100,
        );
        assert_eq!(apply(&mut media, &takeover), Applied::Changed);
        let output = media.output(id).unwrap();
        assert_eq!(output.master, MasterState::default());
        assert!(
            output
                .layers
                .iter()
                .all(|layer| *layer == LayerState::default())
        );
        assert_eq!(apply(&mut media, &packet), Applied::RejectedNotOwner);
        assert_eq!(apply(&mut media, &takeover), Applied::Unchanged);
        apply(
            &mut media,
            &command(
                CommandKind::TakeOverPlayback {
                    output: id,
                    take_over: false,
                },
                CommandSource::Web,
                1_200,
            ),
        );
        assert_eq!(apply(&mut media, &packet), Applied::Changed);
        assert_eq!(media.output(id).unwrap().master.dimmer, 0.0);
    }

    #[test]
    fn local_takeover_preserves_a_selected_media_look() {
        let (mut media, id) = state(LayerPersonality::EightLayers);
        let mut decoded =
            crate::personality::decode::frame(LayerPersonality::EightLayers, 1, &[0; 512]).unwrap();
        decoded.layers[0].address = MediaAddress::new(1, 2);
        apply(
            &mut media,
            &command(
                CommandKind::SetDmxFrame {
                    output: id,
                    frame: Box::new(decoded),
                },
                CommandSource::Sacn,
                1_000,
            ),
        );
        let before = media.output(id).unwrap().clone();
        apply(
            &mut media,
            &command(
                CommandKind::TakeOverPlayback {
                    output: id,
                    take_over: true,
                },
                CommandSource::Web,
                1_100,
            ),
        );
        let after = media.output(id).unwrap();
        assert_eq!(after.layers, before.layers);
        assert_eq!(after.master, before.master);
        assert!(after.ownership.web_takeover);
    }

    #[test]
    fn an_output_holds_exactly_the_layers_its_personality_controls() {
        assert_eq!(
            OutputState::new(OutputId::new(), LayerPersonality::TwoLayers)
                .layers
                .len(),
            2
        );
        assert_eq!(
            OutputState::new(OutputId::new(), LayerPersonality::EightLayers)
                .layers
                .len(),
            8
        );
    }

    #[test]
    fn unchanged_dmx_values_still_publish_activity_and_allow_takeover() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        let output = media.output(id).unwrap();
        let frame = DecodedFrame {
            layers: output.layers.clone(),
            master: output.master,
        };
        let packet = |millis| {
            command(
                CommandKind::SetDmxFrame {
                    output: id,
                    frame: Box::new(frame.clone()),
                },
                CommandSource::Sacn,
                millis,
            )
        };
        assert_eq!(apply(&mut media, &packet(1_000)), Applied::Changed);
        assert!(media.output(id).unwrap().ownership.dmx.is_some());
        assert_eq!(apply(&mut media, &packet(1_100)), Applied::Changed);
        assert_eq!(
            apply(
                &mut media,
                &command(
                    CommandKind::TakeOverPlayback {
                        output: id,
                        take_over: true
                    },
                    CommandSource::Web,
                    1_200,
                )
            ),
            Applied::Changed
        );
        assert_eq!(apply(&mut media, &packet(1_300)), Applied::RejectedNotOwner);
    }

    #[test]
    fn a_command_for_an_unknown_output_is_refused() {
        let (mut media, _) = state(LayerPersonality::TwoLayers);
        let applied = apply(
            &mut media,
            &command(
                CommandKind::ResetLayer {
                    output: OutputId::new(),
                    layer: 0,
                },
                CommandSource::Web,
                0,
            ),
        );
        assert_eq!(applied, Applied::RejectedUnknownOutput);
    }

    #[test]
    fn a_command_for_a_layer_the_personality_lacks_is_refused() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        let applied = apply(
            &mut media,
            &command(
                CommandKind::ResetLayer {
                    output: id,
                    layer: 5,
                },
                CommandSource::Web,
                0,
            ),
        );
        assert_eq!(applied, Applied::RejectedUnknownLayer);
    }

    #[test]
    fn the_web_ui_selects_media_only_during_explicit_takeover() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        let select = |millis| {
            command(
                CommandKind::SelectMedia {
                    output: id,
                    layer: 0,
                    address: MediaAddress::new(1, 4),
                },
                CommandSource::Web,
                millis,
            )
        };

        assert_eq!(apply(&mut media, &select(0)), Applied::RejectedNotOwner);
        assert_eq!(
            apply(
                &mut media,
                &command(
                    CommandKind::TakeOverPlayback {
                        output: id,
                        take_over: true,
                    },
                    CommandSource::Web,
                    0,
                ),
            ),
            Applied::Changed
        );
        assert_eq!(apply(&mut media, &select(0)), Applied::Changed);
        assert_eq!(
            apply(&mut media, &select(1)),
            Applied::Unchanged,
            "already selected"
        );
        assert_eq!(
            media.output(id).unwrap().layers[0].address,
            MediaAddress::new(1, 4)
        );

        let frame = DecodedFrame {
            layers: vec![LayerState::default(); 2],
            master: MasterState::default(),
        };
        let dmx = command(
            CommandKind::SetDmxFrame {
                output: id,
                frame: Box::new(frame),
            },
            CommandSource::ArtNet,
            1_000,
        );
        assert_eq!(apply(&mut media, &dmx), Applied::RejectedNotOwner);
        assert_eq!(
            apply(
                &mut media,
                &command(
                    CommandKind::TakeOverPlayback {
                        output: id,
                        take_over: false,
                    },
                    CommandSource::Web,
                    999,
                ),
            ),
            Applied::Changed
        );
        assert_eq!(apply(&mut media, &dmx), Applied::Changed);

        let blocked = command(
            CommandKind::SelectMedia {
                output: id,
                layer: 0,
                address: MediaAddress::new(2, 2),
            },
            CommandSource::Web,
            1_100,
        );
        assert_eq!(apply(&mut media, &blocked), Applied::RejectedNotOwner);
        assert_eq!(
            media.output(id).unwrap().layers[0].address,
            MediaAddress::BLANK
        );
    }

    #[test]
    fn a_rejected_command_leaves_no_trace() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        let frame = DecodedFrame {
            layers: vec![LayerState::default(); 2],
            master: MasterState::default(),
        };
        apply(
            &mut media,
            &command(
                CommandKind::SetDmxFrame {
                    output: id,
                    frame: Box::new(frame),
                },
                CommandSource::Sacn,
                1_000,
            ),
        );
        let before = media.clone();

        apply(
            &mut media,
            &command(
                CommandKind::SetLayerDimmer {
                    output: id,
                    layer: 0,
                    dimmer: 0.25,
                },
                CommandSource::Web,
                1_100,
            ),
        );
        assert_eq!(media, before);
    }

    #[test]
    fn a_dmx_frame_does_not_overwrite_runtime_status_or_the_reset_trigger() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        apply(
            &mut media,
            &command(
                CommandKind::ReportSourceStatus {
                    output: id,
                    layer: 0,
                    status: SourceStatus::Failed {
                        failure: SourceFailure::MissingFile,
                    },
                },
                CommandSource::Internal,
                0,
            ),
        );
        apply(
            &mut media,
            &command(
                CommandKind::ResetLayer {
                    output: id,
                    layer: 0,
                },
                CommandSource::Web,
                1,
            ),
        );
        let trigger = media.output(id).unwrap().layers[0].reset_trigger_id;

        let frame = DecodedFrame {
            layers: vec![LayerState::default(); 2],
            master: MasterState::default(),
        };
        apply(
            &mut media,
            &command(
                CommandKind::SetDmxFrame {
                    output: id,
                    frame: Box::new(frame),
                },
                CommandSource::ArtNet,
                2,
            ),
        );

        let layer = &media.output(id).unwrap().layers[0];
        assert!(
            layer.source_status.is_failed(),
            "the wire must not clear a failure"
        );
        assert_eq!(layer.reset_trigger_id, trigger);
    }

    #[test]
    fn a_dmx_frame_controls_effect_mix_without_erasing_the_configured_effect() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        let configured = EffectSlot::analog_tv();
        media.output_mut(id).unwrap().layers[0].effects[1] = configured.clone();
        let mut incoming = LayerState::default();
        incoming.effects[1].mix = 0.4;

        assert_eq!(
            apply(
                &mut media,
                &command(
                    CommandKind::SetDmxFrame {
                        output: id,
                        frame: Box::new(DecodedFrame {
                            layers: vec![incoming, LayerState::default()],
                            master: MasterState::default(),
                        }),
                    },
                    CommandSource::ArtNet,
                    1_000,
                ),
            ),
            Applied::Changed
        );

        let effect = &media.output(id).unwrap().layers[0].effects[1];
        assert_eq!(effect.effect_type, configured.effect_type);
        assert_eq!(effect.parameters, configured.parameters);
        assert_eq!(effect.mix, 0.4);
    }

    #[test]
    fn resetting_a_layer_always_changes_the_trigger_without_touching_the_address() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        apply(
            &mut media,
            &command(
                CommandKind::TakeOverPlayback {
                    output: id,
                    take_over: true,
                },
                CommandSource::Web,
                0,
            ),
        );
        apply(
            &mut media,
            &command(
                CommandKind::SelectMedia {
                    output: id,
                    layer: 0,
                    address: MediaAddress::new(3, 3),
                },
                CommandSource::Web,
                0,
            ),
        );
        let reset = command(
            CommandKind::ResetLayer {
                output: id,
                layer: 0,
            },
            CommandSource::Web,
            1,
        );
        assert_eq!(apply(&mut media, &reset), Applied::Changed);
        assert_eq!(
            apply(&mut media, &reset),
            Applied::Changed,
            "a second reset restarts again"
        );

        let layer = &media.output(id).unwrap().layers[0];
        assert_eq!(layer.reset_trigger_id, 2);
        assert_eq!(layer.address, MediaAddress::new(3, 3));
    }

    #[test]
    fn dimmer_values_from_the_web_are_clamped() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        apply(
            &mut media,
            &command(
                CommandKind::TakeOverPlayback {
                    output: id,
                    take_over: true,
                },
                CommandSource::Web,
                0,
            ),
        );
        apply(
            &mut media,
            &command(
                CommandKind::SetLayerDimmer {
                    output: id,
                    layer: 0,
                    dimmer: 4.0,
                },
                CommandSource::Web,
                0,
            ),
        );
        assert_eq!(media.output(id).unwrap().layers[0].dimmer, 1.0);

        apply(
            &mut media,
            &command(
                CommandKind::SetLayerDimmer {
                    output: id,
                    layer: 0,
                    dimmer: -1.0,
                },
                CommandSource::Web,
                1,
            ),
        );
        assert_eq!(media.output(id).unwrap().layers[0].dimmer, 0.0);
    }

    #[test]
    fn web_controls_update_effect_banks_and_the_master_opacity_cycle() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        apply(
            &mut media,
            &command(
                CommandKind::TakeOverPlayback {
                    output: id,
                    take_over: true,
                },
                CommandSource::Web,
                0,
            ),
        );
        let banks = [
            EffectBankState {
                select: 7,
                strength: 0.25,
                ..Default::default()
            },
            EffectBankState {
                select: 12,
                strength: 0.75,
                ..Default::default()
            },
        ];
        assert_eq!(
            apply(
                &mut media,
                &command(
                    CommandKind::SetLayerControls {
                        output: id,
                        layer: 0,
                        controls: Box::new(crate::LayerControls {
                            effect_banks: Some(banks),
                            ..Default::default()
                        }),
                    },
                    CommandSource::Web,
                    1,
                ),
            ),
            Applied::Changed
        );
        assert_eq!(
            apply(
                &mut media,
                &command(
                    CommandKind::SetMasterControls {
                        output: id,
                        controls: Box::new(crate::MasterControls {
                            opacity_cycle: Some(BeatRatio::Multiply(4)),
                            ..Default::default()
                        }),
                    },
                    CommandSource::Web,
                    2,
                ),
            ),
            Applied::Changed
        );
        let output = media.output(id).unwrap();
        assert_eq!(output.layers[0].effect_banks, banks);
        assert_eq!(output.master.opacity_cycle, BeatRatio::Multiply(4));
    }

    #[test]
    fn a_frame_never_grows_or_shrinks_the_layer_collection() {
        let (mut media, id) = state(LayerPersonality::TwoLayers);
        let frame = DecodedFrame {
            layers: vec![LayerState::default(); 8],
            master: MasterState::default(),
        };
        apply(
            &mut media,
            &command(
                CommandKind::SetDmxFrame {
                    output: id,
                    frame: Box::new(frame),
                },
                CommandSource::ArtNet,
                0,
            ),
        );
        assert_eq!(media.output(id).unwrap().layers.len(), 2);
    }

    #[test]
    fn two_outputs_keep_separate_state_and_separate_ownership() {
        let first = OutputId::new();
        let second = OutputId::new();
        let mut media = MediaState::with_outputs(vec![
            OutputState::new(first, LayerPersonality::TwoLayers),
            OutputState::new(second, LayerPersonality::TwoLayers),
        ]);

        let frame = DecodedFrame {
            layers: vec![LayerState::default(); 2],
            master: MasterState::default(),
        };
        apply(
            &mut media,
            &command(
                CommandKind::SetDmxFrame {
                    output: first,
                    frame: Box::new(frame),
                },
                CommandSource::ArtNet,
                1_000,
            ),
        );
        apply(
            &mut media,
            &command(
                CommandKind::TakeOverPlayback {
                    output: second,
                    take_over: true,
                },
                CommandSource::Web,
                1_000,
            ),
        );

        let web = command(
            CommandKind::SelectMedia {
                output: second,
                layer: 0,
                address: MediaAddress::new(5, 5),
            },
            CommandSource::Web,
            1_000,
        );
        assert_eq!(
            apply(&mut media, &web),
            Applied::Changed,
            "takeover is scoped to the selected output"
        );
        assert_eq!(
            media.output(second).unwrap().layers[0].address,
            MediaAddress::new(5, 5)
        );
        assert_eq!(
            media.output(first).unwrap().layers[0].address,
            MediaAddress::BLANK
        );
    }

    #[test]
    fn every_source_has_a_stable_log_name() {
        for source in [
            CommandSource::ArtNet,
            CommandSource::Sacn,
            CommandSource::Web,
            CommandSource::Internal,
            CommandSource::Recovery,
        ] {
            assert!(!describe_source(source).is_empty());
        }
    }
}
