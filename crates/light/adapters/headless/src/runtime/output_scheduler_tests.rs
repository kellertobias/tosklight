use super::*;
use light_control::FrameRate;
use light_core::{AttributeKey, FixtureId};
use light_dynamics::{
    DynamicController, DynamicControllerSource, DynamicInstanceSnapshot, DynamicRuntimeSample,
    DynamicRuntimeSnapshot,
};
use light_output::{DeliveryMode, OutputRoute};
use light_programmer::ProgrammerRegistry;
use uuid::Uuid;

#[test]
fn frame_selection_applies_overrides_and_reuses_held_frames() {
    let mut control = OutputControl::default();
    control.raw_overrides.insert((1, 2), 77);
    let live = output_frames(
        &mut control,
        light_engine::Pooled::unpooled(frames_with_value(1, 10)),
    );
    assert_eq!(live[&1][0], 10);
    assert_eq!(live[&1][1], 77);

    control.hold = true;
    let held = output_frames(
        &mut control,
        light_engine::Pooled::unpooled(frames_with_value(1, 99)),
    );
    assert_eq!(held, live);
}

#[test]
fn held_output_reuses_one_coherent_route_frame_and_slot_snapshot() {
    let mut control = OutputControl::default();
    let live_route = OutputRoute {
        target: Default::default(),
        protocol: Protocol::ArtNet,
        logical_universe: 1,
        destination_universe: 1,
        delivery_mode: Some(DeliveryMode::Broadcast),
        destination: None,
        enabled: true,
        minimum_slots: 1,
    };
    let live = output_payload(
        &mut control,
        Arc::from([live_route.clone()]),
        light_engine::Pooled::unpooled(frames_with_value(1, 10)),
        light_engine::Pooled::unpooled(HashMap::from([(1, 24)])),
    );

    control.hold = true;
    let held = output_payload(
        &mut control,
        Arc::from([]),
        light_engine::Pooled::unpooled(frames_with_value(2, 99)),
        light_engine::Pooled::unpooled(HashMap::from([(2, 512)])),
    );

    assert_eq!(held.0.as_ref(), &[live_route]);
    assert_eq!(held.1, live.1);
    assert_eq!(*held.2, HashMap::from([(1, 24)]));
}

#[test]
fn timecode_frame_uses_the_nominal_frame_rate() {
    let timecode = SmpteTimecode {
        hours: 1,
        minutes: 2,
        seconds: 3,
        frames: 4,
        rate: FrameRate::Fps25,
        source: "test".into(),
        received_at: chrono::Utc::now(),
    };
    assert_eq!(timecode_frame(&timecode), 93_079);
}

#[tokio::test]
async fn scheduler_gate_waits_for_start_and_cancels_without_deadlock() {
    let cancellation = CancellationToken::new();
    let (start, ready) = tokio::sync::oneshot::channel();
    let waiting = tokio::spawn({
        let cancellation = cancellation.clone();
        async move { await_start(ready, &cancellation).await }
    });
    tokio::task::yield_now().await;
    assert!(!waiting.is_finished());
    start.send(()).unwrap();
    assert!(waiting.await.unwrap());

    let (_start, ready) = tokio::sync::oneshot::channel();
    cancellation.cancel();
    assert!(!await_start(ready, &cancellation).await);
}

#[tokio::test]
async fn scheduler_gate_closes_when_the_start_owner_is_dropped() {
    let cancellation = CancellationToken::new();
    let (start, ready) = tokio::sync::oneshot::channel();
    drop(start);

    let allowed = tokio::time::timeout(
        std::time::Duration::from_millis(100),
        await_start(ready, &cancellation),
    )
    .await
    .expect("a dropped start owner must not leave the scheduler gated");

    assert!(!allowed);
}

