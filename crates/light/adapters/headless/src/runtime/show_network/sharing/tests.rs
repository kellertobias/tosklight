use super::*;
use crate::runtime::{discovery_http::DiscoveryResource, tests::test_state};
use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

fn desk(name: &str, port: u16, show_id: Option<Uuid>) -> Peer {
    Peer {
        role: Role::Desk,
        name: name.into(),
        instance: format!("{name}._tosklight._tcp.local."),
        addresses: vec![format!("127.0.0.1:{port}")],
        show: show_id.map(|_| "Tour".to_owned()),
        show_id: show_id.map(|id| id.to_string()),
        desk_id: None,
    }
}

async fn post_json(app: &Router, route: &str, token: &str, value: Value) -> Value {
    let response = app
        .clone()
        .oneshot(
            Request::post(route)
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::from(value.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn login(app: &Router) -> String {
    post_json(app, "/api/v2/sessions", "", json!({"role":"operator"})).await["token"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn action(app: &Router, token: &str, action: Value) -> Value {
    post_json(
        app,
        "/api/v2/shows",
        token,
        json!({"request_id":Uuid::new_v4(),"action":action}),
    )
    .await["result"]
        .clone()
}

#[tokio::test]
async fn two_menus_request_consent_and_install_only_the_approved_copy() {
    let (mut source, source_dir) = test_state();
    let (mut target, target_dir) = test_state();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    source.discovery = DiscoveryResource::with_test_peer(desk("Windows", 5000, None));
    let sender = crate::runtime::router(source.clone());
    let sender_token = login(&sender).await;
    let id = action(
        &sender,
        &sender_token,
        json!({"type":"create","name":"Tour"}),
    )
    .await["show"]["id"]
        .as_str()
        .unwrap()
        .parse::<Uuid>()
        .unwrap();
    action(
        &sender,
        &sender_token,
        json!({"type":"open","show_id":id,"transition":"hold_current"}),
    )
    .await;
    let peer = desk("Mac", port - 10000, Some(id));
    target.discovery = DiscoveryResource::with_test_peer(peer.clone());
    let receiver = crate::runtime::router(target.clone());
    let receiver_token = login(&receiver).await;
    let source_menu = Uuid::new_v4();
    let target_menu = Uuid::new_v4();
    let hub = source.discovery.shares().hub.clone();
    let client = super::super::client(Duration::from_secs(2)).unwrap();
    let task_driver = tokio::spawn(
        crate::runtime::capabilities::runtime::supervisor::drive_owned_tasks(
            source.lifecycle.cancellation_token(),
            source.lifecycle.take_task_receiver().unwrap(),
        ),
    );
    assert_eq!(
        offer(
            State(hub.clone()),
            ConnectInfo(listener.local_addr().unwrap())
        )
        .await,
        StatusCode::GONE
    );
    action(
        &sender,
        &sender_token,
        json!({"type":"show_menu","menu_id":source_menu,"open":true}),
    )
    .await;
    start_listener(&source, listener, "127.0.0.1".parse().unwrap()).unwrap();
    action(
        &receiver,
        &receiver_token,
        json!({"type":"show_menu","menu_id":target_menu,"open":true}),
    )
    .await;
    let catalog = super::super::project_peer(&client, peer.clone()).await;
    assert_eq!(catalog.shows.len(), 1);
    assert_eq!(catalog.shows[0].id, Some(id));
    assert!(catalog.shows[0].revisions.is_empty());
    let base = super::super::offered(&client, &peer).await.unwrap();
    for route in ["shows", "sessions", "bootstrap", "files/roots"] {
        assert_eq!(
            client
                .get(format!("{base}/api/v2/{route}"))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
    }
    assert!(
        super::super::request_document(&client, &base, Uuid::new_v4())
            .await
            .is_err()
    );
    let request = || {
        Request::post("/api/v2/shows").header(header::CONTENT_TYPE,"application/json").header(header::AUTHORIZATION,format!("Bearer {receiver_token}")).body(Body::from(json!({"request_id":Uuid::new_v4(),"action":{"type":"import_from_desk","instance":peer.instance,"show_id":id,"open":true}}).to_string())).unwrap()
    };
    for approve in [false, true] {
        let notified = hub.changed.notified();
        let import = tokio::spawn(receiver.clone().oneshot(request()));
        tokio::time::timeout(Duration::from_secs(5), notified)
            .await
            .unwrap();
        assert!(!import.is_finished());
        assert!(target.installation.show_library().unwrap().is_empty());
        let response = sender
            .clone()
            .oneshot(
                Request::get(format!(
                    "/api/v2/shows/network/requests?menu_id={source_menu}"
                ))
                .header(header::AUTHORIZATION, format!("Bearer {sender_token}"))
                .body(Body::empty())
                .unwrap(),
            )
            .await
            .unwrap();
        let pending: NetworkShowRequests =
            serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(pending.requests.len(), 1);
        let prompt = &pending.requests[0];
        assert_eq!(prompt.requester, "Windows");
        assert_eq!(prompt.address, "127.0.0.1");
        assert_eq!(prompt.show, "Tour");
        let answer=action(&sender,&sender_token,json!({"type":"answer_show_request","menu_id":source_menu,"request_id":prompt.request_id,"approve":approve})).await;
        assert_eq!(answer["requests"], json!([]));
        let response = import.await.unwrap().unwrap();
        if approve {
            let status = response.status();
            let body = response.into_body().collect().await.unwrap().to_bytes();
            assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
            let copy = target.active_show.current().unwrap();
            assert_ne!(copy.id.0, id);
            assert_eq!(copy.name, "Tour");
        } else {
            assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
            assert!(target.installation.show_library().unwrap().is_empty());
        }
        assert_eq!(source.active_show.current().unwrap().id.0, id);
    }
    action(
        &sender,
        &sender_token,
        json!({"type":"show_menu","menu_id":source_menu,"open":false}),
    )
    .await;
    assert!(super::super::offered(&client, &peer).await.is_none());
    source.lifecycle.request_shutdown();
    task_driver.await.unwrap().unwrap();
    drop((source, target, sender, receiver));
    let _ = std::fs::remove_dir_all(source_dir);
    let _ = std::fs::remove_dir_all(target_dir);
}

#[tokio::test(start_paused = true)]
async fn losing_the_menu_stops_listening_and_cancels_the_waiter() {
    let owner = (Uuid::new_v4(), Uuid::new_v4());
    let mut offers = Offers::default();
    offers.menus.insert(owner, Instant::now() + LEASE);
    let cancel = CancellationToken::new();
    offers
        .listeners
        .insert("192.168.1.4".parse().unwrap(), cancel.clone());
    let (reply, receiver) = oneshot::channel();
    offers.pending.push(Pending {
        request: NetworkShowRequest {
            request_id: Uuid::new_v4(),
            requester: "Desk".into(),
            address: "192.168.1.2".into(),
            show: "Tour".into(),
        },
        show_id: Uuid::new_v4(),
        reply,
    });
    assert_eq!(offers.requests(owner).len(), 1);
    assert!(offers.requests((Uuid::new_v4(), owner.1)).is_empty());
    tokio::time::advance(LEASE).await;
    assert!(offers.requests(owner).is_empty());
    assert!(cancel.is_cancelled());
    assert!(receiver.await.is_err());
}
