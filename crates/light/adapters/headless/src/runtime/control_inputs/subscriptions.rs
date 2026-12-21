use super::*;

pub(in crate::runtime) fn handle_subscription_osc(
    state: &AppState,
    address: &str,
    arguments: &[OscArgument],
    source: Option<&str>,
) -> bool {
    if address != "/light/subscribe" && address != "/light/unsubscribe" {
        return false;
    }
    let Some(client_id) = osc_string(arguments.first()) else {
        return true;
    };
    if address == "/light/unsubscribe" {
        unsubscribe_osc_client(state, &client_id);
        return true;
    }
    let Some((path, port, command_source)) = subscription_target(arguments, source) else {
        return true;
    };
    subscribe_osc_client(state, client_id, &path, port, command_source);
    true
}

fn osc_string(argument: Option<&OscArgument>) -> Option<String> {
    match argument? {
        OscArgument::String(value) => Some(value.clone()),
        _ => None,
    }
}

fn subscription_target(
    arguments: &[OscArgument],
    source: Option<&str>,
) -> Option<(String, u16, SocketAddr)> {
    let path = osc_string(arguments.get(1))?;
    let port = match arguments.get(2)? {
        OscArgument::Int(value) => u16::try_from(*value).ok()?,
        _ => return None,
    };
    Some((path, port, source?.parse().ok()?))
}

fn unsubscribe_osc_client(state: &AppState, client_id: &str) {
    let removed = state.integrations.unregister_osc_subscriber(client_id);
    if let Some(subscriber) = removed {
        state.integrations.desk_keys().cancel(state, |owner| {
            *owner == KeyOwner::Osc(subscriber.command_source)
        });
        cancel_held_surface(state, client_id, subscriber.session_id);
        state
            .integrations
            .remove_suppression_source(subscriber.session_id, subscriber.command_source);
        disconnect_orphaned_osc_session(state, subscriber.session_id);
    }
    emit(
        state,
        "hardware_connection_changed",
        serde_json::json!({"connected":state.hardware_connected()}),
    );
}

fn subscribe_osc_client(
    state: &AppState,
    client_id: String,
    requested_alias: &str,
    port: u16,
    command_source: SocketAddr,
) {
    let mut target = command_source;
    target.set_port(port);
    let Some(desk) = osc_control_desk(state) else {
        return;
    };
    // The surface keeps the path it connected on, so feedback returns the way commands arrive and
    // both canonical paths — `desk` and `remote` — work alongside any alias saved configuration
    // still names.
    let path = requested_alias.to_ascii_lowercase();
    let existing = state.integrations.osc_subscriber(&client_id);
    let attached = attached_osc_session(state, desk.id);
    let reusable = reusable_osc_session(state, &client_id, &path, existing.as_ref());
    let session_id =
        resolve_osc_session(state, &desk, &path, existing.as_ref(), attached, reusable);
    let subscriber = OscSubscriber {
        capability: osc_surface_capability(requested_alias),
        path,
        target,
        command_source,
        session_id,
        last_seen: Instant::now(),
        shifted: false,
        shift_held: false,
        record_shifted: None,
        last_highlight_action: None,
    };
    let live_session = state.sessions.session(session_id).is_some_and(|session| {
        session.connected
            && session.desk.id == desk.id
            && state.programming.get(session_id).is_some()
    });
    if !live_session {
        // Do not replace another live socket identity with an invalid operator session.
        unsubscribe_osc_client(state, &client_id);
        return;
    }
    if !state
        .integrations
        .renew_osc_subscriber(&client_id, &subscriber)
    {
        replace_osc_subscriber(state, client_id, subscriber);
    }
    emit(
        state,
        "hardware_connection_changed",
        serde_json::json!({"connected":state.hardware_connected()}),
    );
    send_osc_feedback(state, true);
}

fn attached_osc_session(state: &AppState, desk_id: Uuid) -> Option<Session> {
    let session = state.sessions.sessions().into_iter().find(|session| {
        session.connected
            && session.desk.id == desk_id
            && state.programming.get(session.id).is_some()
    });
    if let Some(session) = &session {
        attach_session_command_context(state, session);
    }
    session
}

