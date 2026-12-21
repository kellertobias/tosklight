use super::*;

pub(super) fn apply_speed_group(
    state: &AppState,
    session: Option<&Session>,
    group: char,
    control: SpeedGroupControl,
    input: &ControlInput,
) -> Result<(), PortError> {
    let index = "ABCDE"
        .find(group.to_ascii_uppercase())
        .ok_or_else(|| PortError::new("Speed Group must be A-E"))?;
    let now = application_millis(state);
    let affected = match (control, input) {
        (SpeedGroupControl::Tap, ControlInput::Button { pressed: true, .. }) => {
            super::super::speed_groups::apply_surface_tempo(state, index, None)
                .map(|()| vec![index])
        }
        (SpeedGroupControl::Double, ControlInput::Button { pressed: true, .. }) => {
            state.output.apply_speed_group_action(index, now, "double")
        }
        (SpeedGroupControl::Half, ControlInput::Button { pressed: true, .. }) => {
            state.output.apply_speed_group_action(index, now, "half")
        }
        (SpeedGroupControl::Bpm, ControlInput::Absolute { value, .. })
            if (0.0..=1.0).contains(value) =>
        {
            // Retain fractional BPM while removing f32 normalization noise.
            let bpm = ((1.0 + f64::from(*value) * 998.0) * 10000.0).round() / 10000.0;
            super::super::speed_groups::apply_surface_tempo(state, index, Some(bpm))
                .map(|()| vec![index])
        }
        (SpeedGroupControl::Level, ControlInput::Absolute { value, .. }) => {
            state.output.set_speed_group_level(index, now, *value)
        }
        (
            SpeedGroupControl::Tap | SpeedGroupControl::Double | SpeedGroupControl::Half,
            ControlInput::Button { pressed: false, .. },
        ) => return Ok(()),
        _ => {
            return Err(PortError::new(
                "control value does not match Speed Group binding",
            ));
        }
    }
    .map_err(|error| PortError::new(error.message))?;
    if !matches!(control, SpeedGroupControl::Bpm | SpeedGroupControl::Tap) {
        copy_speed_group_runtime_to_configuration(state, &affected);
    }
    persist_server_configuration(state).map_err(|error| PortError::new(error.message))?;
    let snapshots = refresh_speed_group_engine(state);
    emit(
        state,
        "speed_group_action",
        serde_json::json!({
            "group": group.to_ascii_uppercase().to_string(),
            "path": OSC_DESK_PATH,
            "source": "extension",
            "action": match control {
                SpeedGroupControl::Tap => "learn",
                SpeedGroupControl::Double => "double",
                SpeedGroupControl::Half => "half",
                SpeedGroupControl::Bpm => "bpm",
                SpeedGroupControl::Level => "level",
            },
            "snapshot": snapshots[index],
        }),
    );
    if let Some(session) = session {
        super::super::speed_group_service::record_external_change_from(
            state,
            session,
            &affected,
            light_application::ActionSource::Extension,
        );
    }
    Ok(())
}

pub(super) fn execute_playback(
    state: &AppState,
    session: Option<&Session>,
    desk: &ControlDesk,
    address: light_application::PlaybackAddress,
    control: PlaybackControl,
    input: &ControlInput,
    host: &HostControlContext,
) -> Result<(), PortError> {
    let (button, pressed, value) = match (control, input) {
        (PlaybackControl::Master, ControlInput::Absolute { value, .. }) => {
            (None, true, Some(*value))
        }
        (PlaybackControl::ButtonOne, ControlInput::Button { pressed, .. }) => {
            (Some(1), *pressed, None)
        }
        (PlaybackControl::ButtonTwo, ControlInput::Button { pressed, .. }) => {
            (Some(2), *pressed, None)
        }
        (PlaybackControl::ButtonThree, ControlInput::Button { pressed, .. }) => {
            (Some(3), *pressed, None)
        }
        _ => {
            return Err(PortError::new(
                "control value does not match playback binding",
            ));
        }
    };
    let source = light_playback::PlaybackControlSource {
        surface_id: format!(
            "extension:{}:{}:{}",
            host.extension_instance_id.len(),
            host.extension_instance_id,
            control_id(input)
        ),
        control_id: 1,
    };
    let input = super::super::PoolPlaybackInput {
        pressed: Some(pressed),
        value,
        button,
        ..Default::default()
    };
    if super::super::osc_playback::dispatch_native_playback(
        state, session, desk, address, input, source,
    ) {
        Ok(())
    } else {
        Err(PortError::new("Desk rejected the Playback action"))
    }
}

