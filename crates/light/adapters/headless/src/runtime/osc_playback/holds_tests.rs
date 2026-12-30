use super::*;
use light_playback::{Cue, CueNumber, PlaybackDefinition, PlaybackPage};

fn setup() -> (AppState, std::path::PathBuf, ControlDesk) {
    let (state, path) = crate::runtime::tests::test_state();
    let ids = [light_core::CueListId::new(), light_core::CueListId::new()];
    let cue_lists = ids
        .iter()
        .map(|id| {
            serde_json::from_value::<light_playback::CueList>(serde_json::json!({
                "id":id,"name":"OSC holds","priority":0,"mode":"sequence","looped":true,
                "cues":[Cue::new(CueNumber::from(1_u8))]
            }))
            .unwrap()
        })
        .collect::<Vec<_>>();
    let pages = ids
        .iter()
        .enumerate()
        .map(|(index, id)| {
            let mut definition = PlaybackDefinition::new_cue_list("Held", *id);
            definition.auto_off = false;
            definition.buttons[0] = light_playback::PlaybackButtonAction::Flash;
            PlaybackPage {
                number: index as u8 + 1,
                name: "Page".into(),
                assignments: [(1, definition)].into(),
            }
        })
        .collect::<Vec<_>>();
    state
        .output
        .replace_snapshot(EngineSnapshot {
            cue_lists: cue_lists.into(),
            playback_pages: pages.into(),
            ..Default::default()
        })
        .unwrap();
    let desk = state.installation.desk().unwrap();
    for (client, source) in [
        ("fixture-source-a", "127.0.0.1:19100"),
        ("fixture-source-b", "127.0.0.1:19101"),
    ] {
        assert!(crate::runtime::handle_subscription_osc(
            &state,
            "/light/subscribe",
            &[
                OscArgument::String(client.into()),
                OscArgument::String("main".into()),
                OscArgument::Int(19150)
            ],
            Some(source)
        ));
    }
    (state, path, desk)
}
fn flash(state: &AppState, page: u8) -> bool {
    state
        .output
        .engine()
        .playback_runtime_status_at(light_playback::PlaybackAddress::new(page, 1).unwrap())
        .is_some_and(|status| status.playback.flash)
}
#[tokio::test]
async fn compact_osc_hold_release_retains_page_and_explicit_source_is_independent() {
    let (state, path, desk) = setup();
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/1/button/1",
        &[OscArgument::Int(1)],
        Some("127.0.0.1:19100")
    ));
    assert!(flash(&state, 1));
    state
        .installation
        .set_playback_surface_page(desk.id, "main", 2)
        .unwrap();
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/2/1/button/1",
        &[OscArgument::Int(1)],
        Some("127.0.0.1:19101")
    ));
    assert!(flash(&state, 2));
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/1/button/1",
        &[OscArgument::Int(0)],
        Some("127.0.0.1:19100")
    ));
    assert!(!flash(&state, 1));
    assert!(flash(&state, 2));
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/2/1/button/1",
        &[OscArgument::Int(0)],
        Some("127.0.0.1:19101")
    ));
    assert!(!flash(&state, 2));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn osc_hold_original_action_survives_definition_edit_and_duplicate_press() {
    let (state, path, _desk) = setup();
    let route = "/light/main/playback/1/1/button/1";
    let source = Some("127.0.0.1:19100");
    assert!(handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(1), OscArgument::Int(20)],
        source
    ));
    let mut snapshot = (*state.output.snapshot()).clone();
    std::sync::Arc::make_mut(&mut snapshot.playback_pages)[0]
        .assignments
        .get_mut(&1)
        .unwrap()
        .buttons[0] = light_playback::PlaybackButtonAction::Go;
    let prepared = state.output.prepare_snapshot(snapshot).unwrap();
    state.output.install_prepared_snapshot(prepared);
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/2/1/button/1",
        &[OscArgument::Int(1), OscArgument::Int(20)],
        source
    ));
    assert!(
        !flash(&state, 2),
        "same physical control cannot acquire another hold before release"
    );
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/2/1/button/1",
        &[OscArgument::Int(0), OscArgument::Int(20)],
        source
    ));
    assert!(
        !flash(&state, 1),
        "release uses captured Flash despite changed configured Go"
    );
    assert!(
        !state
            .output
            .engine()
            .permanent_playback_enabled(light_playback::PlaybackAddress::new(2, 1).unwrap())
    );
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn osc_cancel_surface_clears_receipts_without_releasing_other_surface() {
    let (state, path, desk) = setup();
    let route = "/light/main/playback/1/1/flash";
    for source in ["127.0.0.1:19100", "127.0.0.1:19101"] {
        assert!(handle_playback_osc(
            &state,
            route,
            &[OscArgument::Int(1)],
            Some(source)
        ));
    }
    crate::runtime::playback_control_disconnect::cancel_for_desk(
        &state,
        desk.id,
        "hardware:fixture-source-a",
    )
    .unwrap();
    assert!(flash(&state, 1), "other surface hold remains authoritative");
    assert!(!handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(0)],
        Some("127.0.0.1:19100")
    ));
    assert!(flash(&state, 1));
    assert!(handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(0)],
        Some("127.0.0.1:19101")
    ));
    assert!(!flash(&state, 1));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn accepted_same_id_cold_install_invalidates_previous_osc_release() {
    let (state, path, desk) = setup();
    let route = "/light/main/playback/1/1/flash";
    let source = Some("127.0.0.1:19100");
    assert!(handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(1)],
        source
    ));
    let snapshot = (*state.output.snapshot()).clone();
    let prepared = state.output.prepare_snapshot(snapshot).unwrap();
    let old_epoch = state.integrations.osc_playback_epoch();
    let prepared = state
        .output
        .prepare_destination_activation(
            prepared,
            crate::runtime::dynamic_source_origins::DynamicRuntimeSourceCheckpoint {
                runtime: Default::default(),
                origins: None,
            },
            &[],
            None,
        )
        .unwrap();
    state
        .output
        .install_destination_activation(&state.playback.render_capability(), prepared)
        .unwrap();
    // The show-activation commit tail increments this after the accepted cold pair install.
    state.integrations.replace_osc_playback_runtime();
    assert!(!flash(&state, 1));
    // A fresh runtime can be held by the same source, independently of the old ingress receipt.
    let control = light_playback::PlaybackControlSource {
        surface_id: "hardware:fixture-source-a".into(),
        control_id: 24,
    }
    .scoped_to_desk(desk.id)
    .unwrap();
    state
        .output
        .engine()
        .execute_playback(EnginePlaybackCommand::Playback {
            address: light_playback::PlaybackAddress::new(1, 1).unwrap(),
            action: light_engine::PlaybackAction::SetFlash(true),
            activation_origin: None,
            control_source: control,
        })
        .unwrap();
    let mut release = PoolPlaybackInput {
        pressed: Some(false),
        ..Default::default()
    };
    assert!(
        matches!(
            dispatch_osc_input(OscDispatch {
                state: &state,
                session: None,
                desk: Some(&desk),
                address: PlaybackAddress::Playback(
                    light_playback::PlaybackAddress::new(1, 1).unwrap()
                ),
                action: "flash",
                input: &mut release,
                control_source: light_playback::PlaybackControlSource {
                    surface_id: "osc:127.0.0.1:19100".into(),
                    control_id: 24
                },
                suppression_input: None,
                record_target: command_http::PlaybackRecordTarget::None,
                may_program: false,
                captured_release: true,
                lease: None,
                admission: &OscInputAdmission {
                    epoch: old_epoch,
                    cancel: None
                },
            }),
            OscDispatchResult::Rejected
        ),
        "cold install between capture and dispatch rejects old epoch"
    );
    assert!(!handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(0)],
        source
    ));
    assert!(
        flash(&state, 1),
        "old release must never touch new same-ID runtime"
    );
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn osc_subscription_replacement_and_unsubscribe_cancel_captured_controls() {
    let (state, path, _desk) = setup();
    state.integrations.clear_osc_subscribers(); // This case owns its source registration lifecycle.
    let subscribe = |client: &str, source: &str| {
        crate::runtime::handle_subscription_osc(
            &state,
            "/light/subscribe",
            &[
                OscArgument::String(client.into()),
                OscArgument::String("main".into()),
                OscArgument::Int(19150),
            ],
            Some(source),
        )
    };
    let route = "/light/main/playback/1/button/1";
    assert!(subscribe("held-client", "127.0.0.1:19100"));
    assert!(handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(1)],
        Some("127.0.0.1:19100")
    ));
    assert!(flash(&state, 1));
    assert!(subscribe("held-client", "127.0.0.1:19101"));
    assert!(!flash(&state, 1), "replacement cancels old socket hold");
    assert!(!handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(0)],
        Some("127.0.0.1:19101")
    ));
    assert!(handle_playback_osc(
        &state,
        route,
        &[OscArgument::Int(1)],
        Some("127.0.0.1:19101")
    ));
    assert!(flash(&state, 1));
    assert!(crate::runtime::handle_subscription_osc(
        &state,
        "/light/unsubscribe",
        &[OscArgument::String("held-client".into())],
        Some("127.0.0.1:19101")
    ));
    assert!(!flash(&state, 1));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn direct_osc_flash_and_swap_without_control_ids_are_independent() {
    let (state, path, _desk) = setup();
    let source = Some("127.0.0.1:19100");
    for control in ["flash", "swap"] {
        assert!(handle_playback_osc(
            &state,
            &format!("/light/main/playback/1/1/{control}"),
            &[OscArgument::Int(1)],
            source
        ));
    }
    let address = light_playback::PlaybackAddress::new(1, 1).unwrap();
    assert!(
        state
            .output
            .engine()
            .playback_runtime_status_at(address)
            .unwrap()
            .swap_active
    );
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/1/1/flash",
        &[OscArgument::Int(0)],
        source
    ));
    assert!(
        state
            .output
            .engine()
            .playback_runtime_status_at(address)
            .unwrap()
            .swap_active,
        "releasing Flash cannot release independent Swap"
    );
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/1/1/swap",
        &[OscArgument::Int(0)],
        source
    ));
    assert!(
        !state
            .output
            .engine()
            .playback_runtime_status_at(address)
            .unwrap()
            .swap_active
    );
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn same_osc_source_explicit_pages_without_ids_hold_independently() {
    let (state, path, _desk) = setup();
    let source = Some("127.0.0.1:19100");
    for page in [1, 2] {
        assert!(handle_playback_osc(
            &state,
            &format!("/light/main/playback/{page}/1/flash"),
            &[OscArgument::Int(1)],
            source
        ));
    }
    assert!(flash(&state, 1));
    assert!(flash(&state, 2));
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/1/1/flash",
        &[OscArgument::Int(0)],
        source
    ));
    assert!(!flash(&state, 1));
    assert!(flash(&state, 2));
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/2/1/flash",
        &[OscArgument::Int(0)],
        source
    ));
    assert!(!flash(&state, 2));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn osc_playback_waits_for_writer_and_preserves_flash_release() {
    let (state, path, _desk) = setup();
    let writer = state.active_show.acquire().await;
    let worker_state = state.clone();
    let (started, entered) = tokio::sync::oneshot::channel();
    let mut press = tokio::task::spawn_blocking(move || {
        started.send(()).unwrap();
        handle_playback_osc(
            &worker_state,
            "/light/main/playback/1/1/flash",
            &[OscArgument::Int(1), OscArgument::Int(71)],
            Some("127.0.0.1:19100"),
        )
    });
    entered.await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(50), &mut press)
            .await
            .is_err(),
        "ordinary writer contention must wait rather than silently drop OSC input"
    );
    drop(writer);
    assert!(press.await.unwrap());
    assert!(flash(&state, 1));
    assert!(handle_playback_osc(
        &state,
        "/light/main/playback/1/1/flash",
        &[OscArgument::Int(0), OscArgument::Int(71)],
        Some("127.0.0.1:19100")
    ));
    assert!(!flash(&state, 1));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn real_udp_fader_backlog_keeps_endpoints_and_latest_position() {
    let (state, path, _desk) = setup();
    let reserve = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let target = reserve.local_addr().unwrap();
    drop(reserve);
    let input = UdpControlInput::bind(target, UdpInputProtocol::Osc)
        .await
        .unwrap();
    let sender = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    assert!(crate::runtime::handle_subscription_osc(
        &state,
        "/light/subscribe",
        &[
            OscArgument::String("fader-burst".into()),
            OscArgument::String("main".into()),
            OscArgument::Int(19150)
        ],
        Some(&sender.local_addr().unwrap().to_string())
    ));
    // Queue the entire motion before starting the listener, emulating a busy
    // worker. The second sweep uses the page-qualified form of the same slot.
    let compact = "/light/main/playback/1/fader";
    let explicit = "/light/main/playback/1/1/fader";
    for (route, levels) in [
        (
            compact,
            vec![
                255, 243, 237, 229, 218, 203, 187, 172, 156, 140, 124, 109, 93, 77, 61, 47, 35, 24,
                14, 0,
            ],
        ),
        (
            explicit,
            vec![32, 64, 96, 128, 100, 75, 0, 50, 100, 255, 200, 0, 1, 45, 28],
        ),
    ] {
        for value in levels {
            let packet = light_control::encode_osc_message(
                route,
                &[OscArgument::Float(value as f32 / 255.0)],
            )
            .unwrap();
            sender.send_to(&packet, target).await.unwrap();
        }
    }
    let cancel = CancellationToken::new();
    let driver = tokio::spawn(super::super::control_inputs::drive_control_input(
        state.clone(),
        cancel.clone(),
        input,
    ));
    let levels = || {
        state
            .events
            .audit_events()
            .iter()
            .filter(|e| {
                e.kind == "control_event"
                    && e.payload["address"]
                        .as_str()
                        .is_some_and(|p| p.ends_with("/fader"))
            })
            .map(|e| (e.payload["arguments"][0].as_f64().unwrap() * 255.0).round() as u8)
            .collect::<Vec<_>>()
    };
    tokio::time::timeout(Duration::from_secs(5), async {
        while levels().last() != Some(&28) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    cancel.cancel();
    driver.await.unwrap();
    assert_eq!(levels(), [255, 0, 0, 255, 0, 28]);
    assert!(
        state
            .events
            .audit_events()
            .iter()
            .any(|e| e.kind == "playback_changed")
    );
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

struct TimedFader(tokio::sync::mpsc::UnboundedReceiver<ControlEvent>);

impl ControlInput for TimedFader {
    fn next_event<'a, 'f>(
        &'a mut self,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<ControlEvent>> + Send + 'f>>
    where
        'a: 'f,
        Self: 'f,
    {
        Box::pin(self.0.recv())
    }
}

#[tokio::test(start_paused = true)]
async fn paced_fader_reads_latest_at_deadline_and_preserves_fast_reversals() {
    let (state, path, _desk) = setup();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let cancel = CancellationToken::new();
    let driver = tokio::spawn(super::super::control_inputs::drive_control_input(
        state.clone(),
        cancel.clone(),
        TimedFader(rx),
    ));
    let send = |level: u8| {
        tx.send(ControlEvent::Osc {
            source: Some("127.0.0.1:19100".into()),
            address: "/light/main/playback/1/fader".into(),
            arguments: vec![OscArgument::Float(f32::from(level) / 255.0)],
        })
        .unwrap()
    };
    let levels = || {
        state
            .events
            .audit_events()
            .iter()
            .filter(|e| {
                e.kind == "control_event" && e.payload["address"] == "/light/main/playback/1/fader"
            })
            .map(|e| (e.payload["arguments"][0].as_f64().unwrap() * 255.0).round() as u8)
            .collect::<Vec<_>>()
    };
    let wait_for = |value| async move {
        let started = std::time::Instant::now();
        while levels().last() != Some(&value) {
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "stuck at {:?}",
                levels()
            );
            tokio::task::yield_now().await;
        }
    };
    send(255);
    wait_for(255).await;
    for level in [230, 215, 144, 120, 132] {
        send(level);
        tokio::time::advance(Duration::from_millis(2)).await;
    }
    assert_eq!(levels(), [255]);
    tokio::time::advance(Duration::from_millis(17)).await;
    wait_for(132).await;
    for level in [45, 0, 40, 255] {
        send(level);
    }
    wait_for(255).await;
    assert_eq!(levels(), [255, 132, 0, 255]);
    cancel.cancel();
    driver.await.unwrap();
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

struct ObservedOscUdp {
    input: UdpControlInput,
    next: tokio::sync::mpsc::UnboundedSender<()>,
}
impl ControlInput for ObservedOscUdp {
    fn next_event<'life0, 'async_trait>(
        &'life0 mut self,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Option<ControlEvent>> + Send + 'async_trait>,
    >
    where
        'life0: 'async_trait,
        Self: 'async_trait,
    {
        Box::pin(async move {
            let _ = self.next.send(());
            self.input.next_event().await
        })
    }
}

#[tokio::test]
async fn real_udp_osc_writer_contention_keeps_press_release_order() {
    let (state, path, _desk) = setup();
    let reserve = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let target = reserve.local_addr().unwrap();
    drop(reserve);
    let input = UdpControlInput::bind(target, UdpInputProtocol::Osc)
        .await
        .unwrap();
    let sender = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    assert!(crate::runtime::handle_subscription_osc(
        &state,
        "/light/subscribe",
        &[
            OscArgument::String("real-udp-writer".into()),
            OscArgument::String("main".into()),
            OscArgument::Int(19150)
        ],
        Some(&sender.local_addr().unwrap().to_string())
    ));

    let (next, mut calls) = tokio::sync::mpsc::unbounded_channel();
    let cancel = CancellationToken::new();
    let driver = tokio::spawn(super::super::control_inputs::drive_control_input(
        state.clone(),
        cancel.clone(),
        ObservedOscUdp { input, next },
    ));
    calls.recv().await.unwrap();
    let writer = state.active_show.acquire().await;
    let packet = |pressed| {
        light_control::encode_osc_message(
            "/light/main/playback/1/1/flash",
            &[OscArgument::Int(pressed), OscArgument::Int(71)],
        )
        .unwrap()
    };
    sender.send_to(&packet(1), target).await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(50), calls.recv())
            .await
            .is_err(),
        "the listener must await the accepted press before reading its release"
    );
    sender.send_to(&packet(0), target).await.unwrap();
    drop(writer);
    for _ in 0..2 {
        tokio::time::timeout(Duration::from_secs(2), calls.recv())
            .await
            .unwrap()
            .unwrap();
    }
    assert!(!flash(&state, 1));
    assert_eq!(
        state
            .events
            .audit_events()
            .iter()
            .filter(|event| event.kind == "playback_changed" && event.payload["action"] == "flash")
            .count(),
        2
    );
    cancel.cancel();
    driver.await.unwrap();
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn queued_osc_press_rejects_replaced_runtime_without_source_side_effects() {
    let (state, path, _desk) = setup();
    let admission = OscInputAdmission::capture(&state, None);
    let sessions = state.sessions.sessions().len();
    let writer = state.active_show.acquire().await;
    let worker_state = state.clone();
    let (started, entered) = tokio::sync::oneshot::channel();
    let mut press = tokio::task::spawn_blocking(move || {
        started.send(()).unwrap();
        handle_playback_osc_admitted(
            &worker_state,
            "/light/main/playback/1/1/flash",
            &[OscArgument::Int(1), OscArgument::Int(71)],
            Some("127.0.0.1:19100"),
            &admission,
            None,
        )
        .accepted()
    });
    entered.await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(50), &mut press)
            .await
            .is_err()
    );
    state.integrations.replace_osc_playback_runtime();
    drop(writer);
    assert!(!press.await.unwrap());
    assert!(!flash(&state, 1));
    assert_eq!(state.sessions.sessions().len(), sessions);
    assert!(
        state
            .events
            .audit_events()
            .iter()
            .any(|event| event.kind == "osc_playback_rejected")
    );
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn cancelled_final_osc_admission_cannot_activate() {
    let (state, path, desk) = setup();
    let cancel = CancellationToken::new();
    let admission = OscInputAdmission::capture(&state, Some(cancel.clone()));
    let writer = state.active_show.acquire().await;
    let worker_state = state.clone();
    let (started, entered) = tokio::sync::oneshot::channel();
    let mut dispatch = tokio::task::spawn_blocking(move || {
        started.send(()).unwrap();
        dispatch_osc_input(OscDispatch {
            state: &worker_state,
            session: None,
            desk: Some(&desk),
            address: PlaybackAddress::Playback(light_playback::PlaybackAddress::new(1, 1).unwrap()),
            action: "flash",
            input: &mut PoolPlaybackInput {
                pressed: Some(true),
                ..Default::default()
            },
            control_source: light_playback::PlaybackControlSource {
                surface_id: "osc:test".into(),
                control_id: 71,
            },
            suppression_input: None,
            record_target: command_http::PlaybackRecordTarget::None,
            may_program: false,
            captured_release: false,
            lease: None,
            admission: &admission,
        })
    });
    entered.await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(50), &mut dispatch)
            .await
            .is_err()
    );
    cancel.cancel();
    drop(writer);
    assert!(matches!(
        dispatch.await.unwrap(),
        OscDispatchResult::Rejected
    ));
    assert!(!flash(&state, 1));
    assert!(
        state
            .events
            .audit_events()
            .iter()
            .any(|event| event.kind == "osc_playback_rejected")
    );
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn stale_osc_dispatch_cannot_consume_armed_record_or_assign() {
    let (state, path, desk) = setup();
    let session = Session {
        capability: light_core::SurfaceCapability::Programming,
        id: SessionId::new(),
        token: "osc-interception-test".into(),
        connected: true,
        desk: desk.clone(),
    };
    state.programming.start(session.id);
    state.sessions.insert_session(session.clone());
    let admission = OscInputAdmission::capture(&state, None);
    state.integrations.replace_osc_playback_runtime();
    for command in ["RECORD", "ASSIGN GROUP 1 AT"] {
        state
            .programming
            .set_command_line(session.id, command.into());
        let result = dispatch_osc_input(OscDispatch {
            state: &state,
            session: Some(&session),
            desk: Some(&desk),
            address: PlaybackAddress::Playback(light_playback::PlaybackAddress::new(1, 1).unwrap()),
            action: "button",
            input: &mut PoolPlaybackInput {
                pressed: Some(true),
                button: Some(1),
                ..Default::default()
            },
            control_source: light_playback::PlaybackControlSource {
                surface_id: "osc:test".into(),
                control_id: 1,
            },
            suppression_input: None,
            record_target: command_http::PlaybackRecordTarget::Direct,
            may_program: true,
            captured_release: false,
            lease: None,
            admission: &admission,
        });
        assert!(matches!(result, OscDispatchResult::Rejected));
        assert_eq!(
            state.programming.get(session.id).unwrap().command_line,
            command
        );
    }
    assert!(!state.events.audit_events().iter().any(|event| matches!(
        event.kind.as_str(),
        "cue_recorded"
            | "cue_record_rejected"
            | "playback_target_selected"
            | "playback_target_rejected"
    )));
    assert!(!flash(&state, 1));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn native_release_keeps_original_page_and_does_not_consume_an_osc_hold() {
    let (state, path, desk) = setup();
    let native = |pressed| {
        dispatch_native_playback(
            &state,
            None,
            &desk,
            PlaybackAddress::CurrentPage { position: 1 },
            PoolPlaybackInput {
                button: Some(1),
                pressed: Some(pressed),
                ..Default::default()
            },
            light_playback::PlaybackControlSource {
                surface_id: "extension:simulator".into(),
                control_id: 1,
            },
        )
    };
    assert!(native(true));
    assert!(flash(&state, 1));
    state
        .installation
        .set_playback_surface_page(desk.id, "main", 2)
        .unwrap();
    let osc = |pressed| {
        handle_playback_osc(
            &state,
            "/light/main/playback/1/button/1",
            &[OscArgument::Bool(pressed)],
            Some("127.0.0.1:19100"),
        )
    };
    assert!(osc(true));
    assert!(flash(&state, 2));
    assert!(native(false));
    assert!(!flash(&state, 1));
    assert!(flash(&state, 2));
    assert!(osc(false));
    assert!(!flash(&state, 2));
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}
