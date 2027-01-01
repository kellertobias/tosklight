use super::*;
use light_wire::v2::{
    dynamics::{
        DynamicControllerActionOutcome, DynamicControllerLiveActionRequest,
        DynamicFixAtActionRequest, DynamicInstanceActionOutcome, DynamicOffLiveActionRequest,
        DynamicStartLiveActionRequest,
    },
    live_action::{
        CommandLineReplaceLiveActionRequest, FixtureControlLiveActionRequest,
        FixtureControlsLiveActionRequest, LiveAction, LiveActionFrame,
    },
    preload_lifecycle::ProgrammingPreloadLifecycleAction,
};

#[cfg(test)]
pub(super) fn dispatch_live_action(
    state: &AppState,
    session: &Session,
    frame: LiveActionFrame,
) -> WsResponse {
    let timing = begin_live_action_timing(state, session, &frame);
    let response = dispatch_live_action_inner(state, session, frame, false, None, None);
    acknowledge_live_action(state, timing, response)
}

/// The phone resolves its target under a shared show permit. A second read
/// acquisition can fail behind a queued writer even while the permit is valid.
pub(super) fn dispatch_pinned_phone_action(
    state: &AppState,
    session: &Session,
    frame: LiveActionFrame,
    socket: &software_playback_sources::SoftwarePlaybackSocket,
    _permit: &ActiveShowPermit,
) -> WsResponse {
    let timing = begin_live_action_timing(state, session, &frame);
    // The phone shares the desk programmer, but its touch input is immediate.
    // Use request-local policy so no concurrent desk gesture or playback changes.
    let mut phone = state.clone();
    if matches!(
        frame.action,
        LiveAction::CommandKey(_) | LiveAction::CommandLineExecute(_)
    ) {
        phone.programming.use_direct_input();
    }
    let response = dispatch_live_action_inner(&phone, session, frame, true, Some(socket), None);
    acknowledge_live_action(state, timing, response)
}

/// Production Dynamic and Timecode actions wait for active-show admission before
/// resolving their targets. A queued action never migrates into a newly opened show.
pub(super) async fn dispatch_live_action_live(
    state: &AppState,
    session: &Session,
    frame: LiveActionFrame,
) -> WsResponse {
    dispatch_live_action_on_socket(state, session, frame, None).await
}

pub(super) async fn dispatch_live_action_on_socket(
    state: &AppState,
    session: &Session,
    frame: LiveActionFrame,
    socket: Option<&software_playback_sources::SoftwarePlaybackSocket>,
) -> WsResponse {
    let timing = begin_live_action_timing(state, session, &frame);
    let resources = if matches!(&frame.action, LiveAction::ProgrammerPreloadLifecycle(request)
        if matches!(request.action, ProgrammingPreloadLifecycleAction::Go { .. }))
        || matches!(&frame.action, LiveAction::CommandKey(request)
            if request.key == light_wire::v2::command_line::CommandKey::Preload)
    {
        let revision = state.output.snapshot().revision;
        if let Err(error) = validate_frame(state, session, &frame) {
            return acknowledge_live_action(
                state,
                timing,
                failed_response(frame.request_id, revision, error),
            );
        }
        let (planning_state, planning_session, context) = (
            state.clone(),
            session.clone(),
            interaction_context(session, &frame.request_id),
        );
        let key = match &frame.action {
            LiveAction::CommandKey(request) => Some(command_http::key_command(request)),
            _ => None,
        };
        match tokio::task::spawn_blocking(move || {
            if let Some(command) = key {
                return command_http::preload_resources::for_command(
                    &planning_state,
                    &planning_session,
                    &context,
                    &command,
                );
            }
            command_http::preload_resources::prepare(&planning_state, &planning_session, &context)
        })
        .await
        {
            Ok(Ok(resources)) => resources,
            Ok(Err(error)) => {
                return acknowledge_live_action(
                    state,
                    timing,
                    failed_response(frame.request_id, revision, error.message),
                );
            }
            Err(error) => {
                return acknowledge_live_action(
                    state,
                    timing,
                    failed_response(
                        frame.request_id,
                        revision,
                        format!("Preload resource task failed: {error}"),
                    ),
                );
            }
        }
    } else {
        None
    };
    let timecode_action = matches!(&frame.action, LiveAction::Timecode(_));
    if !is_dynamic_action(&frame.action) && !timecode_action {
        let response = dispatch_live_action_inner(state, session, frame, false, socket, resources);
        return acknowledge_live_action(state, timing, response);
    }
    let revision = state.output.snapshot().revision;
    if let Err(error) = validate_frame(state, session, &frame) {
        return acknowledge_live_action(
            state,
            timing,
            failed_response(frame.request_id, revision, error),
        );
    }
    let show_before = state.active_show.current().as_ref().map(|show| show.id);
    let activation = if timecode_action {
        state.active_show.acquire_shared().await
    } else {
        state.active_show.acquire().await
    };
    let show_after = state.active_show.current().as_ref().map(|show| show.id);
    if show_before != show_after {
        drop(activation);
        return acknowledge_live_action(
            state,
            timing,
            failed_response(
                frame.request_id,
                revision,
                if timecode_action {
                    "The active show changed before the Timecode action could run. Tap the Timecode again."
                } else {
                    "The active show changed before the Dynamic action could run. Tap the Dynamic again."
                }
                .into(),
            ),
        );
    }
    let response = dispatch_live_action_inner(state, session, frame, true, socket, resources);
    drop(activation);
    acknowledge_live_action(state, timing, response)
}

