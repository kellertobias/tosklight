use super::*;
use crate::runtime::tests::test_state;
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

fn desk() -> (AppState, PathBuf) {
    let (mut state, dir) = test_state();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    state.iphone_remotes = RemoteResource::configured(
        if port > 20_000 {
            port - 20_000
        } else {
            port + 20_000
        },
        true,
    );
    (state, dir)
}

fn clean(state: AppState, path: PathBuf) {
    state.lifecycle.request_shutdown();
    drop(state.lifecycle.take_task_receiver());
    drop(state);
    let _ = std::fs::remove_dir_all(path);
}

async fn send(app: &Router, mut request: Request<Body>) -> (StatusCode, Value) {
    if request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .is_none()
    {
        request.extensions_mut().insert(ConnectInfo::<SocketAddr>(
            "127.0.0.1:52189".parse().unwrap(),
        ));
    }
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

fn post_request(path: &str, body: Value, token: &str) -> Request<Body> {
    Request::post(path)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::from(body.to_string()))
        .unwrap()
}

async fn login(app: &Router, role: &str) -> String {
    let (status, value) = send(
        app,
        post_request("/api/v2/sessions", json!({"role":role}), ""),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    value["token"].as_str().unwrap().to_string()
}

fn open_request(id: Uuid, token: &str) -> Request<Body> {
    post_request(
        "/api/v2/iphone-remotes/update",
        json!({
            "action":{"type":"open"},"request_id":id, "future":true
        }),
        token,
    )
}

#[tokio::test]
async fn management_requires_local_operator_and_never_appears_on_lan() {
    let (state, dir) = desk();
    let app = crate::runtime::router(state.clone());
    let token = login(&app, "operator").await;
    let read_only = login(&app, "visualizer").await;
    let id = Uuid::new_v4();
    assert_eq!(
        send(&app, open_request(id, "bad")).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&app, open_request(id, &read_only)).await.0,
        StatusCode::FORBIDDEN
    );
    let mut web = open_request(id, &token);
    web.headers_mut()
        .insert(header::ORIGIN, "https://unrelated.example".parse().unwrap());
    assert_eq!(send(&app, web).await.0, StatusCode::FORBIDDEN);
    let mut lan = open_request(id, &token);
    lan.extensions_mut().insert(ConnectInfo::<SocketAddr>(
        "192.168.11.101:52111".parse().unwrap(),
    ));
    assert_eq!(send(&app, lan).await.0, StatusCode::FORBIDDEN);
    assert!(!path(&state).exists());
    let phone = lan::routes(state.clone());
    for path in [
        "/api/v2/sessions",
        "/api/v2/iphone-remotes/update",
        "/api/v2/shows",
    ] {
        assert_eq!(
            send(&phone, post_request(path, json!({}), &token)).await.0,
            StatusCode::NOT_FOUND
        );
    }
    assert_eq!(
        send(&app, post_request("/api/v2/remote/pair", json!({}), &token))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    clean(state, dir);
}

#[tokio::test]
async fn refresh_cancel_expiry_and_replay_cannot_resurrect_a_code() {
    let (state, dir) = desk();
    let app = crate::runtime::router(state.clone());
    let token = login(&app, "operator").await;
    let old = Uuid::new_v4();
    let fresh = Uuid::new_v4();
    let (status, first) = send(&app, open_request(old, &token)).await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert!(first["invitation"].is_string());
    assert_eq!(send(&app, open_request(old, &token)).await.1, first);
    let get = Request::get("/api/v2/iphone-remotes")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let snapshot = send(&app, get).await.1;
    assert!(snapshot["invitation"].is_null());
    assert_eq!(snapshot["invitation_id"], old.to_string());
    let second = send(&app, open_request(fresh, &token)).await.1;
    assert_ne!(first["invitation"], second["invitation"]);
    let cancel = post_request(
        "/api/v2/iphone-remotes/update",
        json!({
            "request_id":Uuid::new_v4(),"action":{"type":"cancel","id":old}
        }),
        &token,
    );
    assert_eq!(
        send(&app, cancel).await.1["invitation_id"],
        fresh.to_string()
    );
    assert!(send(&app, open_request(old, &token)).await.1["invitation"].is_null());
    let registry = &state.iphone_remotes.0.state;
    registry.lock().invitation.as_mut().unwrap().deadline = Instant::now();
    let phone = lan::routes(state.clone());
    let pair = post_request(
        "/api/v2/remote/pair",
        json!({
            "request_id":Uuid::new_v4(),"invitation":second["invitation"],"name":"test"
        }),
        "",
    );
    assert_eq!(send(&phone, pair).await.0, StatusCode::UNAUTHORIZED);
    assert!(registry.lock().listeners.is_empty());
    assert!(send(&app, open_request(fresh, &token)).await.1["invitation"].is_null());
    clean(state, dir);
}

#[tokio::test]
async fn one_phone_can_retry_and_resume_until_revoked_even_across_restarts() {
    let (state, dir) = desk();
    let app = crate::runtime::router(state.clone());
    let token = login(&app, "operator").await;
    let id = Uuid::new_v4();
    let first = send(&app, open_request(id, &token)).await.1;
    let phone = lan::routes(state.clone());
    let invitation = first["invitation"].as_str().unwrap();
    let redeem = |id| {
        post_request(
            "/api/v2/remote/pair",
            json!({
                "request_id":id, "invitation":invitation, "name":"Rig"
            }),
            "",
        )
    };
    let pair_id = Uuid::new_v4();
    let wait = Request::get(format!("/api/v2/iphone-remotes?wait_for={id}"))
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let (response, updated) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(send(&phone, redeem(pair_id)), send(&app, wait))
    })
    .await
    .unwrap();
    assert_eq!(response.0, StatusCode::OK);
    let secret = response.1["token"].as_str().unwrap();
    assert_eq!(send(&phone, redeem(pair_id)).await, response);
    assert_eq!(
        send(&phone, redeem(Uuid::new_v4())).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(updated.1["devices"][0]["name"], "Rig");
    assert!(updated.1["invitation"].is_null() && updated.1["expires_at"].is_null());
    let data = std::fs::read_to_string(path(&state)).unwrap();
    assert!(!data.contains(secret) && !data.contains(invitation));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(path(&state))
                .unwrap()
                .permissions()
                .mode()
                & 0o077,
            0
        );
    }
    let mut restarted = state.clone();
    restarted.iphone_remotes = RemoteResource::bench();
    resume(&restarted);
    let hub = &restarted.iphone_remotes.0;
    let socket = {
        let mut registry = hub.state.lock();
        assert_eq!(
            registry.identity.as_ref().unwrap().fingerprint(),
            first["fingerprint"]
        );
        assert!(registry.authenticate_phone(&restarted, "wrong").is_err());
        let previous = registry.authenticate_phone(&restarted, secret).unwrap();
        let current = registry.authenticate_phone(&restarted, secret).unwrap();
        assert!(previous.is_cancelled());
        current
    };
    let revoke = post_request(
        "/api/v2/iphone-remotes/update",
        json!({
            "request_id":Uuid::new_v4(),"action":{"type":"revoke","id":updated.1["devices"][0]["id"]}
        }),
        &token,
    );
    assert_eq!(
        send(&crate::runtime::router(restarted.clone()), revoke)
            .await
            .0,
        StatusCode::OK
    );
    assert!(socket.is_cancelled());
    assert!(
        hub.state
            .lock()
            .authenticate_phone(&restarted, secret)
            .is_err()
    );
    let desk_id = state.installation.desk_identity().unwrap();
    assert!(
        Identity::load(&path(&state), desk_id)
            .unwrap()
            .unwrap()
            .devices
            .is_empty()
    );
    drop(restarted.lifecycle.take_task_receiver());
    clean(state, dir);
}