pub(super) fn snapshot(
    state: Option<&AppState>,
    context: &HostControlContext,
    bindings: &BTreeMap<String, CanonicalControlIntent>,
    revision: u64,
) -> FeedbackSnapshot {
    let output = state.map(|state| state.output.control_projection());
    let desk = state.and_then(|state| extension_desk(state, context));
    let session = state.and_then(|state| {
        desk.as_ref()
            .and_then(|desk| state.sessions.operator_session_on_desk(desk.id))
    });
    let highlight = state.and_then(|state| {
        session.as_ref().and_then(|session| {
            super::super::execute_highlight(
                state,
                session,
                light_application::HighlightCommand::status(),
                light_application::ActionSource::Extension,
                false,
            )
            .ok()
        })
    });
    let page = state
        .zip(desk.as_ref())
        .and_then(|(state, desk)| state.installation.command_page(desk.id).ok())
        .unwrap_or(1);
    let playback = state
        .zip(desk.as_ref())
        .filter(|_| {
            bindings.values().any(|v| {
                matches!(
                    v,
                    CanonicalControlIntent::PlaybackCurrent { .. }
                        | CanonicalControlIntent::PlaybackExplicit { .. }
                )
            })
        })
        .map(|(state, desk)| PlaybackFeedback::new(state, desk));
    FeedbackSnapshot {
        context: feedback_context(state, context),
        revision,
        controls: bindings
            .iter()
            .map(|(id, intent)| {
                let mut feedback = FeedbackControlState {
                    available: state.is_some(),
                    enabled: state.is_some(),
                    text: Some(control_label(intent)),
                    ..FeedbackControlState::default()
                };
                match intent {
                    CanonicalControlIntent::GrandMaster => {
                        feedback.value = output.as_ref().map(|value| value.grand_master);
                    }
                    CanonicalControlIntent::Blackout => {
                        feedback.selected = output.as_ref().is_some_and(|value| value.blackout);
                        feedback.lamp = if feedback.selected {
                            LampState::On
                        } else {
                            LampState::Off
                        };
                    }
                    CanonicalControlIntent::Highlight { action } => {
                        apply_highlight_feedback(&mut feedback, highlight.as_ref(), *action);
                    }
                    CanonicalControlIntent::PlaybackCurrent { slot, .. } => {
                        if let Some(p) = &playback {
                            p.apply(&mut feedback, page, *slot);
                        }
                    }
                    CanonicalControlIntent::PlaybackExplicit { page, slot, .. } => {
                        if let (Some(p), Ok(page)) = (&playback, u8::try_from(*page)) {
                            p.apply(&mut feedback, page, *slot);
                        }
                    }
                    CanonicalControlIntent::ProgrammerKey {
                        key: ProgrammerKey::PageUp | ProgrammerKey::PageDown,
                    } => feedback.text = Some(page.to_string()),
                    CanonicalControlIntent::ProgrammerKey {
                        key: ProgrammerKey::Align,
                    } => {
                        feedback.selected =
                            state.zip(session.as_ref()).is_some_and(|(state, session)| {
                                state.programming.alignment_active(session.id)
                            })
                    }
                    CanonicalControlIntent::ProgrammerKey {
                        key: ProgrammerKey::Record,
                    } => {
                        feedback.selected = state
                            .zip(session.as_ref())
                            .and_then(|(state, session)| state.programming.get(session.id))
                            .is_some_and(|p| {
                                super::super::command_line_arms_update(&p.command_line)
                            })
                    }
                    CanonicalControlIntent::FadeTime { target } => {
                        feedback.value = state.map(|state| {
                            let config = state.installation.configuration();
                            use light_extensions_contract::FadeTarget;
                            match target {
                                FadeTarget::Programmer => {
                                    config.programmer_fade_millis as f32 / 20000.0
                                }
                                FadeTarget::Cue => {
                                    config.sequence_master_fade_millis as f32 / 60000.0
                                }
                                FadeTarget::Release => config.release_fade_millis as f32 / 60000.0,
                            }
                        })
                    }
                    CanonicalControlIntent::SpeedGroup { group, control } => {
                        apply_speed_feedback(&mut feedback, state, *group, *control);
                    }
                    CanonicalControlIntent::SecondaryEncoder { .. }
                    | CanonicalControlIntent::Encoder { .. } => {
                        feedback.ring_style =
                            Some(light_extensions_contract::EncoderRingStyle::Dot);
                    }
                    _ => {}
                }
                (id.clone(), FeedbackValue::Control(feedback))
            })
            .collect(),
    }
}

