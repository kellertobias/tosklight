use super::*;

fn source(sequence: u64) -> Arc<super::super::visualization_frame::PublishedVisualizationFrame> {
    Arc::new(
        super::super::visualization_frame::PublishedVisualizationFrame {
            tracking: Arc::default(),
            sequence,
            dmx: Default::default(),
            generation: sequence,
            sampled_at: chrono::Utc::now(),
            source_snapshot: Arc::new(light_engine::EngineSnapshot {
                revision: sequence,
                ..Default::default()
            }),
            points: Arc::new(light_engine::Pooled::default()),
            mounts: Arc::new(light_engine::Pooled::default()),
            generated_at: std::time::SystemTime::now(),
            scope: VisualizationScope { show_id: None },
            show_revision: sequence,
            options: light_engine::RenderOptions::default(),
            values: light_engine::FrameValues::empty(),
            dynamics: None,
            physical: Arc::new(light_engine::Pooled::default()),
            profile_visualization_values: Arc::new(light_engine::Pooled::default()),
        },
    )
}

fn scope(id: &str) -> VisualizationScope {
    VisualizationScope {
        show_id: Some(uuid::Uuid::parse_str(id).unwrap()),
    }
}

#[test]
fn same_revision_show_switch_requires_structural_invalidation() {
    let first = scope("11111111-1111-4111-8111-111111111111");
    let replacement = scope("22222222-2222-4222-8222-222222222222");

    assert!(!structural_scope_changed(Some((first, 7)), first, 7));
    assert!(structural_scope_changed(Some((first, 7)), replacement, 7));
    assert!(structural_scope_changed(Some((first, 7)), first, 8));
}

#[test]
fn client_messages_tolerate_unknown_fields_through_the_logged_decoder() {
    let message = decode_client_message(
        r#"{
            "type":"subscribe",
            "lanes":["normal"],
            "max_rate_hz":10,
            "future":{"secret":"must-not-be-logged"}
        }"#,
    )
    .unwrap();

    assert_eq!(
        message,
        VisualizationClientMessage::Subscribe {
            lanes: vec![VisualizationLane::Normal],
            max_rate_hz: 10,
            acknowledgements: false,
            include_dynamic_stack: false,
            complete_values: false,
            sparse_dynamic_stack: false,
            batched_messages: false,
            readouts: None,
        }
    );
}

#[test]
fn visualization_client_messages_have_a_small_transport_bound() {
    assert_eq!(MAX_VISUALIZATION_CLIENT_MESSAGE_BYTES, 16 * 1024);
}

#[test]
fn negotiated_lane_batch_uses_one_websocket_text_frame() {
    let message = || {
        VisualizationOutgoingMessage::Server(VisualizationServerMessage::Error {
            code: "test".into(),
            message: "message".into(),
        })
    };
    let batched = serialize_outgoing_messages(vec![message(), message()], true).unwrap();
    assert_eq!(batched.len(), 1);
    let Message::Text(payload) = &batched[0] else {
        panic!("lane batch must be text");
    };
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(payload)
            .unwrap()
            .as_array()
            .map(Vec::len),
        Some(2)
    );

    let legacy = serialize_outgoing_messages(vec![message(), message()], false).unwrap();
    assert_eq!(legacy.len(), 2);
}

#[tokio::test]
async fn stalled_client_queue_retains_only_the_latest_complete_batch() {
    let queue = LatestBatch::default();
    assert_eq!(
        queue
            .replace(
                vec![VisualizationOutgoingMessage::Raw(Message::Text(
                    "stale".into(),
                ))],
                vec![VisualizationOutgoingMessage::Raw(Message::Text(
                    "first replacement".into(),
                ))],
            )
            .await,
        Some(false)
    );
    assert_eq!(
        queue
            .replace(
                vec![VisualizationOutgoingMessage::Raw(Message::Text(
                    "incoherent delta".into(),
                ))],
                vec![VisualizationOutgoingMessage::Raw(Message::Text(
                    "latest snapshot".into(),
                ))],
            )
            .await,
        Some(true)
    );

    let batch = queue.next().await.unwrap();
    assert_eq!(
        batch,
        vec![VisualizationOutgoingMessage::Raw(Message::Text(
            "latest snapshot".into()
        ))]
    );
    assert!(queue.pending.lock().await.is_none());
}

