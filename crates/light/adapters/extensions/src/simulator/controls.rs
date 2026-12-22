use std::collections::BTreeMap;

use light_extensions_contract::{
    CanonicalControlIntent, FadeTarget, HighlightControlAction, ModifierKey, NavigationAction,
    PlaybackControl, ProgrammerKey, SpeedGroupControl,
};

use crate::{ControlDeclaration, ControlKind};

/// The control surface the simulator offers while it is being assembled. It
/// carries both halves an extension has to declare: the controls the desk shows
/// on the simulated panel, and the intent each one fires when an operator hits
/// it.
struct ControlSheet {
    controls: Vec<ControlDeclaration>,
    bindings: BTreeMap<String, CanonicalControlIntent>,
}

impl ControlSheet {
    /// Records one control under an id and says what pressing or turning it
    /// means to the desk.
    fn add(&mut self, id: String, kind: ControlKind, intent: CanonicalControlIntent) {
        self.controls.push(ControlDeclaration {
            id: id.clone(),
            kind,
        });
        self.bindings.insert(id, intent);
    }
}

/// Lays out the keypad half of the simulated desk: Record and Shift, the digits
/// and operators an operator types on the command line, and the Menu key that
/// leaves the command line for navigation.
fn add_programmer_keys(sheet: &mut ControlSheet) {
    sheet.add(
        "programmer-record".into(),
        ControlKind::Button,
        CanonicalControlIntent::ProgrammerKey {
            key: ProgrammerKey::Record,
        },
    );
    sheet.add(
        "programmer-shift".into(),
        ControlKind::Button,
        CanonicalControlIntent::Modifier {
            modifier: ModifierKey::Shift,
        },
    );
    for (name, key) in [
        ("digit-0", ProgrammerKey::Zero),
        ("digit-1", ProgrammerKey::One),
        ("digit-2", ProgrammerKey::Two),
        ("digit-3", ProgrammerKey::Three),
        ("digit-4", ProgrammerKey::Four),
        ("digit-5", ProgrammerKey::Five),
        ("digit-6", ProgrammerKey::Six),
        ("digit-7", ProgrammerKey::Seven),
        ("digit-8", ProgrammerKey::Eight),
        ("digit-9", ProgrammerKey::Nine),
        ("plus", ProgrammerKey::Plus),
        ("minus", ProgrammerKey::Minus),
        ("dot", ProgrammerKey::Point),
        ("at", ProgrammerKey::At),
        ("enter", ProgrammerKey::Enter),
        ("clear", ProgrammerKey::Clear),
        ("undo", ProgrammerKey::Undo),
        ("group", ProgrammerKey::Group),
        ("cue", ProgrammerKey::Cue),
        ("playback", ProgrammerKey::Playback),
        ("off", ProgrammerKey::Off),
        ("preload", ProgrammerKey::Preload),
        ("del", ProgrammerKey::Delete),
        ("cpy", ProgrammerKey::Copy),
        ("mov", ProgrammerKey::Move),
        ("set", ProgrammerKey::Set),
        ("time", ProgrammerKey::Time),
        ("delay", ProgrammerKey::Delay),
        ("link", ProgrammerKey::Link),
        ("select", ProgrammerKey::Select),
        ("thru", ProgrammerKey::Thru),
        ("div", ProgrammerKey::Divide),
        ("backspace", ProgrammerKey::Backspace),
        ("escape", ProgrammerKey::Escape),
        ("prog-playback", ProgrammerKey::EncoderPlayback),
        ("page-up", ProgrammerKey::PageUp),
        ("page-down", ProgrammerKey::PageDown),
        ("align", ProgrammerKey::Align),
        ("fade", ProgrammerKey::Fade),
    ] {
        sheet.add(
            format!("programmer-{name}"),
            ControlKind::Button,
            CanonicalControlIntent::ProgrammerKey { key },
        );
    }
    sheet.add(
        "programmer-diff".into(),
        ControlKind::Button,
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Diff,
        },
    );
    for (name, key) in [
        ("preload", ProgrammerKey::Preload),
        ("record", ProgrammerKey::Record),
        ("group", ProgrammerKey::Group),
    ] {
        sheet.add(
            format!("programmer-{name}-cancel"),
            ControlKind::Button,
            CanonicalControlIntent::CancelKey { key },
        );
    }
    for target in [FadeTarget::Programmer, FadeTarget::Cue, FadeTarget::Release] {
        sheet.add(
            format!("programmer-{}", target.path()),
            ControlKind::AbsoluteEncoder,
            CanonicalControlIntent::FadeTime { target },
        );
    }
    sheet.add(
        "programmer-menu".into(),
        ControlKind::Button,
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Menu,
        },
    );
}

