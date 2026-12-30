//! The configuration event stream a desk connection follows once its scene is up.

use super::source_pacing::SourcePacing;
use super::{
    Command, ConnectionState, DeskConnection, Message, ProviderOutbox, read_scene, read_view,
    replaces_the_show, scene_affecting, view_affecting,
};
use crate::client::{DeskClient, OutputReply};
use futures_util::{SinkExt, StreamExt};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

type EventSocket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

#[derive(Clone, Copy, Default)]
pub(super) struct Subscription {
    pub(super) show_id: Option<uuid::Uuid>,
    pub(super) cursor: Option<u64>,
}

const SOURCE_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_FAILURES: u8 = 3;

/// Configuration and internal output share the session, but neither waits for the
/// other's network I/O. Dropping this scope cancels all outstanding work together.
pub(super) async fn watch(
    client: &DeskClient,
    connection: &DeskConnection,
    outbox: &ProviderOutbox,
    orders: &mut tokio::sync::mpsc::UnboundedReceiver<Command>,
    stop: &AtomicBool,
    demand: &super::output_demand::OutputDemand,
    subscription: Subscription,
) {
    let generation = AtomicU64::new(0);
    let config = follow_configuration(
        client,
        client.endpoint(),
        connection,
        outbox,
        subscription,
        &generation,
    );
    let output = follow_output(client, outbox, demand, subscription.show_id, &generation);
    tokio::pin!(config, output);
    while !stop.load(Ordering::Relaxed) {
        tokio::select! {
            _ = &mut config => return,
            _ = &mut output, if connection.input != crate::DeskInput::Network => return,
            command = orders.recv() => match command {
                None => return,
                Some(Command::Resync) => {
                    let _ = outbox.send(Message::Resync("operator requested".into()));
                    return;
                }
                Some(Command::RendererSettings(intent)) => {
                    if let Ok(update) = client.update_renderer_settings(&intent).await {
                        let _ = outbox.send(Message::RendererSettings(Box::new(update)));
                    }
                }
            },
            _ = tokio::time::sleep(Duration::from_millis(250)) => {}
        }
    }
}

async fn follow_output(
    client: &DeskClient,
    outbox: &ProviderOutbox,
    demand: &super::output_demand::OutputDemand,
    show: Option<uuid::Uuid>,
    generation: &AtomicU64,
) {
    let mut pacing = SourcePacing::new(Instant::now());
    let mut previous = None;
    let mut refresh = Instant::now();
    let mut failures = 0;
    loop {
        tokio::time::sleep_until(pacing.deadline().into()).await;
        let started = Instant::now();
        let scene = generation.load(Ordering::Relaxed);
        let request = demand.snapshot();
        let after = previous.take().and_then(|(lane, generation, sequence)| {
            (lane == request && generation == scene && started < refresh).then_some(sequence)
        });
        let result = tokio::time::timeout(SOURCE_TIMEOUT, request.read(client, after)).await;
        pacing.completed(started);
        let Ok(Some(reply)) = result else {
            failures += 1;
            if failures >= MAX_FAILURES {
                let _ = outbox.send(Message::Resync(
                    "internal output unavailable, reconnecting".into(),
                ));
                return;
            }
            continue;
        };
        failures = 0;
        if generation.load(Ordering::Relaxed) != scene || !demand.accepts(request) {
            continue;
        }
        let (read, cursor) = match reply {
            OutputReply::Unchanged(sequence) => {
                previous = Some((request, scene, sequence));
                pacing.follow_live(started, true);
                continue;
            }
            OutputReply::Picture(read, cursor) => (read, cursor),
        };
        // A switch can race the event subscription or occur while it is offline.
        let current = read.output.native.as_ref().and_then(|lane| lane.show_id);
        if matches!((show, current), (Some(a), Some(b)) if a != b) {
            let _ = outbox.send(Message::Resync("internal output changed show".into()));
            return;
        }
        if let Some(sequence) = cursor {
            // Periodically reassert a complete picture even if the previous
            // snapshot was discarded during scene setup.
            refresh = started + Duration::from_secs(1);
            previous = Some((request, scene, sequence));
            pacing.follow_live(started, false);
        }
        if outbox.send_output(read).is_err() {
            return;
        }
    }
}

