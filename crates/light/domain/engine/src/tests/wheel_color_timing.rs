use super::*;
use light_core::programming::{ColorIntent, ColorProgram};
use light_programmer::{PreloadProgrammerValueMutation, PreloadProgrammerValueTiming};

fn wheel() -> (PatchedFixture, FixtureId) {
    let (mut fixture, owner) = fixture();
    retarget_only_channel(&mut fixture, "color.wheel.1");
    let mut profile = fixture
        .definition
        .profile_snapshot
        .as_deref()
        .unwrap()
        .clone();
    let mode = &mut profile.modes[0];
    mode.color_systems = vec![HeadColorSystem {
        calibration: Default::default(),
        head_id: mode.heads[0].id,
        correction_matrix: [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
        system: ColorSystem::DiscreteWheel {
            channel_id: mode.channels[0].id,
            slots: vec![
                slot(
                    "red",
                    "Red",
                    (0, 49),
                    Some(light_fixture::srgb_to_xyz(1., 0., 0.)),
                ),
                slot(
                    "blue",
                    "Blue",
                    (50, 99),
                    Some(light_fixture::srgb_to_xyz(0., 0., 1.)),
                ),
            ],
        },
    }];
    fixture.definition = profile.resolved_definition(profile.modes[0].id).unwrap();
    (fixture, owner)
}

fn color(blue: bool) -> AttributeValue {
    let mut intent = ColorIntent::default();
    intent.recipe.rgb = if blue { [0., 0., 1.] } else { [1., 0., 0.] };
    intent.base_xyz =
        light_core::programming::VirtualColorAuthoringV1::recipe_xyz(&intent.recipe).unwrap();
    AttributeValue::ColorProgram(Arc::new(ColorProgram::Semantic { intent }))
}

#[test]
fn wheel_programmer_and_preload_use_the_target_slot_on_the_first_frame() {
    for model in [
        light_core::ColorProgrammingModel::Intent,
        light_core::ColorProgrammingModel::Direct,
    ] {
        let clock = Arc::new(ManualClock::new(Utc::now()));
        let registry = ProgrammerRegistry::with_clock(clock.clone());
        let session = SessionId::new();
        registry.start(session);
        let (wheel, owner) = wheel();
        let engine = Engine::new(registry.clone());
        engine
            .replace_snapshot(EngineSnapshot {
                fixtures: vec![wheel].into(),
                ..Default::default()
            })
            .unwrap();
        engine.set_control_timing([120.; 5], 2_000, 0, 0);
        engine.set_color_model(model);
        let read = || engine.render(Default::default()).unwrap().universes[&1][0];
        let red = AttributeValue::ColorXyz(light_fixture::srgb_to_xyz(1., 0., 0.));
        let blue = AttributeValue::ColorXyz(light_fixture::srgb_to_xyz(0., 0., 1.));
        registry.set(session, owner, AttributeKey::color(), red.clone());
        assert_eq!(read(), 24);
        clock.advance_millis(100);
        registry.set_faded(session, owner, AttributeKey::color(), blue);
        assert_eq!(read(), 74);
        clock.advance_millis(100);
        registry.arm_preload(session, true);
        assert!(registry.apply_preload_values(
            session,
            &[PreloadProgrammerValueMutation::SetFixture {
                fixture_id: owner,
                attribute: AttributeKey::color(),
                value: red,
                timing: PreloadProgrammerValueTiming::default()
            }]
        ));
        assert_eq!(read(), 74);
        assert!(registry.activate_preload_at_with_fade(session, clock.now(), 2_000));
        assert_eq!(read(), 24);
    }
}

#[test]
fn wheel_color_respects_delay_and_per_value_fade_while_a_hybrid_keeps_fading() {
    let clock = Arc::new(ManualClock::new(Utc::now()));
    let registry = ProgrammerRegistry::with_clock(clock.clone());
    registry.start(SessionId::new());
    let (wheel, owner) = wheel();
    let (mut hybrid, led) = schema_v2_fixture(&[
        ("color.wheel.1", false, false),
        ("color.red", false, false),
        ("color.green", false, false),
        ("color.blue", false, false),
    ]);
    hybrid.address = Some(2);
    let mut cues = test_cue_list("Wheel and RGB", Vec::new());
    cues.cues = [false, true, false]
        .into_iter()
        .enumerate()
        .map(|(index, blue)| {
            let mut cue = Cue::new(((index + 1) as u16).into());
            cue.changes = [owner, led]
                .into_iter()
                .map(|id| CueChange::set(id, AttributeKey::color(), color(blue)))
                .collect();
            if index == 1 {
                cue.fade_millis = 1_000;
                cue.delay_millis = 100;
            }
            if index == 2 {
                cue.changes[0].fade_millis = Some(1_000);
            }
            cue
        })
        .collect();
    let engine = Engine::new(registry);
    engine
        .replace_snapshot(EngineSnapshot {
            fixtures: vec![wheel, hybrid].into(),
            playback_pages: vec![playback_page(1, [(1, test_playback(1, cues.id))])].into(),
            cue_lists: vec![cues].into(),
            ..Default::default()
        })
        .unwrap();
    let go = || execute_address(&engine, playback_address(1, 1), PlaybackAction::Go);
    let value = |id| {
        engine
            .observe_source_frame(&[])
            .values()
            .value(id, AttributeKey::color_ref())
            .cloned()
            .unwrap()
    };
    go();
    clock.advance_millis(20);
    assert_eq!(value(owner), color(false));
    go();
    clock.advance_millis(99);
    assert_eq!(value(owner), color(false));
    clock.advance_millis(1);
    assert_eq!(value(owner), color(true));
    clock.advance_millis(500);
    assert_eq!(value(owner), color(true));
    assert_ne!(value(led), color(false));
    assert_ne!(value(led), color(true));
    clock.advance_millis(500);
    assert_eq!(value(led), color(true));
    go();
    clock.advance_millis(500);
    assert_ne!(value(owner), color(false));
    assert_ne!(value(owner), color(true));
    clock.advance_millis(500);
    assert_eq!(value(owner), color(false));
}