#[test]
fn negotiated_acknowledgements_hold_publication_until_the_batch_is_processed() {
    let mut publication = ClientPublicationState::new();
    publication.set_acknowledgements(true);
    publication
        .unacknowledged_sequences
        .extend(1..=MAX_UNACKNOWLEDGED_PUBLICATIONS as u64);

    assert!(!publication.can_publish());
    publication.acknowledge(1);
    assert!(publication.can_publish());
    assert_eq!(
        publication.unacknowledged_sequences,
        VecDeque::from_iter(2..=MAX_UNACKNOWLEDGED_PUBLICATIONS as u64)
    );

    publication.set_acknowledgements(false);
    assert!(publication.can_publish());
    assert!(publication.unacknowledged_sequences.is_empty());
}

#[tokio::test(start_paused = true)]
async fn ten_hz_notification_retains_the_client_send_cap() {
    let mut throttle = ClientRateThrottle::new();
    throttle.set_rate(10);
    let first = throttle.observe(source(1), Instant::now()).unwrap();
    assert_eq!(first.sequence, 1);
    throttle.mark_sent(Instant::now());

    tokio::time::advance(Duration::from_millis(1)).await;
    assert!(throttle.observe(source(2), Instant::now()).is_none());
    tokio::time::advance(Duration::from_millis(99)).await;
    let second = throttle.take_due(Instant::now()).unwrap();
    assert_eq!(second.sequence, 2);
}

#[tokio::test(start_paused = true)]
async fn lower_rate_throttle_does_not_accumulate_projection_delay() {
    let mut throttle = ClientRateThrottle::new();
    throttle.set_rate(5);
    assert_eq!(
        throttle
            .observe(source(1), Instant::now())
            .unwrap()
            .sequence,
        1
    );
    throttle.mark_sent(Instant::now());

    tokio::time::advance(Duration::from_millis(210)).await;
    assert_eq!(
        throttle
            .observe(source(2), Instant::now())
            .unwrap()
            .sequence,
        2
    );
    throttle.mark_sent(Instant::now());

    tokio::time::advance(Duration::from_millis(189)).await;
    assert!(throttle.observe(source(3), Instant::now()).is_none());
    tokio::time::advance(Duration::from_millis(1)).await;
    assert_eq!(throttle.take_due(Instant::now()).unwrap().sequence, 3);
}

#[tokio::test(start_paused = true)]
async fn lower_rate_throttle_keeps_the_newest_notified_source_until_due() {
    let mut throttle = ClientRateThrottle::new();
    throttle.set_rate(2);
    assert_eq!(
        throttle
            .observe(source(1), Instant::now())
            .unwrap()
            .sequence,
        1
    );
    throttle.mark_sent(Instant::now());

    tokio::time::advance(Duration::from_millis(100)).await;
    assert!(throttle.observe(source(2), Instant::now()).is_none());
    tokio::time::advance(Duration::from_millis(100)).await;
    assert!(throttle.observe(source(3), Instant::now()).is_none());
    tokio::time::advance(Duration::from_millis(299)).await;
    assert!(throttle.take_due(Instant::now()).is_none());
    tokio::time::advance(Duration::from_millis(1)).await;
    assert_eq!(throttle.take_due(Instant::now()).unwrap().sequence, 3);
}

#[tokio::test(start_paused = true)]
async fn non_divisor_rate_never_exceeds_the_requested_maximum() {
    let mut throttle = ClientRateThrottle::new();
    throttle.set_rate(3);
    assert_eq!(
        throttle
            .observe(source(1), Instant::now())
            .unwrap()
            .sequence,
        1
    );
    throttle.mark_sent(Instant::now());

    tokio::time::advance(Duration::from_millis(333)).await;
    assert!(throttle.observe(source(2), Instant::now()).is_none());
    tokio::time::advance(Duration::from_micros(334)).await;
    assert_eq!(throttle.take_due(Instant::now()).unwrap().sequence, 2);
}

#[test]
fn stage_stream_keeps_only_attributes_consumed_by_the_renderer() {
    for attribute in [
        "intensity",
        "pan",
        "tilt",
        "zoom",
        "focus",
        "beam.zoom",
        "beam.focus",
        "gobo",
        "color",
        "color.red",
        "color.green",
        "color.blue",
    ] {
        assert!(stage_visualization_attribute(attribute), "{attribute}");
    }
    for attribute in ["shutter", "strobe", "media.playback", "control.reset"] {
        assert!(!stage_visualization_attribute(attribute), "{attribute}");
    }
}

#[path = "readout_tests.rs"]
mod readout_tests;

