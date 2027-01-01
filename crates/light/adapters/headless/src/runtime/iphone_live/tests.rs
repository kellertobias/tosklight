use super::*;
use crate::runtime::output_scheduler::position_test_support as physical;
use serde_json::{Value, json};

#[path = "address_tests.rs"]
mod address_tests;
#[path = "held_tests.rs"]
mod held_tests;

struct Desk {
    surface: held::Surface,
    state: AppState,
    session: Session,
    show: Uuid,
    data: PathBuf,
}

impl Desk {
    fn new() -> Self {
        Self::with_fixtures(&[7, 3])
    }

    fn with_fixtures(ids: &[u32]) -> Self {
        let (state, data) = crate::runtime::tests::test_state();
        let session = Session {
            capability: light_core::SurfaceCapability::Programming,
            id: SessionId::new(),
            token: "desk".into(),
            connected: true,
            desk: state.installation.desk().unwrap(),
        };
        state.sessions.insert_session(session.clone());
        state.programming.start(session.id);
        attach_session_command_context(&state, &session);
        let path = data.join("shows/phone.show");
        let id = initialise_show(&path, "Phone").unwrap();
        state.active_show.replace_current(Some(ShowEntry {
            is_base_show: false,
            id,
            name: "Phone".into(),
            path: path.display().to_string(),
            revision: 0,
            updated_at: String::new(),
            created_at: None,
            last_loaded_at: None,
            revision_copy: None,
        }));
        let fixtures = ids
            .iter()
            .copied()
            .map(|number| {
                let mut fixture = physical::patched(
                    &physical::moving_head(),
                    light_core::FixtureId::new(),
                    number as u16 * 10,
                );
                fixture.fixture_number = Some(number);
                fixture
            })
            .collect::<Vec<_>>();
        let groups = [0, 1]
            .into_iter()
            .map(|index| light_programmer::GroupDefinition {
                id: (index + 1).to_string(),
                name: format!("Group {}", index + 1),
                fixtures: vec![fixtures[index].fixture_id],
                ..Default::default()
            })
            .collect::<Vec<_>>();
        state
            .output
            .replace_snapshot(EngineSnapshot {
                fixtures: fixtures.into(),
                groups: groups.into(),
                revision: 1,
                ..Default::default()
            })
            .unwrap();
        Self {
            surface: held::Surface::new(&state, &session),
            state,
            session,
            show: id.0,
            data,
        }
    }

    async fn dispatch(&self, mut action: Value) -> Result<(), String> {
        action["show_id"] = json!(self.show);
        action["request_id"] = json!(Uuid::new_v4().to_string());
        action::dispatch(
            &self.state,
            &self.session,
            serde_json::from_value(action).unwrap(),
            &self.surface,
        )
        .await
    }

    async fn apply(&self, action: Value) {
        self.dispatch(action.clone())
            .await
            .unwrap_or_else(|error| panic!("{action}: {error}"));
    }

    async fn live(&self) -> Value {
        let session = operator(&self.state).unwrap();
        assert_eq!(session.id, self.session.id);
        let snapshot = snapshot::Projection::default()
            .read(&self.state, &session)
            .await
            .unwrap();
        serde_json::to_value(snapshot).unwrap()
    }
}

impl Drop for Desk {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.data);
    }
}

#[tokio::test]
async fn phone_range_and_fixture_taps_publish_the_actual_selection() {
    let ids = (1..=8).collect::<Vec<_>>();
    let desk = Desk::with_fixtures(&ids);
    let mut projection = snapshot::Projection::default();
    let start =
        serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap()).unwrap();
    assert_eq!(start["groups"][0]["members"], json!([1]));
    assert_eq!(start["groups"][0]["color"], "#d8ad55");
    assert_eq!(start["desk_name"], desk.session.desk.name);
    for key in ["1", "thru", "8", "enter"] {
        desk.apply(json!({"type":"key","key":key})).await;
    }
    let live =
        serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap()).unwrap();
    assert_eq!(live["selected"], json!(ids));
    assert_eq!(live["selected_fixture_count"], 8);
    for _ in 0..3 {
        desk.apply(json!({"type":"key","key":"clear"})).await;
    }
    for (id, remove, expected) in [
        (1, false, vec![1]),
        (3, false, vec![1, 3]),
        (1, true, vec![3]),
        (3, true, vec![]),
    ] {
        desk.apply(json!({"type":"fixture","id":id,"add":true,"remove":remove}))
            .await;
        assert_eq!(desk.live().await["selected"], json!(expected));
    }
}

