//! Exercise the actual desk-owned window transport with no Art-Net or sACN.
use super::*;
use crate::{DeskInput, DeskProvider};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message as Ws;
use uuid::Uuid;
use viz_scene::{ProviderEvent, SceneProvider};

#[derive(Default)]
struct Desk {
    sessions: AtomicUsize,
    combined: AtomicBool,
    scene_reads: AtomicUsize,
    separate_reads: AtomicUsize,
    show: AtomicUsize,
    level: AtomicUsize,
    failure: AtomicBool,
    switch: Notify,
    reject: AtomicBool,
    expired: AtomicBool,
    stall: AtomicBool,
    gap: AtomicBool,
    cursors: std::sync::Mutex<Vec<u64>>,
}

impl Desk {
    fn show_id(&self) -> Uuid {
        Uuid::from_u128(1 + self.show.load(Ordering::SeqCst) as u128)
    }

    async fn events(&self, mut stream: TcpStream) {
        if self.expired.swap(false, Ordering::SeqCst) {
            let _ = headers(&mut stream).await;
            respond(&mut stream, "401 Unauthorized", "{}").await;
            return;
        }
        if self.reject.load(Ordering::SeqCst) {
            return;
        }
        let mut socket = accept_events(stream).await;
        let subscribe: Value =
            serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        self.cursors
            .lock()
            .unwrap()
            .push(subscribe["after_sequence"].as_u64().unwrap_or_default());
        if self.stall.swap(false, Ordering::SeqCst) {
            // Complete the handshake but never read the probe.
            std::future::pending::<()>().await;
        }
        if self.gap.swap(false, Ordering::SeqCst) {
            let _ = socket.send(Ws::text(json!({"type":"gap","gap":{"after_sequence":42,"oldest_available":55,"latest_sequence":66}}).to_string())).await;
            return;
        }
        loop {
            tokio::select! {
                _ = self.switch.notified() => {
                    self.show.fetch_add(1, Ordering::SeqCst);
                    let _ = socket.send(Ws::text(r#"{"type":"event","event":{"sequence":43,"payload":{"type":"show_library_changed"}}}"#)).await;
                }
                next = socket.next() => {
                    if !matches!(next, Some(Ok(_))) {return;}
                }
            }
        }
    }

    async fn serve(&self, mut stream: TcpStream, patch: &Value, identity: &str) {
        let mut prefix = [0; 256];
        let size = stream.peek(&mut prefix).await.unwrap();
        if String::from_utf8_lossy(&prefix[..size]).starts_with("GET /api/v2/events ") {
            return self.events(stream).await;
        }
        let request = headers(&mut stream).await;
        let path = request.split_whitespace().nth(1).unwrap();
        let show = self.show_id();
        let fixture = show;
        let reply = match path {
            "/api/v2/readiness" => json!({"status":"ready","active_show":show}),
            "/api/v2/sessions" => {
                self.sessions.fetch_add(1, Ordering::SeqCst);
                json!({"session_id":Uuid::new_v4(),"token":"test","role":"visualizer"})
            }
            "/api/v2/stage-scene" if self.combined.load(Ordering::SeqCst) => {
                self.scene_reads.fetch_add(1, Ordering::SeqCst);
                let mut patch = patch.clone();
                patch["show_id"] = json!(show);
                patch["fixtures"][0]["fixture_id"] = json!(fixture);
                let collections: serde_json::Map<_, _> = light_wire::v2::patch::STAGE_SCENE_KINDS
                    .into_iter()
                    .map(|kind| (kind.to_owned(), json!([])))
                    .collect();
                json!({"patch": patch, "collections": collections})
            }
            "/api/v2/patch" => {
                self.separate_reads.fetch_add(1, Ordering::SeqCst);
                let mut patch = patch.clone();
                patch["show_id"] = json!(show);
                patch["fixtures"][0]["fixture_id"] = json!(fixture);
                patch
            }
            "/api/v2/output/dmx" => {
                if self.failure.load(Ordering::SeqCst) {
                    return respond(&mut stream, "401 Unauthorized", "{}").await;
                }
                json!({"revision":1,"universes":[],"native_protocol":1,
                    "native":{"show_id":show,"revision":1,"points":[],"instances":[{
                        "fixture_id":fixture,"instance_id":fixture,"native_identity":identity,
                        "raw":[self.level.load(Ordering::SeqCst)]}]}})
            }
            kind if kind.starts_with("/api/v2/objects/") => {
                self.separate_reads.fetch_add(1, Ordering::SeqCst);
                if kind != "/api/v2/objects/stage_layout" {
                    return respond(&mut stream, "404 Not Found", "{}").await;
                }
                json!({"objects":[]})
            }
            _ => return respond(&mut stream, "404 Not Found", "{}").await,
        };
        respond(&mut stream, "200 OK", &reply.to_string()).await;
    }
}

async fn start(desk: Arc<Desk>) -> (DeskProvider, OwnedServer) {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../assets/fixture-library/generic--dimmer.toskfixture");
    let profile = light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
    let mode = profile
        .modes
        .iter()
        .find(|mode| mode.name == "8-bit")
        .unwrap();
    let identity = light_fixture::forward::native_instance_identity(
        &profile,
        mode,
        None,
        light_fixture::forward::PositionInstallation {
            calibration: None,
            invert_pan: false,
            invert_tilt: false,
            bracket_degrees: 0.,
        },
        &Default::default(),
        &[],
    );
    let patch = Arc::new(
        json!({"cursor":{"sequence":42},"patch_revision":1,"show_revision":1,
        "fixtures":[{"profile_id":profile.id,"profile_revision":1,"mode_id":mode.id,"name":"Test dimmer",
            "split_patches":[{"split":1}]}],
        "profile_revisions":[{"profile_id":profile.id,"profile_revision":1,"profile_snapshot":profile}]}),
    );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let worker = tokio::spawn(async move {
        let mut children = JoinSet::new();
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let (desk, patch, identity) = (desk.clone(), patch.clone(), identity.clone());
            children.spawn(async move { desk.serve(stream, &patch, &identity).await });
        }
    });
    let provider = DeskProvider::start(
        DeskConnection {
            port,
            input: DeskInput::DeskWindow,
            retry: Duration::from_millis(50),
            ..Default::default()
        },
        Instant::now(),
    );
    assert!(!provider.capabilities().uses_network_input);
    (provider, OwnedServer(worker))
}

async fn level(provider: &mut DeskProvider, desk: &Desk, raw: usize) {
    desk.level.store(raw, Ordering::SeqCst);
    let mut last = String::new();
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            for event in provider.poll() {
                if let ProviderEvent::Values(values) = &event
                    && provider.scene.as_ref().and_then(|s| s.show_id) == Some(desk.show_id())
                    && values
                        .emitters
                        .first()
                        .is_some_and(|e| (e.intensity - raw as f32 / 255.).abs() < 0.01)
                {
                    return;
                }
                last = format!("{event:?}");
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("missing level {raw}, last event {last:.350}"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stage_scene_load_is_one_request_and_resumes_from_its_patch_cursor() {
    let desk = Arc::new(Desk::default());
    desk.combined.store(true, Ordering::SeqCst);
    let (mut provider, _server) = start(desk.clone()).await;
    level(&mut provider, &desk, 40).await;
    tokio::time::timeout(Duration::from_secs(3), async {
        while desk.cursors.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(desk.scene_reads.load(Ordering::SeqCst), 1);
    assert_eq!(desk.separate_reads.load(Ordering::SeqCst), 0);
    assert_eq!(*desk.cursors.lock().unwrap(), [42]);
    provider.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dedicated_window_follows_show_switch_and_recovers_expired_output_session() {
    let desk = Arc::new(Desk::default());
    let (mut provider, _server) = start(desk.clone()).await;
    level(&mut provider, &desk, 40).await;
    desk.switch.notify_one();
    tokio::time::timeout(Duration::from_secs(3), async {
        while desk.show.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    level(&mut provider, &desk, 180).await;
    level(&mut provider, &desk, 90).await;
    assert_eq!(desk.sessions.load(Ordering::SeqCst), 2);
    desk.failure.store(true, Ordering::SeqCst);
    tokio::time::timeout(Duration::from_secs(4), async {
        while desk.sessions.load(Ordering::SeqCst) < 3 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    desk.failure.store(false, Ordering::SeqCst);
    level(&mut provider, &desk, 220).await;
    provider.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn output_survives_failed_upgrade_silent_socket_missed_show_and_replay_gap() {
    let desk = Arc::new(Desk::default());
    desk.reject.store(true, Ordering::SeqCst);
    let (mut provider, _server) = start(desk.clone()).await;
    level(&mut provider, &desk, 80).await;
    level(&mut provider, &desk, 200).await;
    assert_eq!(desk.sessions.load(Ordering::SeqCst), 1);
    // No show change event is available. The next native frame identifies the new show.
    desk.show.fetch_add(1, Ordering::SeqCst);
    level(&mut provider, &desk, 150).await;
    assert_eq!(desk.sessions.load(Ordering::SeqCst), 2);
    desk.stall.store(true, Ordering::SeqCst);
    desk.gap.store(true, Ordering::SeqCst);
    desk.reject.store(false, Ordering::SeqCst);
    level(&mut provider, &desk, 30).await;
    tokio::time::timeout(Duration::from_secs(12), async {
        while desk.cursors.lock().unwrap().len() < 3 {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("silent stream must be probed and the replay gap repaired");
    assert_eq!(desk.sessions.load(Ordering::SeqCst), 3);
    assert_eq!(&desk.cursors.lock().unwrap()[..3], &[42, 42, 42]);
    level(&mut provider, &desk, 245).await;
    provider.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn expired_event_auth_renews_session_even_when_public_output_still_works() {
    let desk = Arc::new(Desk::default());
    desk.expired.store(true, Ordering::SeqCst);
    let (mut provider, _server) = start(desk.clone()).await;
    tokio::time::timeout(Duration::from_secs(3), async {
        while desk.sessions.load(Ordering::SeqCst) < 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("event authentication must trigger a new frame epoch");
    level(&mut provider, &desk, 230).await;
    provider.shutdown();
}
