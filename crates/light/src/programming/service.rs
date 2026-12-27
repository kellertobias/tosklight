use super::{
    CommandOrigin, ExecutionPolicy, ProgrammingAction, ProgrammingCaptureModeChange,
    ProgrammingCommand, ProgrammingExecution, ProgrammingInteractionChange, ProgrammingOutcome,
    ProgrammingPorts, ProgrammingPreloadPlaybackQueueChange, ProgrammingResult,
    ProgrammingValuesChange, operation::DeskOperationGates,
};
use crate::{ActionEnvelope, ActionError, EventBus};
use light_core::SessionId;
use light_programmer::command_line::{
    CommandGesture, CommandGestureIntent, CommandGestureKind, CommandImmediateAction, CommandKey,
    CommandKeyIntent, CommandKeyPhase, command_input_intent, pending_record_subset,
};
use light_programmer::{HighlightRegistry, ProgrammerRegistry};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
#[path = "service/alignment.rs"]
mod alignment;
mod color_adoption;
#[path = "service/cue_deletion.rs"]
mod cue_deletion;
#[path = "service/cue_deletion_replay.rs"]
mod cue_deletion_replay;
#[path = "service/cue_recording.rs"]
mod cue_recording;
#[path = "service/cue_recording_replay.rs"]
mod cue_recording_replay;
#[path = "service/cue_recording_validation.rs"]
mod cue_recording_validation;
#[path = "service/cue_transfer.rs"]
mod cue_transfer;
#[path = "service/cue_transfer_replay.rs"]
mod cue_transfer_replay;
#[path = "service/external.rs"]
mod external;
mod family_alignment;
mod family_gesture;
mod family_values;
#[path = "service/group_management.rs"]
mod group_management;
#[path = "service/group_management_replay.rs"]
mod group_management_replay;
#[path = "service/group_recording.rs"]
mod group_recording;
#[path = "service/group_recording_replay.rs"]
mod group_recording_replay;
#[path = "service/lifecycle_publication.rs"]
mod lifecycle_publication;
#[path = "service/preload_lifecycle.rs"]
mod preload_lifecycle;
#[path = "service/preload_lifecycle_replay.rs"]
mod preload_lifecycle_replay;
#[path = "service/preload_lifecycle_validation.rs"]
mod preload_lifecycle_validation;
#[path = "service/preload_values.rs"]
mod preload_values;
#[path = "service/preload_values_replay.rs"]
mod preload_values_replay;
#[path = "service/preset_recall.rs"]
mod preset_recall;
#[path = "service/preset_recording.rs"]
mod preset_recording;
#[path = "service/preset_recording_replay.rs"]
mod preset_recording_replay;
#[path = "service/priority.rs"]
mod priority;
#[path = "service/priority_replay.rs"]
mod priority_replay;
#[path = "service/publication.rs"]
mod publication;
#[path = "service/selection.rs"]
mod selection;
#[path = "service/selection_refresh.rs"]
mod selection_refresh;
#[path = "service/show_history.rs"]
mod show_history;
#[path = "service/state.rs"]
mod state;
#[path = "service/support.rs"]
mod support;
#[path = "service/update.rs"]
mod update;
#[path = "service/update_replay.rs"]
mod update_replay;
#[path = "service/values.rs"]
mod values;
#[path = "service/values_legacy.rs"]
mod values_legacy;
#[path = "service/values_replay.rs"]
mod values_replay;
#[path = "service/values_replay_fingerprint.rs"]
mod values_replay_fingerprint;
#[path = "service/values_replay_memory.rs"]
mod values_replay_memory;
#[path = "service/values_validation.rs"]
mod values_validation;
mod zoom_adoption;

