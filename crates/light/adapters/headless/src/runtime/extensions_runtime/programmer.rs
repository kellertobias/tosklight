use super::super::{KeyOwner, file_manager, programming_interaction, read_desk_lock};
use super::*;
use light_programmer::command_line::{CommandGesture, CommandGestureKind, CommandKey};
use std::time::{Duration, Instant};

type KeyId = (String, String, &'static str);
pub(super) type PendingKeys = BTreeMap<KeyId, PendingPress>;

pub(super) struct PendingPress {
    key: ProgrammerKey,
    shifted: bool,
    session: light_core::SessionId,
    epoch: u64,
    deadline: Instant,
}

fn native_owner(host: &HostControlContext) -> KeyOwner {
    KeyOwner::Native(
        host.extension_id.clone(),
        host.extension_instance_id.clone(),
    )
}

fn key_id(host: &HostControlContext, key: ProgrammerKey) -> KeyId {
    (
        host.extension_id.clone(),
        host.extension_instance_id.clone(),
        programmer_key_name(key),
    )
}

pub(super) fn cancel_key(state: &AppState, host: &HostControlContext, key: ProgrammerKey) {
    state.extensions.cancel_pending(key_id(host, key));
}

impl ExtensionResource {
    fn cancel_pending(&self, id: KeyId) {
        self.pending.lock().remove(&id);
    }

    fn key_edge(&self, id: KeyId, press: Option<PendingPress>) -> Option<PendingPress> {
        let mut pending = self.pending.lock();
        if let Some(press) = press {
            pending.entry(id).or_insert(press);
            None
        } else {
            pending.remove(&id)
        }
    }

    #[cfg(test)]
    pub(in crate::runtime) fn expire_pending_keys(&self) {
        for press in self.pending.lock().values_mut() {
            press.deadline = Instant::now();
        }
    }
}

impl PendingPress {
    fn finish(self, state: &AppState) -> Result<(), PortError> {
        let Some(session) = state.sessions.session(self.session) else {
            return Ok(());
        };
        if !session.connected
            || self.epoch != state.integrations.osc_playback_epoch()
            || read_desk_lock(state).locked
        {
            return Ok(());
        }
        let key = application_programmer_key(self.key);
        let gesture = if Instant::now() >= self.deadline {
            CommandGesture {
                kind: CommandGestureKind::Hold,
                shifted: self.shifted,
            }
        } else {
            command_http::tap_gesture(state, &session, key, self.shifted)
        };
        dispatch_key(state, &session, self.key, gesture, Some(self.epoch))
    }
}

// Use the existing extension lifecycle poll. A release racing the deadline and
// the timer both remove the same entry before dispatch. Only one can win.
pub(super) fn poll_holds(resource: &ExtensionResource, state: &AppState) {
    if resource.pending.lock().is_empty() && !state.integrations.desk_keys().has_native_keys() {
        return;
    }
    let mut manager = resource.manager.lock();
    let snapshot = manager.snapshot();
    let connected = |extension: &str, instance: &str| {
        snapshot.instances.iter().any(|entry| {
            entry.extension_id == extension
                && entry.instance_id == instance
                && entry.health.as_ref().is_some_and(|health| {
                    matches!(health.state, light_extensions_host::ExtensionState::Running)
                })
        })
    };
    let mut pending = resource.pending.lock();
    pending.retain(|(extension, instance, _), _| connected(extension, instance));
    state.integrations.desk_keys().cancel(state, |owner| {
        matches!(owner, KeyOwner::Native(extension, instance) if !connected(extension, instance))
    });
    drop(manager);
    let now = Instant::now();
    let ready: Vec<_> = pending
        .extract_if(.., |_, press| press.deadline <= now)
        .map(|(_, press)| press)
        .collect();
    drop(pending);
    for press in ready {
        if let Err(error) = press.finish(state) {
            tracing::warn!(detail=%error.detail, "native key hold refused");
        }
    }
}

pub(super) fn apply_programmer_key(
    state: &AppState,
    session: Option<&Session>,
    host: &HostControlContext,
    key: ProgrammerKey,
    pressed: bool,
) -> Result<(), PortError> {
    if read_desk_lock(state).locked {
        cancel_key(state, host, key);
        return Err(PortError::new("desk is locked"));
    }
    let session = require_session(session, "Programmer control")?;
    let shifted = state
        .integrations
        .desk_keys()
        .shifted(session.desk.id, native_owner(host));
    if matches!(key, ProgrammerKey::PageUp | ProgrammerKey::PageDown) {
        let action = if key == ProgrammerKey::PageUp {
            "page-up"
        } else {
            "page-down"
        };
        if !state.integrations.desk_keys().edge(
            session.desk.id,
            native_owner(host),
            action,
            pressed,
        ) {
            return Ok(());
        }
        emit(
            state,
            "desk_action",
            serde_json::json!({
                "path": OSC_DESK_PATH, "desk_id":session.desk.id, "session_id":session.id,
                "action":action, "value":if pressed {"down"} else {"up"}, "source":"extension"
            }),
        );
        return Ok(());
    }
    if matches!(
        key,
        ProgrammerKey::Group | ProgrammerKey::Preload | ProgrammerKey::Record
    ) {
        let id = key_id(host, key);
        let down = pressed.then(|| {
            let millis = if key == ProgrammerKey::Record {
                2500
            } else {
                650
            };
            PendingPress {
                key,
                shifted,
                session: session.id,
                epoch: state.integrations.osc_playback_epoch(),
                deadline: Instant::now() + Duration::from_millis(millis),
            }
        });
        let press = state.extensions.key_edge(id, down);
        return press.map_or(Ok(()), |press| press.finish(state));
    }
    if !pressed {
        return Ok(());
    }
    let gesture =
        command_http::tap_gesture(state, session, application_programmer_key(key), shifted);
    dispatch_key(state, session, key, gesture, None)
}

fn dispatch_key(
    state: &AppState,
    session: &Session,
    key: ProgrammerKey,
    gesture: CommandGesture,
    epoch: Option<u64>,
) -> Result<(), PortError> {
    if gesture.kind != CommandGestureKind::Hold && !gesture.shifted {
        let action = match key {
            ProgrammerKey::Zero => "digit-0",
            ProgrammerKey::One => "digit-1",
            ProgrammerKey::Two => "digit-2",
            ProgrammerKey::Three => "digit-3",
            ProgrammerKey::Four => "digit-4",
            ProgrammerKey::Five => "digit-5",
            ProgrammerKey::Six => "digit-6",
            ProgrammerKey::Seven => "digit-7",
            ProgrammerKey::Eight => "digit-8",
            ProgrammerKey::Nine => "digit-9",
            ProgrammerKey::Point => "dot",
            ProgrammerKey::Divide => "div",
            _ => programmer_key_name(key),
        };
        if file_manager::route_control_input(state, session, action, "extension") {
            return Ok(());
        }
    }
    apply_application_programmer_key(
        state,
        session,
        application_programmer_key(key),
        true,
        Some(gesture),
        epoch,
    )
}

fn apply_application_programmer_key(
    state: &AppState,
    session: &Session,
    key: CommandKey,
    pressed: bool,
    gesture: Option<CommandGesture>,
    epoch: Option<u64>,
) -> Result<(), PortError> {
    let context = light_application::ActionContext::operator(
        session.desk.id,
        session.id.0,
        light_application::ActionSource::Extension,
    );
    let command = light_application::ProgrammingCommand::ApplyKey {
        key,
        phase: if pressed {
            light_programmer::command_line::CommandKeyPhase::Press
        } else {
            light_programmer::command_line::CommandKeyPhase::Release
        },
        gesture,
        execute_policy: light_application::ExecutionPolicy::Compatibility,
    };
    let resources =
        command_http::preload_resources::for_command(state, session, &context, &command)
            .map_err(|error| PortError::new(error.message))?;
    let _activation =
        programming_interaction::try_programming_activation(state).map_err(PortError::new)?;
    if epoch.is_some_and(|epoch| state.integrations.osc_playback_epoch() != epoch) {
        return Ok(());
    }
    let result = command_http::run_service_with_preload_resources(
        state,
        session,
        context,
        command,
        "extension",
        resources,
    )
    .map_err(|error| PortError::new(error.message))?;
    if let Some(warning) =
        command_http::publish_service_result(state, session, &result, "extension", None, None)
    {
        return Err(PortError::new(warning));
    }
    Ok(())
}

pub(super) fn apply_programmer_modifier(
    state: &AppState,
    session: Option<&Session>,
    host: &HostControlContext,
    pressed: bool,
) -> Result<(), PortError> {
    let session = require_session(session, "Programmer modifier")?;
    apply_application_programmer_key(
        state,
        session,
        light_programmer::command_line::CommandKey::Shift,
        pressed,
        None,
        None,
    )?;
    if state
        .integrations
        .desk_keys()
        .edge(session.desk.id, native_owner(host), "shift", pressed)
    {
        emit(
            state,
            "desk_action",
            serde_json::json!({
                "path":OSC_DESK_PATH, "desk_id":session.desk.id, "session_id":session.id,
                "action":if pressed {"shift-down"} else {"shift-up"}, "source":"extension"
            }),
        );
    }
    Ok(())
}

fn application_programmer_key(key: ProgrammerKey) -> light_programmer::command_line::CommandKey {
    use ProgrammerKey::*;
    use light_programmer::command_line::CommandKey as App;
    match key {
        Zero => App::Digit(0),
        One => App::Digit(1),
        Two => App::Digit(2),
        Three => App::Digit(3),
        Four => App::Digit(4),
        Five => App::Digit(5),
        Six => App::Digit(6),
        Seven => App::Digit(7),
        Eight => App::Digit(8),
        Nine => App::Digit(9),
        Plus => App::Plus,
        Minus => App::Minus,
        Point => App::Dot,
        At => App::At,
        Enter => App::Enter,
        Clear => App::Clear,
        Undo => App::Undo,
        Group => App::Group,
        Cue => App::Cue,
        Playback => App::Playback,
        Off => App::Off,
        Record => App::Record,
        Preload => App::Preload,
        Delete => App::Delete,
        Copy => App::Copy,
        Move => App::Move,
        Set => App::Set,
        Time => App::Time,
        Delay => App::Delay,
        Select => App::Select,
        Link => App::Link,
        Thru => App::Thru,
        Divide => App::Divide,
        Backspace => App::Backspace,
        Escape => App::Escape,
        Highlight => App::Highlight,
        Previous => App::Previous,
        Next => App::Next,
        All => App::All,
        EncoderPlayback => App::EncoderPlayback,
        PageUp => App::PageUp,
        PageDown => App::PageDown,
        Align => App::Align,
        Fade => App::Fade,
    }
}
