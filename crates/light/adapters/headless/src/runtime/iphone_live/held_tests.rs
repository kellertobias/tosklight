use super::*;
use light_playback::{
    PlaybackAddress, PlaybackButtonAction, PlaybackDefinition, PlaybackPage, PlaybackTarget,
};

fn playback_desk() -> Desk {
    let desk = Desk::new();
    let id = light_core::CueListId::new();
    let list = serde_json::from_value(json!({
        "id":id,"name":"Walk-in","priority":0,"mode":"sequence","looped":false,
        "cues":[light_playback::Cue::new(crate::runtime::tests::cue("1"))]
    }))
    .unwrap();
    let mut cues = PlaybackDefinition::new_cue_list("House", id);
    cues.buttons[0] = PlaybackButtonAction::Swap;
    let grand = serde_json::from_value(json!({
        "name":"Grand Master","target":PlaybackTarget::GrandMaster
    }))
    .unwrap();
    let group = serde_json::from_value(json!({
        "name":"Group Master","target":PlaybackTarget::Group {
            group_id:"1".to_owned(),initial_master:None
        }
    }))
    .unwrap();
    desk.state
        .output
        .replace_snapshot(EngineSnapshot {
            groups: desk.state.output.snapshot().groups.clone(),
            cue_lists: vec![list].into(),
            playback_pages: vec![PlaybackPage {
                number: 2,
                name: "House".into(),
                assignments: HashMap::from([(1, grand), (2, group), (3, cues)]),
            }]
            .into(),
            ..Default::default()
        })
        .unwrap();
    desk
}

async fn press(desk: &Desk, surface: &held::Surface, slot: u16, number: u8, pressed: bool) {
    let frame = PhoneActionFrame {
        show_id: desk.show,
        request_id: Uuid::new_v4().to_string(),
        action: PhoneAction::PlaybackButton {
            page: 2,
            slot,
            number,
            pressed,
        },
    };
    action::dispatch(&desk.state, &desk.session, frame, surface)
        .await
        .unwrap();
}

#[tokio::test]
async fn phone_close_releases_only_its_own_grand_and_group_master_flashes() {
    let desk = playback_desk();
    let output = &desk.state.output;
    let next = held::Surface::new(&desk.state, &desk.session);
    output.apply_runtime_control(Some(0.25), None).unwrap();
    for slot in [1, 2] {
        press(&desk, &desk.surface, slot, 3, true).await;
        press(&desk, &next, slot, 3, true).await;
        press(&desk, &desk.surface, slot, 3, false).await;
    }
    assert_eq!(output.render_options().grand_master, 1.);
    assert_eq!(output.group_master_flash("1"), 1.);
    drop(next);
    assert_eq!(output.render_options().grand_master, 0.25);
    assert!(!output.control_projection().grand_master_flash);
    assert_eq!(output.group_master_flash("1"), 0.);
}

#[tokio::test]
async fn editing_away_a_held_button_invalidates_the_phone_surface() {
    let desk = playback_desk();
    let output = &desk.state.output;
    let surface = held::Surface::new(&desk.state, &desk.session);
    press(&desk, &surface, 1, 3, true).await;
    assert!(!surface.reassigned());
    let mut snapshot = output.snapshot().as_ref().clone();
    Arc::make_mut(&mut snapshot.playback_pages)[0]
        .assignments
        .remove(&1);
    output.replace_snapshot(snapshot).unwrap();
    assert!(surface.reassigned());
    drop(surface);
    assert!(!output.control_projection().grand_master_flash);
}

#[tokio::test]
async fn phone_cancellation_releases_flash_and_swap_without_a_button_up() {
    let desk = playback_desk();
    let address = PlaybackAddress::new(2, 3).unwrap();
    for button in [1, 3] {
        let surface = held::Surface::new(&desk.state, &desk.session);
        press(&desk, &surface, 3, button, true).await;
        let held = desk
            .state
            .output
            .playback_runtime_status_at(address)
            .unwrap();
        assert_eq!(held.swap_active, button == 1);
        assert!(held.swap_active || held.playback.flash);
        drop(surface);
        // The runtime retires an otherwise inactive playback on release.
        let after = desk.state.output.playback_runtime_status_at(address);
        assert!(after.is_none_or(|status| !status.swap_active && !status.playback.flash));
    }
}