#[test]
fn only_a_complete_values_claim_carries_attributes_the_stage_does_not_draw() {
    let snapshot = || {
        let fixture_id = uuid::Uuid::nil();
        let value = |attribute: &str| light_wire::v2::visualization::VisualizationValue {
            fixture_id,
            attribute: attribute.into(),
            value: light_wire::v2::preload_values::ProgrammingPreloadAttributeValue::Normalized(
                0.5,
            ),
        };
        VisualizationLaneSnapshot {
            scope: VisualizationScope { show_id: None },
            revision: 1,
            generated_at: String::new(),
            grand_master: 1.,
            blackout: false,
            preload: false,
            values: ["intensity", "color", "position", "zoom", "prism"]
                .map(value)
                .to_vec(),
            dynamic_stack: Vec::new(),
            profile_output_values: ["pan", "prism"].map(value).to_vec(),
        }
    };
    fn attributes(values: &[light_wire::v2::visualization::VisualizationValue]) -> Vec<&str> {
        values
            .iter()
            .map(|value| value.attribute.as_str())
            .collect()
    }

    // The Stage claim: the semantic Position owner and Beam attributes are not drawn.
    let mut stage = snapshot();
    trim_lane_snapshot(&mut stage, claim(false, false));
    assert_eq!(attributes(&stage.values), ["intensity", "color", "zoom"]);

    // A Preset pool compares every stored attribute against the effective values.
    let mut complete = snapshot();
    trim_lane_snapshot(&mut complete, claim(false, true));
    assert_eq!(
        attributes(&complete.values),
        ["intensity", "color", "position", "zoom", "prism"]
    );
    // Profile output stays the Stage's own projection either way.
    assert_eq!(attributes(&complete.profile_output_values), ["pan"]);
}

fn claim(
    include_dynamic_stack: bool,
    complete_values: bool,
) -> super::super::visualization_frame::VisualizationProjectionKey {
    super::super::visualization_frame::VisualizationProjectionKey::Normal {
        include_dynamic_stack,
        complete_values,
    }
}

/// What the lane content builder yields: every resolved attribute, and the Dynamic stack only on
/// the frames that re-evaluate it.
fn untrimmed_lane(dynamic_stack: bool) -> VisualizationLaneSnapshot {
    let fixture_id = uuid::Uuid::nil();
    let value = |attribute: &str| light_wire::v2::visualization::VisualizationValue {
        fixture_id,
        attribute: attribute.into(),
        value: light_wire::v2::preload_values::ProgrammingPreloadAttributeValue::Normalized(0.5),
    };
    let entry = serde_json::from_value(serde_json::json!({
        "fixture_id": fixture_id, "attribute": "intensity", "entry_type": "dynamic",
        "priority": 0, "changed_at_millis": 1, "source": "Dynamic", "dynamic_id": null,
        "pool_number": 1, "name": "Pulse", "runtime_instance_id": null, "controller_id": null,
        "lane_id": null, "size": 1.0, "activation_mix": 1.0, "paused": false, "hidden": false,
        "pending": false, "winning": true, "value": null, "resolved_value": null
    }))
    .unwrap();
    VisualizationLaneSnapshot {
        scope: VisualizationScope { show_id: None },
        revision: 1,
        generated_at: String::new(),
        grand_master: 1.,
        blackout: false,
        preload: false,
        values: ["intensity", "position", "prism"].map(value).to_vec(),
        dynamic_stack: if dynamic_stack {
            vec![entry]
        } else {
            Vec::new()
        },
        profile_output_values: ["pan", "prism"].map(value).to_vec(),
    }
}

#[test]
fn programming_stack_keeps_one_static_center_per_owner_and_separate_live_samples() {
    use light_wire::v2::preload_values::ProgrammingPreloadAttributeValue::Normalized;
    let mut snapshot = untrimmed_lane(true);
    let mut second = snapshot.dynamic_stack[0].clone();
    second.value = Some(Normalized(0.9));
    second.resolved_value = Some(Normalized(0.2));
    snapshot.dynamic_stack.push(second.clone());
    second.fixture_id = uuid::Uuid::new_v4();
    snapshot.dynamic_stack.push(second);
    static_centers::append_centers(&mut snapshot.dynamic_stack, |_, _| {
        Some(light_core::AttributeValue::Normalized(0.35))
    });
    trim_lane_snapshot(&mut snapshot, claim(true, false));
    assert_eq!(snapshot.dynamic_stack.len(), 5);
    assert!(
        snapshot.dynamic_stack[..3]
            .iter()
            .all(|entry| entry.value.is_none() && entry.resolved_value.is_none())
    );
    for center in &snapshot.dynamic_stack[3..] {
        assert_eq!(
            center.entry_type,
            VisualizationStackEntryType::OrdinaryStatic
        );
        assert_eq!(center.value, Some(Normalized(0.35)));
        assert_eq!(center.resolved_value, None);
    }
    assert_eq!(snapshot.values[0].value, Normalized(0.5));
}

