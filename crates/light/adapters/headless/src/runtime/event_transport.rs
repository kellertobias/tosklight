//! Authenticated v2 filtered event delivery and authoritative Playback repair snapshots.

mod adapter;

use super::{
    ApiError, AppState, EventResource, Session, WsResponse, authenticate_token,
    software_playback_sources,
};
use axum::{
    Router,
    extract::{State, WebSocketUpgrade, ws::Message, ws::WebSocket},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::get,
};
use light_application as application;
use light_wire::v2::events as wire;
use light_wire::v2::live_action::LiveActionFrame;
use light_wire::v2::runtime::RuntimeSessionRole;
use serde::Serialize;

const DEFAULT_CAPACITY: usize = 256;
const MAX_CAPACITY: usize = 1_024;
const MAX_RATE_LIMITS: usize = 64;

pub(super) fn router() -> Router<AppState> {
    Router::new().route("/api/v2/events", get(ws_events))
}

async fn ws_events(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let session = authenticate_protocols(&state, &headers)?;
    Ok(ws
        .protocols(["light.events.v2", "light.v2"])
        .on_upgrade(move |socket| handle_socket(socket, state, session))
        .into_response())
}

pub(super) fn authenticate_protocols(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<Session, ApiError> {
    let token = websocket_token(headers)
        .ok_or_else(|| ApiError::unauthorized("WebSocket session token protocol is missing"))?;
    authenticate_token(state, token)
}

fn websocket_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::SEC_WEBSOCKET_PROTOCOL)?
        .to_str()
        .ok()?
        .split(',')
        .map(str::trim)
        .find_map(|protocol| protocol.strip_prefix("light.token."))
}

async fn handle_socket(mut socket: WebSocket, state: AppState, session: Session) {
    let Some(request) = next_client_message(&mut socket).await else {
        return;
    };
    let request = match request {
        ClientMessage::Event(request) => Ok(request),
        ClientMessage::Action(_) => Err("the first event message must subscribe".into()),
        ClientMessage::Invalid { error, .. } => Err(error),
    };
    // An Architect follows the show on the opt-in sync feed; the desk shows that it does.
    let architect = matches!(
        &request,
        Ok(wire::EventClientMessage::Subscribe { filter, .. })
            if filter.topics.contains(&wire::EventTopic::ShowSync)
    );
    let operator = matches!(
        &request,
        Ok(wire::EventClientMessage::Subscribe { filter, .. })
            if filter.capabilities.contains(&wire::EventCapability::System)
                && filter.capabilities.contains(&wire::EventCapability::Desk)
                && filter.objects.is_empty()
                && (filter.classes.is_empty() || filter.classes.contains(&wire::EventClass::Projection))
    );
    let mut stream = match EventStream::subscribe(&state.events, &session, request) {
        Ok(stream) => stream,
        Err(error) => {
            send_wire(&mut socket, wire::EventServerMessage::Error { error }).await;
            return;
        }
    };
    let _operator = operator.then(|| state.sessions.register_operator_socket(session.id));
    if !send_wire(&mut socket, stream.ready()).await {
        return;
    }
    let visualizer = state.sessions.role(session.id) == RuntimeSessionRole::Visualizer;
    if visualizer {
        state.sessions.set_visualizer_connected(session.id, true);
        publish_visualizer_connection(&state);
    }
    if architect {
        publish_architect_sync(&state);
    }
    // Socket lifetime owns only sources actually used on this connection. The guard
    // also runs on task cancellation and send/receive failure.
    let socket_owner = SocketPlaybackOwner {
        socket: state.software_playback_sources.open(session.desk.id),
        state: state.clone(),
    };
    event_loop(
        &mut socket,
        &mut stream,
        &state,
        &session,
        &socket_owner.socket,
    )
    .await;
    drop(socket_owner);
    drop(stream);
    if visualizer {
        state.sessions.set_visualizer_connected(session.id, false);
        publish_visualizer_connection(&state);
    }
    if architect {
        publish_architect_sync(&state);
    }
}