#[tokio::test]
async fn malformed_private_store_disables_only_the_remote_and_preserves_original() {
    let (state, dir) = desk();
    std::fs::write(path(&state), b"broken").unwrap();
    resume(&state);
    let app = crate::runtime::router(state.clone());
    let token = login(&app, "operator").await;
    assert_eq!(
        send(&app, open_request(Uuid::new_v4(), &token)).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(std::fs::read(path(&state)).unwrap(), b"broken");
    clean(state, dir);
}

async fn connect_with_pin(
    state: &AppState,
    fingerprint: &str,
) -> tokio_rustls::client::TlsStream<tokio::net::TcpStream> {
    use sha2::{Digest, Sha256};
    use tokio_rustls::{
        TlsConnector,
        rustls::{ClientConfig, RootCertStore, crypto::ring},
    };
    let saved: Value = serde_json::from_slice(&std::fs::read(path(state)).unwrap()).unwrap();
    let cert: Vec<u8> = serde_json::from_value(saved["certificate"].clone()).unwrap();
    let mut roots = RootCertStore::empty();
    roots.add(cert.into()).unwrap();
    let config = ClientConfig::builder_with_provider(ring::default_provider().into())
        .with_protocol_versions(&[&tokio_rustls::rustls::version::TLS13])
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let address = (Ipv4Addr::LOCALHOST, state.iphone_remotes.0.port());
    let stream = tokio::net::TcpStream::connect(address).await.unwrap();
    let tls = TlsConnector::from(Arc::new(config))
        .connect("tosklight.local".try_into().unwrap(), stream)
        .await
        .unwrap();
    let presented = &tls.get_ref().1.peer_certificates().unwrap()[0];
    assert_eq!(
        format!("{:x}", Sha256::digest(presented.as_ref())),
        fingerprint
    );
    tls
}

async fn tls_request(state: &AppState, pin: &str, request: String, status: &str) -> Vec<u8> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut tls = connect_with_pin(state, pin).await;
    tls.write_all(request.as_bytes()).await.unwrap();
    let mut response = Vec::new();
    let mut buffer = [0; 4096];
    loop {
        let n = tls.read(&mut buffer).await.unwrap();
        if n == 0 {
            break;
        }
        response.extend_from_slice(&buffer[..n]);
        if let Some(end) = response.windows(4).position(|s| s == b"\r\n\r\n") {
            let headers = std::str::from_utf8(&response[..end])
                .unwrap()
                .to_ascii_lowercase();
            if status == "101" {
                assert!(headers.lines().any(|line| line == "connection: upgrade"));
                assert!(headers.lines().any(|line| line == "upgrade: websocket"));
                break;
            }
            let length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse::<usize>()
                .unwrap();
            if response.len() >= end + 4 + length {
                break;
            }
        }
        assert!(response.len() < 32 * 1024);
    }
    assert!(
        response.starts_with(format!("HTTP/1.1 {status}").as_bytes()),
        "unexpected HTTP status"
    );
    response
}

