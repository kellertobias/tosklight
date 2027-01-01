use super::*;
use light_application::{
    ActionEnvelope, ActionSource, PatchFixtureCandidate, PatchFixturesCommand,
};
use light_fixture::{FixtureSplit, MultiPatchInstance, PortablePatchedFixtureRecord, SplitPatch};

fn split(number: u16, address: Option<u16>) -> SplitPatch {
    SplitPatch {
        split: number,
        universe: address.map(|_| 1),
        address,
    }
}

// Seed through the ordinary desk service so the on-disk patch, document cache,
// engine snapshot and phone projection all describe the same physical fixtures.
async fn patched_desk() -> Desk {
    let desk = Desk::new();
    let state = desk.state.clone();
    let context = programming_context(&desk.session, ActionSource::Http, Some("seed-phone-patch"))
        .with_expected_revision(0);
    tokio::task::spawn_blocking(move || {
        let mut profile = physical::moving_head();
        let mode = &mut profile.modes[0];
        mode.splits = vec![
            FixtureSplit {
                number: 1,
                footprint: 2,
            },
            FixtureSplit {
                number: 3,
                footprint: 2,
            },
        ];
        mode.channels[1].split = 3;
        mode.channels[1].secondary_slots = vec![2];
        let profile = state.installation.save_fixture_profile(profile, 0).unwrap();
        let mut fixture = physical::patched(&profile, light_core::FixtureId::new(), 10);
        fixture.split_patches = vec![split(1, Some(10)), split(3, None)];
        fixture.multipatch.push(MultiPatchInstance {
            id: Uuid::new_v4(),
            name: "Rear copy".into(),
            universe: Some(1),
            address: Some(30),
            split_patches: vec![split(3, Some(40)), split(1, Some(30))],
            ..Default::default()
        });
        let record = PortablePatchedFixtureRecord::from_runtime_fixture(&fixture).unwrap();
        let command = PatchFixturesCommand {
            show_id: current_show(&state).unwrap().id,
            fixtures: vec![PatchFixtureCandidate {
                profile: record.profile_reference().unwrap().unwrap(),
                patch: record.patch().unwrap(),
            }],
            remove_fixture_ids: vec![],
            placements: vec![],
            vector_spreads: vec![],
            fixture_updates: vec![],
        };
        let ports = ServerShowPatchPorts::new(state.clone());
        state
            .active_show
            .patch_fixtures(ActionEnvelope { context, command }, &ports)
            .unwrap();
    })
    .await
    .unwrap();
    desk
}

fn edit(snapshot: &Value, index: usize, universe: Option<u16>, address: Option<u16>) -> Value {
    json!({
        "type":"patch_address",
        "row":snapshot["patch"][index],
        "expected_patch_revision":snapshot["patch_revision"],
        "universe":universe, "address":address
    })
}

#[tokio::test]
async fn phone_patch_address_moves_only_one_copy_split_and_reverts_it() {
    let desk = patched_desk().await;
    let original = desk.live().await;
    assert_eq!(original["patch"][3]["address"], 40);
    let change = edit(&original, 3, Some(2), Some(511));
    desk.apply(change.clone()).await;
    let moved = desk.live().await;
    assert_eq!(
        moved["patch_revision"],
        original["patch_revision"].as_u64().unwrap() + 1
    );
    assert_eq!(moved["patch"][3]["universe"], 2);
    assert_eq!(moved["patch"][3]["address"], 511);
    for i in 0..3 {
        assert_eq!(moved["patch"][i], original["patch"][i]);
    }
    assert!(desk.dispatch(change).await.is_err());
    let revert = edit(&moved, 3, Some(1), Some(40));
    desk.apply(revert).await;
    assert_eq!(desk.live().await["patch"], original["patch"]);
    // The old row now matches again, but its stale revision must not be accepted.
    assert!(
        desk.dispatch(edit(&original, 3, Some(1), Some(60)))
            .await
            .is_err()
    );
    let current = desk.live().await;
    desk.apply(edit(&current, 1, Some(65535), Some(10))).await;
    let assigned = desk.live().await;
    assert_eq!(assigned["patch"][1]["address"], 10);
    desk.apply(edit(&assigned, 1, None, None)).await;
    assert_eq!(desk.live().await["patch"], original["patch"]);
}

#[tokio::test]
async fn phone_patch_address_rejects_bad_rows_overlaps_stale_reverts_and_locked_desk() {
    let desk = patched_desk().await;
    let initial = desk.live().await;
    let mut stale = edit(&initial, 0, Some(1), Some(14));
    stale["row"]["address"] = json!(11);
    assert!(desk.dispatch(stale).await.is_err());
    for (universe, address) in [(0, 1), (1, 0), (1, 512), (1, 29), (1, 41)] {
        assert!(
            desk.dispatch(edit(&initial, 0, Some(universe), Some(address)))
                .await
                .is_err()
        );
    }
    assert!(
        desk.dispatch(edit(&initial, 0, Some(1), None))
            .await
            .is_err()
    );
    let mut incomplete = edit(&initial, 0, None, None);
    incomplete.as_object_mut().unwrap().remove("address");
    assert!(serde_json::from_value::<AddressUpdateRequest>(incomplete).is_err());
    assert_eq!(
        desk.live().await["patch_revision"],
        initial["patch_revision"]
    );
    desk.apply(edit(&initial, 0, Some(1), Some(12))).await;
    let changed = desk.live().await;
    let revert = edit(&changed, 0, Some(1), Some(10));
    desk.apply(edit(&changed, 3, Some(1), Some(10))).await;
    assert!(desk.dispatch(revert).await.is_err());
    let latest = desk.live().await;
    assert!(
        desk.dispatch(edit(&latest, 0, Some(1), Some(10)))
            .await
            .is_err()
    );
    let mut lock = read_desk_lock(&desk.state);
    lock.locked = true;
    write_desk_lock(&desk.state, &lock).unwrap();
    assert!(
        desk.dispatch(edit(&latest, 0, Some(1), Some(20)))
            .await
            .is_err()
    );
    assert_eq!(desk.live().await["patch"], latest["patch"]);
}