#[tokio::test]
async fn desk_keypad_and_ordered_selection_survive_reconnection() {
    let desk = Desk::new();
    let mut stream = subscribe(&desk.state, &desk.session).unwrap();
    desk.apply(json!({"type":"key","key":"7"})).await;
    assert!(
        desk.live().await["command"]
            .as_str()
            .unwrap()
            .ends_with('7')
    );
    let event = tokio::time::timeout(Duration::from_secs(2), stream.next())
        .await
        .unwrap();
    assert!(matches!(
        event,
        Some(wire::EventServerMessage::Event { .. })
    ));
    desk.apply(json!({"type":"key","key":"enter"})).await;
    assert_eq!(desk.live().await["selected"], json!([7]));
    desk.apply(json!({"type":"fixture","id":3,"add":true}))
        .await;
    let live = desk.live().await;
    assert_eq!(live["fixtures"][0]["id"], 3);
    assert_eq!(live["selected"], json!([7, 3]));
    desk.apply(json!({"type":"fixture","id":7,"remove":true}))
        .await;
    assert_eq!(desk.live().await["selected"], json!([3]));
    desk.apply(json!({"type":"group","id":1})).await;
    desk.apply(json!({"type":"group","id":2,"add":true})).await;
    let after = desk.live().await;
    assert_eq!(after["selected"], json!([7, 3]));
    assert_eq!(after["selected_groups"], json!([1, 2]));
    assert_eq!(after["selected_fixture_count"], 0);
}

#[tokio::test]
async fn all_restores_the_ordered_selection_with_or_without_highlight() {
    for (lit, direction, first) in [(false, "next", 7), (true, "prev", 3)] {
        let desk = Desk::new();
        desk.apply(json!({"type":"fixture","id":7})).await;
        desk.apply(json!({"type":"fixture","id":3,"add":true}))
            .await;
        if lit {
            desk.apply(json!({"type":"key","key":"highlight"})).await;
        }
        let mut projection = snapshot::Projection::default();
        let initial =
            serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap())
                .unwrap();
        assert_eq!(initial["address_highlight"]["active"], lit);
        assert_eq!(initial["can_restore_selection"], false);
        desk.apply(json!({"type":"key","key":direction})).await;
        let step = serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap())
            .unwrap();
        assert_eq!(step["type"], "state");
        assert_eq!(step["selected"], json!([first]));
        assert_eq!(step["address_highlight"]["active"], lit);
        assert_eq!(step["can_restore_selection"], true);
        assert_eq!(desk.live().await["can_restore_selection"], true);
        desk.apply(json!({"type":"key","key":"all"})).await;
        let restored = desk.live().await;
        assert_eq!(restored["selected"], json!([7, 3]));
        assert_eq!(restored["address_highlight"]["active"], lit);
        assert_eq!(restored["can_restore_selection"], false);
        assert_eq!(
            desk.state.highlight.output_fixtures().len(),
            if lit { 2 } else { 0 }
        );
    }
}

#[tokio::test]
async fn a_new_unlit_selection_cancels_the_previous_step() {
    let desk = Desk::new();
    desk.apply(json!({"type":"fixture","id":7})).await;
    desk.apply(json!({"type":"fixture","id":3,"add":true}))
        .await;
    desk.apply(json!({"type":"key","key":"prev"})).await;
    assert_eq!(desk.live().await["can_restore_selection"], true);
    desk.apply(json!({"type":"fixture","id":7})).await;
    assert_eq!(desk.live().await["can_restore_selection"], false);
}

#[tokio::test]
async fn admitted_gesture_finishes_before_a_waiting_show_writer() {
    use light_wire::v2::live_action::{
        CommandLineExecuteLiveActionRequest, LiveAction, LiveActionFrame, LiveActionMessageType,
    };
    let desk = Desk::new();
    desk.apply(json!({"type":"fixture","id":3})).await;
    let permit = desk.state.active_show.acquire_shared().await;
    let mut writer = Box::pin(desk.state.active_show.acquire());
    assert!(matches!(
        futures_util::poll!(&mut writer),
        std::task::Poll::Pending
    ));
    assert!(desk.state.active_show.try_acquire().is_err());
    let frame = LiveActionFrame {
        message_type: LiveActionMessageType::Action,
        protocol_version: 2,
        request_id: Uuid::new_v4().to_string(),
        session_id: desk.session.id.0,
        action: LiveAction::CommandLineExecute(CommandLineExecuteLiveActionRequest {
            value: "AT 49.5%".into(),
            pool_tap: None,
        }),
    };
    let response = ws_dispatch::dispatch_pinned_phone_action(
        &desk.state,
        &desk.session,
        frame,
        &desk.surface.socket,
        &permit,
    );
    assert!(response.ok, "{:?}", response.error);
    drop(permit);
    drop(writer.await);
    assert_eq!(desk.live().await["values"]["dimmer"], 49.5);
}

