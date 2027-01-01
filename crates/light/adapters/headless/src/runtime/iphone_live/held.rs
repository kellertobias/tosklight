//! One phone socket owns its temporary Playback controls, even though its session and
//! programmer are shared. Cancellation must drop this guard before a later hold is released.
use super::*;
use light_playback::PlaybackTarget;
use light_wire::v2::playback::PlaybackControlSource;
use parking_lot::Mutex;

type Key = (u8, u16, u8);

pub(super) struct Surface {
    state: AppState,
    pub(super) socket: software_playback_sources::SoftwarePlaybackSocket,
    id: Uuid,
    buttons: Mutex<HashMap<Key, (PlaybackTarget, PhoneButton)>>,
}

impl Surface {
    pub(super) fn new(state: &AppState, session: &Session) -> Self {
        Self {
            state: state.clone(),
            socket: state.software_playback_sources.open(session.desk.id),
            id: Uuid::new_v4(),
            buttons: Mutex::default(),
        }
    }

    /// The Group Master and Grand Master aggregate sources from multiple addresses.
    /// Keep a distinct control for each physical button, even across pages.
    pub(super) fn source(&self, page: u8, slot: u16, control: u16) -> PlaybackControlSource {
        PlaybackControlSource {
            surface_id: format!("remote:{}:{page}", self.id),
            control_id: (slot - 1) * 9 + control,
        }
    }

    pub(super) fn press(&self, key: Key, target: &PlaybackTarget, button: PhoneButton) {
        self.buttons
            .lock()
            .entry(key)
            .or_insert_with(|| (target.clone(), button));
    }

    pub(super) fn release(&self, key: Key) {
        self.buttons.lock().remove(&key);
    }

    /// Editing away a held assignment can remove its button before a finger-up
    /// reaches the server. Compare only the actual held bindings, never levels.
    pub(super) fn reassigned(&self) -> bool {
        let held = self.buttons.lock();
        if held.is_empty() {
            return false;
        }
        let snapshot = self.state.output.snapshot();
        held.iter()
            .any(|(&(page, slot, number), (target, button))| {
                snapshot
                    .playback_pages
                    .iter()
                    .find(|candidate| candidate.number == page)
                    .and_then(|page| page.assignments.get(&slot))
                    .is_none_or(|definition| {
                        &definition.target != target
                            || controls::button(definition, number).as_ref() != Some(button)
                    })
            })
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        if let Err(error) = software_playback_sources::close_socket(&self.state, &self.socket) {
            tracing::error!(error = %error.message, "Could not release remote Playback controls");
        }
    }
}

pub(super) fn invalidated(previous: &PhoneServerMessage, next: &PhoneServerMessage) -> bool {
    fn scope(message: &PhoneServerMessage) -> Option<(Uuid, bool)> {
        match message {
            PhoneServerMessage::Snapshot {
                show_id, locked, ..
            }
            | PhoneServerMessage::State {
                show_id, locked, ..
            } => Some((*show_id, *locked)),
            _ => None,
        }
    }
    scope(previous) != scope(next)
}
