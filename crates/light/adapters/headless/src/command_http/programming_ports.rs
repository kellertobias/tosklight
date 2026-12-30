use super::adapter::{ExistingCommandOutcome, ExistingCommandPolicy};
use super::events::persist_with_warning;
use light_application::{
    ActionContext, ActionEnvelope, ActionError, ActionErrorKind, ExecutionPolicy,
    ProgrammingExecution, ProgrammingPorts, ProgrammingSelectionEnvironment,
    ProgrammingSelectionQuery, ProgrammingValuesEnvironment,
};
use light_programmer::ProgrammerRegistry;

use super::super::{AppState, Session, capability_resources::ProgrammingResource};

pub(crate) trait CommandLineProgrammer {
    fn clear_command_line(&self, session_id: light_core::SessionId) -> bool;
}

impl CommandLineProgrammer for ProgrammerRegistry {
    fn clear_command_line(&self, session_id: light_core::SessionId) -> bool {
        self.update_command_line(session_id, |current| (String::new(), current.target, true))
            .is_some()
    }
}

impl CommandLineProgrammer for ProgrammingResource {
    fn clear_command_line(&self, session_id: light_core::SessionId) -> bool {
        self.update_command_line(session_id, |current| (String::new(), current.target, true))
            .is_some()
    }
}

struct PreserveCommandLine;

impl CommandLineProgrammer for PreserveCommandLine {
    fn clear_command_line(&self, _session_id: light_core::SessionId) -> bool {
        true
    }
}

pub(crate) fn execute_manual_command_without_line_cleanup(
    state: &AppState,
    session: &Session,
    context: &ActionContext,
    command: &str,
) -> Option<ProgrammingExecution> {
    ServerProgrammingPorts::new(state, session, "programmer_command", true).record_typed_command(
        &PreserveCommandLine,
        context,
        command,
        ExecutionPolicy::AtomicProgrammer,
    )
}

pub(crate) struct ServerProgrammingPorts<'a> {
    state: &'a AppState,
    session: &'a Session,
    source: &'static str,
    require_unlocked: bool,
    persist: bool,
    inline_set: bool,
    operator_surface: std::sync::OnceLock<Option<light_core::SessionId>>,
    preload_resources: std::sync::Mutex<Option<crate::runtime::preload::PreloadResources>>,
}

impl<'a> ServerProgrammingPorts<'a> {
    pub(crate) const fn new(
        state: &'a AppState,
        session: &'a Session,
        source: &'static str,
        require_unlocked: bool,
    ) -> Self {
        Self {
            state,
            session,
            source,
            require_unlocked,
            persist: true,
            inline_set: false,
            operator_surface: std::sync::OnceLock::new(),
            preload_resources: std::sync::Mutex::new(None),
        }
    }

    pub(super) fn operator_surface(&self) -> Option<light_core::SessionId> {
        *self
            .operator_surface
            .get_or_init(|| self.state.sessions.operator_surface(self.session))
    }

    pub(super) fn with_inline_set(mut self, inline: bool) -> Self {
        self.inline_set = inline;
        self
    }

    pub(in crate::runtime) fn with_preload_resources(
        mut self,
        resources: Option<crate::runtime::preload::PreloadResources>,
    ) -> Self {
        self.preload_resources = std::sync::Mutex::new(resources);
        self
    }
    pub(in crate::runtime) fn take_preload_resources(
        &self,
    ) -> Option<crate::runtime::preload::PreloadResources> {
        self.preload_resources
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
    }

    /// For a values action inside a staged command line: the command flow persists the
    /// committed Programmer, so the action itself must not persist the staged copy.
    pub(crate) const fn without_persistence(mut self) -> Self {
        self.persist = false;
        self
    }