fn begin_live_action_timing(
    state: &AppState,
    session: &Session,
    frame: &LiveActionFrame,
) -> Option<ActionTimingReceipt> {
    let (action, may_change_output) = live_action_timing(&frame.action)?;
    Some(state.action_timing.begin_or_resume(
        session.id.0.to_string(),
        "websocket",
        action,
        frame.request_id.clone(),
        state.output.frame_rate_hz(),
        may_change_output,
    ))
}

fn acknowledge_live_action(
    state: &AppState,
    timing: Option<ActionTimingReceipt>,
    mut response: WsResponse,
) -> WsResponse {
    if let Some(timing) = timing {
        let (projection, osc_feedback) = timing.acknowledge_with_osc_feedback(response.ok);
        if let Some(osc_feedback) = osc_feedback {
            send_action_timing_feedback(
                state,
                &osc_feedback.path,
                osc_feedback.target,
                &projection,
            );
        }
        response.action_timing = Some(projection);
    }
    response
}

fn live_action_timing(action: &LiveAction) -> Option<(&'static str, bool)> {
    match action {
        LiveAction::ProgrammingSelection(_) => Some(("selection", false)),
        LiveAction::ProgrammingValues(_) => Some(("values", true)),
        LiveAction::ProgrammerCaptureMode(_) => Some(("capture_mode", true)),
        LiveAction::ProgrammerPriority(_) => Some(("priority", true)),
        LiveAction::ProgrammerPreloadLifecycle(_) => Some(("preload_lifecycle", true)),
        LiveAction::ProgrammerPreloadValues(_) => Some(("preload_values", false)),
        LiveAction::PresetRecall(_) => Some(("preset_recall", true)),
        LiveAction::CommandKey(_) | LiveAction::CommandLineReplace(_) => {
            Some(("command_line_edit", false))
        }
        LiveAction::CommandLineSet(_) => Some(("command_line_edit", false)),
        LiveAction::CommandTarget(_) => Some(("command_target", false)),
        LiveAction::CommandLineExecute(_) => Some(("command_execute", true)),
        LiveAction::ProgrammerUndo => Some(("undo", true)),
        LiveAction::FixtureFreeze(_) => Some(("fixture_freeze", true)),
        LiveAction::ProgrammingAlign(_) => Some(("align", true)),
        LiveAction::FixtureControl(_) => Some(("fixture_control", true)),
        LiveAction::FixtureControls(_) => Some(("fixture_controls", true)),
        LiveAction::DynamicPreview(_)
        | LiveAction::DynamicToggle(_)
        | LiveAction::DynamicStart(_)
        | LiveAction::DynamicOff(_)
        | LiveAction::DynamicSize(_)
        | LiveAction::DynamicSpeed(_)
        | LiveAction::DynamicPhase(_)
        | LiveAction::DynamicFixAt(_) => Some(("dynamic", true)),
        LiveAction::PlaybackSurfaceSelect(_) | LiveAction::PlaybackSurfacePage(_) => {
            Some(("playback_surface", false))
        }
        LiveAction::Playback(request) => Some((playback_action_timing(&request.action), true)),
        LiveAction::Macro(_) => Some(("macro_run", true)),
        LiveAction::Timecode(request) => Some((timecode_action_timing(&request.action), true)),
        LiveAction::SpeedGroup(_)
        | LiveAction::OutputRuntime(_)
        | LiveAction::DmxOverride(_)
        | LiveAction::Highlight(_)
        | LiveAction::PatchPreviewHighlight(_) => None,
    }
}

