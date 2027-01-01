use crate::*;
fn address(position: u16) -> PlaybackAddress {
    PlaybackAddress::new(1, position).unwrap()
}
fn test_source(position: u16) -> PlaybackControlSource {
    PlaybackControlSource {
        surface_id: "hardware:test".into(),
        control_id: position,
    }
}

fn held(address: PlaybackAddress) -> PlaybackControlKey {
    PlaybackControlKey::new(address, &test_source(address.position())).unwrap()
}

fn cue_number(value: f64) -> CueNumber {
    CueNumber::try_from_legacy_f64(value).unwrap()
}

fn value(fixture: FixtureId, attribute: &str, value: f32) -> CueChange {
    CueChange::set(
        fixture,
        AttributeKey(attribute.into()),
        AttributeValue::Normalized(value),
    )
}
fn list(cues: Vec<Cue>) -> CueList {
    CueList {
        pool_number: None,
        legacy_pool_aliases: Vec::new(),
        id: CueListId::new(),
        name: "Main".into(),
        priority: 10,
        mode: CueListMode::Sequence,
        looped: false,
        intensity_priority_mode: IntensityPriorityMode::Htp,
        wrap_mode: Some(WrapMode::Off),
        restart_mode: RestartMode::FirstCue,
        force_cue_timing: false,
        disable_cue_timing: false,
        auto_off_at_zero: false,
        auto_off_flash_release: false,
        chaser_step_millis: 1_000,
        chaser_xfade_millis: 0,
        chaser_xfade_percent: Some(0),
        speed_group: None,
        speed_multiplier: 1.0,
        cues,
    }
}
fn definition(number: impl std::fmt::Display, cue_list_id: CueListId) -> PlaybackDefinition {
    PlaybackDefinition {
        name: format!("Playback {number}"),
        target: PlaybackTarget::CueList { cue_list_id },
        buttons: [
            PlaybackButtonAction::GoMinus,
            PlaybackButtonAction::Go,
            PlaybackButtonAction::Flash,
        ],
        button_count: 3,
        fader: PlaybackFaderMode::Master,
        has_fader: true,
        footprint: PlaybackFootprint::Normal,
        go_activates: true,
        auto_off: true,
        xfade_millis: 0,
        color: "#20c997".into(),
        flash_release: FlashReleaseMode::default(),
        protect_from_swap: false,
        ignore_preload_fade: false,
        presentation_icon: None,
        presentation_image: None,
    }
}

fn contribution_level(engine: &PlaybackEngine, at: DateTime<Utc>, fixture: FixtureId) -> f32 {
    engine
        .contributions_at(at)
        .into_iter()
        .find(|value| value.fixture_id == fixture && value.attribute.is_intensity())
        .and_then(|value| value.value.normalized())
        .unwrap_or(-1.0)
}

mod automatic;
mod change_lead;
mod contribution;
mod controls;
mod cue_dynamic_sources;
mod cue_recording;
mod cue_tracking;
mod direct_projection;
mod identity;
mod macro_target;
mod master;
mod mutation;
mod preview_fork;
mod runtime;
mod scheduling;
mod source_evidence;
mod timecode_target;

mod replacement_projection;

mod timeline_transitions;