fn reusable_osc_session(
    state: &AppState,
    client_id: &str,
    path: &str,
    existing: Option<&OscSubscriber>,
) -> Option<Session> {
    existing
        .filter(|subscriber| !subscriber.path.eq_ignore_ascii_case(path))
        .filter(|subscriber| !state.sessions.has_bound_client(subscriber.session_id))
        .filter(|subscriber| {
            state
                .integrations
                .osc_session_is_exclusive_to_client(client_id, subscriber.session_id)
        })
        .and_then(|subscriber| state.sessions.session(subscriber.session_id))
}

fn resolve_osc_session(
    state: &AppState,
    desk: &ControlDesk,
    path: &str,
    existing: Option<&OscSubscriber>,
    attached: Option<Session>,
    reusable: Option<Session>,
) -> SessionId {
    existing
        .filter(|subscriber| subscriber.path.eq_ignore_ascii_case(path))
        .filter(|subscriber| {
            state
                .sessions
                .session(subscriber.session_id)
                .is_some_and(|session| {
                    session.connected
                        && session.desk.id == desk.id
                        && state.programming.get(session.id).is_some()
                })
        })
        .map(|subscriber| subscriber.session_id)
        .or_else(|| attached.map(|session| session.id))
        .or_else(|| reusable.map(|session| reuse_osc_session(state, desk, session)))
        .unwrap_or_else(|| create_osc_session(state, desk))
}

fn reuse_osc_session(state: &AppState, desk: &ControlDesk, mut session: Session) -> SessionId {
    session.desk = desk.clone();
    let context = programming_context(&session, light_application::ActionSource::Osc, None);
    state.programming.run_lifecycle_transition(&context, || {
        attach_session_command_context(state, &session);
        state.sessions.insert_session(session.clone());
    });
    session.id
}

fn create_osc_session(state: &AppState, desk: &ControlDesk) -> SessionId {
    let id = SessionId::new();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id,
        token: Uuid::new_v4().to_string(),
        connected: true,
        desk: desk.clone(),
    };
    let context = programming_context(&session, light_application::ActionSource::Osc, None);
    state.programming.run_lifecycle_transition(&context, || {
        state.programming.start(id);
        attach_session_command_context(state, &session);
        state.sessions.insert_session(session);
    });
    id
}

fn replace_osc_subscriber(state: &AppState, client_id: String, subscriber: OscSubscriber) {
    let session_id = subscriber.session_id;
    let replaced = state
        .integrations
        .replace_osc_subscription(client_id, subscriber);
    for (retired_client, replaced) in replaced {
        // Stable live renewals never replace. A replaced/expired identity cannot retain
        // held controls or its suppression lease. Permanent activations remain intentional.
        state.integrations.desk_keys().cancel(state, |owner| {
            *owner == KeyOwner::Osc(replaced.command_source)
        });
        cancel_held_surface(state, &retired_client, replaced.session_id);
        state
            .integrations
            .remove_suppression_source(replaced.session_id, replaced.command_source);
        if replaced.session_id != session_id {
            disconnect_orphaned_osc_session(state, replaced.session_id);
        }
    }
}

pub(in crate::runtime) fn disconnect_orphaned_osc_session(state: &AppState, session_id: SessionId) {
    if state.sessions.has_bound_client(session_id) || state.integrations.has_osc_session(session_id)
    {
        return;
    }
    state.integrations.remove_session_suppression(session_id);
    let Some(session) = state.sessions.remove_session(session_id) else {
        return;
    };
    let context = programming_context(&session, light_application::ActionSource::Osc, None);
    state.programming.run_lifecycle_transition(&context, || {
        state.programming.disconnect(session_id);
    });
}

fn cancel_held_surface(state: &AppState, client_id: &str, session_id: SessionId) {
    let Some(session) = state.sessions.session(session_id) else {
        tracing::error!(
            ?session_id,
            "Disconnected OSC control owner session is unavailable"
        );
        return;
    };
    if let Err(error) = super::super::playback_control_disconnect::cancel_for_desk(
        state,
        session.desk.id,
        &format!("hardware:{client_id}"),
    ) {
        tracing::error!(error=%error.message,"Disconnected OSC held controls could not be fully released");
    }
}