fn timecode_action_timing(
    action: &light_wire::v2::timecode::TimecodeTransportAction,
) -> &'static str {
    use light_wire::v2::timecode::TimecodeTransportAction;
    match action {
        TimecodeTransportAction::Go => "timecode_go",
        TimecodeTransportAction::Pause => "timecode_pause",
        TimecodeTransportAction::Stop => "timecode_stop",
        TimecodeTransportAction::Rewind => "timecode_rewind",
        TimecodeTransportAction::Seek { .. } => "timecode_seek",
    }
}

fn playback_action_timing(action: &light_wire::v2::playback::PlaybackAction) -> &'static str {
    use light_wire::v2::playback::PlaybackAction;
    match action {
        PlaybackAction::Go { .. } => "playback_go",
        PlaybackAction::Flash { pressed: true } => "playback_flash_press",
        PlaybackAction::Flash { pressed: false } => "playback_flash_release",
        PlaybackAction::Master { .. } | PlaybackAction::MasterAbsolute { .. } => "playback_master",
        PlaybackAction::Back { .. } => "playback_back",
        PlaybackAction::Pause { .. } => "playback_pause",
        PlaybackAction::Release => "playback_release",
        _ => "playback_action",
    }
}

fn dispatch_live_action_inner(
    state: &AppState,
    session: &Session,
    frame: LiveActionFrame,
    activation_held: bool,
    socket: Option<&software_playback_sources::SoftwarePlaybackSocket>,
    resources: Option<preload::PreloadResources>,
) -> WsResponse {
    let revision = state.output.snapshot().revision;
    if let Err(error) = validate_frame(state, session, &frame) {
        return failed_response(frame.request_id, revision, error);
    }
    let request_id = frame.request_id;
    let context = interaction_context(session, &request_id);
    let ports = command_http::ServerProgrammingPorts::new(state, session, "software", true)
        .with_preload_resources(resources);
    let result = dispatch_action(
        state,
        session,
        frame.action,
        &context,
        &ports,
        activation_held,
        socket,
    );
    match result.response {
        Ok(payload) => WsResponse {
            protocol_version: 2,
            request_id,
            ok: true,
            revision: state.output.snapshot().revision,
            payload: Some(payload),
            error: None,
            action_timing: None,
        },
        Err(error) => failed_response(request_id, revision, error),
    }
}

fn validate_frame(
    state: &AppState,
    session: &Session,
    frame: &LiveActionFrame,
) -> Result<(), String> {
    if frame.protocol_version != 2 {
        return Err("unsupported protocol_version".into());
    }
    if frame.session_id != session.id.0 {
        return Err("session_id does not own this connection".into());
    }
    if let Some(embedded) = frame.action.embedded_request_id()
        && embedded != frame.request_id
    {
        return Err("action payload request_id must match the frame request_id".into());
    }
    if !matches!(
        frame.action,
        LiveAction::SpeedGroup(_) | LiveAction::OutputRuntime(_)
    ) && read_desk_lock(state).locked
    {
        return Err("desk is locked".into());
    }
    Ok(())
}