    pub(super) const fn state(&self) -> &'a AppState {
        self.state
    }

    pub(super) const fn session(&self) -> &'a Session {
        self.session
    }

    pub(super) const fn source(&self) -> &'static str {
        self.source
    }

    pub(crate) fn record_typed_command(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        command: &str,
        policy: ExecutionPolicy,
    ) -> Option<ProgrammingExecution> {
        // Software typed commands preserve their existing facade notifications. This only
        // selects publication policy for typed handlers; command-intent replay still belongs
        // to the outer Programming service and generic value edits retain atomic staging.
        let policy = if self.source == "software" {
            ExecutionPolicy::Compatibility
        } else {
            policy
        };
        self.fixture_freeze_command(programmers, context, command)
            .or_else(|| self.link_cue_command(programmers, context, command))
            .or_else(|| self.record_group_command(programmers, context, command))
            .or_else(|| self.record_preset_command(programmers, context, command))
            .or_else(|| self.off_playback_command(programmers, context, command))
            .or_else(|| self.mutate_playback_command(programmers, context, command))
            .or_else(|| self.select_playback_command(programmers, context, command, policy))
            .or_else(|| self.update_add_cue_command(programmers, context, command))
            .or_else(|| self.record_cue_command(programmers, context, command))
            .or_else(|| self.delete_cue_command(programmers, context, command, policy))
            .or_else(|| self.transfer_cue_command(programmers, context, command))
            .or_else(|| self.navigate_cue_command(programmers, context, command, policy))
            .or_else(|| self.speed_group_command(programmers, context, command, policy))
    }

    fn fixture_freeze_command(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        command: &str,
    ) -> Option<ProgrammingExecution> {
        let parsed = match parse_fixture_freeze_command(command) {
            Ok(Some(parsed)) => parsed,
            Ok(None) => return None,
            Err(error) => return Some(self.recording_execution(context, command, Err(error))),
        };
        let result = (|| {
            if let Some(selection) = parsed.selection.as_deref() {
                super::super::programmer_commands::execute_programmer_command_from(
                    self.state,
                    self.session,
                    selection,
                    context,
                )?;
            }
            let outcome = super::super::fixture_freeze::apply_selected_with_activation(
                self.state,
                self.session,
                &light_wire::v2::live_action::FixtureFreezeLiveActionRequest {
                    operation: parsed.operation,
                    families: parsed.families,
                },
                context,
            )
            .map_err(|error| error.message)?;
            clear_command_line(programmers, self.session)?;
            let warning =
                self.accepted_recording_command(context, command, outcome.affected_fixtures);
            Ok((outcome.affected_fixtures, warning, false))
        })();
        Some(self.recording_execution(context, command, result))
    }

    fn record_group_command(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        command: &str,
    ) -> Option<ProgrammingExecution> {
        let (group_id, operation) = match super::adapter::group_record_command(command) {
            Ok(Some(parsed)) => parsed,
            Ok(None) => return None,
            Err(error) => return Some(self.recording_execution(context, command, Err(error))),
        };
        let result = self
            .state
            .programming
            .programmers()
            .with_transaction(self.session.id, || {
                if let Some((selection, _)) =
                    super::adapter::selection_prefixed_group_record(command)?
                {
                    super::super::programmer_commands::execute_programmer_command_from(
                        self.state,
                        self.session,
                        &selection,
                        context,
                    )?;
                }
                self.execute_group_recording(programmers, context, group_id, operation, command)
            });
        Some(self.recording_execution(context, command, result))
    }

    pub(crate) fn record_preset_command(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        command: &str,
    ) -> Option<ProgrammingExecution> {
        let address = super::adapter::preset_record_address(command)
            .ok()
            .flatten()?;
        let result = self.execute_preset_recording(programmers, context, address, command);
        Some(self.recording_execution(context, command, result))
    }

    fn execute_group_recording(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        group_id: String,
        operation: light_application::ProgrammingGroupRecordOperation,
        raw_command: &str,
    ) -> Result<(usize, Option<String>, bool), String> {
        let show_id = self.active_show_id()?;
        let context = recording_context(context, "group-record");
        // Normal Merge recording creates an unused slot. Keep explicit REC + strict,
        // as before, and preserve intentionally stored empty Groups as existing targets.
        let record = super::adapter::selection_prefixed_group_record(raw_command)?
            .map_or_else(|| raw_command.to_owned(), |(_, record)| record);
        let operation = if operation == light_application::ProgrammingGroupRecordOperation::Merge
            && record.split_whitespace().nth(1) != Some("+")
            && !self
                .state
                .output
                .snapshot()
                .groups
                .iter()
                .any(|group| group.id == group_id)
        {
            light_application::ProgrammingGroupRecordOperation::Overwrite
        } else {
            operation
        };
        let command = light_application::ProgrammingGroupRecordRequest {
            show_id,
            group_id,
            operation,
            expected_object_revision:
                light_application::ProgrammingGroupRevisionExpectation::Current,
            expected_show_revision: None,
        };
        let result = self
            .state
            .programming
            .record_group_within_interaction(
                ActionEnvelope {
                    context: context.clone(),
                    command,
                },
                self,
            )
            .map_err(|error| error.message)?;
        if result.replayed {
            return Ok((result.applied, None, true));
        }
        clear_command_line(programmers, self.session)?;
        let warning = self.accepted_recording_command(&context, raw_command, result.applied);
        Ok((result.applied, warning, false))
    }

    fn execute_preset_recording(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        address: light_programmer::PresetAddress,
        raw_command: &str,
    ) -> Result<(usize, Option<String>, bool), String> {
        let show_id = self.active_show_id()?;
        let context = recording_context(context, "preset-record");
        let (tokens, _) = super::super::tokenize_programmer_command(raw_command)?;
        let (option, _) = super::record_update_option::parse_option(&tokens[1..]);
        let mode = match option
            .unwrap_or_else(|| super::record_update_option::preset_record_default(self.state))
        {
            light_application::programming_update::RecordUpdateOption::Smart => {
                light_programmer::PresetStoreMode::Overwrite
            }
            light_application::programming_update::RecordUpdateOption::Merge => {
                light_programmer::PresetStoreMode::Merge
            }
            light_application::programming_update::RecordUpdateOption::AddExisting => {
                light_programmer::PresetStoreMode::AddMissingFixtures
            }
            light_application::programming_update::RecordUpdateOption::AddCue => {
                return Err("Add Cue applies to Cues, not Presets".into());
            }
        };
        let command = light_application::ProgrammingPresetRecordRequest {
            show_id,
            address,
            name: format!("Preset {}", address.storage_key()),
            mode,
            expected_object_revision:
                light_application::ProgrammingPresetRevisionExpectation::Current,
            expected_show_revision: None,
        };
        let action = ActionEnvelope {
            context: context.clone(),
            command,
        };
        let result = if let Some(number) = super::adapter::preset_record_aim_target(raw_command)? {
            if address.family != light_programmer::PresetFamily::Position {
                return Err("only a Position preset can aim at a fixture".into());
            }
            let mut position = light_programmer::Preset {
                family: light_programmer::PresetFamily::Position,
                number: address.number,
                ..Default::default()
            };
            if self.state.output.supported_programming_contract()
                >= light_core::programming::PROGRAMMING_CONTRACT_VERSION
            {
                let Some(intent) =
                    super::super::programmer_aim_command::aim_target_intent(self.state, number)?
                else {
                    clear_command_line(programmers, self.session)?;
                    return Ok((
                        0,
                        self.accepted_recording_command(&context, raw_command, 0),
                        false,
                    ));
                };
                position.universal_values.insert(
                    light_core::programming::ProgrammingOwner::Position.key(),
                    light_core::AttributeValue::Position(std::sync::Arc::new(intent)),
                );
            } else {
                // Validate the explicit target even if no source fixtures are selected.
                super::super::programmer_aim_command::aim_selection(self.state, &[], number)?;
                position.aim_at_fixture_number = Some(number);
            }
            self.state
                .programming
                .record_position_preset_within_interaction(action, self, position)
        } else {
            self.state
                .programming
                .record_preset_within_interaction(action, self)
        }
        .map_err(|error| error.message)?;
        if result.replayed {
            return Ok((1, None, true));
        }
        clear_command_line(programmers, self.session)?;
        Ok((
            1,
            self.accepted_recording_command(&context, raw_command, 1),
            false,
        ))
    }

    pub(super) fn active_show_id(&self) -> Result<light_core::ShowId, String> {
        self.state
            .active_show
            .current()
            .as_ref()
            .map(|entry| entry.id)
            .ok_or_else(|| "no show is open".to_owned())
    }

    pub(super) fn accepted_recording_command(
        &self,
        context: &ActionContext,
        raw_command: &str,
        applied: usize,
    ) -> Option<String> {
        let warning = persist_with_warning(
            self.state,
            self.session,
            self.source,
            context.request_id.as_deref(),
            "programmer.execute",
        );
        let feedback = warning.as_ref().map_or_else(
            || format!("Applied to {applied} target(s)"),
            |warning| format!("Applied to {applied} target(s); {warning}"),
        );
        super::super::record_command_history(
            self.state,
            self.session,
            raw_command,
            "accepted",
            &feedback,
            self.source,
            context.request_id.as_deref(),
        );
        warning
    }

    pub(super) fn recording_execution(
        &self,
        context: &ActionContext,
        command: &str,
        result: Result<(usize, Option<String>, bool), String>,
    ) -> ProgrammingExecution {
        match result {
            Ok((applied, warning, replayed)) => ProgrammingExecution::Accepted {
                applied,
                warning,
                replayed,
            },
            Err(error) => {
                self.rejected_recording_command(context, command, &error);
                ProgrammingExecution::Rejected { error }
            }
        }
    }

    pub(super) fn rejected_recording_command(
        &self,
        context: &ActionContext,
        command: &str,
        error: &str,
    ) {
        super::super::record_command_history(
            self.state,
            self.session,
            command,
            "rejected",
            error,
            self.source,
            context.request_id.as_deref(),
        );
    }
}