use super::show_history::ShowHistory;
use cue_deletion_replay::CueDeletionReplayCache;
use cue_recording_replay::CueRecordingReplayCache;
use cue_transfer_replay::{CueTransferChoiceCache, CueTransferReplayCache};
use group_management_replay::GroupManagementReplayCache;
use group_recording_replay::GroupRecordingReplayCache;
use lifecycle_publication::LifecyclePublicationGate;
use preload_lifecycle_replay::PreloadLifecycleReplayCache;
use preload_values_replay::PreloadValuesReplayCache;
use preset_recording_replay::PresetRecordingReplayCache;
use priority_replay::PriorityReplayCache;
use state::{interaction_change, reconciliation};
use support::{
    ReplayCache, Snapshot, accepted, command_line, context_session, replace_error,
    required_session, unknown_programmer, validate_command,
};
use update_replay::UpdateReplayCache;
use values_replay::ValuesReplayCache;
struct AppliedProgramming {
    result: ProgrammingResult,
    interaction: Option<ProgrammingInteractionChange>,
    capture_mode: Option<ProgrammingCaptureModeChange>,
    values: Option<ProgrammingValuesChange>,
    preload_values: Option<super::ProgrammingPreloadValuesChange>,
    preload_playback_queue: Option<ProgrammingPreloadPlaybackQueueChange>,
}

#[derive(Clone)]
pub struct ProgrammingService {
    pub(super) programmers: ProgrammerRegistry,
    pub(super) desk_gates: DeskOperationGates,
    replay: Arc<Mutex<ReplayCache>>,
    values_replay: Arc<Mutex<ValuesReplayCache>>,
    family_gesture: Arc<Mutex<Option<family_gesture::PreparedFamilyGesture>>>,
    value_transaction_depth: Arc<std::sync::atomic::AtomicUsize>,
    preload_values_replay: Arc<Mutex<PreloadValuesReplayCache>>,
    preload_lifecycle_replay: Arc<Mutex<PreloadLifecycleReplayCache>>,
    priority_replay: Arc<Mutex<PriorityReplayCache>>,
    cue_recording_replay: Arc<Mutex<CueRecordingReplayCache>>,
    cue_deletion_replay: Arc<Mutex<CueDeletionReplayCache>>,
    cue_transfer_choices: Arc<Mutex<CueTransferChoiceCache>>,
    cue_transfer_replay: Arc<Mutex<CueTransferReplayCache>>,
    group_management_replay: Arc<Mutex<GroupManagementReplayCache>>,
    group_recording_replay: Arc<Mutex<GroupRecordingReplayCache>>,
    preset_recording_replay: Arc<Mutex<PresetRecordingReplayCache>>,
    show_history: Arc<Mutex<ShowHistory>>,
    update_replay: Arc<Mutex<UpdateReplayCache>>,
    pub(super) events: EventBus,
    lifecycle_publication: Arc<Mutex<LifecyclePublicationGate>>,
    nested_selection_publications: Arc<Mutex<HashMap<uuid::Uuid, u64>>>,
    _highlight: Arc<HighlightRegistry>,
}

impl ProgrammingService {
    pub fn new(
        programmers: ProgrammerRegistry,
        events: EventBus,
        highlight: Arc<HighlightRegistry>,
    ) -> Self {
        Self {
            programmers,
            desk_gates: DeskOperationGates::default(),
            replay: Arc::default(),
            values_replay: Arc::default(),
            family_gesture: Arc::default(),
            value_transaction_depth: Arc::default(),
            preload_values_replay: Arc::default(),
            preload_lifecycle_replay: Arc::default(),
            priority_replay: Arc::default(),
            cue_recording_replay: Arc::default(),
            cue_deletion_replay: Arc::default(),
            cue_transfer_choices: Arc::default(),
            cue_transfer_replay: Arc::default(),
            group_management_replay: Arc::default(),
            group_recording_replay: Arc::default(),
            preset_recording_replay: Arc::default(),
            show_history: Arc::default(),
            update_replay: Arc::default(),
            events,
            lifecycle_publication: Arc::default(),
            nested_selection_publications: Arc::default(),
            _highlight: highlight,
        }
    }

    pub const fn events(&self) -> &EventBus {
        &self.events
    }

    #[cfg(test)]
    pub(super) const fn highlight_registry(&self) -> &Arc<HighlightRegistry> {
        &self._highlight
    }

