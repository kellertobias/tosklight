use super::model::{
    HighlightAction, HighlightFixture, HighlightOutputLayer, HighlightTransition,
    is_duplicate_osc_action,
};
use super::operations::{
    ActionContext, apply_action, output_fixture_ids, output_layers, reconcile_capture_mode,
    response, restore_live_output,
};
use super::selection::synchronize_actual_selection;
use super::state::{HighlightRuntime, OperatorState, RecentHighlightActions};
use crate::{GroupDefinition, ProgrammerSelection};
use light_core::{AttributeKey, FixtureId};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Instant;
use uuid::Uuid;

#[derive(Default)]
pub struct HighlightRegistry {
    runtime: Mutex<HighlightRuntime>,
    recent_actions: Mutex<RecentHighlightActions>,
    action_clock: Option<Arc<dyn Fn() -> Instant + Send + Sync>>,
}

impl HighlightRegistry {
    /// A registry-owned monotonic clock for deterministic integration hosts.
    /// Default registries retain the system Instant clock and allocate no clock object.
    pub fn with_action_clock(clock: Arc<dyn Fn() -> Instant + Send + Sync>) -> Self {
        Self {
            action_clock: Some(clock),
            ..Self::default()
        }
    }

    /// Apply an operator-facing action with one repeat guard shared by REST, software, OSC, and
    /// attached hardware. The guard belongs here so two adapters cannot advance the actual
    /// selection independently during a single physical press.
    #[allow(clippy::too_many_arguments)]
    pub fn action_guarded(
        &self,
        desk_id: Uuid,
        action: HighlightAction,
        current_selection: &ProgrammerSelection,
        valid_fixtures: &[HighlightFixture],
        groups: &HashMap<String, GroupDefinition>,
        capture_only: bool,
    ) -> HighlightTransition {
        let received_at = self
            .action_clock
            .as_ref()
            .map_or_else(Instant::now, |clock| clock());
        let key = desk_id;
        let mut recent_actions = self.recent_actions.lock();
        if is_duplicate_osc_action(
            recent_actions
                .get(&key)
                .map(|(previous, previous_at)| (*previous, *previous_at)),
            action,
            received_at,
        ) {
            drop(recent_actions);
            return self.status(current_selection, valid_fixtures, groups, capture_only);
        }
        let transition = self.action(
            action,
            current_selection,
            valid_fixtures,
            groups,
            capture_only,
        );
        recent_actions.insert(key, (action.osc_dedupe_key(), received_at));
        transition
    }

    pub fn action(
        &self,
        action: HighlightAction,
        current_selection: &ProgrammerSelection,
        valid_fixtures: &[HighlightFixture],
        groups: &HashMap<String, GroupDefinition>,
        capture_only: bool,
    ) -> HighlightTransition {
        // Stage the whole transition so a failure part-way cannot partially toggle HIGH or move
        // the programmer selection.
        let mut live_runtime = self.runtime.lock();
        let mut runtime = live_runtime.clone();
        let mut operator = std::mem::take(&mut runtime.operator);
        let mut working_selection =
            synchronize_actual_selection(&mut operator, current_selection, valid_fixtures, groups);
        let context = ActionContext {
            valid_fixtures,
            groups,
            capture_only,
        };
        reconcile_capture_mode(&mut operator, &context);
        operator.message = None;
        if let Some(action_selection) = apply_action(&mut operator, action, &context) {
            working_selection = Some(action_selection);
        }
        let transition =
            build_transition(&operator, valid_fixtures, capture_only, working_selection);
        runtime.operator = operator;
        *live_runtime = runtime;
        transition
    }

    /// ALL can restore a step until a different selection replaces an unlit
    /// basis. While HIGH is on, its original selection remains frozen.
    pub fn can_restore_selection(&self, selection_revision: u64) -> bool {
        let operator = &self.runtime.lock().operator;
        operator.stepping
            && (operator.active || operator.observed_selection_revision == Some(selection_revision))
    }

    /// The full frozen HIGH basis, independent of Programmer changes, temporary output
    /// suppression and Patch Preview. A stepped look cannot be released as a single lamp.
    pub fn whole_target(&self) -> Vec<FixtureId> {
        self.highlight_target().1
    }

    /// Read the toggle and addressable target under the same lock.
    pub fn highlight_target(&self) -> (bool, Vec<FixtureId>) {
        let runtime = self.runtime.lock();
        let operator = &runtime.operator;
        let target = if operator.active && !operator.stepping {
            operator.remembered.clone()
        } else {
            Vec::new()
        };
        (operator.active, target)
    }