fn dispatch_action(
    state: &AppState,
    session: &Session,
    action: LiveAction,
    context: &light_application::ActionContext,
    ports: &command_http::ServerProgrammingPorts<'_>,
    activation_held: bool,
    socket: Option<&software_playback_sources::SoftwarePlaybackSocket>,
) -> ActionOutput {
    match action {
        LiveAction::SpeedGroup(request) => runtime_output(ws_speed_group_action(
            state,
            session,
            &action_request(request, context),
        )),
        LiveAction::OutputRuntime(request) => runtime_output(ws_output_runtime_action(
            state,
            session,
            &action_request(request, context),
        )),
        LiveAction::DmxOverride(request) => ActionOutput::plain(ws_dmx_override(
            state,
            session,
            &action_request(request, context),
        )),
        LiveAction::PatchPreviewHighlight(request) => ActionOutput::plain(
            ws_patch_preview_highlight(state, session, &action_request(request, context)),
        ),
        LiveAction::ProgrammingSelection(request) => {
            typed_programming(ws_programmer_selection_action(
                state,
                &action_request(request, context),
                context,
                ports,
            ))
        }
        LiveAction::ProgrammingValues(request) => typed_programming(ws_programmer_values_action(
            state,
            &action_request(request, context),
            context,
            ports,
        )),
        LiveAction::ProgrammerCaptureMode(request) => {
            dispatch_capture_mode(state, session, context, request)
        }
        LiveAction::ProgrammerPriority(request) => typed_programming(
            ws_programmer_priority_action(state, &action_request(request, context), context, ports),
        ),
        LiveAction::ProgrammerPreloadLifecycle(request) => {
            dispatch_preload_lifecycle(state, context, ports, request)
        }
        LiveAction::ProgrammerPreloadValues(request) => {
            run_typed_with_optional_activation(state, !activation_held, || {
                ws_programmer_preload_values_action(
                    state,
                    &action_request(request, context),
                    context,
                    ports,
                )
            })
        }
        LiveAction::PresetRecall(request) => run_typed_with_activation(state, || {
            ws_preset_recall_action(state, &action_request(request, context), context, ports)
        }),
        LiveAction::CommandKey(request) => {
            dispatch_key(state, session, context, ports, request, activation_held)
        }
        LiveAction::CommandLineReplace(request) => {
            dispatch_command_line_replace(state, request, context, ports)
        }
        LiveAction::Highlight(request) => run_interaction(state, session, context, || {
            ActionOutput::plain(ws_highlight_action(
                state,
                session,
                &action_request(request, context),
            ))
        }),
        LiveAction::PlaybackSurfaceSelect(request) => {
            dispatch_surface_action(state, session, context, &request.surface_id, None)
        }
        LiveAction::PlaybackSurfacePage(request) => dispatch_surface_action(
            state,
            session,
            context,
            &request.surface_id,
            Some(request.page),
        ),
        LiveAction::Playback(request) => {
            run_interaction_with_activation(state, session, context, activation_held, || {
                ActionOutput::plain(ws_playback_action(
                    state,
                    session,
                    &action_request(request, context),
                    Some(context),
                    socket,
                ))
            })
        }
        LiveAction::Macro(request) => run_interaction(state, session, context, || {
            ActionOutput::plain(super::macros_v2::run_macro_live_action(
                state, session, request,
            ))
        }),
        LiveAction::Timecode(request) => dispatch_timecode(state, session, request),
        LiveAction::CommandLineSet(request) => run_interaction(state, session, context, || {
            ActionOutput::plain(ws_programmer_command_line(
                state,
                session,
                &action_request(request, context),
            ))
        }),
        LiveAction::CommandTarget(request) => run_interaction(state, session, context, || {
            ActionOutput::plain(ws_programmer_command_target(
                state,
                session,
                &action_request(request, context),
            ))
        }),
        LiveAction::CommandLineExecute(request) => dispatch_command_execute(
            state,
            session,
            context,
            &action_request(request, context),
            activation_held,
        ),
        LiveAction::ProgrammerUndo => dispatch_programmer_undo(state, session, context),
        LiveAction::FixtureFreeze(request) => ActionOutput::plain(
            super::fixture_freeze::toggle_selected(state, session, &request, context)
                .and_then(|outcome| {
                    serde_json::to_value(outcome)
                        .map_err(|error| ApiError::internal(error.to_string()))
                })
                .map_err(|error| error.message),
        ),
        LiveAction::ProgrammingAlign(request) => ActionOutput::plain(
            ws_programmer_align(state, request, context, ports)
                .and_then(|outcome| serde_json::to_value(outcome).map_err(|e| e.to_string())),
        ),
        LiveAction::FixtureControl(request) => {
            dispatch_fixture_control(state, session, request, context)
        }
        LiveAction::FixtureControls(request) => {
            dispatch_fixture_controls(state, session, request, context)
        }
        dynamic_action => {
            dispatch_dynamic_action(state, session, context, activation_held, dynamic_action)
        }
    }
}