struct ParsedFixtureFreezeCommand {
    operation: light_wire::v2::live_action::FixtureFreezeOperation,
    selection: Option<String>,
    families: Vec<light_wire::v2::live_action::FixtureFreezeFamily>,
}

fn parse_fixture_freeze_command(
    command: &str,
) -> Result<Option<ParsedFixtureFreezeCommand>, String> {
    use light_wire::v2::live_action::{FixtureFreezeFamily as Family, FixtureFreezeOperation};
    let tokens = command
        .split_whitespace()
        .map(|token| token.to_ascii_uppercase())
        .collect::<Vec<_>>();
    let Some(first) = tokens.first() else {
        return Ok(None);
    };
    let operation = match first.as_str() {
        "FREEZE" => FixtureFreezeOperation::Freeze,
        "UNFREEZE" => FixtureFreezeOperation::Unfreeze,
        _ => return Ok(None),
    };
    let mut selection = Vec::new();
    let mut families = Vec::new();
    let mut family_started = false;
    for token in &tokens[1..] {
        let family = match token.as_str() {
            "INTENSITY" => Some(Family::Intensity),
            "COLOR" | "COLOUR" => Some(Family::Color),
            "POSITION" => Some(Family::Position),
            "BEAM" => Some(Family::Beam),
            _ => None,
        };
        if let Some(family) = family {
            family_started = true;
            if !families.contains(&family) {
                families.push(family);
            }
        } else if family_started {
            return Err("Freeze attribute families must follow the fixture selection".into());
        } else {
            selection.push(token.clone());
        }
    }
    let selection = (!selection.is_empty()).then(|| selection.join(" "));
    Ok(Some(ParsedFixtureFreezeCommand {
        operation,
        selection,
        families,
    }))
}

