//! Phone controls retain the original one-based binding even when a button is disabled.
use super::*;
use light_playback::{
    PlaybackButtonAction as Button, PlaybackDefinition, PlaybackFaderMode as Fader,
    PlaybackFootprint as Layout, PlaybackRuntimeStatus, PlaybackTarget,
};

pub(super) fn button(definition: &PlaybackDefinition, number: u8) -> Option<PhoneButton> {
    let action = match (number, definition.footprint) {
        (1..=3, _) if number <= definition.button_count => {
            definition.buttons[usize::from(number - 1)]
        }
        (4, Layout::Taller { upper_button } | Layout::PaneTaller { upper_button }) => upper_button,
        (4..=6, Layout::Wider { right_buttons, .. } | Layout::PaneWider { right_buttons, .. }) => {
            right_buttons[usize::from(number - 4)]
        }
        _ => return None,
    };
    let label = match action {
        Button::None => return None,
        Button::Go => "GO +",
        Button::GoMinus => "GO −",
        Button::FastForward => "FAST +",
        Button::FastRewind => "FAST −",
        Button::SelectContents => "SELECT CONTENTS",
        Button::SelectDereferenced => "SELECT FIXTURES",
        Button::PauseDynamics => "PAUSE DYNAMICS",
        Button::DynamicRestart => "RESTART",
        Button::DynamicDoubleSpeed => "DOUBLE SPEED",
        Button::DynamicHalfSpeed => "HALF SPEED",
        Button::DynamicLearnSpeed => "LEARN SPEED",
        Button::On => "ON",
        Button::Off => "OFF",
        Button::Toggle => "TOGGLE",
        Button::Flash => "FLASH",
        Button::Temp => "TEMP",
        Button::Swap => "SWAP",
        Button::Select => "SELECT",
        Button::Learn => "LEARN",
        Button::Double => "DOUBLE",
        Button::Half => "HALF",
        Button::Pause => "PAUSE",
        Button::Blackout => "BLACKOUT",
    };
    Some(PhoneButton {
        number,
        label: label.into(),
        momentary: matches!(action, Button::Flash | Button::Swap),
    })
}

pub(super) fn fader(definition: &PlaybackDefinition, number: u8) -> Option<Fader> {
    if matches!(
        definition.target,
        PlaybackTarget::Timecode { .. } | PlaybackTarget::Macro { .. }
    ) {
        return None;
    }
    match number {
        1 if definition.has_fader => Some(definition.fader),
        2 => definition.footprint.right_fader(),
        _ => None,
    }
}

pub(super) fn fader_readout(
    definition: &PlaybackDefinition,
    number: u8,
    running: Option<&PlaybackRuntimeStatus>,
    level: impl FnOnce(Fader) -> f32,
) -> Option<PhoneFader> {
    let mode = fader(definition, number)?;
    let label = match definition.target {
        PlaybackTarget::ProgrammerFade => "Programmer Fade",
        PlaybackTarget::CueFade => "Cue Fade",
        PlaybackTarget::GrandMaster => "Grand Master",
        PlaybackTarget::Group { .. } => "Group master",
        _ => match mode {
            Fader::Master => "Master",
            Fader::XFade => "X-fade",
            Fader::Temp => "Temp",
            Fader::Speed => "Speed",
            Fader::DirectBpm => "BPM",
            Fader::CenteredRelative => "Relative",
            Fader::LearnedPercentage => "Learned",
        },
    };
    // A phone writes the absolute software control. Physical pickup can be elsewhere.
    let value = if matches!(definition.target, PlaybackTarget::CueList { .. }) {
        running.map_or(0.0, |status| match mode {
            Fader::XFade => status.playback.manual_xfade_position,
            Fader::Temp => status.temporary_master,
            _ => status.playback.master,
        })
    } else {
        level(mode)
    };
    Some(PhoneFader {
        number,
        label: label.into(),
        value: value.clamp(0.0, 1.0),
    })
}
