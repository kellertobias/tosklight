//! LAN peers can ask for one active show. Only the local, authenticated menu
//! can answer. No session, library, file or control route is on the LAN router.
use super::{
    ApiError, AppState, HeaderMap, Json, Peer, Query, Role, Router, ShowLibraryActionResult, State,
    StatusCode, Uuid, get,
    wire::{NetworkShowRequest, NetworkShowRequests},
};
use crate::tolerant_json::TolerantJson;
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit},
    http::header,
    response::IntoResponse,
    routing::post,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::{Notify, oneshot},
    time::Instant,
};
use tokio_util::sync::CancellationToken;

const LEASE: Duration = Duration::from_secs(30);
const WAIT: Duration = Duration::from_secs(60);

/// Keep transfers off the LAN control port, including on hosts with a system
/// service already listening there. Desktop HTTP 5000 maps to transfer 15000.
pub(super) fn transfer_port(port: u16) -> u16 {
    port.checked_add(10_000).unwrap_or_else(|| port - 10_000)
}
type Owner = (Uuid, Uuid);
type Reply = Result<Vec<u8>, StatusCode>;

#[derive(Default)]
pub(in crate::runtime) struct Shares {
    gate: tokio::sync::Mutex<()>,
    hub: Arc<Hub>,
}

#[derive(Default)]
struct Hub {
    inner: Mutex<Offers>,
    changed: Notify,
}

#[derive(Default)]
struct Offers {
    menus: HashMap<Owner, Instant>,
    listeners: HashMap<IpAddr, CancellationToken>,
    peers: Vec<Peer>,
    show: Option<(Uuid, String)>,
    pending: Vec<Pending>,
    seen: std::collections::VecDeque<Uuid>,
}

struct Pending {
    request: NetworkShowRequest,
    show_id: Uuid,
    reply: oneshot::Sender<Reply>,
}

impl Offers {
    fn requester(&self, ip: IpAddr) -> Option<&str> {
        self.peers
            .iter()
            .find(|peer| {
                peer.role == Role::Desk
                    && peer.addresses.iter().any(|address| {
                        address
                            .parse::<SocketAddr>()
                            .is_ok_and(|addr| addr.ip() == ip)
                    })
            })
            .map(|peer| peer.name.as_str())
    }

    fn prune(&mut self) {
        self.menus.retain(|_, expires| *expires > Instant::now());
        self.pending.retain(|pending| !pending.reply.is_closed());
        if self.menus.is_empty() {
            self.pending.clear();
            for (_, cancel) in self.listeners.drain() {
                cancel.cancel();
            }
        }
    }

    fn requests(&mut self, owner: Owner) -> Vec<NetworkShowRequest> {
        self.prune();
        if !self.menus.contains_key(&owner) {
            return vec![];
        }
        self.pending
            .iter()
            .map(|pending| pending.request.clone())
            .collect()
    }
}

impl Drop for Shares {
    fn drop(&mut self) {
        let mut inner = self.hub.inner.lock();
        inner.menus.clear();
        inner.prune();
    }
}

impl Shares {
    pub(in crate::runtime) async fn acquire_menu_action(&self) -> impl Drop + '_ {
        self.gate.lock().await
    }

    pub(super) fn active(&self, session: Uuid) -> bool {
        let mut inner = self.hub.inner.lock();
        inner.prune();
        inner.menus.keys().any(|(id, _)| *id == session)
    }
}

fn owner(state: &AppState, headers: &HeaderMap, id: Uuid) -> Result<Owner, ApiError> {
    let session = super::authenticate(state, headers)?;
    if id.is_nil() {
        return Err(ApiError::bad_request("A Show menu ID is required."));
    }
    // An arbitrary web origin must not be able to approve transfers using the
    // main API's permissive CORS policy.
    if headers.contains_key(header::ORIGIN)
        && !headers
            .get(header::ORIGIN)
            .and_then(|origin| origin.to_str().ok())
            .is_some_and(|origin| {
                matches!(
                    origin,
                    "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
                ) || origin == format!("http://127.0.0.1:{}", state.discovery.port())
                    || origin == format!("http://localhost:{}", state.discovery.port())
            })
    {
        return Err(ApiError::forbidden(
            "Use the Show menu on this desktop to approve transfers.",
        ));
    }
    Ok((session.id.0, id))
}