    /// Retarget HIGH directly, without projecting an intermediate Off or operating on
    /// the previous Programmer selection. Explicit targets are not repeated key presses.
    pub fn target(
        &self,
        fixtures: &[FixtureId],
        active: bool,
        valid_fixtures: &[HighlightFixture],
        groups: &HashMap<String, GroupDefinition>,
        capture_only: bool,
    ) -> Option<HighlightTransition> {
        if fixtures.is_empty()
            || (active && capture_only)
            || !fixtures
                .iter()
                .all(|id| valid_fixtures.iter().any(|item| item.fixture_id == *id))
        {
            return None;
        }
        let mut runtime = self.runtime.lock();
        let operator = &mut runtime.operator;
        let context = ActionContext {
            valid_fixtures,
            groups,
            capture_only,
        };
        let write = if active {
            let write = super::operations::static_selection(fixtures.to_vec());
            *operator = OperatorState {
                remembered: write.selected.clone(),
                remembered_expression: write.expression.clone(),
                ..Default::default()
            };
            apply_action(operator, HighlightAction::On, &context);
            Some(write)
        } else {
            if !operator.active || operator.stepping || operator.remembered != fixtures {
                return None;
            }
            apply_action(operator, HighlightAction::Off, &context);
            None
        };
        Some(build_transition(
            operator,
            valid_fixtures,
            capture_only,
            write,
        ))
    }

    pub fn status(
        &self,
        current_selection: &ProgrammerSelection,
        valid_fixtures: &[HighlightFixture],
        groups: &HashMap<String, GroupDefinition>,
        capture_only: bool,
    ) -> HighlightTransition {
        let mut runtime = self.runtime.lock();
        let mut operator = std::mem::take(&mut runtime.operator);
        let working_selection =
            synchronize_actual_selection(&mut operator, current_selection, valid_fixtures, groups);
        let context = ActionContext {
            valid_fixtures,
            groups,
            capture_only,
        };
        reconcile_capture_mode(&mut operator, &context);
        restore_live_output(&mut operator, &context);
        let transition =
            build_transition(&operator, valid_fixtures, capture_only, working_selection);
        runtime.operator = operator;
        transition
    }

    /// Acknowledge the programmer selection revision written by one of this registry's own
    /// PREV/NEXT/ALL transitions. The next status call therefore does not mistake it for an
    /// external operator selection. While HIGH remains active, later external revisions are
    /// observed without replacing the frozen activation basis.
    pub fn acknowledge_internal_selection(&self, desk_id: Uuid, selection: &ProgrammerSelection) {
        let _ = desk_id;
        self.runtime.lock().operator.observed_selection_revision = Some(selection.revision);
    }

    /// Suppress temporary look attributes for exact fixture addresses explicitly authored in the
    /// normal Programmer during the current Highlight activation.
    pub fn mark_explicit_fixture_attributes(
        &self,
        desk_id: Uuid,
        touched: impl IntoIterator<Item = (FixtureId, AttributeKey)>,
    ) -> bool {
        let _ = desk_id;
        let mut runtime = self.runtime.lock();
        let operator = &mut runtime.operator;
        if !operator.active {
            return false;
        }
        let focused = if operator.stepping {
            operator.active_fixture.into_iter().collect::<HashSet<_>>()
        } else {
            operator.remembered.iter().copied().collect()
        };
        let mut changed = false;
        for (fixture_id, attribute) in touched {
            if focused.contains(&fixture_id) {
                changed |= operator
                    .explicit_attributes
                    .entry(fixture_id)
                    .or_default()
                    .insert(attribute);
            }
        }
        changed
    }

    pub fn clear_context(&self, desk_id: Uuid) {
        self.clear_all_but_repeat_guard();
        self.recent_actions.lock().remove(&desk_id);
    }

    pub fn clear_all(&self) {
        self.clear_all_but_repeat_guard();
        self.recent_actions.lock().clear();
    }

    /// Forget the desk's Highlight.
    ///
    /// There is one, so every clearing path clears the same thing. What still differs between
    /// them is which surfaces' repeat guards go with it.
    fn clear_all_but_repeat_guard(&self) {
        let mut runtime = self.runtime.lock();
        runtime.operator = OperatorState::default();
    }

    /// Compatibility projection containing only full Highlight identities. New output adapters
    /// should install [`Self::output_layers`] so Low Light and explicit-attribute suppression are
    /// preserved.
    pub fn output_fixtures(&self) -> Vec<FixtureId> {
        let mut seen = HashSet::new();
        output_fixture_ids(&self.runtime.lock().operator)
            .into_iter()
            .filter(|fixture| seen.insert(*fixture))
            .collect()
    }

    /// The desk's Highlight output. Highlight wins over Low Light.
    ///
    /// This used to combine layers across desk contexts, resolving overlaps between them. One
    /// desk has one Highlight, so there is nothing to combine.
    pub fn output_layers(&self) -> Vec<HighlightOutputLayer> {
        let mut layers = output_layers(&self.runtime.lock().operator);
        layers.sort_by_key(|layer| layer.fixture_id.0);
        layers
    }
}

fn build_transition(
    operator: &super::state::OperatorState,
    valid_fixtures: &[HighlightFixture],
    capture_only: bool,
    working_selection: Option<super::model::HighlightSelectionWrite>,
) -> HighlightTransition {
    HighlightTransition {
        state: response(operator, valid_fixtures, capture_only),
        output_fixtures: output_fixture_ids(operator),
        output_layers: output_layers(operator),
        working_selection,
    }
}