fn publish_architect_sync(state: &AppState) {
    state
        .events
        .publish(light_application::EventDraft::architect_sync_changed(
            light_application::ArchitectSyncNotification {
                active: state
                    .events
                    .has_subscriber_for(light_application::EventTopic::ShowSync),
            },
        ));
}

fn publish_visualizer_connection(state: &AppState) {
    state.events.publish(
        light_application::EventDraft::visualizer_connection_changed(
            light_application::VisualizerConnectionNotification {
                connected: state.sessions.has_visualizer_connection(),
            },
        ),
    );
}

async fn event_loop(
    socket: &mut WebSocket,
    stream: &mut EventStream,
    state: &AppState,
    session: &Session,
    playback_socket: &software_playback_sources::SoftwarePlaybackSocket,
) {
    loop {
        let item = tokio::select! {
            delivery = stream.next() => LoopItem::Delivery(delivery),
            request = next_client_message(socket) => LoopItem::Client(request),
        };
        if !handle_loop_item(socket, stream, state, session, playback_socket, item).await {
            return;
        }
    }
}

enum LoopItem {
    Delivery(Option<wire::EventServerMessage>),
    Client(Option<ClientMessage>),
}

async fn handle_loop_item(
    socket: &mut WebSocket,
    stream: &EventStream,
    state: &AppState,
    session: &Session,
    playback_socket: &software_playback_sources::SoftwarePlaybackSocket,
    item: LoopItem,
) -> bool {
    match item {
        LoopItem::Delivery(Some(message)) => send_wire(socket, message).await,
        LoopItem::Delivery(None) | LoopItem::Client(None) => false,
        LoopItem::Client(Some(message)) => {
            send_server_message(
                socket,
                client_response_on_socket(stream, state, session, message, Some(playback_socket))
                    .await,
            )
            .await
        }
    }
}

pub(super) async fn client_response(
    stream: &EventStream,
    state: &AppState,
    session: &Session,
    message: ClientMessage,
) -> ServerMessage {
    client_response_on_socket(stream, state, session, message, None).await
}

async fn client_response_on_socket(
    stream: &EventStream,
    state: &AppState,
    session: &Session,
    message: ClientMessage,
    socket: Option<&software_playback_sources::SoftwarePlaybackSocket>,
) -> ServerMessage {
    match message {
        ClientMessage::Event(wire::EventClientMessage::Repair { cursor }) => {
            ServerMessage::Event(stream.repair(cursor))
        }
        ClientMessage::Event(wire::EventClientMessage::Subscribe { .. }) => {
            ServerMessage::Event(wire::EventServerMessage::Error {
                error: "event subscription is already active".into(),
            })
        }
        ClientMessage::Action(action) => ServerMessage::Command(
            super::ws_dispatch::dispatch_live_action_on_socket(state, session, action, socket)
                .await,
        ),
        ClientMessage::Invalid {
            request_id: Some(request_id),
            error,
        } => ServerMessage::Command(command_error(state, request_id, error)),
        ClientMessage::Invalid {
            request_id: None,
            error,
        } => ServerMessage::Event(wire::EventServerMessage::Error { error }),
    }
}

async fn next_client_message(socket: &mut WebSocket) -> Option<ClientMessage> {
    loop {
        match socket.recv().await? {
            Ok(Message::Text(text)) => {
                return Some(parse_client_message(&text));
            }
            Ok(Message::Ping(value)) => {
                socket.send(Message::Pong(value)).await.ok()?;
            }
            Ok(Message::Close(_)) | Err(_) => return None,
            _ => {}
        }
    }
}

pub(super) enum ClientMessage {
    Event(wire::EventClientMessage),
    Action(LiveActionFrame),
    Invalid {
        request_id: Option<String>,
        error: String,
    },
}

pub(super) enum ServerMessage {
    Event(wire::EventServerMessage),
    Command(WsResponse),
}