fn dispatch_key(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    ports: &command_http::ServerProgrammingPorts<'_>,
    request: light_wire::v2::command_line::CommandKeyRequest,
    activation_held: bool,
) -> ActionOutput {
    run_typed_with_optional_activation(state, !activation_held, || {
        let response = command_http::run_key(
            state,
            session,
            context.clone(),
            &request,
            "software",
            ports.take_preload_resources(),
        )
        .map_err(|error| error.message)?;
        Ok(WsTypedProgrammingAction {
            payload: serde_json::to_value(response).map_err(|error| error.to_string())?,
        })
    })
}

fn dispatch_preload_lifecycle(
    state: &AppState,
    context: &light_application::ActionContext,
    ports: &command_http::ServerProgrammingPorts<'_>,
    request: light_wire::v2::preload_lifecycle::ProgrammingPreloadLifecycleRequest,
) -> ActionOutput {
    let needs_activation = matches!(request.action, ProgrammingPreloadLifecycleAction::Go { .. });
    run_typed_with_optional_activation(state, needs_activation, || {
        ws_programmer_preload_lifecycle_action(
            state,
            &action_request(request, context),
            context,
            ports,
        )
    })
}

fn dispatch_capture_mode(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: light_wire::v2::live_action::ProgrammerCaptureModeLiveActionRequest,
) -> ActionOutput {
    run_interaction(state, session, context, || {
        let response = ws_programmer_capture_mode(state, session, request)
            .and_then(|outcome| serde_json::to_value(outcome).map_err(|error| error.to_string()));
        ActionOutput::plain(response)
    })
}

fn dispatch_surface_action(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    surface_id: &str,
    page: Option<u8>,
) -> ActionOutput {
    run_interaction(state, session, context, || {
        ActionOutput::plain(match page {
            Some(page) => {
                super::playback_surfaces_http::page_live(state, session, surface_id, page)
            }
            None => super::playback_surfaces_http::select_live(state, session, surface_id),
        })
    })
}

fn dispatch_command_execute(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: &WsActionRequest,
    activation_held: bool,
) -> ActionOutput {
    let _activation = match (!activation_held)
        .then(|| try_programming_activation(state))
        .transpose()
    {
        Ok(activation) => activation,
        Err(error) => return ActionOutput::plain(Err(error)),
    };
    // Execute owns replay, publication and Highlight reconciliation inside its
    // ordered Programming service. An external wrapper would repeat that work.
    ActionOutput::plain(ws_programmer_execute(
        state,
        session,
        request,
        Some(context),
    ))
}

fn dispatch_programmer_undo(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
) -> ActionOutput {
    let _activation = match try_programming_activation(state) {
        Ok(activation) => activation,
        Err(error) => return ActionOutput::plain(Err(error)),
    };
    ActionOutput::plain(
        run_programmer_undo(state, session, context, "software")
            .map_err(|error| error.message)
            .map(|changed| serde_json::json!({"changed":changed})),
    )
}

fn dispatch_dynamic_action(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    activation_held: bool,
    action: LiveAction,
) -> ActionOutput {
    run_interaction_with_activation(state, session, context, activation_held, || {
        let result = match action {
            LiveAction::DynamicPreview(request) => {
                super::dynamics_http::preview_action(state, session, context, request)
                    .map(serde_json::Value::Bool)
            }
            LiveAction::DynamicToggle(request) => {
                dispatch_dynamic_toggle(state, session, context, request)
            }
            LiveAction::DynamicStart(request) => {
                dispatch_dynamic_start(state, session, context, request)
            }
            LiveAction::DynamicOff(request) => {
                dispatch_dynamic_off(state, session, context, request)
            }
            LiveAction::DynamicSize(request) => {
                dispatch_dynamic_update(state, session, context, request, DynamicUpdateField::Size)
            }
            LiveAction::DynamicSpeed(request) => {
                dispatch_dynamic_update(state, session, context, request, DynamicUpdateField::Speed)
            }
            LiveAction::DynamicPhase(request) => {
                dispatch_dynamic_update(state, session, context, request, DynamicUpdateField::Phase)
            }
            LiveAction::DynamicFixAt(request) => {
                dispatch_dynamic_fix_at(state, session, context, request)
            }
            _ => Err("expected Dynamic live action".into()),
        };
        ActionOutput::plain(result)
    })
}

