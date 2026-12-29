//! Pair a remote over a scoped, certificate-pinned connection to this installation.
//!
//! The ordinary Control server stays on its configured interface. The private HTTPS
//! listeners expose only pairing and the authenticated remote socket. Local approval
//! and revocation always require an editable operator session on the host.
mod lan;
mod store;
#[cfg(test)]
mod tests;

use super::{ApiError, AppState, authenticate, read_desk_lock, startup_state::PersistentState};
use crate::tolerant_json::TolerantJson;
use axum::{
    Json, Router,
    extract::{ConnectInfo, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use light_wire::v2::iphone_remotes::*;
use parking_lot::Mutex;
use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};
use store::{Credential, Identity};
use tokio::{sync::Notify, time::Instant};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const TTL: Duration = Duration::from_secs(120);
const MAX_DEVICES: usize = 32;

#[derive(Clone)]
pub(super) struct RemoteResource(Arc<Gateway>);

struct Gateway {
    control_port: u16,
    bench: bool,
    state: Mutex<Registry>,
    changed: Notify,
}

#[derive(Default)]
struct Registry {
    identity: Option<Identity>,
    invitation: Option<Invitation>,
    edits: VecDeque<(Uuid, IPhoneRemotesUpdate)>,
    redemptions: VecDeque<Redemption>,
    listeners: BTreeMap<Ipv4Addr, CancellationToken>,
    phones: HashMap<Uuid, CancellationToken>,
}

struct Invitation {
    id: Uuid,
    secret: String,
    deadline: Instant,
    expires_at: i64,
}

struct Redemption {
    request_id: Uuid,
    invitation_hash: [u8; 32],
    name: String,
    device_id: Uuid,
    token: String,
    deadline: Instant,
}

impl RemoteResource {
    pub(super) fn new(startup: &PersistentState) -> Self {
        let port = if startup.visualizer_preview {
            0
        } else {
            startup.bind.port()
        };
        Self::configured(port, startup.test_bench)
    }

    fn configured(control_port: u16, bench: bool) -> Self {
        Self(Arc::new(Gateway {
            control_port,
            bench,
            state: Mutex::default(),
            changed: Notify::new(),
        }))
    }

    #[cfg(test)]
    pub(super) fn bench() -> Self {
        Self::configured(5000, true)
    }
}

fn path(state: &AppState) -> PathBuf {
    state.installation.data_dir().join("iphone-remotes.json")
}

impl Gateway {
    fn restore(&self, state: &AppState) -> Result<(), ApiError> {
        let desk_id = state
            .installation
            .desk_identity()
            .map_err(ApiError::store)?;
        self.state.lock().load(state, desk_id)
    }

    fn port(&self) -> u16 {
        self.control_port
            .checked_add(20_000)
            .unwrap_or_else(|| self.control_port - 20_000)
    }

    fn snapshot(
        &self,
        registry: &Registry,
        desk_id: Uuid,
        show_secret: bool,
    ) -> IPhoneRemotesSnapshot {
        let current = registry.invitation.as_ref();
        let identity = registry.identity.as_ref();
        IPhoneRemotesSnapshot {
            desk_id,
            port: self.port(),
            addresses: registry
                .listeners
                .keys()
                .take(16)
                .map(ToString::to_string)
                .collect(),
            fingerprint: identity.map(Identity::fingerprint).unwrap_or_default(),
            devices: identity
                .into_iter()
                .flat_map(|x| &x.devices)
                .map(|d| d.device.clone())
                .collect(),
            invitation_id: current.map(|x| x.id),
            invitation: current.filter(|_| show_secret).map(|x| x.secret.clone()),
            expires_at: current.map(|x| x.expires_at),
        }
    }

    fn edit(
        &self,
        state: &AppState,
        session: Uuid,
        request: IPhoneRemotesUpdate,
    ) -> Result<IPhoneRemotesSnapshot, ApiError> {
        let desk_id = state
            .installation
            .desk_identity()
            .map_err(ApiError::store)?;
        let mut registry = self.state.lock();
        registry.prune();
        registry.load(state, desk_id)?;
        if let Some((owner, previous)) = registry
            .edits
            .iter()
            .find(|(_, value)| value.request_id == request.request_id)
        {
            if owner != &session || previous != &request {
                return Err(ApiError::conflict(
                    "This request ID already belongs to another action.",
                ));
            }
            // An old retry must never reopen a closed code or reveal its replacement.
            let repeat = registry
                .invitation
                .as_ref()
                .is_some_and(|x| x.id == request.request_id);
            return Ok(self.snapshot(&registry, desk_id, repeat));
        }
        let open = matches!(request.action, IPhoneRemotesAction::Open);
        match request.action {
            IPhoneRemotesAction::Open => {
                if registry.identity.is_none() {
                    let identity = Identity::create(desk_id)?;
                    identity.save(&path(state))?;
                    registry.identity = Some(identity);
                }
                if registry
                    .identity
                    .as_ref()
                    .is_some_and(|identity| identity.devices.len() >= MAX_DEVICES)
                {
                    return Err(ApiError::conflict(
                        "Revoke an unused phone before pairing another.",
                    ));
                }
                self.bind(state, &mut registry)?;
                if registry.listeners.is_empty() {
                    return Err(ApiError::unavailable(format!(
                        "Connect this desk to a private network and check that TCP port {} is available.",
                        self.port()
                    )));
                }
                registry.invitation = Some(Invitation {
                    id: request.request_id,
                    secret: lan::secret()?,
                    deadline: Instant::now() + TTL,
                    expires_at: chrono::Utc::now().timestamp() + TTL.as_secs() as i64,
                });
            }
            IPhoneRemotesAction::Cancel { id } => {
                if registry
                    .invitation
                    .as_ref()
                    .is_some_and(|item| item.id == id)
                {
                    registry.invitation = None;
                }
            }
            IPhoneRemotesAction::Revoke { id } => registry.revoke(state, id)?,
        }
        registry.prune();
        registry.edits.push_back((session, request));
        if registry.edits.len() > 128 {
            registry.edits.pop_front();
        }
        self.changed.notify_waiters();
        Ok(self.snapshot(&registry, desk_id, open))
    }
}

impl Registry {
    fn load(&mut self, state: &AppState, desk_id: Uuid) -> Result<(), ApiError> {
        if self.identity.is_none() {
            self.identity = Identity::load(&path(state), desk_id)?;
        }
        Ok(())
    }

    fn prune(&mut self) {
        let now = Instant::now();
        if self
            .invitation
            .as_ref()
            .is_some_and(|item| item.deadline <= now)
        {
            self.invitation = None;
        }
        self.redemptions.retain(|entry| entry.deadline > now);
        if self.invitation.is_none() && self.identity.as_ref().is_none_or(|x| x.devices.is_empty())
        {
            for (_, cancel) in std::mem::take(&mut self.listeners) {
                cancel.cancel();
            }
        }
    }

    fn revoke(&mut self, state: &AppState, id: Uuid) -> Result<(), ApiError> {
        let Some(identity) = &mut self.identity else {
            return Ok(());
        };
        let Some(index) = identity.devices.iter().position(|x| x.device.id == id) else {
            return Ok(());
        };
        let device = identity.devices.remove(index);
        if let Err(error) = identity.save(&path(state)) {
            identity.devices.insert(index, device);
            return Err(error);
        }
        self.redemptions.retain(|entry| entry.device_id != id);
        if let Some(cancel) = self.phones.remove(&id) {
            cancel.cancel();
        }
        Ok(())
    }
}

pub(super) fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/iphone-remotes", get(snapshot))
        .route("/api/v2/iphone-remotes/update", post(update))
}

