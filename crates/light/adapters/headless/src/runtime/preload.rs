use super::*;
use light_engine::{
    PlaybackBatchAction, PlaybackBatchCommand, PlaybackBatchOutcome, PreparedPlaybackBatch,
};

#[path = "preload/authority.rs"]
mod authority;
#[path = "preload/captured_commands.rs"]
mod captured_commands;
pub(in crate::runtime) use captured_commands::CapturedPreloadPlaybackContext;
#[path = "preload/events.rs"]
mod events;
#[path = "preload/preparation.rs"]
mod preparation;
#[path = "preload/programmer.rs"]
mod programmer;
#[path = "preload/response.rs"]
mod response;
#[path = "preload/retained_history.rs"]
pub(in crate::runtime) mod retained_history;
#[path = "preload/timecodes.rs"]
mod timecodes;
pub(in crate::runtime) use timecodes::{
    PreloadResources, preflight as preflight_timecode_resources,
};
#[path = "preload/transaction.rs"]
mod transaction;

pub(super) use programmer::{control_action_programmer_values, profile_head_owner};

#[derive(Debug)]
pub(super) struct StagedPreloadPlaybackAction {
    pub(super) address: light_playback::PlaybackAddress,
    pub(super) action: light_programmer::PreloadPlaybackQueueAction,
    pub(super) control_source: light_playback::PlaybackControlSource,
    pub(super) addressed_effect_changed: bool,
    pub(super) fallback_millis: u64,
    pub(super) released_playbacks: Vec<light_playback::PlaybackAddress>,
}

pub(super) fn preload_batch_commands(
    pending: &[light_programmer::PreloadPlaybackAction],
) -> Result<Vec<PlaybackBatchCommand>, String> {
    pending
        .iter()
        .map(|pending| {
            let action = match pending.action {
                light_programmer::PreloadPlaybackQueueAction::Toggle => PlaybackBatchAction::Toggle,
                light_programmer::PreloadPlaybackQueueAction::Go => PlaybackBatchAction::Go,
                light_programmer::PreloadPlaybackQueueAction::Back => PlaybackBatchAction::Back,
                light_programmer::PreloadPlaybackQueueAction::Off => PlaybackBatchAction::Off,
                light_programmer::PreloadPlaybackQueueAction::On => PlaybackBatchAction::On,
                light_programmer::PreloadPlaybackQueueAction::TemporaryOn => {
                    PlaybackBatchAction::SetTempButton(true)
                }
                light_programmer::PreloadPlaybackQueueAction::TemporaryOff => {
                    PlaybackBatchAction::SetTempButton(false)
                }
                light_programmer::PreloadPlaybackQueueAction::DynamicPause => {
                    PlaybackBatchAction::TogglePause
                }
                light_programmer::PreloadPlaybackQueueAction::DynamicRestart => {
                    PlaybackBatchAction::DynamicRestart
                }
                light_programmer::PreloadPlaybackQueueAction::DynamicDoubleSpeed => {
                    PlaybackBatchAction::DynamicDoubleSpeed
                }
                light_programmer::PreloadPlaybackQueueAction::DynamicHalfSpeed => {
                    PlaybackBatchAction::DynamicHalfSpeed
                }
                light_programmer::PreloadPlaybackQueueAction::DynamicLearnSpeed => {
                    PlaybackBatchAction::DynamicLearnSpeed
                }
            };
            Ok(PlaybackBatchCommand {
                address: pending.address,
                control_source: pending.control_source.clone(),
                action,
                activation_origin: None,
            })
        })
        .collect()
}

pub(super) fn staged_preload_actions(
    pending: &[light_programmer::PreloadPlaybackAction],
    prepared: &PreparedPlaybackBatch,
    programmer_fade_millis: u64,
) -> Vec<StagedPreloadPlaybackAction> {
    pending
        .iter()
        .zip(prepared.outcomes())
        .map(|(pending, outcome)| {
            staged_preload_action(
                pending,
                outcome,
                prepared.preload_fallback(pending.address, programmer_fade_millis),
            )
        })
        .collect()
}

fn staged_preload_action(
    pending: &light_programmer::PreloadPlaybackAction,
    outcome: &PlaybackBatchOutcome,
    fallback_millis: u64,
) -> StagedPreloadPlaybackAction {
    debug_assert_eq!(pending.address, outcome.address);
    StagedPreloadPlaybackAction {
        address: pending.address,
        action: pending.action,
        control_source: pending.control_source.clone(),
        addressed_effect_changed: outcome.addressed_effect.changed(),
        fallback_millis,
        released_playbacks: outcome.released_playbacks.clone(),
    }
}

pub(super) fn record_preload_persistence_failure(
    state: &AppState,
    session: &Session,
    domain: &str,
    error: ApiError,
) -> String {
    let warning = format!(
        "Preload committed but {domain} persistence failed: {}",
        error.message
    );
    emit(
        state,
        "preload_persistence_failed",
        serde_json::json!({
            "desk_id":session.desk.id,
            "session_id":session.id,
            "domain":domain,
            "source":"preload",
            "accepted":true,
            "error":error.message,
        }),
    );
    warning
}

#[cfg(test)]
pub(super) fn commit_preload(
    state: &AppState,
    session: &Session,
) -> Result<serde_json::Value, String> {
    let resources = timecodes::preflight(state, session)?;
    // Match the normal action and render order from show identity through semantic publication.
    let _activation = state
        .active_show
        .try_acquire()
        .map_err(|_| "the active show is changing; retry Preload GO".to_owned())?;
    commit_preload_while_show_stable(state, session, resources)
}

