use super::{
    ApiError, AppState, ControlDesk, PlaybackDispatchContext, PoolPlaybackInput,
    ProgrammingLockPolicy, Session, dispatch_playback_action, emit,
    intercept_update_playback_target, persist_active_playbacks, persist_output_runtime,
    persist_programmer, predicted_preload_temp_state, preload_capture_action_with_temp_state,
    run_programming_interaction, set_group_playback_master,
};
use light_application::{
    ActionContext, ActionEnvelope, ActionError, ActionErrorKind, ActionSource,
    PendingPlaybackAction, PlaybackAction, PlaybackAddress, PlaybackCommand, PlaybackDurability,
    PlaybackExecution, PlaybackGroupId, PlaybackPorts, PlaybackResult, PlaybackRuntimeIdentity,
    ResolvedPlaybackAddress,
};
use light_engine::{CueListPlaybackAction, EnginePlaybackCommand, EnginePlaybackOutcome};

#[path = "playback_service/capture.rs"]
mod capture;
#[path = "playback_service/configured_controls.rs"]
mod configured_controls;
#[path = "playback_service/conversion.rs"]
mod conversion;
#[path = "playback_service/desk.rs"]
pub(super) mod desk;
#[path = "playback_service/execution.rs"]
mod execution;
#[path = "playback_service/group.rs"]
mod group;
#[path = "playback_service/ports.rs"]
mod ports;
#[path = "playback_service/projection.rs"]
pub(super) mod projection;
#[path = "playback_service/runtime_dynamic_stop.rs"]
mod runtime_dynamic_stop;
#[path = "playback_service/semantics.rs"]
mod semantics;
#[path = "playback_service/support.rs"]
mod support;

pub(super) use desk::ChangePage;
use ports::ServerPlaybackPorts;
pub(super) use projection::automatic_changes as automatic_projection_changes;
pub(in crate::runtime) use projection::prepared_runtime_projections;

use configured_controls::configured_control_definition;
use conversion::{
    action_touched, activation_surface, dispatch_action_input, parse_action, parse_pending,
    source_name,
};
use support::{
    action_error, api_action_error, capture_enabled, invalid, operator_context,
    playback_definition, resolve_group_playback,
};

pub(super) fn surface_action(
    state: &AppState,
    session: Option<&Session>,
    desk: Option<&ControlDesk>,
    address: PlaybackAddress,
    action_name: &str,
    input: &PoolPlaybackInput,
    control_source: light_playback::PlaybackControlSource,
    source: ActionSource,
) -> Result<PlaybackResult, ApiError> {
    let command = PlaybackCommand {
        address,
        action: parse_action(action_name, input)?,
        control_source,
    };
    let desk_id = desk
        .map(|desk| desk.id)
        .or_else(|| session.map(|session| session.desk.id))
        .unwrap_or_default();
    let context = session.map_or_else(
        || ActionContext::system(desk_id, source),
        |session| operator_context(session, desk_id, source, None),
    );
    let Some(session) = session else {
        return execute(state, None, desk, context, command);
    };
    let playback_context = context.clone();
    run_programming_interaction(
        state,
        session,
        &context,
        if source == ActionSource::Extension {
            "extension"
        } else {
            "osc"
        },
        ProgrammingLockPolicy::RequireUnlocked,
        || execute(state, Some(session), desk, playback_context, command),
    )?
    .output
}

pub(super) fn execute(
    state: &AppState,
    session: Option<&Session>,
    desk: Option<&ControlDesk>,
    context: ActionContext,
    command: PlaybackCommand,
) -> Result<PlaybackResult, ApiError> {
    let ports = ServerPlaybackPorts::new(state, session, desk);
    state
        .playback
        .handle(ActionEnvelope { context, command }, &ports)
        .map_err(action_error)
}

pub(in crate::runtime) fn execute_for_socket(
    state: &AppState,
    session: Option<&Session>,
    desk: Option<&ControlDesk>,
    socket: &super::software_playback_sources::SoftwarePlaybackSocket,
    context: ActionContext,
    command: PlaybackCommand,
) -> Result<PlaybackResult, ApiError> {
    let mut ports = ServerPlaybackPorts::new(state, session, desk);
    ports.socket = Some(socket);
    state
        .playback
        .handle(ActionEnvelope { context, command }, &ports)
        .map_err(action_error)
}

pub(super) fn snapshot(
    state: &AppState,
    session: &Session,
    context: ActionContext,
    identities: &[light_application::PlaybackRuntimeIdentity],
) -> Result<light_application::PlaybackRuntimeSnapshot, ApiError> {
    let ports = ServerPlaybackPorts::new(state, Some(session), Some(&session.desk));
    state
        .playback
        .snapshot(&context, identities, &ports)
        .map_err(action_error)
}

pub(in crate::runtime) fn read_runtime_projections(
    state: &AppState,
    context: &ActionContext,
    identities: &[light_application::PlaybackRuntimeIdentity],
) -> Result<Vec<light_application::PlaybackRuntimeProjection>, ApiError> {
    let ports = ServerPlaybackPorts::new(state, None, None);
    PlaybackPorts::projections(&ports, context, identities).map_err(action_error)
}
