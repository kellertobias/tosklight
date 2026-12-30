use light_application::{
    ActionContext, ActionError, ActionErrorKind, ActionSource, CommandOrigin, ExecutionPolicy,
    PlaybackAddress, ProgrammingCommand, ProgrammingCueRecordTarget, ProgrammingOutcome,
};

use super::super::{AppState, Session, emit};
use super::adapter::run_service_with_source;
use super::playback_mutation_command::Mutation;
use super::programming_ports::ServerProgrammingPorts;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum PlaybackTargetOperation {
    Record,
    Set,
    Select,
    Off,
    Mutate(Mutation),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum PlaybackRecordTarget {
    None,
    Direct,
    Interactive,
}

pub(crate) fn intercept_armed_playback(
    state: &AppState,
    session: &Session,
    address: PlaybackAddress,
    record_mode: PlaybackRecordTarget,
    control: &str,
    activated: bool,
) -> bool {
    let Some(operation) = active_playback_target_operation(state, session) else {
        return false;
    };
    if operation == PlaybackTargetOperation::Record && record_mode == PlaybackRecordTarget::None {
        return false;
    }
    // Keep fader travel live throughout a two-button edit.
    if matches!(operation, PlaybackTargetOperation::Mutate(_))
        && !matches!(control, "button" | "label")
    {
        return false;
    }
    if !activated {
        return true;
    }
    if operation == PlaybackTargetOperation::Record
        && record_mode == PlaybackRecordTarget::Interactive
        && let PlaybackAddress::Playback(target) = &address
    {
        // The operator owns Smart Record choices and local Cue Only settings. A request
        // is not a recording and must never clear the command or fall back to transport.
        emit(
            state,
            "desk_action",
            serde_json::json!({
                "action":"record-playback", "control":target.page().to_string(),
                "value":target.position().to_string(), "desk_id":session.desk.id,
                "session_id":state.sessions.operator_surface(session),
            }),
        );
        return true;
    }
    let selected_address = address.clone();
    let result = match operation {
        PlaybackTargetOperation::Record => record_target(state, session, address),
        _ => command_target(state, session, address, operation),
    };
    match result {
        Ok(()) => emit_result(state, session, operation, &selected_address, None),
        Err(error) => emit_result(
            state,
            session,
            operation,
            &selected_address,
            Some(error.message),
        ),
    }
    true
}

fn active_playback_target_operation(
    state: &AppState,
    session: &Session,
) -> Option<PlaybackTargetOperation> {
    let command = state.programming.get(session.id)?.command_line;
    playback_target_operation(&command)
}

fn playback_target_operation(command: &str) -> Option<PlaybackTargetOperation> {
    let normalized = command.trim().to_ascii_uppercase();
    if super::record_update_option::armed_record_option(&normalized).is_some() {
        return Some(PlaybackTargetOperation::Record);
    }
    match normalized.as_str() {
        "OFF" => Some(PlaybackTargetOperation::Off),
        "SELECT" => Some(PlaybackTargetOperation::Select),
        _ if supported_pending_set(&normalized) => Some(PlaybackTargetOperation::Set),
        _ => Mutation::pending(&normalized).map(PlaybackTargetOperation::Mutate),
    }
}

fn supported_pending_set(command: &str) -> bool {
    match command.split_whitespace().collect::<Vec<_>>().as_slice() {
        ["ASSIGN"] | ["SET"] => true,
        ["ASSIGN", source, identifier] | ["ASSIGN", source, identifier, "AT"] => match *source {
            "GROUP" => !identifier.is_empty(),
            "CUELIST" | "DYNAMIC" | "MACRO" | "TIMECODE" => identifier.parse::<u16>().is_ok(),
            _ => false,
        },
        _ => false,
    }
}

fn record_target(
    state: &AppState,
    session: &Session,
    address: PlaybackAddress,
) -> Result<(), ActionError> {
    let target = target(state, session, address)?;
    let ports = ServerProgrammingPorts::new(state, session, "osc_cue_record", true);
    ports
        .record_armed_cue(target)
        .map(|_| ())
        .map_err(|message| ActionError::new(ActionErrorKind::Invalid, message))
}

fn command_target(
    state: &AppState,
    session: &Session,
    address: PlaybackAddress,
    operation: PlaybackTargetOperation,
) -> Result<(), ActionError> {
    let line = state
        .programming
        .command_line_state(session.id)
        .filter(|line| playback_target_operation(&line.text) == Some(operation))
        .ok_or_else(|| {
            ActionError::new(
                ActionErrorKind::Invalid,
                "Playback target is no longer pending",
            )
        })?;
    let pending = line.text.trim().to_ascii_uppercase();
    let (page, position) = match address {
        PlaybackAddress::Playback(address) => (address.page(), address.position()),
        PlaybackAddress::CurrentPage { position } => (current_page(state, session)?, position),
        PlaybackAddress::CueList(_) | PlaybackAddress::Group(_) => {
            return Err(ActionError::new(
                ActionErrorKind::Invalid,
                "This OSC address does not identify a configurable Playback",
            ));
        }
    };
    // Choosing an object on a touch screen leaves the complete source on
    // the shared command line. The physical playback supplies the target.
    let prefix = match pending.as_str() {
        "SELECT" => String::new(),
        "SET" | "OFF" | "ASSIGN" => format!("{pending} "),
        _ if matches!(operation, PlaybackTargetOperation::Mutate(_)) => format!("{pending} "),
        _ if pending.split_whitespace().last() == Some("AT") => format!("{pending} "),
        _ => format!("{pending} AT "),
    };
    let command = format!("{prefix}PBK {page} . {position}");
    let context = ActionContext::operator(session.desk.id, session.id.0, ActionSource::Osc);
    let choosing_source = matches!(operation, PlaybackTargetOperation::Mutate(_))
        && pending.split_whitespace().count() == 1;
    if choosing_source {
        super::super::page_playback(&state.output.snapshot(), page, position)
            .map_err(|error| ActionError::new(ActionErrorKind::Invalid, error))?;
    }
    let request =
        if choosing_source && operation != PlaybackTargetOperation::Mutate(Mutation::Delete) {
            ProgrammingCommand::ReplaceCommandLine {
                text: format!("{command} AT"),
                expected_revision: line.revision,
            }
        } else {
            ProgrammingCommand::Execute {
                command: Some(command),
                policy: ExecutionPolicy::Compatibility,
                origin: CommandOrigin::CommandLine,
            }
        };
    let result = run_service_with_source(state, session, context, request, "osc_target")?;
    super::events::publish_osc_result(state, session, "desk", &result);
    match result.outcome {
        ProgrammingOutcome::Accepted { .. } => Ok(()),
        ProgrammingOutcome::Rejected { error } => {
            Err(ActionError::new(ActionErrorKind::Invalid, error))
        }
        ProgrammingOutcome::ChoiceRequired { .. } => Err(ActionError::new(
            ActionErrorKind::Invalid,
            "Playback targeting cannot require a command choice",
        )),
    }
}

fn target(
    state: &AppState,
    session: &Session,
    address: PlaybackAddress,
) -> Result<ProgrammingCueRecordTarget, ActionError> {
    Ok(match address {
        PlaybackAddress::Playback(address) => ProgrammingCueRecordTarget::Playback { address },
        PlaybackAddress::CurrentPage { position } => ProgrammingCueRecordTarget::Playback {
            address: light_playback::PlaybackAddress::new(current_page(state, session)?, position)
                .map_err(|error| ActionError::new(ActionErrorKind::Invalid, error))?,
        },
        PlaybackAddress::CueList(cue_list_id) => {
            ProgrammingCueRecordTarget::CueList { cue_list_id }
        }
        PlaybackAddress::Group(_) => {
            return Err(ActionError::new(
                ActionErrorKind::Invalid,
                "Group runtime cannot be a Cue record target",
            ));
        }
    })
}
fn current_page(state: &AppState, session: &Session) -> Result<u8, ActionError> {
    state
        .installation
        .command_page(session.desk.id)
        .map_err(|error| ActionError::new(ActionErrorKind::Invalid, error.to_string()))
}

fn emit_result(
    state: &AppState,
    session: &Session,
    operation: PlaybackTargetOperation,
    address: &PlaybackAddress,
    error: Option<String>,
) {
    let kind = match (operation, error.is_some()) {
        (PlaybackTargetOperation::Record, false) => "cue_recorded",
        (PlaybackTargetOperation::Record, true) => "cue_record_rejected",
        (
            PlaybackTargetOperation::Set
            | PlaybackTargetOperation::Select
            | PlaybackTargetOperation::Mutate(_),
            false,
        ) => "playback_target_selected",
        (
            PlaybackTargetOperation::Set
            | PlaybackTargetOperation::Select
            | PlaybackTargetOperation::Mutate(_),
            true,
        ) => "playback_target_rejected",
        (PlaybackTargetOperation::Off, false) => "playback_off_targeted",
        (PlaybackTargetOperation::Off, true) => "playback_off_target_rejected",
    };
    emit(
        state,
        kind,
        serde_json::json!({
            "desk_id":session.desk.id,
            "session_id":session.id,
            "source":"osc",
            "target":playback_target_identity(address),
            "error":error,
        }),
    );
}

fn playback_target_identity(address: &PlaybackAddress) -> serde_json::Value {
    match address {
        PlaybackAddress::Playback(address) => {
            serde_json::json!({"kind":"playback","page":address.page(),"position":address.position()})
        }
        PlaybackAddress::CurrentPage { position } => {
            serde_json::json!({"kind":"current_page","position":position})
        }
        PlaybackAddress::CueList(id) => serde_json::json!({"kind":"cue_list","cue_list_id":id.0}),
        PlaybackAddress::Group(id) => serde_json::json!({"kind":"group","group_id":id.as_str()}),
    }
}

#[cfg(test)]
mod tests {
    use super::{PlaybackTargetOperation, playback_target_operation, supported_pending_set};

    #[test]
    fn pending_record_set_assign_select_and_off_arm_supported_playback_targeting() {
        for command in ["RECORD", "record ", " REC "] {
            assert_eq!(
                playback_target_operation(command),
                Some(PlaybackTargetOperation::Record)
            );
        }
        for command in [
            "SET",
            "ASSIGN",
            "ASSIGN CUELIST 41",
            "ASSIGN GROUP 4",
            "ASSIGN DYNAMIC 1",
            "ASSIGN CUELIST 41 AT",
            "assign dynamic 2 at",
            " ASSIGN GROUP front AT ",
        ] {
            assert!(supported_pending_set(&command.trim().to_ascii_uppercase()));
            assert_eq!(
                playback_target_operation(command),
                Some(PlaybackTargetOperation::Set)
            );
        }
        for command in ["OFF", " off "] {
            assert_eq!(
                playback_target_operation(command),
                Some(PlaybackTargetOperation::Off)
            );
        }
        assert_eq!(
            playback_target_operation(" select "),
            Some(PlaybackTargetOperation::Select)
        );
        for unsupported in [
            "RECORD CUE 2",
            "SELECT 2",
            "SET GROUP front",
            "ASSIGN DYNAMIC",
            "ASSIGN DYNAMIC 1 AT PBK 2",
            "COPY GROUP 1 AT",
            "MOVE PBK 1",
            "DELETE PBK 1 CUE",
        ] {
            assert_eq!(playback_target_operation(unsupported), None);
        }
    }
}