pub(in crate::runtime) async fn menu(
    state: &AppState,
    headers: &HeaderMap,
    menu_id: Uuid,
    open: bool,
) -> Result<ShowLibraryActionResult, ApiError> {
    let key = owner(state, headers, menu_id)?;
    let hub = &state.discovery.shares().hub;
    let port = state.discovery.port();
    let enabled = state.discovery.is_browsing() && !state.output.has_test_clock() && port != 0;
    {
        let mut inner = hub.inner.lock();
        inner.prune();
        if !open {
            inner.menus.remove(&key);
            inner.prune();
            hub.changed.notify_waiters();
            return Ok(ShowLibraryActionResult::ShowMenu { requests: vec![] });
        }
        inner.menus.insert(key, Instant::now() + LEASE);
        inner.peers = super::remote_peers(
            state.discovery.peers(),
            state.discovery.own_instance().as_deref(),
        );
        inner.show = state
            .active_show
            .current()
            .map(|entry| (entry.id.0, entry.name));
    }
    if enabled {
        for ip in if_addrs::get_if_addrs()
            .map_err(ApiError::io)?
            .into_iter()
            .map(|interface| interface.ip())
            .filter(|ip| private_lan(*ip))
        {
            if hub.inner.lock().listeners.contains_key(&ip) {
                continue;
            }
            let listener = match TcpListener::bind((ip, transfer_port(port))).await {
                Ok(listener) => listener,
                Err(error) => {
                    tracing::warn!(%ip,%error,"cannot offer shows on this interface");
                    continue;
                }
            };
            start_listener(state, listener, ip)?;
        }
    }
    Ok(ShowLibraryActionResult::ShowMenu {
        requests: hub.inner.lock().requests(key),
    })
}

fn private_lan(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_private() || ip.is_link_local(),
        IpAddr::V6(ip) => ip.is_unique_local(),
    }
}

fn start_listener(state: &AppState, listener: TcpListener, ip: IpAddr) -> Result<(), ApiError> {
    let hub = &state.discovery.shares().hub;
    let cancel = state.lifecycle.child_cancellation();
    hub.inner.lock().listeners.insert(ip, cancel.clone());
    let owner = hub.clone();
    state
        .lifecycle
        .schedule(async move {
            let app = lan_router(owner.clone());
            let server = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                loop {
                    tokio::select! {
                        _ = tokio::time::sleep(Duration::from_secs(1)) => owner.inner.lock().prune(),
                        _ = cancel.cancelled() => break,
                    }
                }
            });
            if let Err(error) = server.await {
                tracing::warn!(%error, "show transfer stopped");
            }
            Ok(())
        })
        .map_err(|error| {
            hub.inner.lock().listeners.remove(&ip);
            ApiError::unavailable(error.to_string())
        })
}

#[derive(Deserialize)]
pub(super) struct MenuQuery {
    menu_id: Uuid,
}

pub(super) async fn requests(
    State(state): State<AppState>,
    Query(query): Query<MenuQuery>,
    headers: HeaderMap,
) -> Result<Json<NetworkShowRequests>, ApiError> {
    let key = owner(&state, &headers, query.menu_id)?;
    let hub = &state.discovery.shares().hub;
    let notified = hub.changed.notified();
    let requests = hub.inner.lock().requests(key);
    if !requests.is_empty() {
        return Ok(Json(NetworkShowRequests { requests }));
    }
    let _ = tokio::time::timeout(Duration::from_secs(15), notified).await;
    Ok(Json(NetworkShowRequests {
        requests: hub.inner.lock().requests(key),
    }))
}