struct PlaybackFeedback<'a> {
    state: &'a AppState,
    desk: &'a ControlDesk,
    snapshot: std::sync::Arc<super::super::EngineSnapshot>,
    running: Vec<light_playback::PlaybackRuntimeStatus>,
    speeds: [super::super::SpeedSnapshot; 5],
}
impl<'a> PlaybackFeedback<'a> {
    fn new(state: &'a AppState, desk: &'a ControlDesk) -> Self {
        Self {
            state,
            desk,
            snapshot: state.output.snapshot(),
            running: state.output.playback_runtime_status(),
            speeds: state
                .output
                .speed_group_snapshots(application_millis(state)),
        }
    }
    fn apply(&self, feedback: &mut FeedbackControlState, page: u8, slot: u16) {
        use super::super::{playback_color_rgb, playback_level, surface_definition};
        let (binding, projected) =
            surface_definition(self.state, &self.snapshot, page, self.desk, slot);
        let definition = projected.as_deref();
        let position = binding.map_or(slot, |b| b.anchor_slot);
        feedback.available = definition.is_some();
        feedback.enabled = feedback.available;
        let (Some(definition), Ok(address)) = (
            definition,
            light_playback::PlaybackAddress::new(page, position),
        ) else {
            return;
        };
        let running = self
            .running
            .iter()
            .find(|status| status.playback.playback_address == Some(address));
        feedback.selected = running.is_some_and(|status| {
            status.playback.enabled || status.temporary_active || status.swap_active
        });
        feedback.lamp = if feedback.selected {
            LampState::On
        } else {
            LampState::Off
        };
        let (r, g, b) = playback_color_rgb(&definition.color, feedback.selected);
        feedback.resolved_rgb = Some([r, g, b].map(|c| (c * 255.0).round() as u8));
        feedback.value = Some(playback_level(
            self.state,
            address,
            definition,
            running,
            &self.speeds,
        ));
    }
}

fn apply_speed_feedback(
    feedback: &mut FeedbackControlState,
    state: Option<&AppState>,
    group: char,
    control: SpeedGroupControl,
) {
    let snapshot = state.and_then(|state| {
        "ABCDE".find(group.to_ascii_uppercase()).map(|index| {
            state
                .output
                .speed_group_snapshot(index, application_millis(state))
        })
    });
    feedback.available = snapshot.is_some();
    feedback.enabled = snapshot.is_some();
    if let Some(snapshot) = snapshot {
        feedback.value = Some(if control == SpeedGroupControl::Bpm {
            ((snapshot.manual_bpm - 1.0) / 998.0).clamp(0.0, 1.0) as f32
        } else {
            snapshot.speed_master_scale as f32
        });
        feedback.effective_bpm = Some(snapshot.effective_bpm);
        feedback.selected = snapshot.phase_advancing;
        feedback.text = Some(format!(
            "Speed Group {} · {:.1} BPM",
            group.to_ascii_uppercase(),
            snapshot.effective_bpm
        ));
    }
}
