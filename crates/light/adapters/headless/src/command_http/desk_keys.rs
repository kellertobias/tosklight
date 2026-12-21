//! Side effects of an accepted desk key, shared by typed, OSC and native callers.
//! The service owns authorization, replay, command editing and programmer state.
//! Dispatch only the first accepted edge, after leaving its mutation gate.
use super::super::{AppState, Session, emit, execute_highlight, osc_feedback};
use super::programming_ports::ServerProgrammingPorts;
use light_application::{
    ActionError, ActionErrorKind, ActionSource, HighlightCommand, ProgrammingAction,
    ProgrammingOutcome, ProgrammingResult,
};
use light_programmer::{
    HighlightAction,
    command_line::{
        CommandGesture, CommandGestureIntent, CommandGestureKind,
        CommandImmediateAction as Immediate, CommandKey as Key, CommandKeyPhase as Phase,
        command_input_intent,
    },
};

pub(super) fn dispatch(
    ports: &ServerProgrammingPorts<'_>,
    result: &ProgrammingResult,
    key: Key,
    phase: Phase,
    gesture: Option<CommandGesture>,
) -> Result<(), ActionError> {
    let ProgrammingOutcome::Accepted { action, .. } = result.outcome else {
        return Ok(());
    };
    if result.replayed || (phase == Phase::Release && key != Key::Shift) {
        return Ok(());
    }
    let state = ports.state();
    let session = ports.session();
    let source = ports.source();
    let context = &result.context;
    let shifted = gesture.is_some_and(|g| g.shifted);
    let send = |kind, name| {
        emit(
            state,
            kind,
            serde_json::json!({
                "path": "desk", "desk_id":session.desk.id, "session_id":session.id,
                "request_id":context.request_id, "source":source, "action":name
            }),
        );
    };
    if key == Key::Shift {
        // Hardware aggregates edges across physical key owners after authorization.
        if context.source == ActionSource::Extension {
            return Ok(());
        }
        send(
            "desk_action",
            if phase == Phase::Press {
                "shift-down"
            } else {
                "shift-up"
            },
        );
        return Ok(());
    }
    if action != ProgrammingAction::NoChange
        && !(key == Key::Record
            && shifted
            && gesture.is_some_and(|g| g.kind == CommandGestureKind::Hold))
    {
        return Ok(());
    }
    if key == Key::Record && gesture.is_some_and(|g| g.kind == CommandGestureKind::Double) {
        if shifted {
            send("update_targets_requested", "update-choice");
        } else {
            send("desk_action", "record-choice");
        }
        return Ok(());
    }
    if let CommandGestureIntent::Immediate(intent) =
        command_input_intent(&result.command_line_before, key, phase, gesture)
    {
        match intent {
            Immediate::InspectPreload => send("desk_action", "preload-inspect"),
            Immediate::InspectFixtures => send("desk_action", "desk-fixtures"),
            Immediate::InspectGroups => send("desk_action", "desk-groups"),
            Immediate::RecordOptions => send("desk_action", "record-settings"),
            Immediate::UpdateOptions => send("update_settings_requested", "update-settings"),
            Immediate::RunningOutput => send("desk_action", "running-output"),
            Immediate::Lock => send("desk_action", "shift-enter"),
            Immediate::ClearPreload => send("desk_action", "shift-preload"),
            // Handled by the service, including when there's nothing to undo.
            Immediate::Undo => {}
            Immediate::AlignOff => {
                state.programming.set_alignment(context, ports, None)?;
            }
        }
        return Ok(());
    }
    if gesture.is_some_and(|g| g.kind == CommandGestureKind::Hold) {
        return Ok(());
    }
    match key {
        Key::Set | Key::Escape => {
            let action = if key == Key::Set { "set" } else { "escape" };
            // Target one screen. Including desk_id would cause every secondary
            // screen to apply the fallback SET and race a focused tool.
            if let Some(target) = ports.operator_surface() {
                emit(
                    state,
                    "desk_action",
                    serde_json::json!({
                        "path":"desk", "session_id":target, "request_id":context.request_id,
                        "source":source, "action":action
                    }),
                );
            } else {
                send("desk_action", action);
            }
        }
        Key::PageUp => send("desk_action", "page-up"),
        Key::PageDown => send("desk_action", "page-down"),
        Key::EncoderPlayback => send("desk_action", "prog-playback"),
        Key::Align => {
            state.programming.cycle_alignment(context, ports)?;
        }
        Key::Fade => {
            let current = state.installation.configuration().programmer_fade_millis;
            let next = state.integrations.toggle_programmer_fade(current);
            osc_feedback::apply_fade(state, "prog-fade", next as f32 / 20_000.0);
        }
        Key::Previous | Key::Next | Key::All if shifted => {}
        Key::Highlight | Key::Previous | Key::Next | Key::All => {
            let action = match key {
                Key::Previous => HighlightAction::Previous,
                Key::Next => HighlightAction::Next,
                Key::All => HighlightAction::All,
                _ => HighlightAction::Toggle,
            };
            execute_highlight(
                state,
                session,
                HighlightCommand::action(action),
                context.source,
                context.source == ActionSource::Osc,
            )
            .map_err(|error| ActionError::new(ActionErrorKind::Invalid, error.message))?;
        }
        _ => {}
    }
    Ok(())
}

/// Resolve a tap against the shared command line, so the first press may have
/// arrived from a different surface.
pub(in crate::runtime) fn tap_gesture(
    state: &AppState,
    session: &Session,
    key: Key,
    shifted: bool,
) -> CommandGesture {
    let repeated = state
        .programming
        .command_line_state(session.id)
        .is_some_and(|line| {
            if line.pristine {
                return false;
            }
            let current = line.visible_text().trim();
            match (key, shifted) {
                (Key::Group, true) => current.ends_with("FIXTURE"),
                (Key::Divide, true) => current.ends_with("GO TO"),
                (Key::Clear, true) => current.ends_with("FREEZE") && !current.ends_with("UNFREEZE"),
                (Key::Digit(_), true) => light_programmer::command_line::shifted_root(key)
                    .is_some_and(|family| current.ends_with(family)),
                (Key::Off, false) => current == "OFF",
                (Key::Record, false) => {
                    super::record_update_option::armed_record_option(current).is_some()
                }
                (Key::Record, true) => current == "UPDATE",
                _ => false,
            }
        });
    CommandGesture {
        kind: if repeated {
            CommandGestureKind::Double
        } else {
            CommandGestureKind::Regular
        },
        shifted,
    }
}
