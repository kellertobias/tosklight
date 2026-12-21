//! A desk sees one physical edge even when two surfaces hold the same key.
//! Losing the last owner cancels a page gesture without committing a step.
use super::*;

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub(in crate::runtime) enum KeyOwner {
    Osc(SocketAddr),
    Native(String, String),
}

#[derive(Clone, Default)]
pub(in crate::runtime) struct HeldDeskKeys {
    held: Arc<Mutex<HashSet<(Uuid, KeyOwner, &'static str)>>>,
}

impl HeldDeskKeys {
    pub(in crate::runtime) fn edge(
        &self,
        desk: Uuid,
        owner: KeyOwner,
        key: &'static str,
        pressed: bool,
    ) -> bool {
        let mut held = self.held.lock();
        let other = |(id, source, name): &(Uuid, KeyOwner, &'static str)| {
            *id == desk && *name == key && *source != owner
        };
        let shared = held.iter().any(other);
        let id = (desk, owner, key);
        let changed = if pressed {
            held.insert(id)
        } else {
            held.remove(&id)
        };
        changed && !shared
    }

    pub(in crate::runtime) fn shifted(&self, desk: Uuid, owner: KeyOwner) -> bool {
        self.held.lock().contains(&(desk, owner, "shift"))
    }

    pub(in crate::runtime) fn has_native_keys(&self) -> bool {
        self.held
            .lock()
            .iter()
            .any(|(_, owner, _)| matches!(owner, KeyOwner::Native(..)))
    }

    pub(in crate::runtime) fn cancel(&self, state: &AppState, lost: impl Fn(&KeyOwner) -> bool) {
        let mut held = self.held.lock();
        let cancelled = held
            .extract_if(|(_, owner, _)| lost(owner))
            .map(|(desk, _, key)| (desk, key))
            .collect::<HashSet<_>>();
        for (desk, key) in cancelled {
            if held.iter().any(|(id, _, name)| *id == desk && *name == key) {
                continue;
            }
            let action = if key == "shift" { "shift-up" } else { key };
            emit(
                state,
                "desk_action",
                serde_json::json!({
                    "desk_id":desk, "action":action, "value":"cancel", "source":"disconnect"
                }),
            );
        }
    }
}