#[test]
fn dynamic_playback_full_control_requires_complete_persistent_coverage_and_honors_opt_out() {
    let engine = Engine::new(ProgrammerRegistry::default());
    let source_controller = Uuid::new_v4();
    let covering_controller = Uuid::new_v4();
    let first_target = FixtureId::new();
    let second_target = FixtureId::new();
    let source_samples = vec![
        dynamic_sample(source_controller, first_target, "intensity", 10, 100),
        dynamic_sample(source_controller, second_target, "pan", 10, 100),
    ];
    let persistent_cover = vec![
        dynamic_sample(covering_controller, first_target, "intensity", 11, 101),
        dynamic_sample(covering_controller, second_target, "pan", 11, 101),
    ];
    let runtime = runtime_with_controllers(vec![
        dynamic_controller(
            source_controller,
            DynamicControllerSource::playback(1, 1).unwrap(),
            10,
            100,
        ),
        dynamic_controller(
            covering_controller,
            DynamicControllerSource::Programmer {
                programmer_id: Uuid::new_v4(),
                instance_link: None,
            },
            11,
            101,
        ),
    ]);
    let default_on = HashMap::from([(source_controller, dynamic_playback_control(1, true, false))]);

    let mut completely_covered = source_samples.clone();
    completely_covered.extend(persistent_cover.clone());
    assert_eq!(
        fully_controlled_dynamic_playbacks(
            &engine,
            &completely_covered,
            &default_on,
            &runtime,
            &[],
            &[],
            engine.application_time(),
        ),
        vec![light_playback::PlaybackAddress::new(1, 1).unwrap()],
        "the default-on setting turns the source off only after every address is covered",
    );

    let opt_out = HashMap::from([(source_controller, dynamic_playback_control(1, false, false))]);
    assert!(
        fully_controlled_dynamic_playbacks(
            &engine,
            &completely_covered,
            &opt_out,
            &runtime,
            &[],
            &[],
            engine.application_time(),
        )
        .is_empty()
    );

    let mut partially_covered = source_samples.clone();
    partially_covered.push(persistent_cover[0].clone());
    assert!(
        fully_controlled_dynamic_playbacks(
            &engine,
            &partially_covered,
            &default_on,
            &runtime,
            &[],
            &[],
            engine.application_time(),
        )
        .is_empty()
    );
}

#[test]
fn editor_preview_never_triggers_playback_full_control_auto_off() {
    let engine = Engine::new(ProgrammerRegistry::default());
    let playing = Uuid::new_v4();
    let preview = Uuid::new_v4();
    let target = FixtureId::new();
    let samples = vec![
        dynamic_sample(playing, target, "intensity", 10, 100),
        dynamic_sample(preview, target, "intensity", 11, 101),
    ];
    let mut runtime = runtime_with_controllers(vec![
        dynamic_controller(
            playing,
            DynamicControllerSource::playback(1, 1).unwrap(),
            10,
            100,
        ),
        dynamic_controller(
            preview,
            DynamicControllerSource::Programmer {
                programmer_id: light_dynamics::EDITOR_PREVIEW_PROGRAMMER_ID,
                instance_link: Some(Uuid::new_v4()),
            },
            11,
            101,
        ),
    ]);
    let mut preview_instance = runtime.instances[0].clone();
    preview_instance.id = Uuid::new_v4();
    preview_instance.controllers.remove(0);
    runtime.instances[0].controllers.truncate(1);
    let initial = runtime.clone();
    runtime.instances.push(preview_instance);
    assert!(dynamic_transition_events(&initial, &runtime, 120).is_empty());
    assert!(dynamic_transition_events(&runtime, &initial, 140).is_empty());
    let controls = HashMap::from([(playing, dynamic_playback_control(1, true, false))]);
    assert!(
        fully_controlled_dynamic_playbacks(
            &engine,
            &samples,
            &controls,
            &runtime,
            &[],
            &[],
            engine.application_time()
        )
        .is_empty()
    );
}

