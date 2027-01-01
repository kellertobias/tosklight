//! A paired phone shares the operator desk's session and programmer. Only the controls
//! held by this connection are released when the remote goes away.
use super::*;
use axum::extract::{
    WebSocketUpgrade,
    ws::{Message, WebSocket},
};
use light_wire::v2::{events as wire, iphone_live::*};
use std::collections::VecDeque;
use tokio_util::sync::CancellationToken;

mod action;
mod address;
mod controls;
mod focus;
mod held;
mod limits;
pub(super) mod patch;
mod snapshot;
#[cfg(test)]
mod tests;

pub(super) fn upgrade(
    state: AppState,
    ws: WebSocketUpgrade,
    cancel: CancellationToken,
) -> axum::response::Response {
    ws.max_message_size(32 * 1024)
        .max_frame_size(32 * 1024)
        .on_upgrade(move |mut socket| async move {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => {}
                outcome = serve(&state, &mut socket) => {
                    if let Err(error) = outcome {
                        let _ = send(&mut socket, &PhoneServerMessage::Error { error }).await;
                    }
                }
            }
            let _ = tokio::time::timeout(Duration::from_secs(1), socket.send(Message::Close(None)))
                .await;
        })
}

fn current_show(state: &AppState) -> Result<ShowEntry, String> {
    if state.active_show.in_recovery() {
        return Err("Resolve show recovery at the desk.".into());
    }
    state
        .active_show
        .current()
        .ok_or_else(|| "Open a show at the desk.".into())
}

fn check_session(state: &AppState, session: &Session) -> Result<(), String> {
    if !state.sessions.session(session.id).is_some_and(|active| {
        active.connected && active.desk.id == session.desk.id && active.capability.may_program()
    }) {
        return Err("The operator desk disconnected.".into());
    }
    Ok(())
}

fn operator(state: &AppState) -> Result<Session, String> {
    let desk = state
        .installation
        .desk()
        .map_err(|error| error.to_string())?;
    let source = state
        .sessions
        .operator_session_on_desk(desk.id)
        .ok_or("Open ToskLight Control on this desk.")?;
    let session = state
        .sessions
        .operator_surface(&source)
        .and_then(|id| state.sessions.session(id))
        .unwrap_or(source);
    check_session(state, &session)?;
    Ok(session)
}

fn subscribe(state: &AppState, session: &Session) -> Result<event_transport::EventStream, String> {
    use wire::EventClass::{Projection, Safety, Transition};
    event_transport::EventStream::subscribe(
        &state.events,
        session,
        Ok(wire::EventClientMessage::Subscribe {
            filter: wire::EventSubscriptionFilter {
                classes: vec![Projection, Safety, Transition],
                ..Default::default()
            },
            after_sequence: None,
            capacity: Some(128),
            rate_limits: Vec::new(),
        }),
    )
}

async fn serve(state: &AppState, socket: &mut WebSocket) -> Result<(), String> {
    let session = operator(state)?;
    let mut surface = held::Surface::new(state, &session);
    // Subscribe before reading the initial state, so changes during the read cannot be lost.
    let mut stream = subscribe(state, &session)?;
    let mut cache = snapshot::Projection::default();
    let mut sent = cache.read(state, &session).await?;
    send(socket, &sent).await?;
    let mut recent = VecDeque::new();
    let mut refresh = None;
    // Both clients ping every two seconds. A dead Wi-Fi link need not send a TCP close.
    let mut deadline = tokio::time::Instant::now() + Duration::from_secs(8);
    loop {
        // Coalesce bursts of associated programmer and playback events. Idle connections
        // read nothing from the engine or the show store.
        tokio::select! {
            biased;
            _ = tokio::time::sleep_until(deadline) => return Err("Remote heartbeat lost.".into()),
            _ = tokio::time::sleep_until(refresh.unwrap_or_else(tokio::time::Instant::now)), if refresh.is_some() => {
                refresh = None;
                let next = cache.read(state, &session).await?;
                if held::invalidated(&sent, &next) || surface.reassigned() {
                    surface = held::Surface::new(state, &session);
                }
                if next != sent {
                    send(socket, &next).await?;
                    sent = next;
                }
                continue;
            }
            incoming = socket.recv() => {
                deadline = tokio::time::Instant::now() + Duration::from_secs(8);
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        let response = receive(state, &session, &mut recent, &text, &surface).await;
                        send(socket, &response).await?;
                    }
                    Some(Ok(Message::Ping(bytes))) => {
                        tokio::time::timeout(Duration::from_secs(3), socket.send(Message::Pong(bytes)))
                            .await.map_err(|_| "Remote connection stalled")?.map_err(|e| e.to_string())?;
                        continue;
                    }
                    Some(Ok(Message::Pong(_))) => continue,
                    Some(Ok(Message::Binary(_))) => return Err("Expected JSON text".into()),
                    _ => return Ok(()),
                }
            }
            message = stream.next() => {
                match message {
                    Some(wire::EventServerMessage::Event { event }) => {
                        if !cache.invalidate(event.payload) {
                            continue;
                        }
                    }
                    Some(wire::EventServerMessage::Gap { .. }) => {
                        stream = subscribe(state, &session)?;
                        cache = snapshot::Projection::default();
                    }
                    Some(wire::EventServerMessage::Error { error }) => return Err(error),
                    None => return Ok(()),
                    _ => continue,
                }
            }
        }
        refresh.get_or_insert_with(|| tokio::time::Instant::now() + Duration::from_millis(20));
    }
}

async fn receive(
    state: &AppState,
    session: &Session,
    recent: &mut VecDeque<String>,
    text: &str,
    surface: &held::Surface,
) -> PhoneServerMessage {
    let raw = serde_json::from_str::<serde_json::Value>(text).unwrap_or_default();
    let request_id = raw["request_id"]
        .as_str()
        .filter(|id| id.len() <= 128)
        .unwrap_or("")
        .to_owned();
    let outcome = if request_id.trim().is_empty() {
        Err("Expected a request_id of 1–128 characters.".into())
    } else if recent.contains(&request_id) {
        Err("Duplicate request".into())
    } else {
        crate::tolerant_json::log_unknown_value_fields::<PhoneActionFrame>(
            "/api/v2/remote/live",
            &raw,
        );
        match serde_json::from_value(raw) {
            Ok(request) => {
                if recent.len() >= 256 {
                    recent.pop_front();
                }
                recent.push_back(request_id.clone());
                action::dispatch(state, session, request, surface).await
            }
            Err(_) => Err("Invalid remote action.".into()),
        }
    };
    PhoneServerMessage::Result {
        request_id,
        ok: outcome.is_ok(),
        error: outcome.err(),
    }
}

async fn send(socket: &mut WebSocket, message: &PhoneServerMessage) -> Result<(), String> {
    let payload = serde_json::to_string(message).map_err(|e| e.to_string())?;
    tokio::time::timeout(
        Duration::from_secs(3),
        socket.send(Message::Text(payload.into())),
    )
    .await
    .map_err(|_| "Remote connection stalled")?
    .map_err(|e| e.to_string())
}