    // @tour one-action-end-to-end:20 One ordered Programmer authority
    // Every typed Programmer command enters this user-and-desk gate for replay detection,
    // authorization, mutation, projection, and publication. Surface orchestration ends here.
    pub fn handle(
        &self,
        action: ActionEnvelope<ProgrammingCommand>,
        ports: &dyn ProgrammingPorts,
    ) -> Result<ProgrammingResult, ActionError> {
        let session = required_session(&action)?;
        self.with_programmer_and_desk_gate(action.context.desk_id, || {
            self.handle_locked(&action, session, ports)
        })
    }

    /// Runs a complete sequence under one user-and-desk interaction gate. `before_each` is checked
    /// between commands, allowing a Macro cancellation request without permitting manual command
    /// state to interleave with the accepted sequence.
    pub fn handle_sequence_while(
        &self,
        actions: &[ActionEnvelope<ProgrammingCommand>],
        ports: &dyn ProgrammingPorts,
        mut before_each: impl FnMut() -> bool,
    ) -> Result<(Vec<ProgrammingResult>, bool), ActionError> {
        let first = actions.first().ok_or_else(|| {
            ActionError::new(
                crate::ActionErrorKind::Invalid,
                "Programming sequence is empty",
            )
        })?;
        let session = required_session(first)?;
        if actions.iter().any(|action| {
            action.context.desk_id != first.context.desk_id
                || action.context.session_id != first.context.session_id
        }) {
            return Err(ActionError::new(
                crate::ActionErrorKind::Invalid,
                "Programming sequence must retain one desk and session context",
            ));
        }
        self.with_programmer_and_desk_gate(first.context.desk_id, || {
            let mut results = Vec::with_capacity(actions.len());
            for action in actions {
                if !before_each() {
                    return Ok((results, true));
                }
                let result = self.handle_locked(action, session, ports)?;
                let accepted = matches!(result.outcome, ProgrammingOutcome::Accepted { .. });
                results.push(result);
                if !accepted {
                    break;
                }
            }
            Ok((results, false))
        })
    }

    fn handle_locked(
        &self,
        action: &ActionEnvelope<ProgrammingCommand>,
        session: SessionId,
        ports: &dyn ProgrammingPorts,
    ) -> Result<ProgrammingResult, ActionError> {
        ports.authorize_command(&action.context, action.command.command_line())?;
        if let Some(mut cached) = self.cached(action, session)? {
            cached.command_line = command_line(&self.programmers, session)?;
            return Ok(cached);
        }
        let lifecycle_before = self.active_lifecycle_programmer();
        let mut applied = self.apply(action, session, ports)?;
        applied.result.interaction_event_sequence =
            self.publish_interaction(&action.context, applied.interaction);
        applied.result.capture_mode_event_sequence =
            self.publish_capture_mode(&action.context, applied.capture_mode);
        applied.result.values_event_sequence = self.publish_values(&action.context, applied.values);
        applied.result.preload_values_event_sequence =
            self.publish_preload_values(&action.context, applied.preload_values);
        applied.result.preload_playback_queue_event_sequence =
            self.publish_preload_playback_queue(&action.context, applied.preload_playback_queue);
        self.publish_lifecycle(&action.context, lifecycle_before);
        self.remember(action, session, &applied.result);
        Ok(applied.result)
    }