#[test]
fn temporary_dynamic_playback_coverage_never_triggers_full_control_auto_off() {
    let engine = Engine::new(ProgrammerRegistry::default());
    let source_controller = Uuid::new_v4();
    let temporary_controller = Uuid::new_v4();
    let target = FixtureId::new();
    let samples = vec![
        dynamic_sample(source_controller, target, "intensity", 10, 100),
        dynamic_sample(temporary_controller, target, "intensity", 11, 101),
    ];
    let runtime = runtime_with_controllers(vec![
        dynamic_controller(
            source_controller,
            DynamicControllerSource::playback(1, 1).unwrap(),
            10,
            100,
        ),
        dynamic_controller(
            temporary_controller,
            DynamicControllerSource::playback(1, 2).unwrap(),
            11,
            101,
        ),
    ]);
    let controls = HashMap::from([
        (source_controller, dynamic_playback_control(1, true, false)),
        (
            temporary_controller,
            dynamic_playback_control(2, true, true),
        ),
    ]);

    assert!(
        fully_controlled_dynamic_playbacks(
            &engine,
            &samples,
            &controls,
            &runtime,
            &[],
            &[],
            engine.application_time(),
        )
        .is_empty()
    );
}

#[test]
fn scheduler_emits_typed_dynamic_runtime_boundaries() {
    let controller_id = Uuid::new_v4();
    let controller = dynamic_controller(
        controller_id,
        DynamicControllerSource::Programmer {
            programmer_id: Uuid::new_v4(),
            instance_link: None,
        },
        10,
        100,
    );
    let before_start = DynamicRuntimeSnapshot::default();
    let after_start = runtime_with_controllers(vec![controller.clone()]);
    assert_eq!(
        dynamic_event_kinds(dynamic_transition_events(&before_start, &after_start, 100,)),
        vec![
            light_application::DynamicRuntimeEventKind::InstanceStarted,
            light_application::DynamicRuntimeEventKind::InstanceActive,
        ],
    );

    let mut before_pending = after_start.clone();
    before_pending.instances[0].pending_until_millis = Some(200);
    let mut after_active = before_pending.clone();
    after_active.instances[0].pending_until_millis = None;
    assert_eq!(
        dynamic_event_kinds(dynamic_transition_events(
            &before_pending,
            &after_active,
            200,
        )),
        vec![light_application::DynamicRuntimeEventKind::InstanceActive],
    );

    let mut before_release = after_active.clone();
    before_release.instances[0].controller_transitions.push(
        light_dynamics::DynamicControllerTransitionSnapshot {
            controller_id,
            release_started_at_millis: Some(200),
            ..Default::default()
        },
    );
    let mut after_release = before_release.clone();
    after_release.instances[0].controllers.clear();
    after_release.instances[0].controller_transitions.clear();
    assert_eq!(
        dynamic_event_kinds(dynamic_transition_events(
            &before_release,
            &after_release,
            300,
        )),
        vec![light_application::DynamicRuntimeEventKind::TransitionCompleted],
    );

    let mut paused = after_active.clone();
    paused.global_paused = true;
    assert_eq!(
        dynamic_event_kinds(dynamic_transition_events(&after_active, &paused, 400)),
        vec![light_application::DynamicRuntimeEventKind::Paused],
    );
    assert_eq!(
        dynamic_event_kinds(dynamic_transition_events(&paused, &after_active, 500)),
        vec![light_application::DynamicRuntimeEventKind::Resumed],
    );

    let mut covered = after_active.clone();
    covered.instances[0].controller_transitions.push(
        light_dynamics::DynamicControllerTransitionSnapshot {
            controller_id,
            output_gate: Some(light_dynamics::DynamicControllerOutputGateSnapshot {
                started_at_millis: 600,
                delay_millis: 0,
                duration_millis: 100,
                from: 1.0,
                to: 0.0,
            }),
            ..Default::default()
        },
    );
    for (before, after) in [(&after_active, &covered), (&covered, &after_active)] {
        assert_eq!(
            dynamic_event_kinds(dynamic_transition_events(before, after, 600)),
            vec![light_application::DynamicRuntimeEventKind::ControllerUpdated],
            "a retained output mask change refreshes observers without a new instance event",
        );
    }
    assert!(dynamic_transition_events(&covered, &covered, 700).is_empty());
    assert_eq!(
        crate::runtime::dynamics_http::runtime_transition_mix(
            covered.instances[0].controller_transitions[0],
            650
        ),
        0.5
    );
}