fn dispatch_timecode(
    state: &AppState,
    session: &Session,
    request: light_wire::v2::timecode::TimecodeTransportActionRequest,
) -> ActionOutput {
    ActionOutput::plain(
        timecode_v2::apply_transport_request(state, session.desk.id, request)
            .and_then(|snapshot| {
                serde_json::to_value(snapshot)
                    .map_err(|error| ApiError::internal(error.to_string()))
            })
            .map_err(|error| error.message),
    )
}

fn is_dynamic_action(action: &LiveAction) -> bool {
    matches!(
        action,
        LiveAction::DynamicPreview(_)
            | LiveAction::DynamicToggle(_)
            | LiveAction::DynamicStart(_)
            | LiveAction::DynamicOff(_)
            | LiveAction::DynamicSize(_)
            | LiveAction::DynamicSpeed(_)
            | LiveAction::DynamicPhase(_)
            | LiveAction::DynamicFixAt(_)
    )
}

fn dispatch_dynamic_toggle(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: DynamicStartLiveActionRequest,
) -> Result<serde_json::Value, String> {
    dispatch_dynamic_start_with(state, session, context, request, true)
}

fn dispatch_dynamic_start(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: DynamicStartLiveActionRequest,
) -> Result<serde_json::Value, String> {
    dispatch_dynamic_start_with(state, session, context, request, false)
}

fn dispatch_dynamic_start_with(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: DynamicStartLiveActionRequest,
    toggle: bool,
) -> Result<serde_json::Value, String> {
    let ports = super::dynamics_adapter::ServerDynamicsPorts { state, session };
    let command = light_application::DynamicStartCommand {
        dynamic_id: request.dynamic_id,
        targets: request
            .request
            .targets
            .into_iter()
            .map(light_core::FixtureId)
            .collect(),
        overrides: dynamic_overrides(request.request.overrides),
        timing: dynamic_timing(request.request.timing),
        undo_group: request.request.undo_group,
    };
    let result = if toggle {
        state.dynamics.toggle(context, command, &ports)
    } else {
        state.dynamics.start(context, command, &ports)
    }
    .map_err(|error| error.message)?;
    persist_programmer(state, session).map_err(|error| error.message)?;
    persist_output_runtime(state).map_err(|error| error.message)?;
    serde_json::to_value(DynamicInstanceActionOutcome {
        request_id: request.request.request_id,
        runtime_instance_id: result.runtime_instance_id,
        controller_id: result.controller_id,
        targets: result.targets.into_iter().map(|target| target.0).collect(),
        started: result.started,
    })
    .map_err(|error| error.to_string())
}

fn dispatch_dynamic_off(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: DynamicOffLiveActionRequest,
) -> Result<serde_json::Value, String> {
    let ports = super::dynamics_adapter::ServerDynamicsPorts { state, session };
    let result = state
        .dynamics
        .off(
            context,
            light_application::DynamicOffCommand {
                controller_id: request.controller_id,
                timing: dynamic_timing(request.request.timing),
            },
            &ports,
        )
        .map_err(|error| error.message)?;
    persist_programmer(state, session).map_err(|error| error.message)?;
    persist_output_runtime(state).map_err(|error| error.message)?;
    serde_json::to_value(DynamicInstanceActionOutcome {
        request_id: request.request.request_id,
        runtime_instance_id: result.runtime_instance_id,
        controller_id: result.controller_id,
        targets: result.targets.into_iter().map(|target| target.0).collect(),
        started: false,
    })
    .map_err(|error| error.to_string())
}

enum DynamicUpdateField {
    Size,
    Speed,
    Phase,
}

fn dispatch_dynamic_update(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: DynamicControllerLiveActionRequest,
    field: DynamicUpdateField,
) -> Result<serde_json::Value, String> {
    let ports = super::dynamics_adapter::ServerDynamicsPorts { state, session };
    let (size, speed_multiplier, phase_offset_degrees) = match field {
        DynamicUpdateField::Size => (Some(request.request.value), None, None),
        DynamicUpdateField::Speed => (None, Some(request.request.value), None),
        DynamicUpdateField::Phase => (None, None, Some(request.request.value)),
    };
    state
        .dynamics
        .update_controller(
            context,
            light_application::DynamicControllerUpdate {
                controller_id: request.controller_id,
                size,
                speed_multiplier,
                phase_offset_degrees,
                undo_group: request.request.undo_group,
            },
            &ports,
        )
        .map_err(|error| error.message)?;
    persist_programmer(state, session).map_err(|error| error.message)?;
    persist_output_runtime(state).map_err(|error| error.message)?;
    serde_json::to_value(DynamicControllerActionOutcome {
        request_id: request.request.request_id,
        controller_id: request.controller_id,
        changed: true,
    })
    .map_err(|error| error.to_string())
}