/// Lays out the wheels and the movement keys beside them: the six encoders,
/// each of which also presses, the four cursor keys, and the Highlight keys an
/// operator uses to walk through the current selection.
fn add_encoders_and_navigation(sheet: &mut ControlSheet) {
    for index in 1..=6 {
        let intent = CanonicalControlIntent::Encoder { index };
        sheet.add(
            format!("encoder-{index}-turn"),
            ControlKind::RelativeEncoder,
            intent.clone(),
        );
        sheet.add(
            format!("encoder-{index}-secondary"),
            ControlKind::RelativeEncoder,
            CanonicalControlIntent::SecondaryEncoder { index },
        );
        sheet.add(
            format!("encoder-{index}-press"),
            ControlKind::Button,
            intent,
        );
    }
    for (name, action) in [
        ("press", NavigationAction::Press),
        ("up", NavigationAction::Up),
        ("down", NavigationAction::Down),
        ("left", NavigationAction::Left),
        ("right", NavigationAction::Right),
    ] {
        sheet.add(
            format!("navigation-{name}"),
            ControlKind::Button,
            CanonicalControlIntent::Navigation { action },
        );
    }
    for (name, action) in [
        ("toggle", HighlightControlAction::Toggle),
        ("previous", HighlightControlAction::Previous),
        ("next", HighlightControlAction::Next),
        ("all", HighlightControlAction::All),
    ] {
        sheet.add(
            format!("highlight-{name}"),
            ControlKind::Button,
            CanonicalControlIntent::Highlight { action },
        );
    }
}

/// Lays out the playback wing: ninety-six slots on the current page, each with
/// three buttons and a motorised master fader, plus the five speed groups with
/// their tap button and absolute BPM encoder.
fn add_playback_and_speed_groups(sheet: &mut ControlSheet) {
    for slot in 1..=96 {
        for (number, control) in [
            (1, PlaybackControl::ButtonOne),
            (2, PlaybackControl::ButtonTwo),
            (3, PlaybackControl::ButtonThree),
        ] {
            sheet.add(
                format!("page-playback-{slot}-button-{number}"),
                ControlKind::Button,
                CanonicalControlIntent::PlaybackCurrent { slot, control },
            );
        }
        sheet.add(
            format!("page-playback-{slot}-fader"),
            ControlKind::MotorFader,
            CanonicalControlIntent::PlaybackCurrent {
                slot,
                control: PlaybackControl::Master,
            },
        );
    }
    for (index, group) in ['A', 'B', 'C', 'D', 'E'].into_iter().enumerate() {
        let number = index + 1;
        sheet.add(
            format!("speed-group-{number}-button"),
            ControlKind::Button,
            CanonicalControlIntent::SpeedGroup {
                group,
                control: SpeedGroupControl::Tap,
            },
        );
        sheet.add(
            format!("speed-group-{number}-encoder"),
            ControlKind::AbsoluteEncoder,
            CanonicalControlIntent::SpeedGroup {
                group,
                control: SpeedGroupControl::Bpm,
            },
        );
    }
}

/// Builds the full simulated control surface so the desk treats the simulator
/// exactly like an attached hardware panel.
pub fn simulator_controls() -> (
    Vec<ControlDeclaration>,
    BTreeMap<String, CanonicalControlIntent>,
) {
    let mut sheet = ControlSheet {
        controls: Vec::new(),
        bindings: BTreeMap::new(),
    };
    add_programmer_keys(&mut sheet);
    add_encoders_and_navigation(&mut sheet);
    add_playback_and_speed_groups(&mut sheet);
    (sheet.controls, sheet.bindings)
}