fn dynamic_event_kinds(
    events: Vec<light_application::EventDraft>,
) -> Vec<light_application::DynamicRuntimeEventKind> {
    events
        .into_iter()
        .filter_map(|event| match event.payload {
            light_application::ApplicationEvent::Output(
                light_application::OutputEvent::DynamicRuntimeChanged(change),
            ) => Some(change.kind),
            _ => None,
        })
        .collect()
}

fn dynamic_playback_control(
    position: u16,
    auto_off_full_control: bool,
    temporary_only: bool,
) -> DynamicPlaybackControl {
    DynamicPlaybackControl {
        identity: light_playback::PlaybackAddress::new(1, position).unwrap(),
        master: 1.0,
        crossfade_non_intensity: false,
        auto_off_full_control,
        temporary_only,
    }
}

fn dynamic_sample(
    controller_id: Uuid,
    target: FixtureId,
    attribute: &str,
    priority: i16,
    activated_at_millis: u64,
) -> DynamicRuntimeSample {
    DynamicRuntimeSample {
        instance_id: Uuid::new_v4(),
        controller_id,
        target,
        lane_id: Uuid::new_v4(),
        expression: light_dynamics::DynamicSampleExpression::LegacyScalar {
            attribute: AttributeKey(attribute.into()),
            value: 0.5,
            occurrence: None,
            dependency_occurrence: None,
        },
        priority,
        activated_at_millis,
        activation_mix: 1.0,
        address: None,
    }
}

fn dynamic_controller(
    id: Uuid,
    source: DynamicControllerSource,
    priority: i16,
    activated_at_millis: u64,
) -> DynamicController {
    DynamicController {
        id,
        source,
        priority,
        activated_at_millis,
        size: 1.0,
        speed_multiplier: 1.0,
        phase_offset_degrees: 0.0,
        paused: false,
    }
}

fn runtime_with_controllers(controllers: Vec<DynamicController>) -> DynamicRuntimeSnapshot {
    DynamicRuntimeSnapshot {
        global_paused: false,
        instances: vec![DynamicInstanceSnapshot {
            expression_tape: None,
            preset_source_values: Vec::new(),
            lane_selections: Vec::new(),
            id: Uuid::new_v4(),
            definition: serde_json::from_value(serde_json::json!({
                "id": Uuid::new_v4(),
                "pool_number": 1,
                "revision": 1,
                "name": "Coverage test",
                "color": null,
                "icon": null,
                "target_binding": {"type": "targetless"},
                "lanes": [],
                "random_groups": [],
                "phase": {
                    "ordering": {"type": "selection"},
                    "offset_degrees": 0.0,
                    "span_degrees": 360.0,
                    "block_size": 1,
                    "repeats": 1,
                    "wings": false,
                    "anchors_degrees": []
                },
                "speed": {"type": "fixed", "duration_millis": 1000},
                "default_activation": "start_now"
            }))
            .unwrap(),
            targets: Vec::new(),
            phase_by_target: Vec::new(),
            phase_by_lane_target: Vec::new(),
            controllers,
            controller_transitions: Vec::new(),
            started_at_millis: 0,
            paused_at_millis: None,
            paused_elapsed_millis: 0,
            activation_policy: light_dynamics::ActivationPolicy::StartNow,
            pending_until_millis: None,
            speed_paused_at_millis: None,
            speed_paused_elapsed_millis: 0,
            random_streams: Vec::new(),
            completed: false,
            synchronized_hold_elapsed_millis: None,
            last_synchronized_elapsed_millis: None,
            synchronized_resume_transition: None,
            last_sample_values: Vec::new(),
            synchronized_hold_values: Vec::new(),
            synchronized_hold_captured: false,
        }],
    }
}

fn frames_with_value(universe: Universe, value: u8) -> HashMap<Universe, DmxFrame> {
    let mut frame = [0; light_output::DMX_SLOTS];
    frame[0] = value;
    HashMap::from([(universe, frame)])
}

#[test]
fn healthy_usb_delivery_isolated_from_total_network_failure() {
    let outcome =
        combined_delivery_result(std::io::Result::Err(std::io::Error::other("udp")), 1).unwrap();
    assert_eq!(outcome, 1);
}

