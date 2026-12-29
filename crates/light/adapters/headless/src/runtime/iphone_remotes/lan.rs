use super::*;
use axum::extract::{DefaultBodyLimit, WebSocketUpgrade};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use hyper_util::{rt::TokioIo, service::TowerToHyperService};
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::net::TcpListener;
use subtle::ConstantTimeEq;
use tokio_rustls::TlsAcceptor;

pub(super) fn secret() -> Result<String, ApiError> {
    let mut bytes = [0; 32];
    rand::rngs::OsRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| ApiError::unavailable("Cannot generate a secure iPhone invitation."))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn allowed(ip: Ipv4Addr, bench: bool) -> bool {
    if bench {
        ip.is_loopback()
    } else {
        ip.is_private() || ip.is_link_local()
    }
}

fn addresses(bench: bool) -> Result<Vec<Ipv4Addr>, ApiError> {
    if bench {
        return Ok(vec![Ipv4Addr::LOCALHOST]);
    }
    Ok(if_addrs::get_if_addrs()
        .map_err(ApiError::io)?
        .into_iter()
        .filter_map(|interface| match interface.ip() {
            std::net::IpAddr::V4(ip) if allowed(ip, false) => Some(ip),
            _ => None,
        })
        .collect())
}

impl Gateway {
    pub(super) fn bind(&self, state: &AppState, registry: &mut Registry) -> Result<(), ApiError> {
        let current = addresses(self.bench)?;
        registry.listeners.retain(|ip, cancel| {
            if current.contains(ip) && !cancel.is_cancelled() {
                return true;
            }
            cancel.cancel();
            false
        });
        let Some(identity) = &registry.identity else {
            return Ok(());
        };
        let mut acceptor = None;
        for ip in current {
            if registry.listeners.contains_key(&ip) {
                continue;
            }
            if acceptor.is_none() {
                acceptor = Some(identity.acceptor()?);
            }
            let Some(tls) = acceptor.clone() else {
                continue;
            };
            let listener = match TcpListener::bind((ip, self.port())) {
                Ok(listener) => listener,
                Err(error) => {
                    tracing::warn!(%ip,%error,"cannot offer iPhone connections on this interface");
                    continue;
                }
            };
            listener.set_nonblocking(true).map_err(ApiError::io)?;
            let listener = tokio::net::TcpListener::from_std(listener).map_err(ApiError::io)?;
            let cancel = state.lifecycle.child_cancellation();
            let server = serve(state.clone(), listener, tls, cancel.clone());
            state
                .lifecycle
                .schedule(server)
                .map_err(|error| ApiError::unavailable(error.to_string()))?;
            registry.listeners.insert(ip, cancel);
        }
        Ok(())
    }
}

pub(super) fn routes(state: AppState) -> Router {
    Router::new()
        .route("/api/v2/remote/pair", post(pair))
        .route("/api/v2/remote/live", get(live))
        .layer(DefaultBodyLimit::max(2048))
        .with_state(state)
}

async fn serve(
    state: AppState,
    listener: tokio::net::TcpListener,
    tls: TlsAcceptor,
    cancel: CancellationToken,
) -> anyhow::Result<()> {
    let app = routes(state.clone());
    let mut connections = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => break,
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            accepted = listener.accept() => {
                let Ok((stream, peer)) = accepted else {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue
                };
                if connections.len() >= 32 || !matches!(peer.ip(),
                    std::net::IpAddr::V4(ip) if allowed(ip, state.iphone_remotes.0.bench)
                ) {
                    continue;
                }
                let tls = tls.clone();
                let service = TowerToHyperService::new(app.clone());
                connections.spawn(async move {
                    let _ = stream.set_nodelay(true);
                    // Bound both the TLS handshake and the HTTP request. The upgraded
                    // socket has its own lifecycle tied to the device's cancellation.
                    let _ = tokio::time::timeout(Duration::from_secs(8), async move {
                        let Ok(connection) = tls.accept(stream).await else { return };
                        // Keep HTTP/1.1 upgrade semantics. Disabling keep-alive here
                        // makes Hyper replace Connection: Upgrade with close on 101.
                        let _ = hyper::server::conn::http1::Builder::new()
                            .serve_connection(TokioIo::new(connection), service)
                            .with_upgrades().await;
                    }).await;
                });
            }
        }
    }
    connections.shutdown().await;
    Ok(())
}