pub(in crate::runtime) async fn answer(
    state: &AppState,
    headers: &HeaderMap,
    menu_id: Uuid,
    request_id: Uuid,
    approve: bool,
) -> Result<ShowLibraryActionResult, ApiError> {
    let key = owner(state, headers, menu_id)?;
    let hub = &state.discovery.shares().hub;
    let pending = {
        let mut inner = hub.inner.lock();
        inner.prune();
        if !inner.menus.contains_key(&key) {
            return Err(ApiError::conflict("Reopen the Show menu."));
        }
        let index = inner
            .pending
            .iter()
            .position(|p| p.request.request_id == request_id)
            .ok_or_else(|| ApiError::conflict("The show request is no longer waiting."))?;
        inner.pending.remove(index)
    };
    if approve {
        let _guard = state.active_show.acquire_show_change().await;
        if state
            .active_show
            .current()
            .is_none_or(|show| show.id.0 != pending.show_id || show.name != pending.request.show)
        {
            let _ = pending.reply.send(Err(StatusCode::CONFLICT));
            return Err(ApiError::conflict(
                "The active show changed. Ask the other desk to request it again.",
            ));
        }
        let bytes = match super::source_bytes(state, pending.show_id) {
            Ok(data) => data,
            Err(error) => {
                let _ = pending.reply.send(Err(StatusCode::INTERNAL_SERVER_ERROR));
                return Err(error);
            }
        };
        pending
            .reply
            .send(Ok(bytes))
            .map_err(|_| ApiError::conflict("The other desk cancelled its request."))?;
    } else {
        let _ = pending.reply.send(Err(StatusCode::FORBIDDEN));
    }
    hub.changed.notify_waiters();
    Ok(ShowLibraryActionResult::ShowMenu {
        requests: hub.inner.lock().requests(key),
    })
}

fn lan_router(hub: Arc<Hub>) -> Router {
    Router::new()
        .route("/api/v2/shows/offer", get(offer))
        .route("/api/v2/shows/request", post(request))
        .layer(DefaultBodyLimit::max(4096))
        .with_state(hub)
}

async fn offer(
    State(hub): State<Arc<Hub>>,
    ConnectInfo(client): ConnectInfo<SocketAddr>,
) -> StatusCode {
    let mut inner = hub.inner.lock();
    inner.prune();
    if inner.menus.is_empty() {
        StatusCode::GONE
    } else if inner.requester(client.ip()).is_none() {
        // A temporary IPv6 source address may not be advertised. Let the
        // requesting desk select another interface before it sends its request.
        StatusCode::NOT_FOUND
    } else {
        StatusCode::NO_CONTENT
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Transfer {
    pub request_id: Uuid,
    pub show_id: Uuid,
}

async fn request(
    State(hub): State<Arc<Hub>>,
    ConnectInfo(client): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    TolerantJson(transfer): TolerantJson<Transfer>,
) -> Result<impl IntoResponse, StatusCode> {
    if headers.contains_key(header::ORIGIN) || transfer.request_id.is_nil() {
        return Err(StatusCode::FORBIDDEN);
    }
    let (reply, rx) = oneshot::channel();
    {
        let mut inner = hub.inner.lock();
        inner.prune();
        if inner.menus.is_empty() {
            return Err(StatusCode::GONE);
        }
        let requester = inner
            .requester(client.ip())
            .ok_or(StatusCode::NOT_FOUND)?
            .to_owned();
        let show = inner
            .show
            .as_ref()
            .filter(|(id, _)| *id == transfer.show_id)
            .ok_or(StatusCode::CONFLICT)?
            .1
            .clone();
        let address = client.ip().to_string();
        if inner.pending.len() >= 8
            || inner.pending.iter().any(|p| p.request.address == address)
            || inner.seen.contains(&transfer.request_id)
        {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        inner.seen.push_back(transfer.request_id);
        if inner.seen.len() > 1024 {
            inner.seen.pop_front();
        }
        inner.pending.push(Pending {
            request: NetworkShowRequest {
                // Approval belongs only to this connection, even if a remote
                // sender attempts to reuse a previous transfer ID.
                request_id: Uuid::new_v4(),
                show,
                requester,
                address,
            },
            show_id: transfer.show_id,
            reply,
        });
    }
    hub.changed.notify_waiters();
    let result = tokio::time::timeout(WAIT, rx).await;
    hub.inner.lock().prune();
    let bytes = result
        .map_err(|_| StatusCode::REQUEST_TIMEOUT)?
        .map_err(|_| StatusCode::GONE)??;
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.light.show"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    ))
}

#[cfg(test)]
mod tests;
