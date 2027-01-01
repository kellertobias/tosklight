use crate::fixture_value_batch::{
    FixtureValueBatch, FixtureValueIndex, FixtureValueTiming, restamp_transient_values,
};
use crate::{GroupProgrammerValue, ProgrammerRegistry};
use light_core::{AttributeKey, AttributeValue, FixtureId, SessionId, TimedValue};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct NormalProgrammerValueTiming {
    pub fade: bool,
    pub fade_millis: Option<u64>,
    pub delay_millis: Option<u64>,
}

/// A recalled Color can reach a wheel and an LED in the same live Group.
/// Leave the Programmer Fade implicit so each head can choose its default
/// when resolved. Direct input's explicit zero always remains immediate.
pub fn preset_fade_millis(attribute: &AttributeKey, programmer_fade: u64) -> Option<u64> {
    (programmer_fade == 0 || attribute != AttributeKey::color_ref()).then_some(programmer_fade)
}

#[derive(Clone, Debug, PartialEq)]
pub enum NormalProgrammerValueMutation {
    SetFixture {
        fixture_id: FixtureId,
        attribute: AttributeKey,
        value: AttributeValue,
        timing: NormalProgrammerValueTiming,
    },
    ReleaseFixture {
        fixture_id: FixtureId,
        attribute: AttributeKey,
    },
    SetGroup {
        group_id: String,
        attribute: AttributeKey,
        value: AttributeValue,
        timing: NormalProgrammerValueTiming,
    },
    ReleaseGroup {
        group_id: String,
        attribute: AttributeKey,
    },
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct NormalPresetRecallTransition {
    pub values_changed: bool,
    pub active_context_changed: bool,
}

impl NormalPresetRecallTransition {
    pub const fn changed(self) -> bool {
        self.values_changed || self.active_context_changed
    }
}

impl ProgrammerRegistry {
    /// Apply one normal, recordable Programmer action independently of Preload capture mode.
    ///
    /// Callers provide unique addresses in operator order. The complete batch shares one Undo
    /// checkpoint, timestamp, generation advance, and application-level projection event.
    pub fn apply_normal_values(
        &self,
        session: SessionId,
        mutations: &[NormalProgrammerValueMutation],
    ) -> bool {
        self.apply_normal_values_grouped(session, mutations, None)
    }

    /// Apply one recordable Programmer action, optionally coalescing consecutive samples from
    /// the same continuous encoder gesture into the first sample's Undo checkpoint.
    pub fn apply_normal_values_grouped(
        &self,
        session: SessionId,
        mutations: &[NormalProgrammerValueMutation],
        undo_group: Option<&str>,
    ) -> bool {
        if mutations.is_empty() {
            return false;
        }
        let mutation_gate = self.mutation_gate();
        let _mutation_guard = mutation_gate.lock();
        self.close_selection_gesture(session);
        let mut states = self.state.write();
        let Some(state) = states.as_mut() else {
            return false;
        };
        let fixture_index = FixtureValueIndex::new(&state.values);
        let changed = mutations
            .iter()
            .map(|mutation| mutation_changes(state, &fixture_index, mutation, true))
            .collect::<Vec<_>>();
        drop(fixture_index);
        if !changed.iter().any(|changed| *changed) {
            return false;
        }
        let continues_group = undo_group.is_some_and(|group| {
            state
                .active_value_undo_group
                .as_ref()
                .is_some_and(|(preload_lane, existing)| *preload_lane == false && existing == group)
        });
        if !continues_group {
            state.checkpoint();
        }
        state.active_value_undo_group = undo_group.map(|group| (false, group.to_owned()));
        let changed_at = self.clock.now();
        let mut fixture_batch = FixtureValueBatch::default();
        for (mutation, changed) in mutations.iter().zip(changed) {
            if changed {
                apply_mutation(self, state, mutation, changed_at, &mut fixture_batch);
            }
        }
        let touched = fixture_batch.commit(Arc::make_mut(&mut state.values));
        restamp_transient_values(self, state, &touched, changed_at);
        state.last_activity = changed_at;
        drop(states);
        self.mark_normal_values_changed();
        true
    }

    /// Clear only recordable fixture and Group values. Preload and transient actions are not part
    /// of this boundary and remain untouched.
    pub fn clear_normal_values(&self, session: SessionId) -> bool {
        let mutation_gate = self.mutation_gate();
        let _mutation_guard = mutation_gate.lock();
        self.cancel_editor_preview(None);
        self.close_selection_gesture(session);
        let mut states = self.state.write();
        let Some(state) = states.as_mut() else {
            return false;
        };
        // Clear is an explicit touch boundary even after a neutral first sample.
        state.end_value_gesture();
        if state.values.is_empty()
            && state.group_values.is_empty()
            && state.group_release_values.is_empty()
            && state.dynamic_values.is_empty()
        {
            return false;
        }
        state.checkpoint();
        Arc::make_mut(&mut state.values).clear();
        Arc::make_mut(&mut state.group_values).clear();
        state.group_release_values.clear();
        Arc::make_mut(&mut state.dynamic_values).clear();
        state.last_activity = self.clock.now();
        drop(states);
        self.mark_normal_values_changed();
        true
    }

