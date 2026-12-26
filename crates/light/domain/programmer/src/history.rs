use crate::selection::SelectionContext;
use crate::{ProgrammerRegistry, ProgrammerSnapshot, ProgrammerState};
use chrono::{DateTime, Utc};
use light_core::SessionId;
use std::sync::Arc;

pub(crate) const HISTORY_LIMIT: usize = 100;

impl ProgrammerState {
    pub(crate) fn end_value_gesture(&mut self) {
        self.active_value_undo_group = None;
        self.value_gesture_epoch = self.value_gesture_epoch.wrapping_add(1);
    }

    pub(crate) fn snapshot(&self) -> ProgrammerSnapshot {
        ProgrammerSnapshot {
            preset_provenance: Arc::clone(&self.preset_provenance),
            replacement_provenance: Arc::clone(&self.replacement_provenance),
            selected: self.selected.clone(),
            selection_expression: self.selection_expression.clone(),
            values: self.values.clone(),
            dynamic_values: self.dynamic_values.clone(),
            group_values: self.group_values.clone(),
            group_release_values: self.group_release_values.clone(),
            preload_pending: self.preload_pending.clone(),
            preload_active: self.preload_active.clone(),
            preload_dynamic_pending: self.preload_dynamic_pending.clone(),
            preload_dynamic_active: self.preload_dynamic_active.clone(),
            preload_group_pending: self.preload_group_pending.clone(),
            preload_group_active: self.preload_group_active.clone(),
            preload_group_release_pending: self.preload_group_release_pending.clone(),
            preload_released_colors: Arc::clone(&self.preload_released_colors),
            preload_group_release_active: self.preload_group_release_active.clone(),
            preload_playback_pending: self.preload_playback_pending.clone(),
            command_line: self.command_line.clone(),
            blind: self.blind,
            preload_capture_programmer: self.preload_capture_programmer,
            preview: self.preview,
            active_context: self.active_context.clone(),
        }
    }

    pub(crate) fn restore_snapshot(&mut self, snapshot: ProgrammerSnapshot, now: DateTime<Utc>) {
        self.preset_provenance = snapshot.preset_provenance;
        self.replacement_provenance = snapshot.replacement_provenance;
        self.selected = snapshot.selected;
        self.selection_expression = snapshot.selection_expression;
        self.values = snapshot.values;
        self.dynamic_values = snapshot.dynamic_values;
        self.group_values = snapshot.group_values;
        self.group_release_values = snapshot.group_release_values;
        self.preload_pending = snapshot.preload_pending;
        self.preload_active = snapshot.preload_active;
        self.preload_dynamic_pending = snapshot.preload_dynamic_pending;
        self.preload_dynamic_active = snapshot.preload_dynamic_active;
        self.preload_group_pending = snapshot.preload_group_pending;
        self.preload_group_active = snapshot.preload_group_active;
        self.preload_group_release_pending = snapshot.preload_group_release_pending;
        self.preload_released_colors = snapshot.preload_released_colors;
        self.preload_group_release_active = snapshot.preload_group_release_active;
        self.preload_playback_pending = snapshot.preload_playback_pending;
        self.command_line = snapshot.command_line;
        self.blind = snapshot.blind;
        self.preload_capture_programmer = snapshot.preload_capture_programmer;
        self.preview = snapshot.preview;
        self.highlight = false;
        self.active_context = snapshot.active_context;
        self.last_activity = now;
        self.end_value_gesture();
    }

    pub(crate) fn checkpoint(&mut self) {
        self.end_value_gesture();
        self.undo.push(Arc::new(self.snapshot()));
        if self.undo.len() > HISTORY_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
    }
}

impl ProgrammerRegistry {
    pub fn undo_depth(&self, _session: SessionId) -> Option<usize> {
        self.state.read().as_ref().map(|state| state.undo.len())
    }