#[tokio::test]
async fn real_https_pin_pair_and_websocket_upgrade_are_bound_to_this_phone() {
    use crate::runtime::capabilities::runtime::supervisor::drive_owned_tasks;
    let (state, dir) = desk();
    let driver = tokio::spawn(drive_owned_tasks(
        state.lifecycle.cancellation_token(),
        state.lifecycle.take_task_receiver().unwrap(),
    ));
    resume(&state);
    let app = crate::runtime::router(state.clone());
    let token = login(&app, "operator").await;
    let first = send(&app, open_request(Uuid::new_v4(), &token)).await.1;
    let pin = first["fingerprint"].as_str().unwrap();
    let body = json!({"request_id":Uuid::new_v4(),"invitation":first["invitation"],"name":"test"})
        .to_string();
    let pair = format!(
        "POST /api/v2/remote/pair HTTP/1.1\r\nHost: tosklight.local\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let upgrade = |token: &str| {
        format!(
            concat!(
                "GET /api/v2/remote/live HTTP/1.1\r\nHost: tosklight.local\r\n",
                "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n",
                "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nAuthorization: Bearer {}\r\n\r\n"
            ),
            token
        )
    };
    tokio::time::timeout(Duration::from_secs(8), async {
        let reply = tls_request(&state, pin, pair, "200").await;
        let start = reply.windows(4).position(|s| s == b"\r\n\r\n").unwrap() + 4;
        let phone: IPhonePairResponse = serde_json::from_slice(&reply[start..]).unwrap();
        tls_request(&state, pin, upgrade(&token), "401").await;
        tls_request(&state, pin, upgrade(&phone.token), "101").await;
    })
    .await
    .unwrap();
    state.lifecycle.request_shutdown();
    driver.await.unwrap().unwrap();
    clean(state, dir);
}