#[tokio::test]
async fn group_fader_displays_the_unscaled_group_programmer_level() {
    let desk = Desk::new();
    desk.state.installation.update_configuration(|c| {
        c.command_line_at_uses_programmer_fade = true;
        c.programmer_fade_millis = 10_000;
    });
    desk.apply(json!({"type":"group","id":1})).await;
    desk.apply(json!({"type":"value","attribute":"dimmer","value":35.5}))
        .await;
    assert_eq!(desk.live().await["values"]["dimmer"], 35.5);
    desk.apply(json!({"type":"group","id":2,"add":true})).await;
    assert!(desk.live().await["values"]["dimmer"].is_null());
    desk.apply(json!({"type":"value","attribute":"dimmer","value":42.5}))
        .await;
    assert_eq!(desk.live().await["values"]["dimmer"], 42.5);
    let programmer = desk.state.programming.get(desk.session.id).unwrap();
    for group in ["1", "2"] {
        let level = &programmer.group_values[group][&light_core::AttributeKey::intensity()];
        assert!(
            !level.fade,
            "phone fader must bypass timing on Group {group}"
        );
    }
}

#[tokio::test]
async fn position_and_intensity_use_the_active_programmer_in_display_units() {
    let desk = Desk::new();
    desk.apply(json!({"type":"command","text":"FIXTURE 3"}))
        .await;
    let initial = desk.live().await;
    assert!(initial["values"]["pan"].is_number(), "{initial}");
    assert!(initial["ranges"]["pan"][0].as_f64().unwrap() < 0.);
    for (attribute, value) in [("pan", -40), ("tilt", 25), ("dimmer", 50)] {
        desk.apply(json!({"type":"value","attribute":attribute,"value":value}))
            .await;
    }
    desk.apply(json!({"type":"value","attribute":"pan","value":-5,"relative":true}))
        .await;
    let current = desk.live().await;
    assert_eq!(current["values"]["pan"], -45.);
    assert_eq!(current["values"]["tilt"], 25.);
    assert_eq!(current["values"]["dimmer"], 50.);
    desk.apply(json!({"type":"value","attribute":"dimmer","value":49.5}))
        .await;
    assert_eq!(desk.live().await["values"]["dimmer"], 49.5);
    desk.apply(json!({"type":"key","key":"full"})).await;
    assert_eq!(desk.live().await["values"]["dimmer"], 100.);
    desk.apply(json!({"type":"fixture","id":7,"add":true}))
        .await;
    assert!(desk.live().await["values"]["pan"].is_null());
}

#[tokio::test]
async fn stale_duplicate_and_locked_actions_do_not_edit_the_desk() {
    let desk = Desk::new();
    let mut recent = VecDeque::new();
    let mut frame = json!({"show_id":Uuid::new_v4(),"request_id":"stale","type":"key","key":"3"});
    for (id, ok) in [
        ("stale", false),
        ("first", true),
        ("first", false),
        ("locked", false),
    ] {
        if id == "locked" {
            let mut lock = read_desk_lock(&desk.state);
            lock.locked = true;
            write_desk_lock(&desk.state, &lock).unwrap();
        }
        frame["request_id"] = json!(id);
        let reply = receive(
            &desk.state,
            &desk.session,
            &mut recent,
            &frame.to_string(),
            &desk.surface,
        )
        .await;
        assert!(
            matches!(reply,PhoneServerMessage::Result{ ok: result,.. } if result==ok),
            "{reply:?}"
        );
        frame["show_id"] = json!(desk.show);
    }
    assert_eq!(desk.live().await["command"], "F3");
}

#[tokio::test]
async fn preset_pool_recall_uses_number_and_family() {
    let desk = Desk::new();
    let fixture = desk.state.output.snapshot().fixtures[0].fixture_id;
    let preset = light_programmer::Preset {
        family: light_programmer::PresetFamily::Intensity,
        number: 12,
        name: "Mid".into(),
        values: HashMap::from([(
            fixture,
            HashMap::from([(
                light_core::AttributeKey::intensity(),
                light_core::AttributeValue::Normalized(0.5),
            )]),
        )]),
        ..Default::default()
    };
    let (_, store) = active_show_store(&desk.state).unwrap();
    store
        .put_object("preset", "1.12", &json!(preset), 0)
        .unwrap();
    assert_eq!(
        desk.live().await["presets"][0],
        json!({"family":"intensity","id":12,"name":"Mid"})
    );
    desk.apply(json!({"type":"fixture","id":7})).await;
    desk.state.installation.update_configuration(|c| {
        c.programmer_fade_millis = 10000;
    });
    desk.apply(json!({"type":"preset","family":"intensity","id":12}))
        .await;
    assert_eq!(desk.live().await["values"]["dimmer"], 50.);
    let programmer = desk.state.programming.get(desk.session.id).unwrap();
    assert_eq!(programmer.values[0].fade_millis, Some(0));
}

