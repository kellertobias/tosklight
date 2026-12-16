use super::*;

async fn defaults_post(
    scenario: &CommandHttpScenario,
    show: &str,
    path: &str,
    body: serde_json::Value,
) -> (StatusCode, serde_json::Value) {
    let response = scenario
        .app
        .clone()
        .oneshot(
            Request::post(path)
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {}", scenario.token))
                .header("x-tosk-show", show)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    (status, json(response).await)
}
async fn defaults_preview(
    scenario: &CommandHttpScenario,
    show: &str,
    family: &str,
) -> serde_json::Value {
    let (status, body) = defaults_post(
        scenario,
        show,
        "/api/v2/fixture-defaults/preview",
        serde_json::json!({"family":family}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}
async fn defaults_update(
    scenario: &CommandHttpScenario,
    show: &str,
    capture: &serde_json::Value,
    operation: &str,
    id: &str,
) -> (StatusCode, serde_json::Value) {
    defaults_post(scenario,show,"/api/v2/fixture-defaults/update",serde_json::json!({"request_id":id,"capture_id":capture["capture_id"],"operation":operation})).await
}
async fn defaults_scenario() -> (
    CommandHttpScenario,
    String,
    light_core::FixtureId,
    light_core::FixtureId,
) {
    let scenario = CommandHttpScenario::new().await;
    let show = scenario.create_and_open_show("Head defaults").await;
    let first = light_core::FixtureId::new();
    let second = light_core::FixtureId::new();
    let fixtures = vec![operational_fixture(first), {
        let mut f = operational_fixture(second);
        f.address = Some(2);
        f
    }];
    let entry = scenario.state.active_show.current().unwrap();
    let store = ShowStore::open(&entry.path).unwrap();
    for fixture in &fixtures {
        store
            .put_object(
                "patched_fixture",
                &fixture.fixture_id.0.to_string(),
                &serde_json::to_value(fixture).unwrap(),
                0,
            )
            .unwrap();
    }
    scenario
        .state
        .output
        .replace_snapshot(EngineSnapshot {
            fixtures: fixtures.into(),
            ..EngineSnapshot::default()
        })
        .unwrap();
    scenario
        .state
        .programming
        .select(scenario.session.id, [first]);
    (scenario, show, first, second)
}
fn programmer_content(scenario: &CommandHttpScenario) -> serde_json::Value {
    serde_json::to_value(scenario.state.programming.get(scenario.session.id).unwrap()).unwrap()
}
#[tokio::test]
async fn fixture_defaults_freeze_authored_values_and_selection_preserve_programmer_and_replay() {
    let (scenario, show, first, second) = defaults_scenario().await;
    scenario.state.programming.set(
        scenario.session.id,
        first,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.35),
    );
    scenario.state.programming.set(
        scenario.session.id,
        second,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.85),
    );
    let capture = defaults_preview(&scenario, &show, "Intensity").await;
    assert_eq!(capture["head_count"], 1);
    assert_eq!(capture["value_count"], 1);
    // Edits made while the confirmation is visible must not retarget or resample the capture.
    scenario
        .state
        .programming
        .select(scenario.session.id, [second]);
    scenario.state.programming.set(
        scenario.session.id,
        first,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.75),
    );
    let before = programmer_content(&scenario);
    let (status, result) =
        defaults_update(&scenario, &show, &capture, "overwrite", "defaults-store").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(
        result["object"]["body"]["values"][first.0.to_string()]["intensity"]["value"]
            .as_f64()
            .unwrap() as f32,
        0.35_f32
    );
    assert!(
        result["object"]["body"]["values"]
            .get(second.0.to_string())
            .is_none()
    );
    assert_eq!(programmer_content(&scenario), before);
    assert_eq!(
        scenario
            .state
            .programming
            .selection(scenario.session.id)
            .unwrap()
            .selected,
        vec![second]
    );
    let (status, replay) =
        defaults_update(&scenario, &show, &capture, "overwrite", "defaults-store").await;
    assert_eq!(status, StatusCode::OK, "{replay}");
    assert_eq!(replay["replayed"], true);
    assert_eq!(programmer_content(&scenario), before);
    let (status, _) = defaults_update(&scenario, &show, &capture, "reset", "defaults-store").await;
    assert_eq!(status, StatusCode::CONFLICT);
}
#[tokio::test]
async fn fixture_defaults_empty_programmer_reset_and_undo_preserve_selection() {
    let (scenario, show, first, _) = defaults_scenario().await;
    scenario.state.programming.set(
        scenario.session.id,
        first,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.42),
    );
    let capture = defaults_preview(&scenario, &show, "Intensity").await;
    let (status, result) =
        defaults_update(&scenario, &show, &capture, "overwrite", "defaults-record").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    scenario
        .state
        .programming
        .clear_normal_values(scenario.session.id);
    scenario
        .state
        .programming
        .select(scenario.session.id, [first]);
    let before = programmer_content(&scenario);
    let reset = defaults_preview(&scenario, &show, "Intensity").await;
    assert_eq!(
        scenario
            .state
            .output
            .render(Default::default())
            .unwrap()
            .universes[&1][0],
        107,
        "stored fallback must reach live output before any reopen"
    );
    assert_eq!(reset["value_count"], 0);
    assert_eq!(reset["default_count"], 1);
    let (status, result) =
        defaults_update(&scenario, &show, &reset, "reset", "defaults-reset").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["object"]["body"]["values"], serde_json::json!({}));
    assert_eq!(
        scenario
            .state
            .output
            .render(Default::default())
            .unwrap()
            .universes[&1][0],
        0
    );

    assert_eq!(programmer_content(&scenario), before);
    let undo = scenario
        .press_key(&scenario.token, "UND", "undo-default-reset")
        .await;
    assert_eq!(undo.status(), StatusCode::OK);
    assert_eq!(
        scenario
            .state
            .output
            .snapshot()
            .fixture_defaults
            .value(first, &light_core::AttributeKey::intensity()),
        Some(&light_core::AttributeValue::Normalized(0.42))
    );
    assert_eq!(programmer_content(&scenario), before);
}
#[tokio::test]
async fn fixture_defaults_reject_stale_capture_and_deleted_heads() {
    let (scenario, show, first, _) = defaults_scenario().await;
    scenario.state.programming.set(
        scenario.session.id,
        first,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.6),
    );
    let stale = defaults_preview(&scenario, &show, "Intensity").await;
    let newer = defaults_preview(&scenario, &show, "Intensity").await;
    let (status, result) = defaults_update(
        &scenario,
        &show,
        &newer,
        "overwrite",
        "first-defaults-write",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    let (status, _) = defaults_update(
        &scenario,
        &show,
        &stale,
        "overwrite",
        "stale-defaults-write",
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let capture = defaults_preview(&scenario, &show, "Intensity").await;
    scenario
        .state
        .output
        .replace_snapshot(EngineSnapshot::default())
        .unwrap();
    let (status, _) =
        defaults_update(&scenario, &show, &capture, "reset", "deleted-head-defaults").await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn fixture_defaults_resolve_live_group_spread_and_current_preset_before_freezing() {
    let (scenario, show, first, second) = defaults_scenario().await;
    let group = light_programmer::GroupDefinition {
        id: "front".into(),
        name: "Front".into(),
        fixtures: vec![first, second],
        ..Default::default()
    };
    let entry = scenario.state.active_show.current().unwrap();
    let store = ShowStore::open(&entry.path).unwrap();
    store
        .put_object("group", "front", &serde_json::to_value(&group).unwrap(), 0)
        .unwrap();
    let mut snapshot = scenario.state.output.snapshot().as_ref().clone();
    snapshot.groups = vec![group].into();
    scenario.state.output.replace_snapshot(snapshot).unwrap();
    scenario
        .state
        .programming
        .select(scenario.session.id, [first, second]);
    assert!(scenario.state.programming.set_group(
        scenario.session.id,
        "front".into(),
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Spread(vec![0.1, 0.9])
    ));
    let id = Uuid::new_v4();
    let preset = light_programmer::Preset {
        instance_id: Some(id),
        name: "Revised static look".into(),
        family: light_programmer::PresetFamily::Intensity,
        number: 1,
        group_values: HashMap::from([(
            "front".into(),
            HashMap::from([(
                light_core::AttributeKey::intensity(),
                light_core::AttributeValue::Spread(vec![0.2, 0.6]),
            )]),
        )]),
        ..Default::default()
    };
    store
        .put_object("preset", "1.1", &serde_json::to_value(preset).unwrap(), 0)
        .unwrap();
    drop(store);
    scenario.state.programming.attach_preset_provenance(
        scenario.session.id,
        &[(
            light_core::PresetValueOwner::Group {
                group_id: "front".into(),
            },
            light_core::AttributeKey::intensity(),
            light_core::PresetValueReference {
                preset_instance_id: id,
                source_owner: light_core::PresetValueOwner::Group {
                    group_id: "front".into(),
                },
                source_attribute: light_core::AttributeKey::intensity(),
                sample_rank: None,
                member_fixture: None,
            },
        )],
        false,
        false,
    );
    let before = programmer_content(&scenario);
    let capture = defaults_preview(&scenario, &show, "Intensity").await;
    assert_eq!(capture["value_count"], 2);
    let (status, result) = defaults_update(
        &scenario,
        &show,
        &capture,
        "overwrite",
        "group-preset-defaults",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    let values = &result["object"]["body"]["values"];
    assert_eq!(
        values[first.0.to_string()]["intensity"]["value"]
            .as_f64()
            .unwrap() as f32,
        0.2_f32
    );
    assert_eq!(
        values[second.0.to_string()]["intensity"]["value"]
            .as_f64()
            .unwrap() as f32,
        0.6_f32
    );
    assert_eq!(programmer_content(&scenario), before);
}

#[tokio::test]
async fn fixture_defaults_keep_selected_logical_head_identity_and_shared_root_separate() {
    let (scenario, show, root, other) = defaults_scenario().await;
    let head = light_core::FixtureId::new();
    let mut snapshot = scenario.state.output.snapshot().as_ref().clone();
    let mut fixtures = snapshot.fixtures.as_ref().clone();
    let fixture = &mut fixtures[0];
    let mut profile = fixture
        .definition
        .profile_snapshot
        .as_ref()
        .unwrap()
        .as_ref()
        .clone();
    let mode_id = fixture.definition.mode_id.unwrap();
    let mode = profile
        .modes
        .iter_mut()
        .find(|mode| mode.id == mode_id)
        .unwrap();
    mode.heads[0].master_shared = false;
    let profile_head_id = mode.heads[0].id;
    fixture.definition = profile.resolved_definition(mode_id).unwrap();
    fixture.logical_heads = vec![light_fixture::PatchedHead {
        profile_head_id: Some(profile_head_id),
        head_index: 0,
        fixture_id: head,
    }];
    snapshot.fixtures = fixtures.into();
    scenario.state.output.replace_snapshot(snapshot).unwrap();
    scenario
        .state
        .programming
        .select(scenario.session.id, [head]);
    scenario.state.programming.set(
        scenario.session.id,
        root,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.9),
    );
    scenario.state.programming.set(
        scenario.session.id,
        head,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.3),
    );
    scenario.state.programming.set(
        scenario.session.id,
        other,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.6),
    );
    let capture = defaults_preview(&scenario, &show, "Intensity").await;
    assert_eq!(capture["head_count"], 1);
    assert_eq!(capture["value_count"], 1);
    let (status, result) = defaults_update(
        &scenario,
        &show,
        &capture,
        "overwrite",
        "logical-head-defaults",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    let values = result["object"]["body"]["values"].as_object().unwrap();
    assert_eq!(values.len(), 1);
    assert!(values.contains_key(&head.0.to_string()));
    assert!(!values.contains_key(&root.0.to_string()));
}

#[tokio::test]
async fn fixture_defaults_group_color_freezes_owned_children_and_reset_expands_selected_root() {
    use crate::runtime::output_scheduler::fixture_defaults_test_profiles as profiles;
    let (scenario, show, root, other) = defaults_scenario().await;
    let child = light_core::FixtureId::new();
    let other_child = light_core::FixtureId::new();
    let mut profile = profiles::rgb();
    profile.modes[0].heads[0].master_shared = false;
    let profile_head = profile.modes[0].heads[0].id;
    let mut fixtures = Vec::new();
    for (target, head, address) in [(root, child, 1), (other, other_child, 21)] {
        let mut fixture = profiles::patched(&profile, target, address);
        fixture.fixture_number = Some(if target == root { 1 } else { 2 });
        fixture.logical_heads = vec![light_fixture::PatchedHead {
            fixture_id: head,
            head_index: 0,
            profile_head_id: Some(profile_head),
        }];
        fixtures.push(fixture);
    }
    let group = light_programmer::GroupDefinition {
        id: "optical".into(),
        name: "Optical heads".into(),
        fixtures: vec![root, other],
        ..Default::default()
    };
    let mut snapshot = scenario.state.output.snapshot().as_ref().clone();
    snapshot.fixtures = fixtures.clone().into();
    snapshot.groups = vec![group.clone()].into();
    scenario.state.output.replace_snapshot(snapshot).unwrap();
    let entry = scenario.state.active_show.current().unwrap();
    let store = ShowStore::open(&entry.path).unwrap();
    for fixture in fixtures {
        let existing = store
            .object_with_portable_revision("patched_fixture", &fixture.fixture_id.0.to_string())
            .unwrap()
            .1
            .unwrap();
        store
            .put_object(
                "patched_fixture",
                &fixture.fixture_id.0.to_string(),
                &serde_json::to_value(fixture).unwrap(),
                existing.revision,
            )
            .unwrap();
    }
    store
        .put_object("group", "optical", &serde_json::to_value(group).unwrap(), 0)
        .unwrap();
    drop(store);
    scenario
        .state
        .programming
        .select(scenario.session.id, [root]);
    let color = light_core::AttributeValue::ColorProgram(Arc::new(
        light_core::programming::ColorProgram::Semantic {
            intent: Default::default(),
        },
    ));
    assert!(scenario.state.programming.set_group(
        scenario.session.id,
        "optical".into(),
        light_core::AttributeKey::color(),
        color
    ));
    let before = programmer_content(&scenario);
    let capture = defaults_preview(&scenario, &show, "Color").await;
    assert_eq!(capture["head_count"], 1);
    assert_eq!(capture["value_count"], 1);
    let (status, result) = defaults_update(
        &scenario,
        &show,
        &capture,
        "overwrite",
        "group-color-child-default",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    let values = result["object"]["body"]["values"].as_object().unwrap();
    assert_eq!(values.len(), 1);
    assert!(values.contains_key(&child.0.to_string()));
    assert!(!values.contains_key(&root.0.to_string()));
    assert!(!values.contains_key(&other_child.0.to_string()));
    assert_eq!(programmer_content(&scenario), before);
    scenario
        .state
        .programming
        .clear_normal_values(scenario.session.id);
    let reset = defaults_preview(&scenario, &show, "Color").await;
    assert_eq!(reset["default_count"], 1);
    assert_eq!(reset["value_count"], 0);
    let (status, result) =
        defaults_update(&scenario, &show, &reset, "reset", "reset-child-from-root").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["object"]["body"]["values"], serde_json::json!({}));
}

#[tokio::test]
async fn fixture_defaults_allow_layout_autosave_between_preview_and_confirmation() {
    let (scenario, show, first, _) = defaults_scenario().await;
    scenario.state.programming.set(
        scenario.session.id,
        first,
        light_core::AttributeKey::intensity(),
        light_core::AttributeValue::Normalized(0.5),
    );
    let mut revision = 0;
    for (operation, request) in [
        ("overwrite", "store-after-autosave"),
        ("reset", "reset-after-autosave"),
    ] {
        let capture = defaults_preview(&scenario, &show, "Intensity").await;
        let before = programmer_content(&scenario);
        let (status,layout)=defaults_post(&scenario,&show,"/api/v2/user-layouts/desk/update",serde_json::json!({
            "request_id":format!("autosave-{operation}"),
            "action":{"type":"update","expected_revision":revision,"patch":{"desks":[{"id":"main"}],"active_desk_id":"main"}}
        })).await;
        assert_eq!(status, StatusCode::OK, "{layout}");
        revision += 1;
        let (status, result) =
            defaults_update(&scenario, &show, &capture, operation, request).await;
        assert_eq!(status, StatusCode::OK, "{result}");
        assert_eq!(programmer_content(&scenario), before);
    }
    assert!(
        scenario
            .state
            .output
            .snapshot()
            .fixture_defaults
            .values
            .is_empty()
    );
}