async fn follow_configuration(
    client: &DeskClient,
    endpoint: &str,
    connection: &DeskConnection,
    outbox: &ProviderOutbox,
    mut subscription: Subscription,
    generation: &AtomicU64,
) {
    let internal = connection.input != crate::DeskInput::Network;
    let mut interrupted = false;
    loop {
        let socket = tokio::time::timeout(
            Duration::from_secs(3),
            open_event_stream(client, endpoint, subscription.cursor),
        )
        .await;
        if matches!(socket, Ok(Err(StreamFailure::SessionExpired))) {
            // Live output is readable without a session. A restarted desk can still
            // answer it, but its frame counters and event cursor belong to a new epoch.
            let _ = outbox.send(Message::Resync("desk session expired".into()));
            return;
        }
        if let Ok(Ok(mut socket)) = socket {
            if interrupted && subscription.cursor.is_none() {
                // Older sources cannot replay the changes missed during an outage.
                let _ = outbox.send(Message::Resync(
                    "refreshing after event stream interruption".into(),
                ));
                return;
            }
            if let Some(settings) = client.renderer_settings().await {
                let _ = outbox.send(Message::RendererSettings(Box::new(settings)));
            }
            while let Some(text) = next_event(&mut socket, internal).await {
                let Some(frame) = crate::wire::EventFrame::parse(&text) else {
                    if matches!(
                        serde_json::from_str::<light_wire::v2::events::EventServerMessage>(&text),
                        Ok(light_wire::v2::events::EventServerMessage::Gap { .. }
                            | light_wire::v2::events::EventServerMessage::Error { .. })
                    ) {
                        let _ = outbox.send(Message::Resync(
                            "configuration subscription needs a fresh snapshot".into(),
                        ));
                        return;
                    }
                    continue;
                };
                let structural = scene_affecting(&frame.kind);
                let sequence = frame.sequence;
                if !apply_configuration_event(
                    frame,
                    client,
                    endpoint,
                    connection,
                    outbox,
                    subscription.show_id,
                )
                .await
                {
                    return;
                }
                if structural {
                    // Invalidate only reads that crossed the publication of a new scene.
                    generation.fetch_add(1, Ordering::Relaxed);
                }
                if sequence > 0 {
                    subscription.cursor = Some(sequence);
                }
            }
        }
        if !internal {
            let _ = outbox.send(Message::Connection(ConnectionState::Stale {
                endpoint: endpoint.to_owned(),
                reason: "configuration stream unavailable, reconnecting".into(),
            }));
            return;
        }
        interrupted = true;
        tokio::time::sleep(connection.retry).await;
    }
}

/// Quiet shows are normal. Only an unanswered probe indicates a silent disconnect.
async fn next_event(socket: &mut EventSocket, internal: bool) -> Option<String> {
    use tokio_tungstenite::tungstenite::Message as Ws;
    let mut probing = false;
    loop {
        let message = if internal {
            match tokio::time::timeout(Duration::from_secs(3), socket.next()).await {
                Ok(message) => message?.ok()?,
                Err(_) if probing => return None,
                Err(_) => {
                    tokio::time::timeout(
                        Duration::from_secs(1),
                        socket.send(Ws::Ping(Default::default())),
                    )
                    .await
                    .ok()?
                    .ok()?;
                    probing = true;
                    continue;
                }
            }
        } else {
            socket.next().await?.ok()?
        };
        match message {
            Ws::Close(_) => return None,
            Ws::Text(text) => return Some(text.to_string()),
            Ws::Pong(_) => probing = false,
            _ => {}
        }
    }
}

