use crate::{CommandLineState, CommandTarget};

mod helpers;

pub use helpers::remove_command_token;
use helpers::{
    collapse_whitespace, contains_word, ends_operator, is_selection_command, last_word_is_any,
    replace_last_word, starts_with_words, strip_prefix_word,
};

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum CommandKeyPhase {
    Press,
    Release,
}

impl TryFrom<&str> for CommandKeyPhase {
    type Error = ();

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "press" => Ok(Self::Press),
            "release" => Ok(Self::Release),
            _ => Err(()),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum CommandKey {
    Set,
    Group,
    Cue,
    Playback,
    Off,
    Undo,
    Clear,
    Delete,
    Move,
    Copy,
    Thru,
    Divide,
    Backspace,
    At,
    Enter,
    Preload,
    Record,
    Escape,
    Shift,
    Time,
    Delay,
    Link,
    Select,
    Highlight,
    Previous,
    Next,
    All,
    EncoderPlayback,
    PageUp,
    PageDown,
    Align,
    Fade,
    Plus,
    Minus,
    Dot,
    Digit(u8),
}

impl TryFrom<&str> for CommandKey {
    type Error = ();

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        if value.len() == 1
            && let Some(digit) = value.as_bytes()[0].checked_sub(b'0')
            && digit <= 9
        {
            return Ok(Self::Digit(digit));
        }
        match value {
            "SET" => Ok(Self::Set),
            "GRP" => Ok(Self::Group),
            "CUE" => Ok(Self::Cue),
            "PBK" | "PLAYBACK" => Ok(Self::Playback),
            "OFF" => Ok(Self::Off),
            "UND" => Ok(Self::Undo),
            "CLR" => Ok(Self::Clear),
            "DEL" => Ok(Self::Delete),
            "MOV" => Ok(Self::Move),
            "CPY" => Ok(Self::Copy),
            "TRU" => Ok(Self::Thru),
            "DIV" => Ok(Self::Divide),
            "BACKSPACE" => Ok(Self::Backspace),
            "AT" => Ok(Self::At),
            "ENT" => Ok(Self::Enter),
            "PRE" => Ok(Self::Preload),
            "REC" => Ok(Self::Record),
            "ESC" => Ok(Self::Escape),
            "SHIFT" => Ok(Self::Shift),
            "TIME" => Ok(Self::Time),
            "DELAY" => Ok(Self::Delay),
            "LINK" => Ok(Self::Link),
            "SELECT" => Ok(Self::Select),
            "HIGH" => Ok(Self::Highlight),
            "PREV" => Ok(Self::Previous),
            "NEXT" => Ok(Self::Next),
            "ALL" => Ok(Self::All),
            "ENC" => Ok(Self::EncoderPlayback),
            "PGUP" => Ok(Self::PageUp),
            "PGDN" => Ok(Self::PageDown),
            "ALIGN" => Ok(Self::Align),
            "FADE" => Ok(Self::Fade),
            "+" => Ok(Self::Plus),
            "-" => Ok(Self::Minus),
            "." => Ok(Self::Dot),
            _ => Err(()),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CommandLineEdit {
    pub text: String,
    pub target: CommandTarget,
    pub pristine: bool,
    pub execute: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CommandKeyIntent {
    NoOp,
    Edit(CommandLineEdit),
    Clear,
    Undo,
    Preload,
    Shift { pressed: bool },
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum CommandGestureKind {
    Regular,
    Double,
    Hold,
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct CommandGesture {
    pub kind: CommandGestureKind,
    pub shifted: bool,
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CommandImmediateAction {
    AlignOff,
    ClearPreload,
    InspectFixtures,
    InspectGroups,
    InspectPreload,
    Lock,
    RecordOptions,
    RunningOutput,
    Undo,
    UpdateOptions,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CommandGestureIntent {
    Key(CommandKeyIntent),
    Edit(CommandLineEdit),
    Immediate(CommandImmediateAction),
}

/// A gesture describes a press only. Some controllers repeat the same metadata on
/// both edges. Resolve the physical phase before preflight or any side effects.
pub fn command_input_intent(
    state: &CommandLineState,
    key: CommandKey,
    phase: CommandKeyPhase,
    gesture: Option<CommandGesture>,
) -> CommandGestureIntent {
    if phase == CommandKeyPhase::Press
        && key != CommandKey::Shift
        && let Some(gesture) = gesture
    {
        return command_gesture_intent(state, key, gesture);
    }
    CommandGestureIntent::Key(command_key_intent(state, key, phase))
}

mod gestures;
pub use gestures::{GestureBinding, command_gesture_intent, gesture_binding, shifted_root};

pub fn command_key_intent(
    state: &CommandLineState,
    key: CommandKey,
    phase: CommandKeyPhase,
) -> CommandKeyIntent {
    if key == CommandKey::Shift {
        return CommandKeyIntent::Shift {
            pressed: phase == CommandKeyPhase::Press,
        };
    }
    if phase == CommandKeyPhase::Release {
        return CommandKeyIntent::NoOp;
    }
    match key {
        CommandKey::Clear => CommandKeyIntent::Clear,
        CommandKey::Undo => CommandKeyIntent::Undo,
        CommandKey::Preload => CommandKeyIntent::Preload,
        CommandKey::Escape => CommandKeyIntent::Edit(default_edit(state.target)),
        CommandKey::Record => CommandKeyIntent::Edit(toggle_record(state)),
        CommandKey::Enter => CommandKeyIntent::Edit(enter_edit(state)),
        _ => CommandKeyIntent::Edit(edit_text(state, key)),
    }
}

fn default_edit(target: CommandTarget) -> CommandLineEdit {
    CommandLineEdit {
        text: target.as_str().to_owned(),
        target,
        pristine: true,
        execute: false,
    }
}

/// A pending subset has not yet been applied by a Group tile. Only selection
/// tokens may reach Enter through REC. In particular, DIV in a value command
/// separates components and must never commit a pending look.
pub fn pending_record_subset(state: &CommandLineState) -> bool {
    if state.pristine || state.pending_choice.is_some() {
        return false;
    }
    let mut subset = false;
    for word in state.visible_text().split_whitespace() {
        let upper = word.to_ascii_uppercase();
        match upper.as_str() {
            "DIV" | "OFFSET" => subset = true,
            "FIXTURE" | "FIXTURES" | "CHANNEL" | "CHANNELS" | "GROUP" | "DEGROUP" | "DEGRP"
            | "THRU" | "+" | "-" | "." => {}
            _ if upper
                .trim_start_matches(['F', 'G'])
                .chars()
                .all(|ch| ch.is_ascii_digit() || ch == '.') => {}
            _ => return false,
        }
    }
    subset
}

fn toggle_record(state: &CommandLineState) -> CommandLineEdit {
    let text = state.visible_text().trim();
    let next = if let Some(remainder) = strip_prefix_word(text, "RECORD") {
        if remainder.is_empty() {
            state.target.as_str().to_owned()
        } else {
            remainder.to_owned()
        }
    } else {
        "RECORD ".into()
    };
    CommandLineEdit {
        pristine: next.eq_ignore_ascii_case(state.target.as_str()),
        text: next,
        target: state.target,
        execute: false,
    }
}

fn enter_edit(state: &CommandLineState) -> CommandLineEdit {
    let opposite = match state.target {
        CommandTarget::Fixture => CommandTarget::Group,
        CommandTarget::Group => CommandTarget::Fixture,
    };
    if !state.pristine && state.visible_text().trim().eq_ignore_ascii_case("DEGROUP") {
        return default_edit(opposite);
    }
    CommandLineEdit {
        text: state.visible_text().to_owned(),
        target: state.target,
        pristine: state.pristine,
        execute: true,
    }
}

fn edit_text(state: &CommandLineState, key: CommandKey) -> CommandLineEdit {
    let command = state.visible_text();
    if key == CommandKey::Backspace {
        if state.pristine {
            return default_edit(state.target);
        }
        let next = remove_command_token(command);
        if next.is_empty() {
            return default_edit(state.target);
        }
        return CommandLineEdit {
            text: next,
            target: state.target,
            pristine: false,
            execute: false,
        };
    }

    if state.pristine {
        if let CommandKey::Digit(digit) = key {
            return edited(
                format!("{}{}", short_target(state.target), digit),
                state.target,
            );
        }
        if key == CommandKey::Group {
            let opposite = match state.target {
                CommandTarget::Fixture => CommandTarget::Group,
                CommandTarget::Group => CommandTarget::Fixture,
            };
            return edited(opposite.as_str().to_owned(), state.target);
        }
        if let Some(root) = root_token(key) {
            return edited(root.to_owned(), state.target);
        }
    }

    let selection_command = is_selection_command(command);
    if key == CommandKey::Group && selection_command && ends_operator(command) {
        let override_target = match state.target {
            CommandTarget::Fixture => CommandTarget::Group,
            CommandTarget::Group => CommandTarget::Fixture,
        };
        return edited(
            format!("{} {}", command.trim_end(), short_target(override_target)),
            state.target,
        );
    }
    if key == CommandKey::Group && last_word_is_any(command, &["GROUP", "G", "F"]) {
        return edited(replace_last_word(command, "DEGROUP"), state.target);
    }
    if key == CommandKey::Cue && last_word_is_any(command, &["CUE"]) {
        return edited(replace_last_word(command, "CUELIST"), state.target);
    }
    if key == CommandKey::Playback && last_word_is_any(command, &["PBK"]) {
        return edited(command.to_owned(), state.target);
    }
    if key == CommandKey::At && last_word_is_any(command, &["AT"]) {
        let mut edit = edited(replace_last_word(command, "AT 100"), state.target);
        edit.execute = true;
        return edit;
    }
    if key == CommandKey::Dot && starts_with_words(command, &["SPD", "GRP"]) {
        return edited(format!("{command},"), state.target);
    }
    if key == CommandKey::Dot
        && let Some(prefix) = command.trim_end().strip_suffix('.')
    {
        let without_dot = prefix.trim_end();
        let mut edit = edited(
            format!("{without_dot} AT 0").trim().to_owned(),
            state.target,
        );
        edit.execute = true;
        return edit;
    }
    if key == CommandKey::Time && last_word_is_any(command, &["TIME"]) {
        return edited(replace_last_word(command, "DELAY"), state.target);
    }
    if key == CommandKey::Divide && last_word_is_any(command, &["DIV"]) {
        return edited(replace_last_word(command, "OFFSET"), state.target);
    }

    let update = command.trim();
    if key == CommandKey::Minus && update.eq_ignore_ascii_case("UPDATE") {
        return edited("UPDATE TRACKED".into(), state.target);
    }
    if key == CommandKey::Plus && update.eq_ignore_ascii_case("UPDATE") {
        return edited("UPDATE ALL".into(), state.target);
    }
    if key == CommandKey::Plus && update.eq_ignore_ascii_case("UPDATE ALL") {
        return edited("UPDATE KNOWN".into(), state.target);
    }

    let token = command_token(key);
    let spaced = matches!(
        key,
        CommandKey::Group
            | CommandKey::Cue
            | CommandKey::Playback
            | CommandKey::Delete
            | CommandKey::Move
            | CommandKey::Copy
            | CommandKey::Thru
            | CommandKey::Divide
            | CommandKey::Set
            | CommandKey::At
            | CommandKey::Time
            | CommandKey::Delay
            | CommandKey::Link
            | CommandKey::Select
            | CommandKey::Plus
            | CommandKey::Minus
    );
    if let CommandKey::Digit(digit) = key
        && ["GROUP", "FIXTURE"]
            .iter()
            .any(|target| command.trim().eq_ignore_ascii_case(target))
    {
        let prefix = if command.trim().eq_ignore_ascii_case("GROUP") {
            'G'
        } else {
            'F'
        };
        return edited(format!("{prefix}{digit}"), state.target);
    }
    let selection_continuation = (selection_command || command.trim() == "+")
        && ends_operator(command)
        && !contains_word(command, "AT");
    let next_token = match key {
        CommandKey::Digit(digit) if selection_continuation => {
            format!("{}{}", short_target(state.target), digit)
        }
        CommandKey::Digit(digit) if last_word_is_any(command, &["F", "G"]) => digit.to_string(),
        CommandKey::Digit(digit)
            if command
                .trim_end()
                .chars()
                .next_back()
                .is_some_and(|character| {
                    character.is_ascii_alphabetic() || matches!(character, '+' | '-')
                }) =>
        {
            format!(" {digit}")
        }
        _ => token,
    };
    let combined =
        if matches!(key, CommandKey::Digit(_)) && selection_continuation && command.trim() != "+" {
            format!("{} {next_token}", command.trim_end())
        } else if spaced {
            format!("{command} {next_token}")
        } else {
            format!("{command}{next_token}")
        };
    edited(collapse_whitespace(&combined), state.target)
}

fn edited(text: String, target: CommandTarget) -> CommandLineEdit {
    CommandLineEdit {
        text,
        target,
        pristine: false,
        execute: false,
    }
}

pub fn root_token(key: CommandKey) -> Option<&'static str> {
    match key {
        CommandKey::Cue => Some("CUE"),
        CommandKey::Playback => Some("PBK"),
        CommandKey::Off => Some("OFF"),
        CommandKey::Delete => Some("DELETE"),
        CommandKey::Move => Some("MOVE"),
        CommandKey::Copy => Some("COPY"),
        CommandKey::Set => Some("SET"),
        CommandKey::At => Some("AT"),
        CommandKey::Time => Some("TIME"),
        CommandKey::Link => Some("LINK"),
        CommandKey::Select => Some("SELECT"),
        CommandKey::Plus => Some("+"),
        CommandKey::Minus => Some("-"),
        CommandKey::Dot => Some("."),
        _ => None,
    }
}

pub fn command_token(key: CommandKey) -> String {
    match key {
        CommandKey::Group => "GROUP".into(),
        CommandKey::Cue => "CUE".into(),
        CommandKey::Playback => "PBK".into(),
        CommandKey::Off => "OFF".into(),
        CommandKey::Delete => "DELETE".into(),
        CommandKey::Move => "MOVE".into(),
        CommandKey::Copy => "COPY".into(),
        CommandKey::Thru => "THRU".into(),
        CommandKey::Divide => "DIV".into(),
        CommandKey::Set => "SET".into(),
        CommandKey::At => "AT".into(),
        CommandKey::Time => "TIME".into(),
        CommandKey::Delay => "DELAY".into(),
        CommandKey::Link => "LINK".into(),
        CommandKey::Select => "SELECT".into(),
        CommandKey::Plus => "+".into(),
        CommandKey::Minus => "-".into(),
        CommandKey::Dot => ".".into(),
        CommandKey::Digit(digit) => digit.to_string(),
        _ => String::new(),
    }
}

fn short_target(target: CommandTarget) -> char {
    match target {
        CommandTarget::Fixture => 'F',
        CommandTarget::Group => 'G',
    }
}

#[cfg(test)]
#[path = "command_line/tests.rs"]
mod tests;
