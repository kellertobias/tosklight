//! REC an encoder family without consuming or changing any Programmer state.
use light_core::programming::{
    FamilyEditContext, NativeColorEditModel, VirtualColorAuthoringV1, compile_group_member_values,
    independent_programming_component,
};
use light_core::{
    AttributeClass, AttributeConfiguration, AttributeKey, AttributeValue, EncoderGroup, FixtureId,
};
use light_engine::{EngineSnapshot, FixtureDefaults};
use light_programmer::{Preset, ProgrammerUpdateMenuCapture, ProgrammerUpdateValue};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug)]
pub struct FixtureDefaultsCapture {
    pub heads: Vec<FixtureId>,
    pub values: HashMap<FixtureId, HashMap<AttributeKey, AttributeValue>>,
    pub reset_addresses: Vec<(FixtureId, AttributeKey)>,
}

pub fn extant_heads(snapshot: &EngineSnapshot) -> HashSet<FixtureId> {
    snapshot
        .fixtures
        .iter()
        .flat_map(|fixture| {
            std::iter::once(fixture.fixture_id)
                .chain(fixture.logical_heads.iter().map(|head| head.fixture_id))
        })
        .collect()
}

fn put_value(
    values: &mut HashMap<AttributeKey, AttributeValue>,
    key: AttributeKey,
    value: AttributeValue,
) {
    values.retain(|previous_key, previous_value| {
        !value
            .programming_owner()
            .is_some_and(|owner| independent_programming_component(previous_key, owner))
            && !previous_value
                .programming_owner()
                .is_some_and(|owner| independent_programming_component(&key, owner))
    });
    values.insert(key, value);
}

fn matches_family(
    configuration: &AttributeConfiguration,
    attribute: &AttributeKey,
    family: EncoderGroup,
) -> bool {
    if let Some(placement) = configuration.attribute_placement_for(attribute) {
        return placement.encoder.group == family;
    }
    matches!(
        (light_core::attribute_descriptor(attribute).family, family),
        (AttributeClass::Intensity, EncoderGroup::Intensity)
            | (AttributeClass::Color, EncoderGroup::Color)
            | (AttributeClass::Position, EncoderGroup::Position)
            | (AttributeClass::Beam, EncoderGroup::Beam)
            | (AttributeClass::Shapers, EncoderGroup::Shapers)
            | (AttributeClass::Focus, EncoderGroup::Focus)
            | (AttributeClass::Control, EncoderGroup::Control)
            | (AttributeClass::Media, EncoderGroup::Media)
    )
}

/// Static authored targets only: no fades, playback, Highlight, Dynamic samples or pending Preload.
/// Preset provenance resolves against the current immutable show; missing sources retain the
/// recalled fallback, exactly as Cue recording does.
pub fn capture(
    programmer: ProgrammerUpdateMenuCapture,
    snapshot: &EngineSnapshot,
    defaults: &FixtureDefaults,
    configuration: &AttributeConfiguration,
    family: EncoderGroup,
    presets: &HashMap<uuid::Uuid, Preset>,
) -> Result<FixtureDefaultsCapture, String> {
    let extant = extant_heads(snapshot);
    let heads = programmer
        .selected_fixtures
        .into_iter()
        .filter(|head| extant.contains(head))
        .collect::<Vec<_>>();
    if heads.is_empty() {
        return Err("select at least one fixture head".into());
    }
    let selected = heads.iter().copied().collect::<HashSet<_>>();
    let groups = snapshot
        .groups
        .iter()
        .map(|group| (group.id.clone(), group.clone()))
        .collect::<HashMap<_, _>>();
    let positions = stage_positions(snapshot);
    let mut values = HashMap::<_, HashMap<_, _>>::new();
    let destinations = (family == EncoderGroup::Color)
        .then(|| light_engine::ReplacementDestinationPlan::compile(&snapshot.fixtures))
        .transpose()
        .map_err(|error| error.to_string())?;
    for value in programmer.values {
        match value {
            ProgrammerUpdateValue::Fixture(value) => {
                let resolved = value
                    .preset_reference
                    .as_ref()
                    .and_then(|reference| {
                        crate::show_compiler::cue_presets::resolve(
                            reference,
                            presets,
                            &snapshot.native_color_sources,
                        )
                    })
                    .unwrap_or(value.value);
                insert_selected(
                    &mut values,
                    &selected,
                    configuration,
                    family,
                    value.fixture_id,
                    &value.attribute,
                    resolved,
                );
            }
            ProgrammerUpdateValue::Group(value) => {
                if matches_family(configuration, &value.attribute, family) {
                    for (head, resolved) in
                        expand_group(&value, &groups, &positions, snapshot, presets)?
                    {
                        if selected.contains(&head) {
                            for target in destinations
                                .as_ref()
                                .map(|plan| {
                                    plan.semantic_group_color_destinations(
                                        head,
                                        &value.attribute,
                                        Some(&resolved),
                                    )
                                })
                                .unwrap_or_else(|| vec![head])
                            {
                                put_value(
                                    values.entry(target).or_default(),
                                    value.attribute.clone(),
                                    resolved.clone(),
                                );
                            }
                        }
                    }
                }
            }
            ProgrammerUpdateValue::Dynamic(value) => {
                if let Some(resolved) = static_dynamic_value(value.value) {
                    insert_selected(
                        &mut values,
                        &selected,
                        configuration,
                        family,
                        value.fixture_id,
                        &value.attribute,
                        resolved,
                    );
                }
            }
        }
    }
    let reset_heads = heads
        .iter()
        .flat_map(|head| {
            destinations
                .as_ref()
                .map(|plan| {
                    plan.semantic_group_color_destinations(*head, &AttributeKey::color(), None)
                })
                .unwrap_or_else(|| vec![*head])
        })
        .collect::<HashSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let reset_addresses = reset_addresses(&reset_heads, defaults, configuration, family);
    FixtureDefaults {
        values: values.clone(),
    }
    .validate()
    .map_err(|error| error.to_string())?;
    Ok(FixtureDefaultsCapture {
        heads,
        values,
        reset_addresses,
    })
}
#[allow(clippy::too_many_arguments)]
fn insert_selected(
    values: &mut HashMap<FixtureId, HashMap<AttributeKey, AttributeValue>>,
    selected: &HashSet<FixtureId>,
    configuration: &AttributeConfiguration,
    family: EncoderGroup,
    head: FixtureId,
    attribute: &AttributeKey,
    value: AttributeValue,
) {
    if selected.contains(&head) && matches_family(configuration, attribute, family) {
        put_value(values.entry(head).or_default(), attribute.clone(), value);
    }
}