    fn apply(
        &self,
        action: &ActionEnvelope<ProgrammingCommand>,
        session: SessionId,
        ports: &dyn ProgrammingPorts,
    ) -> Result<AppliedProgramming, ActionError> {
        let tracks_values = !matches!(
            &action.command,
            ProgrammingCommand::ReplaceCommandLine { .. }
        );
        let read_snapshot = || {
            if tracks_values {
                Snapshot::read(&self.programmers, action.context.desk_id, session)
            } else {
                Snapshot::read_without_values(&self.programmers, action.context.desk_id, session)
            }
        };
        let before = read_snapshot()?;
        let outcome = match &action.command {
            ProgrammingCommand::ApplyKey {
                key,
                phase,
                gesture,
                execute_policy,
            } => self.apply_key(
                session,
                *key,
                *phase,
                *gesture,
                *execute_policy,
                &action.context,
                ports,
            )?,
            ProgrammingCommand::ReplaceCommandLine {
                text,
                expected_revision,
            } => {
                validate_command(text)?;
                self.replace(
                    session,
                    *expected_revision,
                    text.clone(),
                    &action.context,
                    ports,
                )?
            }
            ProgrammingCommand::Execute {
                command,
                policy,
                origin,
            } => self.execute_command(
                session,
                command.as_deref(),
                *policy,
                *origin,
                &action.context,
                ports,
            )?,
            ProgrammingCommand::ClearStep => self.clear(session, &action.context, ports)?,
            ProgrammingCommand::Undo => self.undo(session, &action.context, ports)?,
            ProgrammingCommand::Preload { capture_programmer } => {
                self.preload(session, *capture_programmer, &action.context, ports)?
            }
            ProgrammingCommand::MacroDelayNoOp => accepted(ProgrammingAction::NoChange, None, None),
            command @ (ProgrammingCommand::ReplaceSelection { .. }
            | ProgrammingCommand::RestoreSelection { .. }
            | ProgrammingCommand::ApplySelectionGesture { .. }
            | ProgrammingCommand::SelectGroup { .. }
            | ProgrammingCommand::ApplySelectionRule { .. }) => {
                self.apply_selection(session, command, &action.context, ports)?
            }
        };
        let mutated = read_snapshot()?;
        if let Some(reason) = reconciliation(&before, &mutated, &outcome) {
            ports.reconcile(&action.context, reason);
        }
        let after = read_snapshot()?;
        let interaction = interaction_change(
            &self.programmers,
            action.context.desk_id,
            session,
            &before,
            &after,
        );
        let selection = if action.command.returns_selection() {
            Some(
                self.programmers
                    .selection(session)
                    .ok_or_else(unknown_programmer)?,
            )
        } else {
            None
        };
        let values = if tracks_values {
            self.values_change(&before.values_content, &after.values_content)?
        } else {
            None
        };
        let preload_values = self.preload_values_change(
            session,
            before.preload_values_generation,
            after.preload_values_generation,
        )?;
        let preload_playback_queue = self.preload_playback_queue_change(
            session,
            before.preload_playback_queue_generation,
            after.preload_playback_queue_generation,
        )?;
        let capture_mode = self.capture_mode_change(before.capture_mode, after.capture_mode);
        Ok(AppliedProgramming {
            result: before.result(action.context.clone(), outcome, after, selection),
            interaction,
            capture_mode,
            values,
            preload_values,
            preload_playback_queue,
        })
    }

