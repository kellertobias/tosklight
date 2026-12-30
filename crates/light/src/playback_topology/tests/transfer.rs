use super::*;

fn endpoint(page: u8, slot: u16, object: Option<&str>) -> PlaybackTopologyAddress {
    PlaybackTopologyAddress {
        address: address(page, slot),
        expected_page_revision: if object.is_some() { 1 } else { 0 },
        expected_page_object_id: object.map(str::to_owned),
    }
}

fn seed_source(rig: &TestRig) -> Value {
    let id = CueListId::new();
    rig.seed("cue_list", &id.0.to_string(), &json!(cue_list(id, "House")));
    let mut assignment = json!(cue_list_playback(1, id));
    assignment["follow_defaults"] = json!({"behavior": true, "layout": false});
    assignment["target"]["future_target"] = json!([1, 2]);
    assignment["future"] = json!({"version": 3});
    rig.seed(
        "playback_page",
        "main",
        &json!({
            "number": 1, "name": "Main", "future_page": 17,
            "assignments": {"1": assignment, "2": playback(0, "Other")}
        }),
    );
    assignment
}

#[test]
fn move_and_copy_on_one_page_keep_the_raw_assignment_and_write_once() {
    for copy in [false, true] {
        let rig = TestRig::new();
        let original = seed_source(&rig);
        let action = PlaybackTopologyAction::TransferPlayback {
            source: endpoint(1, 1, Some("main")),
            destination: endpoint(1, 1000, Some("main")),
            copy,
        };
        let revision = rig.show_revision();
        let result = rig.handle("transfer", revision, action.clone()).unwrap();
        assert_eq!(rig.steps(), mutation_steps());
        assert_eq!(result.outcome.objects().len(), 1);
        let page = result.outcome.objects()[0].raw_body().unwrap();
        assert_eq!(page["assignments"]["1000"], original);
        assert_eq!(page["assignments"].get("1"), copy.then_some(&original));
        assert_eq!(page["assignments"]["2"]["name"], "Other");
        assert_eq!(page["future_page"], 17);
        assert_eq!(rig.document().objects_of_kind("cue_list").count(), 1);
        assert!(rig.handle("transfer", revision, action).unwrap().replayed);
        assert_one_event(&rig, 1);
    }
}

#[test]
fn copy_then_delete_leaves_the_copy_and_the_source_cuelist_intact() {
    let rig = TestRig::new();
    let id = CueListId::new();
    let mut list = cue_list(id, "House");
    list.pool_number = Some(42);
    list.legacy_pool_aliases = vec![43];
    let list_id = id.0.to_string();
    rig.seed("cue_list", &list_id, &json!(list));
    let source = json!(cue_list_playback(1, id));
    rig.seed(
        "playback_page",
        "main",
        &json!({"number": 1, "name": "Main", "assignments": {"1": source}}),
    );
    rig.handle(
        "copy",
        rig.show_revision(),
        PlaybackTopologyAction::TransferPlayback {
            source: endpoint(1, 1, Some("main")),
            destination: endpoint(1, 2, Some("main")),
            copy: true,
        },
    )
    .unwrap();
    rig.handle(
        "delete",
        rig.show_revision(),
        PlaybackTopologyAction::ClearPlayback {
            address: address(1, 1),
            expected_page_revision: 2,
            expected_page_object_id: Some("main".into()),
        },
    )
    .unwrap();
    let doc = rig.document();
    let page = doc.object("playback_page", "main").unwrap();
    assert_eq!(page.body()["assignments"], json!({"2": source}));
    let stored = doc.object("cue_list", &list_id).unwrap();
    assert_eq!(stored.revision(), 1);
    assert_eq!(stored.body(), &json!(list));
}