#[tokio::test]
async fn focus_uses_percent_and_zoom_uses_beam_degrees() {
    let desk = Desk::new();
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../assets/fixture-library/cameo--auro-spot-z300.toskfixture");
    let profile = light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
    let mut spot = physical::patched(&profile, light_core::FixtureId::new(), 1);
    spot.definition = profile.resolved_definition(profile.modes[0].id).unwrap();
    spot.fixture_number = Some(8);
    desk.state
        .output
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![spot].into(),
            ..Default::default()
        })
        .unwrap();
    desk.apply(json!({"type":"fixture","id":8})).await;
    desk.apply(json!({"type":"value","attribute":"focus","value":40}))
        .await;
    let current = desk.live().await;
    assert_eq!(current["values"]["focus"], 40.);
    assert_eq!(current["ranges"]["focus"], json!([0., 100.]));
    assert!(current["ranges"]["zoom"][1].as_f64().unwrap() > 5.);
    desk.apply(json!({"type":"value","attribute":"zoom","value":20}))
        .await;
    let updated = desk.live().await;
    assert_eq!(updated["values"]["zoom"], 20.);
    assert_eq!(updated["values"]["focus"], 40.);
    desk.apply(json!({"type":"value","attribute":"zoom","value":-1,"relative":true}))
        .await;
    assert_eq!(desk.live().await["values"]["zoom"], 19.);
    let registry = desk.state.programming.programmers();
    let live_revision = registry.normal_values_revision();
    assert!(registry.arm_preload(desk.session.id, true));
    desk.apply(json!({"type":"value","attribute":"zoom","value":25}))
        .await;
    let pending = desk.live().await;
    assert_eq!(pending["preload"], true);
    assert_eq!(pending["values"]["zoom"], 25.);
    assert_eq!(registry.normal_values_revision(), live_revision);
}

