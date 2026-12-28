use super::*;

pub(super) fn osc_pressed(arguments: &[OscArgument]) -> bool {
    arguments
        .first()
        .map(|v| match v {
            OscArgument::Bool(v) => *v,
            OscArgument::Int(v) => *v != 0,
            OscArgument::Float(v) => *v > 0.0,
            OscArgument::String(v) => v != "0" && v != "false",
        })
        .unwrap_or(true)
}

pub(super) fn handle_highlight_osc(
    state: &AppState,
    address: &str,
    arguments: &[OscArgument],
    source: Option<&str>,
) {
    let parts = address.trim_matches('/').split('/').collect::<Vec<_>>();
    if parts.len() != 4 || parts[0] != "light" || parts[2] != "highlight" {
        return;
    }
    let pressed = osc_pressed(arguments);
    let action = match parts[3] {
        "on" => HighlightAction::On,
        "off" => HighlightAction::Off,
        "toggle" => HighlightAction::Toggle,
        "next" => HighlightAction::Next,
        "previous" | "prev" => HighlightAction::Previous,
        "all" => HighlightAction::All,
        _ => return,
    };
    let Some(source) = source.and_then(|value| value.parse::<SocketAddr>().ok()) else {
        return;
    };
    if state
        .integrations
        .consume_unassigned_shifted_highlight(source, parts[1], action)
    {
        return;
    }
    if !pressed {
        return;
    }
    let Some(session_id) = state.integrations.accept_highlight_action(
        source,
        parts[1],
        action,
        state.integrations.highlight_action_now(),
    ) else {
        return;
    };
    let Some(session) = state.sessions.session(session_id) else {
        return;
    };
    attach_session_command_context(state, &session);
    let Ok(_activation) = state.active_show.try_acquire() else {
        emit_highlight_osc_rejection(
            state,
            &session,
            action,
            "the active show is changing; retry Highlight",
        );
        return;
    };
    let context = programming_context(&session, light_application::ActionSource::Osc, None);
    let result = run_programming_interaction(
        state,
        &session,
        &context,
        "osc",
        ProgrammingLockPolicy::RequireUnlocked,
        || {
            execute_highlight(
                state,
                &session,
                light_application::HighlightCommand::action(action),
                light_application::ActionSource::Osc,
                true,
            )
        },
    )
    .and_then(|completed| completed.output);
    if let Err(error) = result {
        emit_highlight_osc_rejection(state, &session, action, &error.message);
    }
}

fn emit_highlight_osc_rejection(
    state: &AppState,
    session: &Session,
    action: HighlightAction,
    error: &str,
) {
    emit(
        state,
        "highlight_rejected",
        serde_json::json!({
            "desk_id":session.desk.id,
            "action":action,
            "source":"osc",
            "error":error,
        }),
    );
}

pub(super) fn programmer_osc_session(
    state: &AppState,
    source: Option<SocketAddr>,
) -> Option<(OscSubscriber, Session)> {
    let subscriber =
        source.and_then(|source| state.integrations.osc_subscriber_for_source(source))?;
    let session = state.sessions.session(subscriber.session_id)?;
    Some((subscriber, session))
}

fn handle_shift_osc(
    state: &AppState,
    session: &Session,
    path: &str,
    source: Option<SocketAddr>,
    pressed: bool,
) {
    state.programming.run_desk_operation(session.desk.id, || {
        if read_desk_lock(state).locked {
            return;
        }
        if let Some(source) = source {
            state.integrations.set_shift(source, pressed);
            if !state.integrations.desk_keys().edge(session.desk.id, KeyOwner::Osc(source), "shift", pressed) {
                return;
            }
        }
        emit(
            state,
            "desk_action",
            serde_json::json!({"path":path,"desk_id":session.desk.id,"session_id":session.id,"action":if pressed { "shift-down" } else { "shift-up" },"source":"osc"}),
        );
    });
}

// Only the controller knows when its user holds Record. Packet delivery
// time is never used to infer a hold. Preserve Shift at the down edge.
fn handle_record_osc(
    state: &AppState,
    session: &Session,
    subscriber: &OscSubscriber,
    pressed: bool,
    request_id: Option<&str>,
) -> bool {
    let Some(shifted) = state
        .integrations
        .record_tap(subscriber.command_source, pressed)
    else {
        return true;
    };
    let gesture = command_http::tap_gesture(
        state,
        session,
        light_programmer::command_line::CommandKey::Record,
        shifted,
    );
    command_http::route_osc_command_gesture_outcome(
        state,
        session,
        &subscriber.path,
        "record",
        request_id,
        Some(gesture),
    )
    .unwrap_or(false)
}