fn parse_client_message(text: &str) -> ClientMessage {
    let value = match serde_json::from_str::<serde_json::Value>(text) {
        Ok(value) => value,
        Err(error) => {
            return ClientMessage::Invalid {
                request_id: None,
                error: format!("invalid WebSocket message: {error}"),
            };
        }
    };
    if value.get("type").and_then(serde_json::Value::as_str) == Some("action") {
        let request_id = value
            .get("request_id")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        crate::tolerant_json::log_unknown_value_fields::<LiveActionFrame>(
            "/api/v2/events action",
            &value,
        );
        return match serde_json::from_value(value) {
            Ok(action) => ClientMessage::Action(action),
            Err(error) => ClientMessage::Invalid {
                request_id,
                error: format!("invalid action frame: {error}"),
            },
        };
    }
    if value.get("type").is_some() {
        return match serde_json::from_value(value) {
            Ok(message) => ClientMessage::Event(message),
            Err(error) => ClientMessage::Invalid {
                request_id: None,
                error: format!("invalid event control message: {error}"),
            },
        };
    }
    let request_id = value
        .get("request_id")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    ClientMessage::Invalid {
        request_id,
        error: "WebSocket actions require an explicit type: action frame".into(),
    }
}

fn command_error(state: &AppState, request_id: String, error: String) -> WsResponse {
    WsResponse {
        protocol_version: 2,
        request_id,
        ok: false,
        revision: state.output.snapshot().revision,
        payload: None,
        error: Some(error),
        action_timing: None,
    }
}

async fn send_wire(socket: &mut WebSocket, message: wire::EventServerMessage) -> bool {
    send_json(socket, &message).await
}

async fn send_server_message(socket: &mut WebSocket, message: ServerMessage) -> bool {
    match message {
        ServerMessage::Event(message) => send_wire(socket, message).await,
        ServerMessage::Command(message) => send_json(socket, &message).await,
    }
}

async fn send_json<T: Serialize>(socket: &mut WebSocket, message: &T) -> bool {
    let Ok(json) = serde_json::to_string(message) else {
        return false;
    };
    socket.send(Message::Text(json.into())).await.is_ok()
}

pub(super) struct EventStream {
    events: EventResource,
    pub(super) subscription: application::EventSubscription,
}

impl EventStream {
    pub(super) fn subscribe(
        events: &EventResource,
        session: &Session,
        request: Result<wire::EventClientMessage, String>,
    ) -> Result<Self, String> {
        let message = request?;
        let wire::EventClientMessage::Subscribe {
            filter,
            after_sequence,
            capacity,
            rate_limits,
        } = message
        else {
            return Err("the first event message must subscribe".into());
        };
        validate_cursor(events, after_sequence)?;
        validate_programming_scope(session, &filter, &rate_limits)?;
        let options = subscription_options(capacity, after_sequence, rate_limits)?;
        let subscription = events.subscribe(adapter::application_filter(session, filter), options);
        Ok(Self {
            events: events.clone(),
            subscription,
        })
    }

    pub(super) fn ready(&self) -> wire::EventServerMessage {
        wire::EventServerMessage::Ready {
            cursor: self.cursor(),
        }
    }

    pub(super) async fn next(&mut self) -> Option<wire::EventServerMessage> {
        loop {
            let delivery = self.subscription.next().await?;
            if let Some(message) = adapter::wire_delivery(delivery) {
                return Some(message);
            }
        }
    }

    pub(super) fn repair(&self, cursor: wire::EventSnapshotCursor) -> wire::EventServerMessage {
        if cursor.sequence > self.events.latest_sequence() {
            return wire::EventServerMessage::Error {
                error: "snapshot cursor is newer than the event stream".into(),
            };
        }
        match self.subscription.repair_from_snapshot(cursor.sequence) {
            Ok(()) => wire::EventServerMessage::Repaired { cursor },
            Err(gap) => wire::EventServerMessage::Gap {
                gap: adapter::wire_gap(gap),
            },
        }
    }

    fn cursor(&self) -> wire::EventSnapshotCursor {
        wire::EventSnapshotCursor {
            sequence: self.events.latest_sequence(),
        }
    }
}