    /// Applies one planned Preset recall as a single normal Programmer transaction.
    ///
    /// The caller supplies unique addresses in final Programmer order. Values and active context
    /// share one checkpoint and timestamp; only a real values transition advances the retained
    /// normal-values generation.
    pub fn apply_normal_preset_recall(
        &self,
        session: SessionId,
        mutations: &[NormalProgrammerValueMutation],
        active_context: String,
    ) -> Option<NormalPresetRecallTransition> {
        let mutation_gate = self.mutation_gate();
        let _mutation_guard = mutation_gate.lock();
        self.close_selection_gesture(session);
        let mut states = self.state.write();
        let state = states.as_mut()?;
        let fixture_index = FixtureValueIndex::new(&state.values);
        let changed = mutations
            .iter()
            .map(|mutation| mutation_changes(state, &fixture_index, mutation, false))
            .collect::<Vec<_>>();
        drop(fixture_index);
        let transition = NormalPresetRecallTransition {
            values_changed: changed.iter().any(|changed| *changed),
            active_context_changed: state.active_context.as_deref() != Some(&active_context),
        };
        if !transition.changed() {
            return Some(transition);
        }
        state.checkpoint();
        let changed_at = self.clock.now();
        let mut fixture_batch = FixtureValueBatch::default();
        for (mutation, changed) in mutations.iter().zip(changed) {
            if changed {
                apply_mutation(self, state, mutation, changed_at, &mut fixture_batch);
            }
        }
        let touched = fixture_batch.commit(Arc::make_mut(&mut state.values));
        restamp_transient_values(self, state, &touched, changed_at);
        state.active_context = Some(active_context);
        state.last_activity = changed_at;
        drop(states);
        if transition.values_changed {
            self.mark_normal_values_changed();
        }
        Some(transition)
    }
}

fn mutation_changes(
    state: &crate::ProgrammerState,
    fixture_index: &FixtureValueIndex<'_>,
    mutation: &NormalProgrammerValueMutation,
    detach_reference: bool,
) -> bool {
    if detach_reference && referenced_order(state, mutation).is_some() {
        return true;
    }
    match mutation {
        NormalProgrammerValueMutation::SetFixture {
            fixture_id,
            attribute,
            value,
            timing,
        } => {
            fixture_index
                .get(*fixture_id, attribute)
                .is_none_or(|stored| !fixture_value_matches(stored, value, *timing))
                || value.programming_owner().is_some_and(|owner| {
                    fixture_index.has_independent_components(*fixture_id, owner)
                })
                || state.dynamic_values.iter().any(|stored| {
                    stored.fixture_id == *fixture_id
                        && stored.attribute == *attribute
                        && matches!(stored.value, light_dynamics::DynamicSemanticValue::Release)
                })
        }
        NormalProgrammerValueMutation::ReleaseFixture {
            fixture_id,
            attribute,
        } => {
            fixture_index.get(*fixture_id, attribute).is_some()
                || state.has_fixture_release(false, *fixture_id, attribute)
        }
        NormalProgrammerValueMutation::ReleaseGroup {
            group_id,
            attribute,
        } => {
            state
                .group_values
                .get(group_id)
                .is_some_and(|values| values.contains_key(attribute))
                || state.has_group_release(false, group_id, attribute)
        }
        NormalProgrammerValueMutation::SetGroup {
            group_id,
            attribute,
            value,
            timing,
        } => {
            state
                .group_values
                .get(group_id)
                .and_then(|values| values.get(attribute))
                .is_none_or(|stored| !group_value_matches(stored, value, *timing))
                || value.programming_owner().is_some_and(|owner| {
                    state.group_values.get(group_id).is_some_and(|values| {
                        values.keys().any(|key| {
                            light_core::programming::independent_programming_component(key, owner)
                        })
                    })
                })
                || state
                    .group_release_values
                    .iter()
                    .any(|stored| stored.group_id == *group_id && stored.attribute == *attribute)
        }
    }
}

fn fixture_value_matches(
    stored: &TimedValue,
    value: &AttributeValue,
    timing: NormalProgrammerValueTiming,
) -> bool {
    stored.value == *value
        && stored.fade == timing.fade
        && stored.fade_millis == timing.fade_millis
        && stored.delay_millis == timing.delay_millis
}

fn group_value_matches(
    stored: &GroupProgrammerValue,
    value: &AttributeValue,
    timing: NormalProgrammerValueTiming,
) -> bool {
    stored.value == *value
        && stored.fade == timing.fade
        && stored.fade_millis == timing.fade_millis
        && stored.delay_millis == timing.delay_millis
}

fn apply_mutation(
    registry: &ProgrammerRegistry,
    state: &mut crate::ProgrammerState,
    mutation: &NormalProgrammerValueMutation,
    changed_at: chrono::DateTime<chrono::Utc>,
    fixture_batch: &mut FixtureValueBatch,
) {
    if let Some(order) = referenced_order(state, mutation) {
        Arc::make_mut(&mut state.preset_provenance).remove(&order);
        Arc::make_mut(&mut state.replacement_provenance).remove(&order);
    }
    match mutation {
        NormalProgrammerValueMutation::SetFixture {
            fixture_id,
            attribute,
            value,
            timing,
        } => {
            fixture_batch.set(
                registry,
                state.priority,
                *fixture_id,
                attribute,
                value,
                fixture_timing(*timing),
                changed_at,
            );
            Arc::make_mut(&mut state.dynamic_values).retain(|stored| {
                stored.fixture_id != *fixture_id
                    || stored.attribute != *attribute
                    || !matches!(stored.value, light_dynamics::DynamicSemanticValue::Release)
            });
        }
        NormalProgrammerValueMutation::ReleaseFixture {
            fixture_id,
            attribute,
        } => {
            fixture_batch.release(*fixture_id, attribute);
            state.clear_fixture_release(false, *fixture_id, attribute);
        }
        NormalProgrammerValueMutation::SetGroup {
            group_id,
            attribute,
            value,
            timing,
        } => {
            set_group(
                registry, state, group_id, attribute, value, *timing, changed_at,
            );
            state
                .group_release_values
                .retain(|stored| stored.group_id != *group_id || stored.attribute != *attribute);
        }
        NormalProgrammerValueMutation::ReleaseGroup {
            group_id,
            attribute,
        } => {
            release_group(state, group_id, attribute);
            state.clear_group_release(false, group_id, attribute);
        }
    }
}

fn fixture_timing(timing: NormalProgrammerValueTiming) -> FixtureValueTiming {
    FixtureValueTiming {
        fade: timing.fade,
        fade_millis: timing.fade_millis,
        delay_millis: timing.delay_millis,
    }
}

fn set_group(
    registry: &ProgrammerRegistry,
    state: &mut crate::ProgrammerState,
    group_id: &str,
    attribute: &AttributeKey,
    value: &AttributeValue,
    timing: NormalProgrammerValueTiming,
    changed_at: chrono::DateTime<chrono::Utc>,
) {
    let attributes = Arc::make_mut(&mut state.group_values)
        .entry(group_id.to_owned())
        .or_default();
    if let Some(owner) = value.programming_owner() {
        attributes.retain(|key, _| {
            !light_core::programming::independent_programming_component(key, owner)
        });
    }
    attributes.insert(
        attribute.clone(),
        GroupProgrammerValue {
            value: value.clone(),
            changed_at,
            programmer_order: registry.next_programmer_order(),
            fade: timing.fade,
            fade_millis: timing.fade_millis,
            delay_millis: timing.delay_millis,
        },
    );
}

fn release_group(state: &mut crate::ProgrammerState, group_id: &str, attribute: &AttributeKey) {
    if let Some(values) = Arc::make_mut(&mut state.group_values).get_mut(group_id) {
        values.remove(attribute);
        if values.is_empty() {
            Arc::make_mut(&mut state.group_values).remove(group_id);
        }
    }
}

fn referenced_order(
    state: &crate::ProgrammerState,
    mutation: &NormalProgrammerValueMutation,
) -> Option<u64> {
    let order = match mutation {
        NormalProgrammerValueMutation::SetFixture {
            fixture_id,
            attribute,
            ..
        }
        | NormalProgrammerValueMutation::ReleaseFixture {
            fixture_id,
            attribute,
        } => state
            .values
            .iter()
            .find(|stored| stored.fixture_id == *fixture_id && stored.attribute == *attribute)
            .map(|stored| stored.programmer_order),
        NormalProgrammerValueMutation::SetGroup {
            group_id,
            attribute,
            ..
        }
        | NormalProgrammerValueMutation::ReleaseGroup {
            group_id,
            attribute,
        } => state
            .group_values
            .get(group_id)
            .and_then(|values| values.get(attribute))
            .map(|stored| stored.programmer_order),
    };
    order.filter(|order| {
        state.preset_provenance.contains_key(order)
            || state.replacement_provenance.contains_key(order)
    })
}