fn route_programmer_osc_action(
    state: &AppState,
    session: &Session,
    path: &str,
    action: &str,
    request_id: Option<&str>,
) -> bool {
    if action == "align" {
        attach_session_command_context(state, session);
    }
    if matches!(action, "menu" | "diff") {
        emit(
            state,
            "desk_action",
            serde_json::json!({"path":path,"desk_id":session.desk.id,"session_id":session.id,"request_id":request_id,"action":action,"source":"osc"}),
        );
        true
    } else {
        command_http::route_osc_command_key_outcome(state, session, path, action, request_id)
            .unwrap_or(false)
    }
}

pub(super) fn handle_programmer_osc(
    state: &AppState,
    address: &str,
    arguments: &[OscArgument],
    source: Option<&str>,
) -> bool {
    let parts = address.trim_matches('/').split('/').collect::<Vec<_>>();
    if parts.len() < 4 || parts[0] != "light" || parts[2] != "programmer" {
        return false;
    }
    let pressed = osc_pressed(arguments);
    let request_id = arguments.get(1).and_then(|argument| match argument {
        OscArgument::String(value) if !value.trim().is_empty() => Some(value.as_str()),
        _ => None,
    });
    let source = source.and_then(|value| value.parse::<SocketAddr>().ok());
    let Some((subscriber, session)) = programmer_osc_session(state, source) else {
        return false;
    };
    if read_desk_lock(state).locked
        || !subscriber.path.eq_ignore_ascii_case(parts[1])
        || !subscriber.capability.may_program()
        || !session.capability.may_program()
    {
        return false;
    }
    let action = parts[3];
    // An OSC sender chooses exactly one gesture. Never interpret a hold,
    // a release on that endpoint or an unknown suffix as a short Preload GO.
    if parts.len() != 4 {
        if parts.len() != 5
            || parts[4] != "hold"
            || !pressed
            || !matches!(action, "group" | "grp" | "record" | "preload")
        {
            return false;
        }
        if let Some(source) = source {
            if action == "record" {
                state.integrations.cancel_record_tap(source);
            }
            state.integrations.clear_shift(source);
        }
        return command_http::route_osc_command_gesture_outcome(
            state,
            &session,
            parts[1],
            action,
            request_id,
            Some(light_programmer::command_line::CommandGesture {
                kind: light_programmer::command_line::CommandGestureKind::Hold,
                shifted: subscriber.shifted || subscriber.shift_held,
            }),
        )
        .unwrap_or(false);
    }
    if action == "shift" {
        handle_shift_osc(state, &session, parts[1], source, pressed);
        return true;
    }
    if action == "record" {
        return handle_record_osc(state, &session, &subscriber, pressed, request_id);
    }
    if matches!(action, "page-up" | "page-down") {
        let key = if action == "page-up" {
            "page-up"
        } else {
            "page-down"
        };
        if !state.integrations.desk_keys().edge(
            session.desk.id,
            KeyOwner::Osc(subscriber.command_source),
            key,
            pressed,
        ) {
            return true;
        }
        emit(
            state,
            "desk_action",
            serde_json::json!({"path":parts[1],"desk_id":session.desk.id,"session_id":session.id,"request_id":request_id,"action":action,"value":if pressed { "down" } else { "up" },"source":"osc"}),
        );
        return true;
    }
    if !pressed {
        return false;
    }
    if (subscriber.shifted || subscriber.shift_held)
        && let Some(key) = command_http::osc_command_key(action)
    {
        // A physically held Shift remains active after the one-shot latch is consumed.
        state.integrations.clear_shift(subscriber.command_source);
        if action == "align" {
            attach_session_command_context(state, &session);
        }
        return command_http::route_osc_command_gesture_outcome(
            state,
            &session,
            parts[1],
            action,
            request_id,
            Some(command_http::tap_gesture(state, &session, key, true)),
        )
        .unwrap_or(false);
    }
    let handled = state.programming.run_desk_operation(session.desk.id, || {
        read_desk_lock(state).locked || file_manager::route_osc_input(state, &session, action)
    });
    if handled {
        return true;
    }
    // Interactive surfaces can send their target on the next datagram. Commit
    // the prefix before returning, without a round trip through the desktop.
    let action = if action == "set" && matches!(arguments.get(2), Some(OscArgument::Int(1))) {
        "set-prefix"
    } else {
        action
    };
    route_programmer_osc_action(state, &session, parts[1], action, request_id)
}
