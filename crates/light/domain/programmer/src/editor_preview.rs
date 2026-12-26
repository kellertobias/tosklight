//! A temporary Dynamic source for the open editor. It exists only at the output
//! boundary, outside ProgrammerState, recording, Undo, and pending Preload values.
use crate::{ActiveDynamicSessionSource, ProgrammerRegistry, ProgrammerState};
use light_core::{FixtureId, SessionId};
use light_dynamics::{
    DynamicAddressValue, DynamicDefinition, DynamicDefinitionSnapshot, DynamicInstanceOverrides,
    DynamicReference, DynamicSemanticValue, EDITOR_PREVIEW_PROGRAMMER_ID,
};
use std::sync::Arc;
use std::time::{Duration, Instant};
use uuid::Uuid;

// Renewed once per second. Bound a lost editor even if its shared desk session stays connected.
const LEASE: Duration = Duration::from_secs(4);

#[derive(Clone)]
pub(crate) struct EditorPreview {
    owner: SessionId,
    token: Uuid,
    dynamic: Uuid,
    revision: u64,
    targets: Vec<FixtureId>,
    expires: Instant,
    source: ActiveDynamicSessionSource,
}

impl ProgrammerRegistry {
    pub fn stop_editor_preview(&self, owner: SessionId, token: Uuid) {
        let mut current = self.editor_preview.lock();
        if current
            .as_ref()
            .is_some_and(|p| p.owner == owner && p.token == token)
        {
            current.take();
        }
    }

    /// A late renewal cannot take over a newer editor or restart after Preload.
    pub fn update_editor_preview(
        &self,
        owner: SessionId,
        token: Uuid,
        definition: &DynamicDefinition,
        targets: Vec<FixtureId>,
        start: bool,
    ) -> bool {
        let _guard = self.mutation_gate.lock();
        let state = self.state.read();
        let Some(state) = state.as_ref() else {
            return false;
        };
        if state.blind
            || state.preview
            || !self.sessions.read().contains(&owner)
            || targets.is_empty()
            || definition.lanes.is_empty()
        {
            self.stop_editor_preview(owner, token);
            return false;
        }
        let now = Instant::now();
        let mut current = self.editor_preview.lock();
        if !start {
            let Some(p) = current.as_mut().filter(|p| {
                p.owner == owner
                    && p.token == token
                    && p.dynamic == definition.id
                    && p.expires > now
            }) else {
                return false;
            };
            p.expires = now + LEASE;
            if p.targets == targets && p.revision == definition.revision {
                return true;
            }
        }
        let reference = DynamicReference {
            dynamic_id: Some(definition.id),
            last_known_pool_number: definition.pool_number,
            embedded_fallback: DynamicDefinitionSnapshot {
                definition: Arc::new(definition.clone()),
            },
        };
        // Dynamic rows only store milliseconds. Give an explicit Preview press the
        // next logical tick if truncation would put it at or before an existing
        // Programmer edit. Keep the desk priority and the ordinary LTP rules.
        let now_millis = self.clock.now().timestamp_millis();
        let same_tick = state
            .values
            .iter()
            .chain(state.preload_active.iter())
            .any(|value| {
                value.changed_at.timestamp_millis() == now_millis
                    && targets.contains(&value.fixture_id)
                    && definition
                        .lanes
                        .iter()
                        .any(|lane| lane.output_owner() == value.attribute)
            });
        let changed_at_millis = u64::try_from(now_millis)
            .unwrap_or_default()
            .saturating_add(u64::from(same_tick));
        let mut rows = Vec::new();
        for &fixture_id in &targets {
            for lane in &definition.lanes {
                rows.push(DynamicAddressValue {
                    fixture_id,
                    attribute: lane.output_owner(),
                    programmer_order: self.next_programmer_order(),
                    changed_at_millis,
                    value: DynamicSemanticValue::DynamicOn {
                        instance_link: token,
                        dynamic: reference.clone(),
                        lane_id: lane.id,
                        overrides: DynamicInstanceOverrides {
                            size: 1.0,
                            speed_multiplier: Default::default(),
                            phase_offset_degrees: 0.0,
                        },
                        timing: Default::default(),
                    },
                });
            }
        }
        *current = Some(EditorPreview {
            owner,
            token,
            dynamic: definition.id,
            revision: definition.revision,
            targets,
            expires: now + LEASE,
            source: (
                EDITOR_PREVIEW_PROGRAMMER_ID,
                state.priority,
                Arc::new(rows),
                Arc::default(),
            ),
        });
        true
    }

    pub(crate) fn cancel_editor_preview(&self, owner: Option<SessionId>) {
        let mut preview = self.editor_preview.lock();
        if owner.is_none_or(|id| preview.as_ref().is_some_and(|p| p.owner == id)) {
            preview.take();
        }
    }

    pub(crate) fn output_dynamic_sources(
        &self,
        state: &ProgrammerState,
    ) -> Vec<ActiveDynamicSessionSource> {
        let mut sources = vec![(
            state.id.0,
            state.priority,
            Arc::clone(&state.dynamic_values),
            Arc::clone(&state.preload_dynamic_active),
        )];
        let mut preview = self.editor_preview.lock();
        if let Some(p) = preview.as_ref() {
            if state.blind || state.preview || p.expires <= Instant::now() {
                preview.take();
            } else {
                sources.push(p.source.clone());
            }
        }
        sources
    }
}