pub(crate) fn is_fixture_freeze_command(command: &str) -> Result<bool, String> {
    parse_fixture_freeze_command(command).map(|parsed| parsed.is_some())
}

pub(super) fn recording_context(context: &ActionContext, prefix: &str) -> ActionContext {
    if context.request_id.is_some() {
        context.clone()
    } else {
        context
            .clone()
            .with_request_id(format!("{prefix}-{}", context.correlation_id))
    }
}

pub(super) fn clear_command_line(
    programmers: &dyn CommandLineProgrammer,
    session: &Session,
) -> Result<(), String> {
    programmers
        .clear_command_line(session.id)
        .then_some(())
        .ok_or_else(|| "programmer command line does not exist".to_owned())
}

impl ProgrammingPorts for ServerProgrammingPorts<'_> {
    fn has_operator_surface(&self) -> bool {
        !self.inline_set && self.operator_surface().is_some()
    }

    fn authorize(&self, context: &ActionContext) -> Result<(), ActionError> {
        let identity_matches = context.desk_id == self.session.desk.id
            && context.session_id == Some(self.session.id.0);
        if !identity_matches {
            return Err(ActionError::new(
                ActionErrorKind::Forbidden,
                "the action context does not match the authenticated operator session",
            ));
        }
        if self.require_unlocked && self.state.installation.desk_locked() {
            return Err(ActionError::new(
                ActionErrorKind::Conflict,
                "desk is locked",
            ));
        }
        Ok(())
    }

    /// A Not Editable screen may present and operate the desk, but never change what is
    /// programmed on it. This is the one place that decision is made for every HTTP and
    /// WebSocket programming change.
    fn authorize_programming_change(&self, context: &ActionContext) -> Result<(), ActionError> {
        self.authorize(context)?;
        if self.session.capability.is_guest() {
            return Err(ActionError::new(
                ActionErrorKind::Forbidden,
                "this screen is marked Not Editable and cannot change programming",
            ));
        }
        Ok(())
    }

    /// A guest still runs the commands that only operate the desk — a Cue GO, a playback
    /// selection, a speed-group speed, a Macro that does no programming of its own.
    fn authorize_command(
        &self,
        context: &ActionContext,
        command: Option<&str>,
    ) -> Result<(), ActionError> {
        if self.session.capability.is_guest()
            && command.is_some_and(super::adapter::command_only_operates_the_desk)
        {
            return self.authorize(context);
        }
        self.authorize_programming_change(context)
    }

    fn execute(
        &self,
        programmers: &ProgrammerRegistry,
        context: &ActionContext,
        command: &str,
        policy: ExecutionPolicy,
    ) -> ProgrammingExecution {
        self.execute_with_origin(
            programmers,
            context,
            command,
            policy,
            light_application::CommandOrigin::CommandLine,
        )
    }

    fn execute_with_origin(
        &self,
        programmers: &ProgrammerRegistry,
        context: &ActionContext,
        command: &str,
        policy: ExecutionPolicy,
        origin: light_application::CommandOrigin,
    ) -> ProgrammingExecution {
        let pool_tap = match origin {
            light_application::CommandOrigin::DynamicPoolTap { pool_number } => Some(pool_number),
            _ => None,
        };
        if let Err(error) =
            super::super::programmer_commands::validate_dynamic_pool_tap(command, pool_tap)
        {
            return ProgrammingExecution::Rejected { error };
        }
        if let Some(outcome) = self.record_typed_command(programmers, context, command, policy) {
            return outcome;
        }
        let policy = match policy {
            ExecutionPolicy::AtomicProgrammer => ExistingCommandPolicy::AtomicProgrammer,
            // A typed family value submits Programmer value actions, which take the desk gate the
            // compatibility caller already holds; it is a pure Programmer edit, so it stages.
            ExecutionPolicy::Compatibility if typed_family_value_command(command) => {
                ExistingCommandPolicy::AtomicProgrammer
            }
            ExecutionPolicy::Compatibility => ExistingCommandPolicy::Compatibility,
        };
        match super::adapter::execute_existing_command_with_pool_tap(
            self.state,
            self.session,
            command,
            self.source,
            context,
            policy,
            pool_tap,
        ) {
            ExistingCommandOutcome::Accepted {
                applied,
                persistence_warning,
                replayed,
            } => ProgrammingExecution::Accepted {
                applied,
                warning: persistence_warning,
                replayed,
            },
            ExistingCommandOutcome::ChoiceRequired { pending_choice } => {
                ProgrammingExecution::ChoiceRequired { pending_choice }
            }
            ExistingCommandOutcome::Rejected { error } => ProgrammingExecution::Rejected { error },
        }
    }

    fn selection_environment(
        &self,
        _context: &ActionContext,
        query: &ProgrammingSelectionQuery,
    ) -> Result<ProgrammingSelectionEnvironment, ActionError> {
        super::selection_environment::selection_environment(self.state, query)
    }

    fn values_environment(
        &self,
        _context: &ActionContext,
    ) -> Result<ProgrammingValuesEnvironment, ActionError> {
        Ok(super::values_environment::values_environment(self.state))
    }

    fn prepare_family_edit_context(
        &self,
        _context: &ActionContext,
        preload: bool,
        intent: &light_application::ProgrammingValueIntent,
        environment: &mut ProgrammingValuesEnvironment,
    ) -> Result<(), ActionError> {
        super::values_environment::prepare_family_edit_context(
            self.state,
            self.session.id,
            preload,
            intent,
            environment,
        );
        Ok(())
    }

    fn native_color_model(
        &self,
        _context: &ActionContext,
        source: &light_core::NativeColorIdentity,
    ) -> Option<std::sync::Arc<dyn light_core::programming::NativeColorEditModel + Send + Sync>>
    {
        crate::runtime::output_scheduler::physical_adapters::color::native_seed::native_source_model(
            &self.state.output.engine().snapshot(),
            source,
        )
    }

    fn persist(&self, context: &ActionContext, operation: &'static str) -> Option<String> {
        if !self.persist {
            return None;
        }
        persist_with_warning(
            self.state,
            self.session,
            self.source,
            context.request_id.as_deref(),
            operation,
        )
    }

    fn programmer_attribute_wraps(
        &self,
        _context: &ActionContext,
        fixture_id: light_core::FixtureId,
        attribute: &light_core::AttributeKey,
    ) -> bool {
        super::values_environment::attribute_wraps(self.state, fixture_id, attribute)
    }

    fn mark_highlight_explicit_fixture_attributes(
        &self,
        context: &ActionContext,
        touched: &[(light_core::FixtureId, light_core::AttributeKey)],
    ) {
        if self
            .state
            .highlight
            .mark_explicit_fixture_attributes(context.desk_id, touched.iter().cloned())
        {
            self.state
                .output
                .set_highlight_layers(self.state.highlight.output_layers());
        }
    }

    fn undo_fixture_freeze(&self, context: &ActionContext) -> Result<Option<bool>, ActionError> {
        super::super::fixture_freeze::undo_latest(self.state, self.session, context).map_err(
            |error| {
                let kind = match error.status {
                    axum::http::StatusCode::BAD_REQUEST => ActionErrorKind::Invalid,
                    axum::http::StatusCode::CONFLICT => ActionErrorKind::Conflict,
                    axum::http::StatusCode::NOT_FOUND => ActionErrorKind::NotFound,
                    axum::http::StatusCode::FORBIDDEN => ActionErrorKind::Forbidden,
                    axum::http::StatusCode::UNAUTHORIZED => ActionErrorKind::Unauthorized,
                    axum::http::StatusCode::SERVICE_UNAVAILABLE => ActionErrorKind::Unavailable,
                    _ => ActionErrorKind::Internal,
                };
                ActionError::new(kind, error.message)
            },
        )
    }

    fn undo_show_recording(
        &self,
        context: &ActionContext,
        target: &light_application::ProgrammingShowUndoTarget,
    ) -> Result<light_core::Revision, ActionError> {
        let owner = super::super::ProgrammingInstallOwner {
            gesture: super::super::ProgrammingOwnerGesturePolicy::Preserve,
            highlight: super::super::ProgrammingOwnerHighlightPolicy::DeferToOuterInteraction,
        };
        if !target.portable_objects.is_empty() {
            let ports = super::super::ServerSelectiveImportPorts::with_programming_owner(
                self.state.clone(),
                owner,
            );
            return self.state.active_show.undo_selective_import(
                context,
                &light_application::SelectiveShowImportUndoTarget {
                    show_id: target.show_id,
                    objects: target.portable_objects.clone(),
                },
                &ports,
            );
        }
        let ports = super::super::ServerActiveShowPorts::show_objects_with_programming_owner(
            self.state.clone(),
            owner,
        );
        let action = light_application::ActionEnvelope {
            context: context.clone(),
            command: light_application::UndoActiveShowRecordingCommand {
                show_id: target.show_id,
                objects: target
                    .objects
                    .iter()
                    .map(|object| light_application::UndoActiveShowRecordingObject {
                        kind: object.kind,
                        object_id: object.object_id.clone(),
                        expected_object_revision: object.expected_object_revision,
                        operation: match object.operation {
                            light_application::ProgrammingShowUndoOperation::RestorePrevious => {
                                light_application::UndoActiveShowRecordingOperation::RestorePrevious
                            }
                            light_application::ProgrammingShowUndoOperation::DeleteCreated => {
                                light_application::UndoActiveShowRecordingOperation::DeleteCreated
                            }
                        },
                    })
                    .collect(),
            },
        };
        let result = self.state.active_show.undo_recording(action, &ports)?;
        super::super::emit_migration_object_changes(
            self.state,
            target.show_id,
            &result.migration_changes,
        );
        super::super::emit_migrated_route_changes(
            self.state,
            target.show_id,
            &result.migrated_routes,
        );
        result
            .changes
            .first()
            .map(|change| change.object_revision)
            .ok_or_else(|| {
                ActionError::new(
                    ActionErrorKind::Internal,
                    "show recording undo produced no object change",
                )
            })
    }

    fn capture_programmer_on_preload(&self, _context: &ActionContext) -> bool {
        self.state
            .installation
            .configuration()
            .preload_programmer_changes
    }

    fn reconcile(
        &self,
        _context: &ActionContext,
        reason: light_application::ProgrammingReconciliation,
    ) {
        let osc = self.source == "osc";
        match reason {
            light_application::ProgrammingReconciliation::SelectionChanged => {
                let source = if osc {
                    "osc_programmer_selection"
                } else {
                    "programmer_selection"
                };
                super::super::reconcile_highlight_selection(self.state, self.session, source);
            }
            light_application::ProgrammingReconciliation::CaptureModeChanged => {
                let source = if osc { "osc_preload" } else { "preload" };
                super::super::reconcile_highlight_capture_mode(self.state, self.session, source);
            }
        }
    }

    fn commit_preload(&self, _context: &ActionContext) -> Result<Option<String>, String> {
        // Every command-line/OSC Programming caller already owns the active-show gate before
        // entering the application boundary. Re-entering it would reject every valid Preload GO.
        let committed = super::super::commit_preload_while_show_stable(
            self.state,
            self.session,
            self.take_preload_resources(),
        )?;
        Ok(committed
            .get("warnings")
            .and_then(serde_json::Value::as_array)
            .map(|warnings| {
                warnings
                    .iter()
                    .filter_map(serde_json::Value::as_str)
                    .collect::<Vec<_>>()
                    .join("; ")
            })
            .filter(|warning| !warning.is_empty()))
    }
}

/// `… AT COLOR|POSITION|FOCUS …` with a typed value rather than a preset.
fn typed_family_value_command(command: &str) -> bool {
    let tokens = command
        .split_whitespace()
        .map(str::to_ascii_uppercase)
        .collect::<Vec<_>>();
    tokens
        .iter()
        .position(|token| token == "AT")
        .is_some_and(|at| {
            super::super::programmer_family_values::family_value_keyword(&tokens[at + 1..])
                .is_some()
        })
}