#[test]
fn a_dynamic_stack_claim_receives_the_same_values_on_refresh_and_reuse_frames() {
    for (complete, expected) in [
        (false, &["intensity"][..]),
        (true, &["intensity", "position", "prism"][..]),
    ] {
        let hub = super::super::visualization_frame::VisualizationFrameHub::default();
        let key = claim(true, complete);
        let project = |sequence: u64| {
            hub.projection(key, &source(sequence), |refresh| {
                claimed_lane_snapshot(key, refresh, |refresh| Ok(untrimmed_lane(refresh)))
            })
            .unwrap()
        };
        let frames = [
            project(1), // refreshes the Dynamic stack
            project(2), // reuses it: built without a stack
            {
                std::thread::sleep(Duration::from_millis(260));
                project(3) // refreshes again
            },
        ];
        for (index, frame) in frames.iter().enumerate() {
            let attributes = frame
                .snapshot
                .values
                .iter()
                .map(|value| value.attribute.as_str())
                .collect::<Vec<_>>();
            assert_eq!(attributes, expected, "frame {index}, complete {complete}");
            assert_eq!(frame.snapshot.dynamic_stack.len(), 1, "frame {index}");
            let profile = frame.snapshot.profile_output_values.iter();
            assert_eq!(
                profile
                    .map(|value| value.attribute.as_str())
                    .collect::<Vec<_>>(),
                ["pan"]
            );
        }
        // No delta removes and re-adds values at the refresh cadence.
        for frame in &frames[1..] {
            assert!(frame.delta.values.is_empty(), "complete {complete}");
            assert!(frame.delta.removed_values.is_empty(), "complete {complete}");
            assert!(frame.delta.removed_profile_output_values.is_empty());
        }
    }
}

fn publication_snapshot(sequence: u64) -> VisualizationServerMessage {
    VisualizationServerMessage::Snapshot {
        lane: VisualizationLane::Normal,
        scope: VisualizationScope { show_id: None },
        sequence,
        source_frame: sequence,
        source_timestamp: "2026-10-17T12:00:00Z".into(),
        published_at: "2026-10-17T12:00:01Z".into(),
        snapshot: untrimmed_lane(true),
        lease: Some(sequence),
        pending: None,
    }
}

fn nested_publication_buffers(message: &VisualizationServerMessage) -> (usize, usize, usize) {
    let VisualizationServerMessage::Snapshot { snapshot, .. } = message else {
        panic!("expected snapshot");
    };
    (
        snapshot.values.as_ptr() as usize,
        snapshot.values[0].attribute.as_ptr() as usize,
        snapshot.dynamic_stack.as_ptr() as usize,
    )
}

#[tokio::test]
async fn owned_publication_handoff_moves_nested_buffers_for_both_queue_outcomes() {
    for replace_pending in [false, true] {
        let queue = LatestBatch::default();
        if replace_pending {
            queue.replace(Vec::new(), Vec::new()).await.unwrap();
        }
        let response = publication_snapshot(11);
        let replacement = publication_snapshot(12);
        let expected = nested_publication_buffers(if replace_pending {
            &replacement
        } else {
            &response
        });
        assert_eq!(
            queue
                .replace(
                    owned_publication_messages(vec![response]),
                    owned_publication_messages(vec![replacement])
                )
                .await,
            Some(replace_pending)
        );
        let batch = queue.next().await.unwrap();
        let VisualizationOutgoingMessage::Server(message) = &batch[0] else {
            panic!("expected server message");
        };
        assert_eq!(
            nested_publication_buffers(message),
            expected,
            "nested publication allocations must transfer to the queue"
        );
    }
}

#[tokio::test]
async fn owned_publication_handoff_matches_clone_oracle_on_the_wire() {
    for replace_pending in [false, true] {
        for batched in [false, true] {
            let queue = LatestBatch::default();
            if replace_pending {
                queue.replace(Vec::new(), Vec::new()).await.unwrap();
            }
            let responses = vec![
                publication_snapshot(21),
                VisualizationServerMessage::Error {
                    code: "response".into(),
                    message: "second message".into(),
                },
            ];
            let replacements = vec![
                publication_snapshot(22),
                VisualizationServerMessage::Error {
                    code: "replacement".into(),
                    message: "complete fallback".into(),
                },
            ];
            let oracle = if replace_pending {
                &replacements
            } else {
                &responses
            }
            .iter()
            .cloned()
            .map(VisualizationOutgoingMessage::Server)
            .collect();
            let expected = serialize_outgoing_messages(oracle, batched).unwrap();
            queue
                .replace(
                    owned_publication_messages(responses),
                    owned_publication_messages(replacements),
                )
                .await
                .unwrap();
            assert_eq!(
                serialize_outgoing_messages(queue.next().await.unwrap(), batched).unwrap(),
                expected
            );
        }
    }
}