#[test]
fn total_delivery_failure_remains_visible_when_usb_accepts_nothing() {
    let error = combined_delivery_result(std::io::Result::Err(std::io::Error::other("udp")), 0)
        .unwrap_err();
    assert_eq!(error.to_string(), "udp");
}

#[tokio::test]
async fn visualizer_preview_delivery_never_sends_enabled_dual_protocol_routes() {
    let art = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let sacn = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let network = NetworkOutput::bind(
        "127.0.0.1".parse().unwrap(),
        *Uuid::new_v4().as_bytes(),
        "isolated preview test",
    )
    .await
    .unwrap();
    let usb = UsbOutputFanout::new(Arc::new(light_output::UnavailableUsbDriverFactory));
    let routes = [
        (Protocol::ArtNet, art.local_addr().unwrap()),
        (Protocol::Sacn, sacn.local_addr().unwrap()),
    ]
    .map(|(protocol, destination)| OutputRoute {
        target: Default::default(),
        protocol,
        logical_universe: 1,
        destination_universe: 1,
        delivery_mode: Some(DeliveryMode::Unicast),
        destination: Some(destination),
        enabled: true,
        minimum_slots: 512,
    });
    let frames = HashMap::from([(1, [77; 512])]);
    let slots = HashMap::from([(1, 512)]);
    let mut sequences = HashMap::new();
    let sent = PhysicalDeliveryPolicy::VisualizerPreview
        .send(&network, &usb, &routes, &frames, &slots, &mut sequences)
        .await
        .unwrap();
    assert_eq!(sent, 0, "a preview must never become a second desk sender");
    PhysicalDeliveryPolicy::VisualizerPreview
        .terminate(&network, &usb, &routes, &mut sequences)
        .await;
    PhysicalDeliveryPolicy::VisualizerPreview
        .finish_scheduler_output(&network, &usb, &routes, &mut sequences)
        .await;
    let mut packet = [0; 1200];
    for receiver in [&art, &sacn] {
        assert!(
            tokio::time::timeout(Duration::from_millis(30), receiver.recv_from(&mut packet))
                .await
                .is_err()
        );
    }
    assert!(sequences.is_empty());
    assert_eq!(
        PhysicalDeliveryPolicy::Live
            .send(&network, &usb, &routes, &frames, &slots, &mut sequences)
            .await
            .unwrap(),
        2
    );
    for receiver in [&art, &sacn] {
        assert!(
            tokio::time::timeout(Duration::from_secs(1), receiver.recv_from(&mut packet))
                .await
                .unwrap()
                .is_ok()
        );
    }
}

#[test]
fn visualizer_preview_validates_usb_without_opening_an_enabled_device() {
    struct CountingFactory(std::sync::atomic::AtomicUsize);
    impl light_output::UsbPlatformDriverFactory for CountingFactory {
        fn open(
            &self,
            _: &light_output::UsbEndpointConfiguration,
        ) -> Result<Arc<dyn light_output::UsbEndpointDriver>, String> {
            self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Err("isolated fake device".into())
        }
    }
    let factory = Arc::new(CountingFactory(std::sync::atomic::AtomicUsize::new(0)));
    let usb = UsbOutputFanout::new(factory.clone());
    let mut document = light_output::UsbEndpointDocument {
        revision: 1,
        endpoints: vec![light_output::UsbEndpointConfiguration {
            endpoint_id: "isolated-preview".into(),
            driver: light_output::UsbEndpointDriverKind::EnttecUsbProV144,
            identity: light_output::UsbDeviceIdentity {
                vendor_id: 1,
                product_id: 1,
                manufacturer: None,
                product: None,
                usb_serial: Some("isolated-only".into()),
                widget_serial: None,
                port_topology_hint: None,
            },
            enabled: true,
        }],
    };
    PhysicalDeliveryPolicy::VisualizerPreview
        .configure_usb(&usb, &document)
        .unwrap();
    assert_eq!(factory.0.load(std::sync::atomic::Ordering::SeqCst), 0);
    PhysicalDeliveryPolicy::Live
        .configure_usb(&usb, &document)
        .unwrap();
    assert_eq!(factory.0.load(std::sync::atomic::Ordering::SeqCst), 1);
    document.endpoints[0].endpoint_id.clear();
    assert!(
        PhysicalDeliveryPolicy::VisualizerPreview
            .configure_usb(&usb, &document)
            .is_err()
    );
    assert_eq!(factory.0.load(std::sync::atomic::Ordering::SeqCst), 1);
}