    /// A show mutation inserted into the unified operator history invalidates snapshot redo.
    ///
    /// Show-object redo is deliberately unsupported: replaying a historical whole-object body
    /// after newer edits would violate the active show's revision boundary.
    pub fn clear_redo(&self, _session: SessionId) -> bool {
        let mutation_gate = self.mutation_gate();
        let _mutation_guard = mutation_gate.lock();
        let mut states = self.state.write();
        let Some(state) = states.as_mut() else {
            return false;
        };
        // Show-object recording is a history boundary even when there was nothing to redo.
        // Later encoder samples must not coalesce across Record/Update/selective import.
        state.end_value_gesture();
        let changed = !state.redo.is_empty();
        state.redo.clear();
        changed
    }

    pub fn undo(&self, _session: SessionId) -> bool {
        let mutation_gate = self.mutation_gate();
        let _mutation_guard = mutation_gate.lock();
        let (selected, expression, values_changed, preload_values_changed, queue_changed) = {
            let mut states = self.state.write();
            let Some(state) = states.as_mut() else {
                return false;
            };
            let Some(previous) = state.undo.pop() else {
                return false;
            };
            let values_changed = state.values != previous.values
                || state.group_values != previous.group_values
                || state.group_release_values != previous.group_release_values
                || state.dynamic_values != previous.dynamic_values
                || state.replacement_provenance != previous.replacement_provenance;
            let preload_values_changed = state.preload_pending != previous.preload_pending
                || state.preload_released_colors != previous.preload_released_colors
                || state.preload_group_pending != previous.preload_group_pending
                || state.preload_group_release_pending != previous.preload_group_release_pending
                || state.preload_dynamic_pending != previous.preload_dynamic_pending
                || state.replacement_provenance != previous.replacement_provenance;
            let queue_changed = state.preload_playback_pending != previous.preload_playback_pending;
            state.redo.push(Arc::new(state.snapshot()));
            state.restore_snapshot(Arc::unwrap_or_clone(previous), self.clock.now());
            if state.blind || state.preview {
                self.cancel_editor_preview(None);
            }
            (
                state.selected.clone(),
                state.selection_expression.clone(),
                values_changed,
                preload_values_changed,
                queue_changed,
            )
        };
        *self.selection_context.write() = SelectionContext {
            selected,
            expression,
            revision: self.next_selection_revision(),
            gesture_open: false,
        };
        if values_changed {
            self.mark_normal_values_changed();
        }
        if preload_values_changed {
            self.mark_preload_values_changed();
        }
        if queue_changed {
            self.mark_preload_playback_queue_changed();
        }
        true
    }
    pub fn redo(&self, _session: SessionId) -> bool {
        let mutation_gate = self.mutation_gate();
        let _mutation_guard = mutation_gate.lock();
        let (selected, expression, values_changed, preload_values_changed, queue_changed) = {
            let mut states = self.state.write();
            let Some(state) = states.as_mut() else {
                return false;
            };
            let Some(next) = state.redo.pop() else {
                return false;
            };
            let values_changed = state.values != next.values
                || state.group_values != next.group_values
                || state.group_release_values != next.group_release_values
                || state.dynamic_values != next.dynamic_values
                || state.replacement_provenance != next.replacement_provenance;
            let preload_values_changed = state.preload_pending != next.preload_pending
                || state.preload_released_colors != next.preload_released_colors
                || state.preload_group_pending != next.preload_group_pending
                || state.preload_group_release_pending != next.preload_group_release_pending
                || state.preload_dynamic_pending != next.preload_dynamic_pending
                || state.replacement_provenance != next.replacement_provenance;
            let queue_changed = state.preload_playback_pending != next.preload_playback_pending;
            state.undo.push(Arc::new(state.snapshot()));
            state.restore_snapshot(Arc::unwrap_or_clone(next), self.clock.now());
            if state.blind || state.preview {
                self.cancel_editor_preview(None);
            }
            (
                state.selected.clone(),
                state.selection_expression.clone(),
                values_changed,
                preload_values_changed,
                queue_changed,
            )
        };
        *self.selection_context.write() = SelectionContext {
            selected,
            expression,
            revision: self.next_selection_revision(),
            gesture_open: false,
        };
        if values_changed {
            self.mark_normal_values_changed();
        }
        if preload_values_changed {
            self.mark_preload_values_changed();
        }
        if queue_changed {
            self.mark_preload_playback_queue_changed();
        }
        true
    }
}