// This endpoint intentionally rejects arbitrary browser origins despite the main API's CORS.
fn local(state: &AppState, peer: SocketAddr, headers: &HeaderMap) -> Result<Uuid, ApiError> {
    let port = state.iphone_remotes.0.control_port;
    if port == 0
        || !peer.ip().is_loopback()
        || headers.get(header::ORIGIN).is_some_and(|origin| {
            !origin.to_str().is_ok_and(|value| {
                matches!(
                    value,
                    "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
                ) || value == format!("http://127.0.0.1:{port}")
                    || value == format!("http://localhost:{port}")
            })
        })
    {
        return Err(ApiError::forbidden(
            "Pair iPhones from Show on the local desk.",
        ));
    }
    let session = authenticate(state, headers)?;
    if state.sessions.role(session.id).is_read_only() || !session.capability.may_program() {
        return Err(ApiError::forbidden(
            "Pairing requires an editable desk session.",
        ));
    }
    Ok(session.id.0)
}

#[derive(Deserialize)]
struct Wait {
    wait_for: Option<Uuid>,
}

async fn snapshot(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(wait): Query<Wait>,
) -> Result<Response, ApiError> {
    local(&state, peer, &headers)?;
    let gateway = &state.iphone_remotes.0;
    let changed = gateway.changed.notified();
    let desk_id = state
        .installation
        .desk_identity()
        .map_err(ApiError::store)?;
    let until = {
        let mut registry = gateway.state.lock();
        registry.prune();
        registry.load(&state, desk_id)?;
        registry
            .invitation
            .as_ref()
            .filter(|x| Some(x.id) == wait.wait_for)
            .map(|x| x.deadline)
    };
    if let Some(deadline) = until {
        let _ = tokio::time::timeout_at(
            deadline.min(Instant::now() + Duration::from_secs(20)),
            changed,
        )
        .await;
        local(&state, peer, &headers)?;
    }
    let mut registry = gateway.state.lock();
    registry.prune();
    Ok(no_store(gateway.snapshot(&registry, desk_id, false)))
}