fn validate_programming_scope(
    session: &Session,
    filter: &wire::EventSubscriptionFilter,
    rate_limits: &[wire::EventRateLimit],
) -> Result<(), String> {
    for object in filter
        .objects
        .iter()
        .chain(rate_limits.iter().filter_map(|limit| limit.object.as_ref()))
    {
        validate_programming_object(session, object)?;
    }
    Ok(())
}

/// The Programmer objects a client may subscribe to.
///
/// These used to carry the identity of the Programmer they described, and a subscription was
/// checked against the authenticated one. The desk has a single Programmer, so each object names
/// itself and there is nothing to check it against — only whether the name exists at all, which
/// still catches a client asking for a topic the desk does not publish.
fn validate_programming_object(
    _session: &Session,
    object: &wire::EventObject,
) -> Result<(), String> {
    const PROGRAMMER_OBJECTS: [&str; 6] = [
        "programming-lifecycle",
        "programming-values",
        "programming-priority",
        "programming-preload-values",
        "programming-preload-playback-queue",
        "programming-capture-mode",
    ];
    if object.capability != wire::EventCapability::Programmer {
        return Ok(());
    }
    if PROGRAMMER_OBJECTS.contains(&object.id.as_str()) {
        return Ok(());
    }
    Err("unknown Programmer event object".into())
}

fn validate_cursor(events: &EventResource, cursor: Option<u64>) -> Result<(), String> {
    if cursor.is_some_and(|sequence| sequence > events.latest_sequence()) {
        return Err("event cursor is newer than the event stream".into());
    }
    Ok(())
}

fn subscription_options(
    capacity: Option<u16>,
    after_sequence: Option<u64>,
    rate_limits: Vec<wire::EventRateLimit>,
) -> Result<application::SubscriptionOptions, String> {
    let capacity = capacity.map_or(DEFAULT_CAPACITY, usize::from);
    if !(1..=MAX_CAPACITY).contains(&capacity) {
        return Err(format!("event capacity must be within 1-{MAX_CAPACITY}"));
    }
    validate_rate_limits(&rate_limits)?;
    Ok(application::SubscriptionOptions {
        capacity,
        after_sequence,
        rate_limits: adapter::application_rate_limits(rate_limits),
    })
}

fn validate_rate_limits(limits: &[wire::EventRateLimit]) -> Result<(), String> {
    if limits.len() > MAX_RATE_LIMITS {
        return Err(format!(
            "at most {MAX_RATE_LIMITS} event rate limits are allowed"
        ));
    }
    for (index, limit) in limits.iter().enumerate() {
        validate_rate_limit(limit)?;
        if limits[..index]
            .iter()
            .any(|other| same_rate_topic(other, limit))
        {
            return Err("duplicate event rate-limit topic".into());
        }
    }
    Ok(())
}

fn validate_rate_limit(limit: &wire::EventRateLimit) -> Result<(), String> {
    if limit.min_interval_millis == 0 {
        return Err("event rate-limit intervals must be greater than zero".into());
    }
    if !matches!(
        limit.class,
        wire::EventClass::Projection | wire::EventClass::Telemetry
    ) {
        return Err("only replaceable projection and telemetry events may be rate-limited".into());
    }
    if limit
        .object
        .as_ref()
        .is_some_and(|object| object.capability != limit.capability)
    {
        return Err("event rate-limit object capability must match its topic".into());
    }
    Ok(())
}

fn same_rate_topic(left: &wire::EventRateLimit, right: &wire::EventRateLimit) -> bool {
    left.capability == right.capability && left.class == right.class && left.object == right.object
}

#[cfg(test)]
#[path = "tests/event_transport_tests.rs"]
mod tests;

struct SocketPlaybackOwner {
    state: AppState,
    socket: software_playback_sources::SoftwarePlaybackSocket,
}
impl Drop for SocketPlaybackOwner {
    fn drop(&mut self) {
        if let Err(error) = software_playback_sources::close_socket(&self.state, &self.socket) {
            tracing::error!(error = %error.message, "Failed to release disconnected software Playback controls");
        }
    }
}