#[test]
fn cross_page_move_and_copy_commit_once_and_preserve_legacy_overrides() {
    for copy in [false, true] {
        let rig = TestRig::new();
        seed_source(&rig);
        let change = rig
            .handle(
                "transfer",
                rig.show_revision(),
                PlaybackTopologyAction::TransferPlayback {
                    source: endpoint(1, 2, Some("main")),
                    destination: endpoint(99, 2, None),
                    copy,
                },
            )
            .unwrap();
        assert_eq!(
            change.outcome.resolution(),
            PlaybackTopologyResolution::Playback {
                address: address(99, 2)
            }
        );
        assert_eq!(rig.steps(), mutation_steps());
        let doc = rig.document();
        let source = doc.object("playback_page", "main").unwrap();
        let destination = doc.object("playback_page", "99").unwrap();
        assert_eq!(source.revision(), if copy { 1 } else { 2 });
        assert_eq!(source.body()["assignments"].get("2").is_some(), copy);
        assert_eq!(
            destination.body()["assignments"]["2"],
            json!(playback(0, "Other"))
        );
        assert!(
            destination.body()["assignments"]["2"]
                .get("follow_defaults")
                .is_none()
        );
        assert_one_event(&rig, if copy { 1 } else { 2 });
    }
}

#[test]
fn move_between_existing_pages_preserves_storage_ids_and_neighbors() {
    let rig = TestRig::new();
    let original = seed_source(&rig);
    rig.seed(
        "playback_page",
        "encore",
        &json!({
            "number": 2, "name": "Encore", "future_page": 42,
            "assignments": {"1": playback(0, "Keep")}
        }),
    );
    rig.handle(
        "transfer",
        rig.show_revision(),
        PlaybackTopologyAction::TransferPlayback {
            source: endpoint(1, 1, Some("main")),
            destination: endpoint(2, 2, Some("encore")),
            copy: false,
        },
    )
    .unwrap();
    let doc = rig.document();
    assert_eq!(doc.objects_of_kind("playback_page").count(), 2);
    let from = doc.object("playback_page", "main").unwrap().body();
    let to = doc.object("playback_page", "encore").unwrap().body();
    assert!(from["assignments"].get("1").is_none());
    assert_eq!(from["assignments"]["2"]["name"], "Other");
    assert_eq!(to["assignments"]["2"], original);
    assert_eq!(to["assignments"]["1"]["name"], "Keep");
    assert_eq!(to["future_page"], 42);
    assert_one_event(&rig, 2);
}

#[test]
fn conflicting_or_missing_endpoints_leave_both_pages_unchanged() {
    let rig = TestRig::new();
    let original = seed_source(&rig);
    rig.seed(
        "playback_page",
        "other",
        &json!({
            "number": 2, "name": "Other", "assignments": {"1": playback(0, "Keep")}
        }),
    );
    let revision = rig.show_revision();
    let src = endpoint(1, 1, Some("main"));
    let dst = endpoint(2, 2, Some("other"));
    let mut stale = src.clone();
    stale.expected_page_revision += 1;
    let mut old = dst.clone();
    old.expected_page_revision += 1;
    let conflict = ActionErrorKind::Conflict;
    let cases = [
        (src.clone(), src.clone(), conflict),
        (src.clone(), endpoint(1, 2, Some("main")), conflict),
        (src.clone(), endpoint(1, 3, Some("wrong-id")), conflict),
        (src.clone(), endpoint(2, 1, Some("other")), conflict),
        (src.clone(), endpoint(2, 2, Some("wrong-id")), conflict),
        (endpoint(1, 1, Some("wrong-id")), dst.clone(), conflict),
        (src.clone(), old, conflict),
        (stale.clone(), dst.clone(), conflict),
        (src, stale, conflict),
        (
            endpoint(1, 5, Some("main")),
            dst.clone(),
            ActionErrorKind::NotFound,
        ),
        (endpoint(3, 5, None), dst, ActionErrorKind::NotFound),
    ];
    for (i, (source, destination, kind)) in cases.into_iter().enumerate() {
        let error = rig
            .handle(
                &format!("transfer-{i}"),
                revision,
                PlaybackTopologyAction::TransferPlayback {
                    source,
                    destination,
                    copy: i % 2 == 0,
                },
            )
            .unwrap_err();
        assert_eq!(error.kind, kind);
    }
    assert_eq!(rig.show_revision(), revision);
    assert!(!rig.steps().contains(&"prepare"));
    let doc = rig.document();
    assert_eq!(
        doc.object("playback_page", "main").unwrap().body()["assignments"]["1"],
        original
    );
    assert_eq!(assigned(&rig, 2, 1).name, "Keep");
    assert_one_event(&rig, 0);
}