    fn apply_key(
        &self,
        session: SessionId,
        key: light_programmer::command_line::CommandKey,
        phase: light_programmer::command_line::CommandKeyPhase,
        gesture: Option<CommandGesture>,
        policy: ExecutionPolicy,
        context: &crate::ActionContext,
        ports: &dyn ProgrammingPorts,
    ) -> Result<ProgrammingOutcome, ActionError> {
        // Desk controls are dispatched by the adapter once the operation has been
        // authorized and deduplicated. They never insert an empty command token.
        if phase == CommandKeyPhase::Press {
            if matches!(
                key,
                CommandKey::Highlight
                    | CommandKey::Previous
                    | CommandKey::Next
                    | CommandKey::All
                    | CommandKey::PageUp
                    | CommandKey::PageDown
                    | CommandKey::EncoderPlayback
                    | CommandKey::Align
                    | CommandKey::Fade
            ) || (key == CommandKey::Record
                && gesture.is_some_and(|g| g.kind == CommandGestureKind::Double))
            {
                return Ok(accepted(ProgrammingAction::NoChange, None, None));
            }
            if matches!(key, CommandKey::Escape | CommandKey::Record) {
                self.programmers.deactivate_alignment(session);
            }
        }
        let current = command_line(&self.programmers, session)?;
        if key == CommandKey::Escape
            && phase == CommandKeyPhase::Press
            && gesture.is_none_or(|g| !g.shifted && g.kind == CommandGestureKind::Regular)
            && ports.has_operator_surface()
        {
            return Ok(accepted(ProgrammingAction::NoChange, None, None));
        }
        if key == CommandKey::Set
            && phase == CommandKeyPhase::Press
            && gesture.is_none_or(|g| !g.shifted && g.kind == CommandGestureKind::Regular)
            && ((current.pristine || current.text.trim().is_empty())
                && ports.has_operator_surface()
                || (!current.pristine && matches!(current.text.trim(), "FIXTURE" | "GROUP")))
        {
            return Ok(accepted(ProgrammingAction::NoChange, None, None));
        }
        let intent = match command_input_intent(&current, key, phase, gesture) {
            CommandGestureIntent::Key(intent) => intent,
            CommandGestureIntent::Edit(edit) => CommandKeyIntent::Edit(edit),
            CommandGestureIntent::Immediate(CommandImmediateAction::Undo) => CommandKeyIntent::Undo,
            CommandGestureIntent::Immediate(CommandImmediateAction::UpdateOptions)
                if current.text.trim().eq_ignore_ascii_case("UPDATE") =>
            {
                self.programmers
                    .update_command_line(session, |line| (String::new(), line.target, true))
                    .ok_or_else(unknown_programmer)?;
                let warning = ports.persist(context, "programmer.command_line");
                return Ok(accepted(ProgrammingAction::Edited, None, warning));
            }
            CommandGestureIntent::Immediate(_) => {
                return Ok(accepted(ProgrammingAction::NoChange, None, None));
            }
        };
        match intent {
            CommandKeyIntent::NoOp => Ok(accepted(ProgrammingAction::IgnoredRelease, None, None)),
            CommandKeyIntent::Shift { pressed } => Ok(accepted(
                if pressed {
                    ProgrammingAction::ShiftPressed
                } else {
                    ProgrammingAction::ShiftReleased
                },
                None,
                None,
            )),
            CommandKeyIntent::Clear => self.clear(session, context, ports),
            CommandKeyIntent::Undo => self.undo(session, context, ports),
            CommandKeyIntent::Preload => self.preload(
                session,
                ports.capture_programmer_on_preload(context),
                context,
                ports,
            ),
            CommandKeyIntent::Edit(edit) => {
                validate_command(&edit.text)?;
                if key == CommandKey::Record
                    && edit.text.trim() == "RECORD"
                    && pending_record_subset(&current)
                {
                    // Resolve the subset and arm Record under one desk gate.
                    // Failed selections stay editable and never arm stale members.
                    let outcome = self.execute_command(
                        session,
                        None,
                        policy,
                        CommandOrigin::CommandLine,
                        context,
                        ports,
                    )?;
                    let ProgrammingOutcome::Accepted {
                        applied, warning, ..
                    } = outcome
                    else {
                        return Ok(outcome);
                    };
                    self.programmers
                        .update_command_line(session, |_| (edit.text, edit.target, edit.pristine))
                        .ok_or_else(unknown_programmer)?;
                    let saved = ports.persist(context, "programmer.command_line");
                    return Ok(accepted(
                        ProgrammingAction::Executed,
                        applied,
                        warning.or(saved),
                    ));
                }
                self.edit_or_execute(session, edit, policy, context, ports)
            }
        }
    }

    fn edit_or_execute(
        &self,
        session: SessionId,
        edit: light_programmer::command_line::CommandLineEdit,
        policy: ExecutionPolicy,
        context: &crate::ActionContext,
        ports: &dyn ProgrammingPorts,
    ) -> Result<ProgrammingOutcome, ActionError> {
        // Apply the already validated intent exactly once under the desk gate.
        let execute = edit.execute;
        self.programmers
            .update_command_line(session, |_| (edit.text, edit.target, edit.pristine))
            .ok_or_else(unknown_programmer)?;
        if execute {
            self.execute_command(
                session,
                None,
                policy,
                CommandOrigin::CommandLine,
                context,
                ports,
            )
        } else {
            let warning = ports.persist(context, "programmer.command_line");
            Ok(accepted(ProgrammingAction::Edited, None, warning))
        }
    }