fn dispatch_dynamic_fix_at(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    request: DynamicFixAtActionRequest,
) -> Result<serde_json::Value, String> {
    let ports = super::dynamics_adapter::ServerDynamicsPorts { state, session };
    let applied = state
        .dynamics
        .fix_at(
            context,
            light_application::DynamicFixAtCommand {
                targets: request
                    .targets
                    .into_iter()
                    .map(light_core::FixtureId)
                    .collect(),
                attribute: light_core::AttributeKey(request.attribute.into()),
                value: request.value,
                timing: dynamic_timing(request.timing),
            },
            &ports,
        )
        .map_err(|error| error.message)?;
    if applied > 0 {
        persist_programmer(state, session).map_err(|error| error.message)?;
        persist_output_runtime(state).map_err(|error| error.message)?;
    }
    serde_json::to_value(DynamicControllerActionOutcome {
        request_id: request.request_id,
        controller_id: uuid::Uuid::nil(),
        changed: applied > 0,
    })
    .map_err(|error| error.to_string())
}

fn dynamic_overrides(
    value: light_wire::v2::dynamics::DynamicInstanceOverridesProjection,
) -> light_dynamics::DynamicInstanceOverrides {
    light_dynamics::DynamicInstanceOverrides {
        size: value.size,
        speed_multiplier: light_dynamics::Rational {
            numerator: value.speed_multiplier.numerator,
            denominator: value.speed_multiplier.denominator,
        },
        phase_offset_degrees: value.phase_offset_degrees,
    }
}

fn dynamic_timing(
    value: light_wire::v2::dynamics::DynamicValueTimingProjection,
) -> light_dynamics::DynamicValueTiming {
    light_dynamics::DynamicValueTiming {
        fade_millis: value.fade_millis,
        delay_millis: value.delay_millis,
    }
}

fn dispatch_command_line_replace(
    state: &AppState,
    request: CommandLineReplaceLiveActionRequest,
    context: &light_application::ActionContext,
    ports: &command_http::ServerProgrammingPorts<'_>,
) -> ActionOutput {
    let request = WsActionRequest {
        request_id: context.request_id.clone().unwrap_or_default(),
        payload: serde_json::json!({
            "request_id":context.request_id,
            "expected_revision":request.expected_revision,
            "text":request.text,
        }),
    };
    typed_programming(ws_programmer_command_line_replace(
        state, &request, context, ports,
    ))
}

fn dispatch_fixture_control(
    state: &AppState,
    session: &Session,
    request: FixtureControlLiveActionRequest,
    context: &light_application::ActionContext,
) -> ActionOutput {
    run_interaction(
        state,
        session,
        context,
        || match ws_programmer_control_action(state, session, &action_request(request, context)) {
            Ok(result) => ActionOutput {
                response: Ok(result.payload),
            },
            Err(error) => ActionOutput::plain(Err(error)),
        },
    )
}

fn dispatch_fixture_controls(
    state: &AppState,
    session: &Session,
    request: FixtureControlsLiveActionRequest,
    _context: &light_application::ActionContext,
) -> ActionOutput {
    match ws_programmer_control_actions(state, session, request) {
        Ok(result) => ActionOutput {
            response: Ok(result.payload),
        },
        Err(error) => ActionOutput::plain(Err(error)),
    }
}

fn action_request<T: serde::Serialize>(
    value: T,
    context: &light_application::ActionContext,
) -> WsActionRequest {
    WsActionRequest {
        request_id: context.request_id.clone().unwrap_or_default(),
        payload: serde_json::to_value(value).expect("typed live actions always serialize"),
    }
}

fn runtime_output(result: Result<WsTypedRuntimeAction, String>) -> ActionOutput {
    match result {
        Ok(result) => ActionOutput {
            response: Ok(result.payload),
        },
        Err(error) => ActionOutput::plain(Err(error)),
    }
}

fn typed_programming(result: Result<WsTypedProgrammingAction, String>) -> ActionOutput {
    match result {
        Ok(result) => ActionOutput {
            response: Ok(result.payload),
        },
        Err(error) => ActionOutput::plain(Err(error)),
    }
}

