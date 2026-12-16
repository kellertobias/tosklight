//! Show-owned fallback values keyed by stable logical-head identities.
use crate::{EngineError, ResolvedAttributes, RuntimeGeneration};
use light_core::programming::{
    ProgrammingOwner, ProgrammingValueScope, independent_programming_component,
    validate_programming_entries,
};
use light_core::{AttributeKey, AttributeValue, FixtureId};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct FixtureDefaults {
    #[serde(default)]
    pub values: HashMap<FixtureId, HashMap<AttributeKey, AttributeValue>>,
}

impl FixtureDefaults {
    pub fn value(&self, fixture: FixtureId, attribute: &AttributeKey) -> Option<&AttributeValue> {
        self.values.get(&fixture)?.get(attribute)
    }

    pub fn validate(&self) -> Result<(), EngineError> {
        for (head, values) in &self.values {
            if head.0.is_nil() {
                return Err(EngineError::Invalid("default head identity is nil".into()));
            }
            validate_programming_entries(ProgrammingValueScope::Fixture, values.iter())
                .map_err(|error| EngineError::Invalid(error.to_string()))?;
            for (attribute, value) in values {
                let valid = match value {
                    AttributeValue::Normalized(value) => {
                        value.is_finite() && (0.0..=1.0).contains(value)
                    }
                    AttributeValue::ColorXyz(value) => [value.x, value.y, value.z]
                        .into_iter()
                        .all(|value| value.is_finite() && value >= 0.0),
                    AttributeValue::Spread(_) | AttributeValue::GroupFamily(_) => false,
                    _ => true,
                };
                if attribute.0.is_empty() || !valid {
                    return Err(EngineError::Invalid(
                        "head default must be an explicit static value".into(),
                    ));
                }
            }
        }
        Ok(())
    }
}

pub(crate) fn apply(generation: &RuntimeGeneration, resolved: &mut ResolvedAttributes) {
    for (head, values) in &generation.snapshot().fixture_defaults.values {
        // Deleted or replaced identities remain dormant in the portable file.
        if generation.profile_owner(*head).is_none() {
            continue;
        }
        for (attribute, value) in values {
            let occupied = occupied(resolved, *head, attribute)
                || family_occupied(resolved, *head, attribute, value);
            if !occupied {
                // Pooled empty slots may retain an earlier source's timestamp. A fallback has
                // one stable floor stamp so re-resolving the same frame has the same baseline.
                resolved.override_value(
                    *head,
                    attribute,
                    value.clone(),
                    Some(chrono::DateTime::<chrono::Utc>::MIN_UTC),
                );
            }
        }
    }
}

fn occupied(resolved: &ResolvedAttributes, head: FixtureId, attribute: &AttributeKey) -> bool {
    resolved.frame.as_ref().map_or_else(
        || resolved.values.contains_key(&(head, attribute.clone())),
        |frame| frame.winner(head, attribute).is_some(),
    )
}

/// A complete fallback must never mask a live component, nor a fallback component mask a live
/// complete family. The normal same-address resolver has already arbitrated all live sources.
fn family_occupied(
    resolved: &ResolvedAttributes,
    head: FixtureId,
    attribute: &AttributeKey,
    value: &AttributeValue,
) -> bool {
    if let Some(owner) = value.programming_owner() {
        let component = |key| independent_programming_component(key, owner);
        if let Some(frame) = &resolved.frame {
            frame.slots().fixture_slots(head).iter().any(|slot| {
                component(frame.slots().attribute_key(*slot)) && frame.value(*slot).is_some()
            }) || frame.overflow(head).iter().any(|(key, _)| component(key))
        } else {
            resolved
                .values
                .keys()
                .any(|(target, key)| *target == head && component(key))
        }
    } else {
        [
            ProgrammingOwner::Color,
            ProgrammingOwner::Position,
            ProgrammingOwner::Focus,
            ProgrammingOwner::Zoom,
        ]
        .into_iter()
        .any(|owner| {
            independent_programming_component(attribute, owner)
                && occupied(resolved, head, owner.key_ref())
        })
    }
}

/// Move-in-Black examines a named underlay only when a Cue has actual movement candidates.
pub(crate) fn apply_to_values(generation: &RuntimeGeneration, values: &mut crate::ResolvedValues) {
    let mut resolved = ResolvedAttributes {
        values: std::mem::take(values),
        ..Default::default()
    };
    apply(generation, &mut resolved);
    *values = resolved.values;
}
