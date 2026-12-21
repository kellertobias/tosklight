//! Both the server and the desktop's optimistic editor use these gesture bindings.
//! Regenerate the desktop table with cargo run -p light-programmer --example generate-keypad.
use super::*;

#[derive(serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GestureBinding {
    Command {
        text: String,
        replace: Vec<&'static str>,
    },
    Action {
        action: CommandImmediateAction,
    },
}

fn command(text: &str, replace: &[&'static str]) -> GestureBinding {
    GestureBinding::Command {
        text: text.into(),
        replace: replace.to_vec(),
    }
}

pub fn command_gesture_intent(
    state: &CommandLineState,
    key: CommandKey,
    gesture: CommandGesture,
) -> CommandGestureIntent {
    if gesture.shifted
        && gesture.kind != CommandGestureKind::Hold
        && let Some(intent) = shifted_freeze_intent(state, key)
    {
        return intent;
    }
    match gesture_binding(key, gesture) {
        Some(GestureBinding::Command { text, replace }) if replace.contains(&"*") => {
            CommandGestureIntent::Edit(edited(text, state.target))
        }
        Some(GestureBinding::Command { text, replace }) => {
            CommandGestureIntent::Edit(gesture_edit(state, &text, &replace))
        }
        Some(GestureBinding::Action { action }) => CommandGestureIntent::Immediate(action),
        None if gesture.kind == CommandGestureKind::Hold => {
            CommandGestureIntent::Key(CommandKeyIntent::NoOp)
        }
        None => CommandGestureIntent::Key(command_key_intent(state, key, CommandKeyPhase::Press)),
    }
}

pub fn gesture_binding(key: CommandKey, gesture: CommandGesture) -> Option<GestureBinding> {
    use CommandGestureKind::{Double, Hold};
    use CommandImmediateAction as Action;

    if gesture.kind == Hold {
        let action = match (key, gesture.shifted) {
            (CommandKey::Group, false) => Action::InspectGroups,
            (CommandKey::Group, true) => Action::InspectFixtures,
            (CommandKey::Record, false) => Action::RecordOptions,
            (CommandKey::Record, true) => Action::UpdateOptions,
            (CommandKey::Preload, _) => Action::InspectPreload,
            _ => return None,
        };
        return Some(GestureBinding::Action { action });
    }

    if !gesture.shifted {
        if gesture.kind == Double {
            if key == CommandKey::Off {
                return Some(GestureBinding::Action {
                    action: Action::RunningOutput,
                });
            }
            let replacement = match key {
                CommandKey::Group => Some(("DEGROUP", &["GROUP", "FIXTURE"][..])),
                CommandKey::Cue => Some(("CUELIST", &["CUE"][..])),
                CommandKey::Playback => Some(("PBK", &["PBK"][..])),
                _ => None,
            };
            if let Some((text, roots)) = replacement {
                return Some(command(text, roots));
            }
        }
        return None;
    }

    if gesture.kind == Double {
        if let CommandKey::Digit(digit) = key
            && let Some(family) = shifted_root(CommandKey::Digit(digit))
        {
            return Some(command(&format!("{family} PRESET"), &[family]));
        }
        let replacement = match key {
            CommandKey::Group => Some(("DMX", &["FIXTURE"][..])),
            CommandKey::Divide => Some(("LOAD", &["GO TO"][..])),
            CommandKey::Clear => Some(("UNFREEZE", &["FREEZE"][..])),
            _ => None,
        };
        if let Some((text, roots)) = replacement {
            return Some(command(text, roots));
        }
    }

    let action = match key {
        CommandKey::Delete => Some(Action::RunningOutput),
        CommandKey::Enter => Some(Action::Lock),
        CommandKey::Escape => Some(Action::Undo),
        CommandKey::Preload => Some(Action::ClearPreload),
        CommandKey::Align => Some(Action::AlignOff),
        _ => None,
    };
    if let Some(action) = action {
        return Some(GestureBinding::Action { action });
    }
    let replace: &[&str] = if key == CommandKey::Clear {
        &["*"]
    } else {
        &[]
    };
    shifted_root(key).map(|text| command(text, replace))
}
// FREEZE can carry multiple families. Repeated family keys are idempotent
// and switching to UNFREEZE must preserve the rest of the operator's line.
fn shifted_freeze_intent(
    state: &CommandLineState,
    key: CommandKey,
) -> Option<CommandGestureIntent> {
    let line = state.visible_text().trim();
    let mut tokens = line.split_whitespace();
    let root = tokens.next()?;
    let freeze = root.eq_ignore_ascii_case("FREEZE");
    if !freeze && !root.eq_ignore_ascii_case("UNFREEZE") {
        return None;
    }
    let text = match key {
        CommandKey::Clear if freeze => format!("UNFREEZE{}", line.get(root.len()..)?),
        CommandKey::Digit(1..=4) => {
            let family = shifted_root(key)?;
            if tokens.any(|token| token.eq_ignore_ascii_case(family)) {
                return Some(CommandGestureIntent::Key(CommandKeyIntent::NoOp));
            }
            format!("{line} {family}")
        }
        _ => return None,
    };
    Some(CommandGestureIntent::Edit(edited(text, state.target)))
}

pub fn shifted_root(key: CommandKey) -> Option<&'static str> {
    match key {
        CommandKey::Digit(0) => Some("ALL"),
        CommandKey::Digit(1) => Some("INTENSITY"),
        CommandKey::Digit(2) => Some("COLOR"),
        CommandKey::Digit(3) => Some("POSITION"),
        CommandKey::Digit(4) => Some("BEAM"),
        CommandKey::Digit(5) => Some("DYNAMICS"),
        CommandKey::Digit(6) => Some("SHAPERS"),
        CommandKey::Digit(7) => Some("FOCUS"),
        CommandKey::Digit(8) => Some("CONTROL"),
        CommandKey::Digit(9) => Some("MEDIA"),
        CommandKey::At => Some("FixAT"),
        CommandKey::Group => Some("FIXTURE"),
        CommandKey::Cue => Some("TIMECODE"),
        CommandKey::Playback => Some("MACRO"),
        CommandKey::Set => Some("ASSIGN"),
        CommandKey::Time => Some("SPD GRP"),
        CommandKey::Divide => Some("GO TO"),
        CommandKey::Off => Some("RELEASE"),
        CommandKey::Move => Some("COPY"),
        CommandKey::Record => Some("UPDATE"),
        CommandKey::Clear => Some("FREEZE"),
        _ => None,
    }
}

fn gesture_edit(state: &CommandLineState, text: &str, replace: &[&str]) -> CommandLineEdit {
    let current = state.visible_text().trim();
    let next = replace
        .iter()
        .find_map(|root| {
            let prefix = current.get(..current.len().saturating_sub(root.len()))?;
            current
                .get(prefix.len()..)?
                .eq_ignore_ascii_case(root)
                .then(|| format!("{} {text}", prefix.trim_end()).trim().to_owned())
        })
        .unwrap_or_else(|| {
            if state.pristine || matches!(current, "FIXTURE" | "GROUP") {
                text.to_owned()
            } else {
                format!("{current} {text}")
            }
        });
    edited(next, state.target)
}