fn run_typed_with_activation(
    state: &AppState,
    action: impl FnOnce() -> Result<WsTypedProgrammingAction, String>,
) -> ActionOutput {
    let _activation = match try_programming_activation(state) {
        Ok(activation) => activation,
        Err(error) => return ActionOutput::plain(Err(error)),
    };
    typed_programming(action())
}

fn run_typed_with_optional_activation(
    state: &AppState,
    needs_activation: bool,
    action: impl FnOnce() -> Result<WsTypedProgrammingAction, String>,
) -> ActionOutput {
    if needs_activation {
        run_typed_with_activation(state, action)
    } else {
        typed_programming(action())
    }
}

fn run_interaction(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    action: impl FnOnce() -> ActionOutput,
) -> ActionOutput {
    run_interaction_with_activation(state, session, context, false, action)
}

fn run_interaction_with_activation(
    state: &AppState,
    session: &Session,
    context: &light_application::ActionContext,
    activation_held: bool,
    action: impl FnOnce() -> ActionOutput,
) -> ActionOutput {
    let _activation = if activation_held {
        None
    } else {
        match try_programming_activation(state) {
            Ok(activation) => Some(activation),
            Err(error) => return ActionOutput::plain(Err(error)),
        }
    };
    let before = tracked_state(state, session);
    match state.programming.run_external_interaction(
        context,
        &command_http::ServerProgrammingPorts::new(state, session, "software", true),
        action,
    ) {
        Ok(completed) => {
            let output = completed.output;
            if output.response.is_ok() {
                reconcile_interaction(state, session, &before);
            }
            output
        }
        Err(error) => ActionOutput::plain(Err(error.message)),
    }
}

fn failed_response(request_id: String, revision: u64, error: String) -> WsResponse {
    WsResponse {
        protocol_version: 2,
        request_id,
        ok: false,
        revision,
        payload: None,
        error: Some(error),
        action_timing: None,
    }
}

struct ActionOutput {
    response: Result<serde_json::Value, String>,
}

impl ActionOutput {
    fn plain(response: Result<serde_json::Value, String>) -> Self {
        Self { response }
    }
}

pub(super) struct WsTypedProgrammingAction {
    pub(super) payload: serde_json::Value,
}

struct WsTrackedState {
    interaction: Option<light_programmer::ProgrammerInteractionVersion>,
}

impl WsTrackedState {
    fn selection_revision(&self) -> Option<u64> {
        self.interaction
            .as_ref()
            .map(|state| state.selection_revision)
    }

    fn capture_mode(&self) -> Option<light_programmer::ProgrammerCaptureMode> {
        self.interaction.as_ref().map(|state| state.capture_mode)
    }
}

fn tracked_state(state: &AppState, session: &Session) -> WsTrackedState {
    WsTrackedState {
        interaction: state.programming.interaction_version(session.id),
    }
}

fn reconcile_interaction(state: &AppState, session: &Session, before: &WsTrackedState) {
    let after = tracked_state(state, session);
    if before.capture_mode() != after.capture_mode() {
        reconcile_highlight_capture_mode(state, session, "programmer_capture_mode");
    } else if before.selection_revision() != after.selection_revision() {
        reconcile_highlight_selection(state, session, "programmer_selection");
    }
}

fn interaction_context(session: &Session, request_id: &str) -> light_application::ActionContext {
    light_application::ActionContext::operator(
        session.desk.id,
        session.id.0,
        light_application::ActionSource::UserInterface,
    )
    .with_request_id(request_id)
}

#[cfg(test)]
mod action_timing_tests {
    use super::*;
    use light_wire::v2::playback::PlaybackAction;

    #[test]
    fn playback_timing_distinguishes_the_required_action_matrix() {
        assert_eq!(
            playback_action_timing(&PlaybackAction::Go { pressed: true }),
            "playback_go"
        );
        assert_eq!(
            playback_action_timing(&PlaybackAction::Flash { pressed: true }),
            "playback_flash_press"
        );
        assert_eq!(
            playback_action_timing(&PlaybackAction::Flash { pressed: false }),
            "playback_flash_release"
        );
        assert_eq!(
            playback_action_timing(&PlaybackAction::Master { value: 0.5 }),
            "playback_master"
        );
    }
}