async fn pair(
    State(state): State<AppState>,
    TolerantJson(request): TolerantJson<IPhonePairRequest>,
) -> Result<Response, ApiError> {
    tokio::task::spawn_blocking(move || {
        let gateway = &state.iphone_remotes.0;
        let desk_id = state
            .installation
            .desk_identity()
            .map_err(ApiError::store)?;
        let mut registry = gateway.state.lock();
        if read_desk_lock(&state).locked {
            return Err(ApiError::forbidden(
                "Unlock the desk before connecting a new phone.",
            ));
        }
        let response = registry.redeem(&state, desk_id, request)?;
        gateway.changed.notify_waiters();
        Ok(no_store(response))
    })
    .await
    .map_err(|_| ApiError::unavailable("Cannot pair the iPhone. Try a new code."))?
}

impl Registry {
    fn redeem(
        &mut self,
        state: &AppState,
        desk_id: Uuid,
        request: IPhonePairRequest,
    ) -> Result<IPhonePairResponse, ApiError> {
        self.prune();
        let name = request.name.trim();
        if request.request_id.is_nil() {
            return Err(ApiError::bad_request("request_id must be a non-nil UUID"));
        }
        if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
            return Err(ApiError::bad_request(
                "name must contain 1 to 64 visible characters",
            ));
        }
        let invalid =
            || ApiError::unauthorized("Invalid or expired invitation. Request a new code in Show.");
        let hash: [u8; 32] = Sha256::digest(request.invitation.as_bytes()).into();
        if let Some(record) = self
            .redemptions
            .iter()
            .find(|r| r.request_id == request.request_id)
        {
            if !bool::from(record.invitation_hash.ct_eq(&hash)) || record.name != name {
                return Err(invalid());
            }
            return Ok(IPhonePairResponse {
                token: record.token.clone(),
                desk_id,
            });
        }
        let invitation = self.invitation.as_ref().ok_or_else(invalid)?;
        if !bool::from(
            invitation
                .secret
                .as_bytes()
                .ct_eq(request.invitation.as_bytes()),
        ) {
            return Err(invalid());
        }
        let device_id = Uuid::new_v4();
        let token = secret()?;
        let identity = self.identity.as_mut().ok_or_else(invalid)?;
        identity.devices.push(Credential {
            device: IPhoneRemoteDevice {
                id: device_id,
                name: name.to_owned(),
            },
            token_hash: Sha256::digest(token.as_bytes()).into(),
        });
        if let Err(error) = identity.save(&path(state)) {
            identity.devices.pop();
            tracing::warn!(%error, "could not save the iPhone connection");
            return Err(ApiError::unavailable(
                "Could not save this phone. Check desk storage.",
            ));
        }
        // Only retries of the identical request can recover a lost response.
        // This short, memory-only replay window ends at the original QR expiry.
        self.redemptions.push_back(Redemption {
            request_id: request.request_id,
            invitation_hash: hash,
            name: name.to_owned(),
            device_id,
            token: token.clone(),
            deadline: invitation.deadline,
        });
        self.invitation = None;
        Ok(IPhonePairResponse { token, desk_id })
    }

    pub(super) fn authenticate_phone(
        &mut self,
        state: &AppState,
        token: &str,
    ) -> Result<CancellationToken, ApiError> {
        let hash: [u8; 32] = Sha256::digest(token.as_bytes()).into();
        let device = self
            .identity
            .as_ref()
            .and_then(|identity| {
                identity
                    .devices
                    .iter()
                    .find(|x| bool::from(x.token_hash.ct_eq(&hash)))
            })
            .ok_or_else(|| ApiError::unauthorized("Pair this iPhone in Show."))?;
        let cancel = state.lifecycle.child_cancellation();
        if let Some(previous) = self.phones.insert(device.device.id, cancel.clone()) {
            previous.cancel();
        }
        Ok(cancel)
    }
}

async fn live(
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or_else(|| ApiError::unauthorized("Missing iPhone credential."))?;
    let gateway = &state.iphone_remotes.0;
    let cancel = gateway.state.lock().authenticate_phone(&state, token)?;
    Ok(crate::runtime::iphone_live::upgrade(state, ws, cancel))
}