async fn apply_configuration_event(
    frame: crate::wire::EventFrame,
    client: &DeskClient,
    endpoint: &str,
    connection: &DeskConnection,
    outbox: &ProviderOutbox,
    show: Option<uuid::Uuid>,
) -> bool {
    if frame.kind == "renderer_settings_changed" {
        if let Some(settings) = frame.renderer_settings {
            let _ = outbox.send(Message::RendererSettings(Box::new(settings)));
        } else if let Some(settings) = client.renderer_settings().await {
            let _ = outbox.send(Message::RendererSettings(Box::new(settings)));
        }
        return true;
    }
    // A different show is a different scene: its values, mappings and identity all change
    // together, so it is staged as a whole rather than merged into what is displayed.
    if replaces_the_show(&frame.kind) {
        let _ = outbox.send(Message::Resync(format!("{} changed the scene", frame.kind)));
        return false;
    }
    // A preview change is one small re-read, not a scene resynchronisation: the rig has not
    // moved, only what it is being lit with.
    if frame.kind == "preview_values_changed" {
        if let Some(preview) = client.preview_values().await {
            let _ = outbox.send(Message::Preview(Box::new(preview)));
        }
        return true;
    }
    if frame.kind == "visualizer_selection_changed" {
        if let Some(selection) = client.selection().await {
            let _ = outbox.send(Message::Selection(Box::new(selection)));
        }
        return true;
    }
    // The desk moving a camera is not a change of rig: nothing is re-read but the view.
    if view_affecting(&frame.kind) {
        if let Some(view) = read_view(client, connection).await {
            let _ = outbox.send(Message::View(Box::new(view)));
        }
        return true;
    }
    if !scene_affecting(&frame.kind) {
        return true;
    }
    match read_scene(client, endpoint, connection).await {
        Ok((plan, mappings, diagnostics, _)) => {
            if plan.scene.show_id != show {
                let _ = outbox.send(Message::Resync("scene changed show".into()));
                return false;
            }
            let _ = outbox.send(Message::delta(plan, mappings, diagnostics));
        }
        Err(error) => {
            // The re-read is the only thing that failed; the displayed scene is still the
            // last good one, so this asks for the full path rather than pretending.
            let _ = outbox.send(Message::Resync(format!(
                "{} changed the scene, and re-reading it failed: {}",
                frame.kind, error.detail
            )));
            return false;
        }
    }
    true
}

enum StreamFailure {
    SessionExpired,
    Unavailable,
}

/// Open the desk's event stream and subscribe to the projections the renderer follows.
async fn open_event_stream(
    client: &DeskClient,
    endpoint: &str,
    after_sequence: Option<u64>,
) -> Result<EventSocket, StreamFailure> {
    use light_wire::v2::events::{
        EventCapability, EventClass, EventClientMessage, EventSubscriptionFilter,
    };
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::http::header::SEC_WEBSOCKET_PROTOCOL;

    let token = client.token().ok_or(StreamFailure::SessionExpired)?;
    let url = endpoint
        .replacen("http://", "ws://", 1)
        .replacen("https://", "wss://", 1);
    let mut request = format!("{url}/api/v2/events")
        .into_client_request()
        .map_err(|_| StreamFailure::Unavailable)?;
    let protocols = format!("light.events.v2, light.v2, light.token.{token}");
    request.headers_mut().insert(
        SEC_WEBSOCKET_PROTOCOL,
        protocols
            .parse()
            .map_err(|_| StreamFailure::SessionExpired)?,
    );
    let (mut socket, _) = tokio_tungstenite::connect_async(request)
        .await
        .map_err(|error| match error {
            tokio_tungstenite::tungstenite::Error::Http(response)
                if matches!(response.status().as_u16(), 401 | 403) =>
            {
                StreamFailure::SessionExpired
            }
            _ => StreamFailure::Unavailable,
        })?;
    let subscribe = EventClientMessage::Subscribe {
        filter: EventSubscriptionFilter {
            capabilities: vec![EventCapability::Show, EventCapability::Desk],
            classes: vec![EventClass::Projection],
            ..Default::default()
        },
        after_sequence,
        capacity: Some(128),
        rate_limits: Vec::new(),
    };
    socket
        .send(tokio_tungstenite::tungstenite::Message::Text(
            serde_json::to_string(&subscribe)
                .map_err(|_| StreamFailure::Unavailable)?
                .into(),
        ))
        .await
        .map_err(|_| StreamFailure::Unavailable)?;
    Ok(socket)
}

#[cfg(test)]
mod tests;