#[tokio::test]
async fn playback_go_and_off_are_explicitly_addressed() {
    let desk = Desk::new();
    let id = light_core::CueListId::new();
    let list: light_playback::CueList = serde_json::from_value(json!({
        "id":id,"name":"Walk-in","priority":0,"mode":light_playback::CueListMode::Sequence,
        "looped":false,"cues":[light_playback::Cue::new(crate::runtime::tests::cue("1"))]
    }))
    .unwrap();
    let definition = serde_json::from_value(json!({
        "name":"House","buttons":["none","go","off"],"target":light_playback::PlaybackTarget::CueList {cue_list_id:id}
    }))
    .unwrap();
    let master = serde_json::from_value(json!({
        "name":"Group Master","target":light_playback::PlaybackTarget::Group {
            group_id:"1".to_owned(),initial_master:None
        }
    }))
    .unwrap();
    desk.state
        .output
        .replace_snapshot(EngineSnapshot {
            groups: desk.state.output.snapshot().groups.clone(),
            cue_lists: vec![list].into(),
            playback_pages: vec![light_playback::PlaybackPage {
                number: 2,
                name: "House".into(),
                assignments: HashMap::from([(9, definition), (1, master)]),
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();
    assert!(
        desk.dispatch(json!({"type":"playback","page":2,"slot":1,"action":"go"}))
            .await
            .is_err()
    );
    assert!(
        desk.dispatch(json!({"type":"playback","page":2,"slot":9,"action":"on"}))
            .await
            .is_err()
    );
    for (action, active) in [("go", true), ("off", false)] {
        desk.apply(json!({"type":"playback","page":2,"slot":9,"action":action}))
            .await;
        let view = desk.live().await;
        let house = &view["playbacks"][1];
        assert_eq!(house["name"], "House");
        assert_eq!(house["active"], active);
        assert_eq!(house["actions"], json!(["go", "off"]));
        assert_eq!(
            house["buttons"][0],
            json!({"number":2,"label":"GO +","momentary":false})
        );
        assert_eq!(view["playbacks"][0]["faders"][0]["label"], "Group master");
    }
    let mut projection = snapshot::Projection::default();
    projection.read(&desk.state, &desk.session).await.unwrap();
    desk.apply(json!({"type":"playback_button","page":2,"slot":9,"number":2,"pressed":true}))
        .await;
    let started = projection.read(&desk.state, &desk.session).await.unwrap();
    assert!(matches!(started, PhoneServerMessage::Snapshot { .. }));
    desk.apply(json!({"type":"playback_fader","page":2,"slot":9,"number":1,"value":0.42}))
        .await;
    let update =
        serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap()).unwrap();
    assert_eq!(update["type"], "state");
    assert!(update.get("patch").is_none());
    assert_eq!(update["playbacks"][1]["active"], true);
    assert!(
        (update["playbacks"][1]["faders"][0]["value"]
            .as_f64()
            .unwrap()
            - 0.42)
            .abs()
            < 0.001
    );
    for invalid in [
        json!({"type":"playback_button","page":2,"slot":9,"number":1,"pressed":true}),
        json!({"type":"playback_fader","page":2,"slot":9,"number":1,"value":1.1}),
        json!({"type":"playback_fader","page":2,"slot":9,"number":2,"value":0.9}),
    ] {
        assert!(desk.dispatch(invalid).await.is_err());
    }
}

#[tokio::test]
async fn gestures_update_only_the_controls_and_changed_lists_refresh_the_snapshot() {
    let desk = Desk::new();
    let mut projection = snapshot::Projection::default();
    let full = projection.read(&desk.state, &desk.session).await.unwrap();
    assert!(matches!(full, PhoneServerMessage::Snapshot { .. }));
    desk.apply(json!({"type":"fixture","id":7})).await;
    let update = projection.read(&desk.state, &desk.session).await.unwrap();
    let json = serde_json::to_value(update).unwrap();
    assert_eq!(json["type"], "state");
    assert_eq!(json["selected"], json!([7]));
    for key in ["fixtures", "groups", "playbacks", "presets", "patch"] {
        assert!(json.get(key).is_none());
    }
    desk.state
        .output
        .replace_snapshot(EngineSnapshot::default())
        .unwrap();
    let full = projection.read(&desk.state, &desk.session).await.unwrap();
    assert!(matches!(full, PhoneServerMessage::Snapshot{fixtures,..} if fixtures.is_empty()));
}

#[tokio::test]
async fn address_only_edits_refresh_the_phone_patch() {
    let desk = Desk::new();
    let mut projection = snapshot::Projection::default();
    for address in [Some(70), Some(200), None] {
        let mut next = (*desk.state.output.snapshot()).clone();
        let spot = &mut Arc::make_mut(&mut next.fixtures)[0];
        spot.universe = address.map(|_| 1);
        spot.address = address;
        desk.state.output.replace_snapshot(next).unwrap();
        let full = projection.read(&desk.state, &desk.session).await.unwrap();
        let data = serde_json::to_value(full).unwrap();
        assert_eq!(data["type"], "snapshot");
        assert_eq!(data["patch"][0]["id"], 3);
        let row = &data["patch"][1];
        assert_eq!(row["id"], 7);
        assert_eq!(row["footprint"], 4);
        assert_eq!(row["address"], json!(address));
        assert_eq!(row["universe"], json!(address.map(|_| 1)));
    }
}

fn demo_desk() -> Desk {
    let mut desk = Desk::new();
    let mut show = current_show(&desk.state).unwrap();
    let path = desk.data.join("shows/demo.show");
    show.id = default_show::initialise(&path).unwrap();
    show.path = path.display().to_string();
    desk.show = show.id.0;
    desk.state.active_show.replace_current(Some(show.clone()));
    desk.state
        .output
        .replace_snapshot(load_engine_snapshot(&show).unwrap())
        .unwrap();
    desk
}

#[tokio::test]
async fn phone_highlight_navigation_lights_only_the_current_step_over_live_levels() {
    let desk = demo_desk();
    // The test desk bypasses startup, which ordinarily installs the configured
    // semantic look over the engine's legacy raw compatibility default.
    let configuration = desk.state.installation.configuration();
    desk.state
        .output
        .set_highlight_look(configuration.highlight_look)
        .unwrap();
    let snapshot = desk.state.output.snapshot();
    let addresses = [2, 1, 3].map(|id| {
        let fixture = snapshot
            .fixtures
            .iter()
            .find(|f| f.fixture_number == Some(id))
            .unwrap();
        (
            fixture.universe.unwrap(),
            usize::from(fixture.address.unwrap() - 1),
        )
    });
    let levels = || {
        let frame = desk.state.output.render(Default::default()).unwrap();
        addresses.map(|(universe, slot)| frame.universes[&universe][slot])
    };
    desk.apply(json!({"type":"fixture","id":2})).await;
    desk.apply(json!({"type":"fixture","id":1,"add":true}))
        .await;
    desk.apply(json!({"type":"value","attribute":"dimmer","value":80}))
        .await;
    assert_eq!(levels(), [204, 204, 0]);
    for (key, expected) in [
        ("highlight", [255, 255, 0]),
        ("next", [255, 26, 0]),
        ("prev", [26, 255, 0]),
        ("all", [255, 255, 0]),
    ] {
        desk.apply(json!({"type":"key","key":key})).await;
        assert_eq!(levels(), expected, "{key}");
    }
    assert_eq!(desk.live().await["selected"], json!([2, 1]));
    desk.apply(json!({"type":"key","key":"prev"})).await;
    desk.apply(json!({"type":"value","attribute":"dimmer","value":60}))
        .await;
    assert_eq!(levels(), [26, 153, 0]);
    desk.apply(json!({"type":"key","key":"next"})).await;
    assert_eq!(levels(), [255, 26, 0]);
    desk.apply(json!({"type":"key","key":"highlight"})).await;
    assert_eq!(levels(), [204, 153, 0]);
}

#[tokio::test]
async fn phone_focus_controls_follow_dimmer_led_and_machine_selection() {
    let desk = demo_desk();
    desk.apply(json!({"type":"fixture","id":1})).await;
    let dimmer = desk.live().await;
    assert!(dimmer["values"].get("dimmer").is_some());
    assert!(dimmer["values"].get("red").is_none());
    assert!(
        desk.dispatch(json!({"type":"value","attribute":"fan","value":70}))
            .await
            .is_err()
    );
    desk.apply(json!({"type":"fixture","id":401})).await;
    let led = desk.live().await;
    for key in ["red", "green", "blue", "dimmer"] {
        assert!(led["values"].get(key).is_some(), "{key}: {}", led["values"]);
    }
    desk.apply(json!({"type":"color","red":1.0,"green":0.25,"blue":0.0}))
        .await;
    let colored = desk.live().await;
    assert_eq!(colored["values"]["red"], 1.);
    assert_eq!(colored["values"]["green"], 0.25);
    assert_eq!(colored["values"]["blue"], 0.);
    assert!(
        desk.dispatch(json!({"type":"color","red":1.5,"green":0,"blue":0}))
            .await
            .is_err()
    );
    desk.apply(json!({"type":"fixture","id":801})).await;
    let hazer = desk.live().await;
    assert!(hazer["values"].get("red").is_none());
    assert!(
        hazer["values"].get("dimmer").is_none(),
        "{}",
        hazer["values"]
    );
    for (name, value) in [("fog", 25), ("fan", 75)] {
        assert_eq!(hazer["ranges"][name], json!([0., 100.]));
        desk.apply(json!({"type":"value","attribute":name,"value":value}))
            .await;
    }
    let live = desk.live().await;
    assert_eq!(live["values"]["fog"], 25.);
    assert_eq!(live["values"]["fan"], 75.);
    // The hazer uses engine Intensity for fog. Dragging a light's Dimmer
    // in the same selection must never start the machine or change its level.
    desk.apply(json!({"type":"fixture","id":1,"add":true}))
        .await;
    desk.apply(json!({"type":"value","attribute":"dimmer","value":60}))
        .await;
    let mixed = desk.live().await;
    assert!((mixed["values"]["dimmer"].as_f64().unwrap() - 60.).abs() < 0.001);
    assert_eq!(mixed["values"]["fog"], 25.);
    desk.apply(json!({"type":"value","attribute":"fog","value":50}))
        .await;
    let adjusted = desk.live().await;
    assert_eq!(adjusted["values"]["fog"], 50.);
    assert_eq!(adjusted["values"]["dimmer"], mixed["values"]["dimmer"]);
    assert!(
        desk.dispatch(json!({"type":"value","attribute":"fog","value":101}))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn phone_touches_bypass_programmer_fade_without_changing_shared_desk_timing() {
    let desk = demo_desk();
    desk.state.installation.update_configuration(|c| {
        c.command_line_at_uses_programmer_fade = true;
        c.programmer_fade_millis = 10000;
    });
    desk.state
        .output
        .set_control_timing([120.; 5], 10000, 3000, 0);
    desk.apply(json!({"type":"fixture","id":1})).await;
    for (action, level) in [
        (
            json!({"type":"value","attribute":"dimmer","value":100}),
            255,
        ),
        (json!({"type":"value","attribute":"dimmer","value":0}), 0),
        (json!({"type":"command","text":"AT 100"}), 255),
    ] {
        desk.apply(action).await;
        let frame = desk
            .state
            .output
            .engine()
            .render(light_engine::RenderOptions::default())
            .unwrap();
        assert_eq!(frame.universes[&1][0], level);
    }
    for key in ["at", "0", "enter"] {
        desk.apply(json!({"type":"key","key":key})).await;
    }
    let frame = desk
        .state
        .output
        .engine()
        .render(light_engine::RenderOptions::default())
        .unwrap();
    assert_eq!(frame.universes[&1][0], 0);
    assert!(!desk.state.programming.direct_input());
    assert_eq!(
        programmer_value_timing(&desk.state, CommandTiming::default()).fade_millis,
        Some(10000)
    );
    desk.apply(json!({"type":"fixture","id":401})).await;
    desk.apply(json!({"type":"color","red":1.0,"green":0.25,"blue":0.0}))
        .await;
    for (attribute, value) in [
        ("white_blend", 25.0),
        ("temperature", 3200.),
        ("duv", -0.01),
    ] {
        desk.apply(json!({"type":"value","attribute":attribute,"value":value}))
            .await;
    }
    let live = desk.live().await;
    for (key, value) in [
        ("red", 1.0),
        ("green", 0.25),
        ("blue", 0.),
        ("white_blend", 25.0),
        ("temperature", 3200.),
        ("duv", -0.01),
    ] {
        assert!(
            (live["values"][key].as_f64().unwrap() - value).abs() < 0.0001,
            "{key} {}",
            live["values"]
        );
    }
    assert!(
        desk.dispatch(json!({"type":"value","attribute":"duv","value":0.04}))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn phone_color_and_fog_read_back_group_edits() {
    let desk = demo_desk();
    desk.apply(json!({"type":"group","id":16})).await;
    desk.apply(json!({"type":"color","red":0.5,"green":0.25,"blue":1.0}))
        .await;
    let live = desk.live().await;
    assert_eq!(live["values"]["green"], 0.25, "{}", live["values"]);
    desk.apply(json!({"type":"group","id":31})).await;
    desk.apply(json!({"type":"value","attribute":"fog","value":35}))
        .await;
    assert_eq!(desk.live().await["values"]["fog"], 35.);
}

#[tokio::test]
async fn demo_offers_numbered_fixtures_and_configured_controls_alongside_legacy_triggers() {
    let desk = demo_desk();
    let live = desk.live().await;
    assert_eq!(live["fixtures"].as_array().unwrap().len(), 254);
    let playbacks = live["playbacks"].as_array().unwrap();
    assert_eq!(playbacks.len(), 44);
    let triggers: Vec<_> = playbacks
        .iter()
        .filter(|p| p["actions"] != json!([]))
        .collect();
    assert_eq!(triggers.len(), 38);
    assert_eq!(triggers[0]["slot"], 101);
    assert_eq!(triggers[0]["actions"], json!(["go", "off"]));
    assert_eq!(playbacks[0]["slot"], 1);
    assert_eq!(playbacks[0]["buttons"][1]["label"], "FLASH");
    assert_eq!(playbacks[0]["faders"][0]["label"], "Group master");
    let dynamic = playbacks.iter().find(|p| p["slot"] == 401).unwrap();
    assert_eq!(dynamic["actions"], json!(["on", "off"]));
    for action in ["on", "off"] {
        desk.apply(json!({"type":"playback","page":1,"slot":401,"action":action}))
            .await;
        let live = desk.live().await;
        let dynamic = live["playbacks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["slot"] == 401)
            .unwrap();
        assert_eq!(dynamic["active"], action == "on");
    }
}

#[tokio::test]
async fn address_highlight_retargets_the_real_high_without_editing_values() {
    let desk = Desk::new();
    let mut projection = snapshot::Projection::default();
    let live =
        serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap()).unwrap();
    let row = |id| {
        live["patch"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == json!(id))
            .unwrap()
            .clone()
    };
    let action = |id, active| json!({"type":"address_highlight","row":row(id),"active":active});
    assert!(live["address_highlight"]["fixture"].is_null());
    desk.apply(json!({"type":"fixture","id":7})).await;
    desk.apply(json!({"type":"value","attribute":"dimmer","value":35}))
        .await;
    let values = || desk.state.programming.get(desk.session.id).unwrap().values;
    let before = values();
    assert!(!before.is_empty());
    desk.apply(json!({"type":"key","key":"highlight"})).await;
    assert_eq!(desk.live().await["address_highlight"]["fixture"], 7);
    desk.apply(action(3, true)).await;
    let state =
        serde_json::to_value(projection.read(&desk.state, &desk.session).await.unwrap()).unwrap();
    assert_eq!(state["type"], "state");
    assert_eq!(state["address_highlight"]["fixture"], 3);
    assert_eq!(state["selected"], json!([3]));
    assert_eq!(values(), before);
    let snapshot = desk.state.output.snapshot();
    let target = command_parse::fixture_by_number(&snapshot.fixtures, 3).unwrap();
    assert_eq!(
        desk.state.highlight.output_fixtures(),
        HashSet::from([target.fixture_id])
    );

    // Browsing or selecting another fixture does not change HIGH's frozen target.
    desk.apply(json!({"type":"fixture","id":7})).await;
    assert_eq!(desk.live().await["address_highlight"]["fixture"], 3);
    desk.apply(action(7, true)).await;
    assert!(desk.dispatch(action(3, false)).await.is_err());
    assert_eq!(desk.live().await["address_highlight"]["fixture"], 7);
    desk.apply(action(7, false)).await;
    assert!(desk.state.highlight.output_fixtures().is_empty());
    assert_eq!(desk.live().await["selected"], json!([7]));
    assert!(desk.live().await["address_highlight"]["fixture"].is_null());
    assert_eq!(values(), before);
}

#[tokio::test]
async fn address_highlight_rejects_stale_addresses_suppressed_output_and_lock() {
    let desk = Desk::new();
    let live = desk.live().await;
    let action = json!({"type":"address_highlight","row":live["patch"][0],"active":true});
    for address in [json!(511), Value::Null] {
        let mut stale = action.clone();
        stale["row"]["address"] = address;
        assert!(desk.dispatch(stale).await.is_err());
    }
    let mut snapshot = (*desk.state.output.snapshot()).clone();
    let spot = &mut Arc::make_mut(&mut snapshot.fixtures)[0];
    spot.universe = None;
    spot.address = None;
    desk.state.output.replace_snapshot(snapshot).unwrap();
    let unpatched = desk.live().await["patch"][1].clone();
    assert!(unpatched["address"].is_null());
    let request = json!({"type":"address_highlight","row":unpatched,"active":true});
    assert!(
        desk.dispatch(request)
            .await
            .unwrap_err()
            .contains("unpatched")
    );
    for (blind, preview) in [(true, false), (false, true)] {
        desk.state
            .programming
            .set_modes(desk.session.id, Some(blind), Some(preview), None, None);
        assert_eq!(desk.live().await["address_highlight"]["suppressed"], true);
        assert!(desk.dispatch(action.clone()).await.is_err());
    }
    desk.state
        .programming
        .set_modes(desk.session.id, Some(false), Some(false), None, None);
    let mut lock = read_desk_lock(&desk.state);
    lock.locked = true;
    write_desk_lock(&desk.state, &lock).unwrap();
    assert!(desk.dispatch(action).await.is_err());
    assert!(desk.state.highlight.output_fixtures().is_empty());
    assert_eq!(desk.live().await["selected"], live["selected"]);
}

#[tokio::test]
async fn address_highlight_http_and_phone_share_one_guarded_desk_target() {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    let desk = Desk::new();
    let app = http_router::build(desk.state.clone());
    let row = desk.live().await["patch"][0].clone();
    let post = |token: &str, show: Uuid, active| {
        let request = Request::post("/api/v2/output/highlight/address")
            .header("Authorization", format!("Bearer {token}"))
            .header("X-Tosk-Show", show.to_string())
            .header("Content-Type", "application/json")
            .body(Body::from(json!({"row":row,"active":active}).to_string()))
            .unwrap();
        app.clone().oneshot(request)
    };
    let token = &desk.session.token;
    assert_eq!(
        post("wrong", desk.show, true).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        post(token, Uuid::new_v4(), true).await.unwrap().status(),
        StatusCode::CONFLICT
    );
    assert!(desk.state.highlight.output_fixtures().is_empty());
    assert_eq!(
        post(token, desk.show, true).await.unwrap().status(),
        StatusCode::OK
    );
    assert_eq!(desk.live().await["address_highlight"]["fixture"], row["id"]);
    desk.apply(json!({"type":"address_highlight","row":row,"active":false}))
        .await;
    assert!(desk.state.highlight.output_fixtures().is_empty());
    desk.apply(json!({"type":"address_highlight","row":row,"active":true}))
        .await;
    assert_eq!(
        post(token, desk.show, false).await.unwrap().status(),
        StatusCode::OK
    );
    assert!(desk.live().await["address_highlight"]["fixture"].is_null());
}