pub(super) fn commit_preload_while_show_stable(
    state: &AppState,
    session: &Session,
    resources: Option<PreloadResources>,
) -> Result<serde_json::Value, String> {
    let context = compatibility_context(session);
    let completed = state.playback.run_unit_of_work(CommitPreload {
        state,
        session,
        context,
        resources,
    });
    let committed = completed.output?;
    // TL-548 C4: GO starts a new Pending episode from the committed state.
    state
        .programming
        .pending_episodes()
        .trigger(output_scheduler::PendingTrigger::Go);
    Ok(response::preload_commit_response(
        state,
        session,
        committed,
        completed.event_sequences,
    ))
}

pub(super) fn commit_preload_lifecycle_while_show_stable(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: &light_application::ProgrammingPreloadLifecycleRequest,
    resources: Option<PreloadResources>,
) -> Result<light_application::ProgrammingPreloadCommitResult, light_application::ActionError> {
    let completed = state.playback.run_unit_of_work(CommitTypedPreload {
        state,
        session,
        context: context.clone(),
        request,
        resources,
    });
    let (committed, authority) = completed.output?;
    state
        .programming
        .pending_episodes()
        .trigger(output_scheduler::PendingTrigger::Go);
    Ok(typed_commit_result(
        committed,
        authority,
        completed.event_sequences,
    ))
}

struct CommitPreload<'a> {
    state: &'a AppState,
    session: &'a Session,
    context: light_application::ActionContext,
    resources: Option<PreloadResources>,
}

impl light_application::PlaybackUnitOfWork for CommitPreload<'_> {
    type Output = Result<transaction::CommittedPreload, String>;

    fn execute(self) -> light_application::PlaybackOperation<Self::Output> {
        let result = self
            .state
            .programming
            .with_transaction(self.session.id, || {
                transaction::commit_preload_transaction(
                    self.state,
                    self.session,
                    self.context,
                    self.resources,
                )
            });
        match result {
            Ok(committed) => {
                let events = committed
                    .runtime_changes
                    .iter()
                    .map(|(draft, _)| draft.clone())
                    .collect();
                light_application::PlaybackOperation::with_events(Ok(committed), events)
            }
            Err(error) => light_application::PlaybackOperation::new(Err(error)),
        }
    }
}

struct CommitTypedPreload<'a> {
    state: &'a AppState,
    session: &'a Session,
    context: light_application::ActionContext,
    request: &'a light_application::ProgrammingPreloadLifecycleRequest,
    resources: Option<PreloadResources>,
}

impl light_application::PlaybackUnitOfWork for CommitTypedPreload<'_> {
    type Output = Result<
        (
            transaction::CommittedPreload,
            authority::PreloadCommitAuthority,
        ),
        light_application::ActionError,
    >;

    fn execute(self) -> light_application::PlaybackOperation<Self::Output> {
        let authority = match authority::validate(self.state, self.session, self.request) {
            Ok(authority) => authority,
            Err(error) => return light_application::PlaybackOperation::new(Err(error)),
        };
        let result = self
            .state
            .programming
            .with_transaction(self.session.id, || {
                transaction::commit_preload_transaction(
                    self.state,
                    self.session,
                    self.context,
                    self.resources,
                )
            })
            .map_err(preload_commit_error);
        match result {
            Ok(committed) => {
                let events = committed
                    .runtime_changes
                    .iter()
                    .map(|(draft, _)| draft.clone())
                    .collect();
                light_application::PlaybackOperation::with_events(
                    Ok((committed, authority)),
                    events,
                )
            }
            Err(error) => light_application::PlaybackOperation::new(Err(error)),
        }
    }
}

fn typed_commit_result(
    committed: transaction::CommittedPreload,
    authority: authority::PreloadCommitAuthority,
    event_sequences: Vec<u64>,
) -> light_application::ProgrammingPreloadCommitResult {
    // Both units of work derive their drafts from these pairs; PlaybackService publishes each
    // draft exactly once and returns one sequence per draft. No fallible assembly after GO.
    let playback_event_sequence_after = event_sequences
        .last()
        .copied()
        .unwrap_or(authority.playback_event_sequence);
    let runtime_changes = committed
        .runtime_changes
        .into_iter()
        .zip(event_sequences)
        .map(|((_, projection), event_sequence)| {
            light_application::ProgrammingPreloadRuntimeChange {
                projection,
                event_sequence,
            }
        })
        .collect();
    light_application::ProgrammingPreloadCommitResult {
        show_id: authority.show_id,
        show_revision: authority.show_revision,
        playback_event_sequence_before: authority.playback_event_sequence,
        playback_event_sequence_after,
        committed_at: committed.committed_at,
        programmer_fade_millis: committed.programmer_fade_millis,
        executed_playback_actions: committed.executed.len(),
        executed: committed.executed_projection,
        runtime_changes,
        warnings: committed.warnings,
    }
}

fn compatibility_context(session: &Session) -> light_application::ActionContext {
    light_application::ActionContext::operator(
        session.desk.id,
        session.id.0,
        light_application::ActionSource::UserInterface,
    )
}

fn preload_commit_error(error: String) -> light_application::ActionError {
    light_application::ActionError::new(light_application::ActionErrorKind::Conflict, error)
}