    fn replace(
        &self,
        session: SessionId,
        expected_revision: u64,
        text: String,
        context: &crate::ActionContext,
        ports: &dyn ProgrammingPorts,
    ) -> Result<ProgrammingOutcome, ActionError> {
        self.programmers
            .replace_command_line(session, expected_revision, text)
            .map_err(replace_error)?;
        let warning = ports.persist(context, "programmer.command_line");
        Ok(accepted(ProgrammingAction::Edited, None, warning))
    }

    fn execute_command(
        &self,
        session: SessionId,
        supplied: Option<&str>,
        policy: ExecutionPolicy,
        origin: CommandOrigin,
        context: &crate::ActionContext,
        ports: &dyn ProgrammingPorts,
    ) -> Result<ProgrammingOutcome, ActionError> {
        if let Some(command) = supplied {
            validate_command(command)?;
        } else if origin == CommandOrigin::Detached {
            return Err(ActionError::new(
                crate::ActionErrorKind::Invalid,
                "a detached command must carry its own text",
            ));
        }
        let current = command_line(&self.programmers, session)?;
        let command = supplied.unwrap_or_else(|| current.visible_text());
        // Command implementations echo the command they ran into the shared command line and the
        // adapters clear it afterwards. A detached command must do neither, so the whole execution
        // runs inside a scope where the desk drops command-line writes.
        let suppressed = (origin == CommandOrigin::Detached)
            .then(|| self.programmers.suppress_command_line_writes());
        let outcome =
            ports.execute_with_origin(&self.programmers, context, command, policy, origin);
        drop(suppressed);
        let replayed = matches!(
            &outcome,
            ProgrammingExecution::Accepted { replayed: true, .. }
        );
        let pending_choice = match &outcome {
            ProgrammingExecution::ChoiceRequired { pending_choice } => Some(pending_choice.clone()),
            ProgrammingExecution::Accepted { .. } | ProgrammingExecution::Rejected { .. } => None,
        };
        let final_text = if matches!(&outcome, ProgrammingExecution::Accepted { .. }) {
            Some("")
        } else {
            supplied
        };
        // A detached command — a Macro line, whoever pressed the button that started it — reaches
        // the Programmer with the current selection but never writes the shared command line the
        // operator may be typing into.
        if !replayed && origin != CommandOrigin::Detached {
            self.programmers
                .complete_command_execution(session, final_text, pending_choice)
                .ok_or_else(unknown_programmer)?;
        }
        Ok(match outcome {
            ProgrammingExecution::Accepted {
                applied, warning, ..
            } => accepted(ProgrammingAction::Executed, Some(applied), warning),
            ProgrammingExecution::ChoiceRequired { pending_choice } => {
                ProgrammingOutcome::ChoiceRequired { pending_choice }
            }
            ProgrammingExecution::Rejected { error } => ProgrammingOutcome::Rejected { error },
        })
    }

    fn cached(
        &self,
        action: &ActionEnvelope<ProgrammingCommand>,
        session: SessionId,
    ) -> Result<Option<ProgrammingResult>, ActionError> {
        let Some(request_id) = action.context.request_id.as_deref() else {
            return Ok(None);
        };
        self.replay
            .lock()
            .get(action.context.desk_id, session, request_id, &action.command)
    }

    fn remember(
        &self,
        action: &ActionEnvelope<ProgrammingCommand>,
        session: SessionId,
        result: &ProgrammingResult,
    ) {
        let Some(request_id) = action.context.request_id.clone() else {
            return;
        };
        self.replay.lock().insert(
            action.context.desk_id,
            session,
            request_id,
            action.command.clone(),
            result.clone(),
        );
    }
}