async fn update(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    TolerantJson(request): TolerantJson<IPhoneRemotesUpdate>,
) -> Result<Response, ApiError> {
    let session = local(&state, peer, &headers)?;
    if request.request_id.is_nil() {
        return Err(ApiError::bad_request("request_id must be a non-nil UUID"));
    }
    tokio::task::spawn_blocking(move || {
        state
            .iphone_remotes
            .0
            .edit(&state, session, request)
            .map(no_store)
    })
    .await
    .map_err(|_| ApiError::unavailable("Could not update iPhone connections."))?
}

fn no_store(value: impl serde::Serialize) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

/// Restore the optional listeners independently of DMX startup and rebind after
/// network changes. No interfaces are enumerated while pairing is inactive.
pub(super) fn resume(state: &AppState) {
    let gateway = &state.iphone_remotes.0;
    if gateway.control_port == 0 {
        return;
    }
    if path(state).exists()
        && let Err(error) = gateway.restore(state)
    {
        tracing::warn!(%error, "saved iPhone connections are unavailable");
    }
    let supervisor = maintain(state.clone());
    if let Err(error) = state.lifecycle.schedule(supervisor) {
        tracing::warn!(%error, "cannot restore iPhone connections");
    }
}

async fn maintain(state: AppState) -> anyhow::Result<()> {
    let gateway = &state.iphone_remotes.0;
    loop {
        let changed = gateway.changed.notified();
        let deadline = {
            let mut registry = gateway.state.lock();
            registry.prune();
            if registry.invitation.is_some()
                || registry
                    .identity
                    .as_ref()
                    .is_some_and(|x| !x.devices.is_empty())
            {
                if let Err(error) = gateway.bind(&state, &mut registry) {
                    tracing::warn!(%error, "cannot refresh iPhone connections");
                }
                let refresh = Instant::now() + Duration::from_secs(3);
                Some(
                    registry
                        .invitation
                        .as_ref()
                        .map_or(refresh, |item| item.deadline.min(refresh)),
                )
            } else {
                None
            }
        };
        tokio::select! {
            _ = state.lifecycle.cancelled() => return Ok(()),
            _ = changed => {},
            _ = tokio::time::sleep_until(deadline.unwrap_or_else(Instant::now)), if deadline.is_some() => {},
        }
    }
}