fn stage_positions(snapshot: &EngineSnapshot) -> HashMap<FixtureId, light_dynamics::Position3d> {
    snapshot
        .dynamic_stage_positions
        .iter()
        .map(|(head, p)| {
            (
                *head,
                light_dynamics::Position3d {
                    x: p.x as f64,
                    y: p.y as f64,
                    z: p.z as f64,
                },
            )
        })
        .collect()
}
fn reset_addresses(
    heads: &[FixtureId],
    defaults: &FixtureDefaults,
    configuration: &AttributeConfiguration,
    family: EncoderGroup,
) -> Vec<(FixtureId, AttributeKey)> {
    let mut addresses = Vec::new();
    for head in heads {
        if let Some(values) = defaults.values.get(head) {
            for key in values.keys() {
                if matches_family(configuration, key, family) {
                    addresses.push((*head, key.clone()));
                }
            }
        }
    }
    addresses
}

fn expand_group(
    value: &light_programmer::ProgrammerGroupUpdate,
    groups: &HashMap<String, light_programmer::GroupDefinition>,
    positions: &HashMap<FixtureId, light_dynamics::Position3d>,
    snapshot: &EngineSnapshot,
    presets: &HashMap<uuid::Uuid, Preset>,
) -> Result<Vec<(FixtureId, AttributeValue)>, String> {
    let ranking = light_programmer::resolve_group_spatial(&value.group_id, groups, positions)?
        .ranked_selection;
    let members = ranking
        .ordered_fixture_ids
        .iter()
        .map(|id| (*id, ranking.rank_by_fixture[id]))
        .collect::<Vec<_>>();
    let resolved = value
        .preset_reference
        .as_ref()
        .and_then(|reference| {
            crate::show_compiler::cue_presets::resolve(
                reference,
                presets,
                &snapshot.native_color_sources,
            )
        })
        .unwrap_or_else(|| value.value.clone());
    let native_model = match &resolved {
        AttributeValue::ColorProgram(program) => match program.as_ref() {
            light_core::programming::ColorProgram::Direct { recipe, .. } => {
                snapshot.native_color_sources.resolve(&recipe.source).ok()
            }
            _ => None,
        },
        _ => None,
    };
    compile_group_member_values(&resolved, &members, ranking.rank_count, |_| {
        Ok(FamilyEditContext {
            color_model: Some(&VirtualColorAuthoringV1),
            native_model: native_model
                .as_deref()
                .map(|model| model as &dyn NativeColorEditModel),
            ..Default::default()
        })
    })
    .map_err(|error| error.to_string())
}

fn static_dynamic_value(value: light_dynamics::DynamicSemanticValue) -> Option<AttributeValue> {
    use light_dynamics::DynamicSemanticValue as Value;
    match value {
        Value::Static { value, .. } => Some(value),
        Value::FixAt { value, .. } => Some(AttributeValue::Normalized(value)),
        // Complete family holds are explicit static owners; component holds need composition.
        Value::ProgrammingFixAt { mask, .. } if mask.address.component.is_none() => {
            Some(mask.family)
        }
        _ => None,
    }
}

impl FixtureDefaultsCapture {
    pub fn overwrite(&self, defaults: &mut FixtureDefaults) -> Result<(), String> {
        if self.values.is_empty() {
            return Err("no explicit programmed values in this attribute group".into());
        }
        for (head, values) in &self.values {
            for (key, value) in values {
                put_value(
                    defaults.values.entry(*head).or_default(),
                    key.clone(),
                    value.clone(),
                );
            }
        }
        defaults.validate().map_err(|error| error.to_string())
    }
    pub fn reset(&self, defaults: &mut FixtureDefaults) {
        for (head, key) in &self.reset_addresses {
            if let Some(values) = defaults.values.get_mut(head) {
                values.remove(key);
            }
        }
        defaults.values.retain(|_, values| !values.is_empty());
    }
}

#[cfg(test)]
#[path = "fixture_defaults_tests.rs"]
mod tests;