#[tokio::test]
async fn live_scheduler_shutdown_preserves_usb_safe_control_bytes_and_explicit_off_still_zeros() {
    #[derive(Default)]
    struct Driver {
        frames: std::sync::Mutex<Vec<DmxFrame>>,
        shutdowns: std::sync::atomic::AtomicUsize,
    }
    impl light_output::UsbEndpointDriver for Driver {
        fn enqueue_latest(&self, frame: light_usb_dmx_core::UniverseFrame) -> Result<(), String> {
            self.frames.lock().unwrap().push(*frame.slots());
            Ok(())
        }
        fn health(&self) -> light_output::UsbEndpointDriverHealth {
            light_output::UsbEndpointDriverHealth {
                online: true,
                ..Default::default()
            }
        }
        fn shutdown(&self) -> light_output::UsbEndpointShutdown {
            self.shutdowns
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            light_output::UsbEndpointShutdown::DeviceRetainsLastFrame
        }
    }
    struct Factory(Arc<Driver>);
    impl light_output::UsbPlatformDriverFactory for Factory {
        fn open(
            &self,
            _: &light_output::UsbEndpointConfiguration,
        ) -> Result<Arc<dyn light_output::UsbEndpointDriver>, String> {
            Ok(self.0.clone())
        }
    }
    let driver = Arc::new(Driver::default());
    let usb = UsbOutputFanout::new(Arc::new(Factory(driver.clone())));
    let document = light_output::UsbEndpointDocument {
        revision: 1,
        endpoints: vec![light_output::UsbEndpointConfiguration {
            endpoint_id: "isolated-safe-shutdown".into(),
            driver: light_output::UsbEndpointDriverKind::EnttecUsbProV144,
            identity: light_output::UsbDeviceIdentity {
                vendor_id: 1,
                product_id: 1,
                manufacturer: None,
                product: None,
                usb_serial: Some("isolated-only".into()),
                widget_serial: None,
                port_topology_hint: None,
            },
            enabled: true,
        }],
    };
    usb.configure(&document).unwrap();
    let routes = [OutputRoute {
        target: light_output::OutputRouteTarget::UsbEndpoint {
            endpoint_id: document.endpoints[0].endpoint_id.clone(),
        },
        protocol: Protocol::ArtNet,
        logical_universe: 1,
        destination_universe: 1,
        delivery_mode: None,
        destination: None,
        enabled: true,
        minimum_slots: 512,
    }];
    let network = NetworkOutput::bind(
        "127.0.0.1".parse().unwrap(),
        *Uuid::new_v4().as_bytes(),
        "isolated shutdown",
    )
    .await
    .unwrap();
    let mut safe_frame = [77; 512];
    safe_frame[0] = 0; // Safe intensity, with other controls parked at their authored safe values.
    assert_eq!(
        usb.enqueue_routes(&routes, &HashMap::from([(1, safe_frame)])),
        1
    );
    PhysicalDeliveryPolicy::Live
        .finish_scheduler_output(&network, &usb, &routes, &mut HashMap::new())
        .await;
    assert_eq!(
        driver.frames.lock().unwrap().len(),
        1,
        "scheduler shutdown must not enqueue a replacement all-zero universe"
    );
    assert_eq!(driver.frames.lock().unwrap()[0], safe_frame);
    assert_eq!(
        driver.shutdowns.load(std::sync::atomic::Ordering::SeqCst),
        1
    );

    // Explicit route removal retains its existing zero-frame semantics, independently of scheduler shutdown.
    let explicit_usb = UsbOutputFanout::new(Arc::new(Factory(driver.clone())));
    explicit_usb.configure(&document).unwrap();
    PhysicalDeliveryPolicy::Live
        .terminate(&network, &explicit_usb, &routes, &mut HashMap::new())
        .await;
    assert_eq!(driver.frames.lock().unwrap().last(), Some(&[0; 512]));
}
