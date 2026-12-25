use super::*;
use light_wire::v2::live_action::AutoPresetFamily;

mod palette;
mod positions;

#[derive(Clone, Debug)]
pub(super) struct GeneratedProfilePreset {
    pub(super) semantic_id: String,
    pub(super) name: String,
    pub(super) family: light_programmer::PresetFamily,
    pub(super) universal_values: HashMap<light_core::AttributeKey, light_core::AttributeValue>,
    pub(super) values: HashMap<
        light_core::FixtureId,
        HashMap<light_core::AttributeKey, light_core::AttributeValue>,
    >,
}

pub(super) fn generated_profile_preset_family(
    attribute: &light_core::AttributeKey,
) -> light_programmer::PresetFamily {
    match light_core::attribute_descriptor(attribute).family {
        light_core::AttributeClass::Intensity => light_programmer::PresetFamily::Intensity,
        light_core::AttributeClass::Position => light_programmer::PresetFamily::Position,
        light_core::AttributeClass::Color => light_programmer::PresetFamily::Color,
        light_core::AttributeClass::Beam
        | light_core::AttributeClass::Shapers
        | light_core::AttributeClass::Focus => light_programmer::PresetFamily::Beam,
        light_core::AttributeClass::Control
        | light_core::AttributeClass::Media
        | light_core::AttributeClass::Custom => light_programmer::PresetFamily::Mixed,
    }
}

pub(super) fn generated_profile_presets(
    snapshot: &EngineSnapshot,
    selected: &HashSet<light_core::FixtureId>,
) -> Result<Vec<GeneratedProfilePreset>, String> {
    let mut generated = BTreeMap::<(u8, String), GeneratedProfilePreset>::new();
    for fixture in snapshot.fixtures.iter() {
        let physical_selected = selected.contains(&fixture.fixture_id);
        if !physical_selected
            && !fixture
                .logical_heads
                .iter()
                .any(|head| selected.contains(&head.fixture_id))
        {
            continue;
        }
        let Some(profile) = fixture.definition.profile_snapshot.as_deref() else {
            continue;
        };
        let Some(mode) = fixture
            .definition
            .mode_id
            .and_then(|mode_id| profile.mode(mode_id))
        else {
            continue;
        };
        for channel in &mode.channels {
            let owner = profile_head_owner(fixture, mode, channel.head_id)?;
            if !physical_selected && !selected.contains(&owner) {
                continue;
            }
            for function in &channel.functions {
                let (semantic_id, label) = match &function.behavior {
                    light_fixture::ChannelFunctionBehavior::Fixed {
                        semantic_id, label, ..
                    }
                    | light_fixture::ChannelFunctionBehavior::Indexed {
                        semantic_id, label, ..
                    } => (semantic_id, label),
                    _ => continue,
                };
                let family = generated_profile_preset_family(&function.attribute);
                let preset = generated
                    .entry((family.type_number(), semantic_id.clone()))
                    .or_insert_with(|| GeneratedProfilePreset {
                        semantic_id: semantic_id.clone(),
                        name: label.clone(),
                        family,
                        universal_values: HashMap::new(),
                        values: HashMap::new(),
                    });
                if label < &preset.name {
                    preset.name.clone_from(label);
                }
                preset.values.entry(owner).or_default().insert(
                    function.attribute.clone(),
                    light_core::AttributeValue::Discrete(semantic_id.clone()),
                );
            }
        }
    }
    Ok(generated.into_values().collect())
}

fn generate_for_pool(
    state: &AppState,
    selected: HashSet<light_core::FixtureId>,
    family: Option<AutoPresetFamily>,
) -> Result<Vec<GeneratedProfilePreset>, String> {
    let snapshot = state.output.snapshot();
    let (presets, missing) = match family {
        Some(AutoPresetFamily::Color) => (
            palette::colors(&snapshot, &selected)?,
            "No color fixtures in scope. Select fixtures with color controls.",
        ),
        Some(AutoPresetFamily::Position) => (
            positions::positions(&snapshot, &selected, state.output.engine())?,
            "No moving heads in scope. Select fixtures with position controls.",
        ),
        Some(AutoPresetFamily::Beam) => (
            palette::gobos(&snapshot, &selected)?,
            "No gobos in scope. Select fixtures with indexed gobo slots.",
        ),
        None => (
            without_native_color_in_intent(state, generated_profile_presets(&snapshot, &selected)?),
            "the selected fixtures have no fixed or indexed values",
        ),
    };
    if presets.is_empty() {
        return Err(missing.into());
    }
    Ok(presets)
}

fn generated_summary(
    family: light_programmer::PresetFamily,
    number: u32,
    name: String,
) -> light_wire::v2::live_action::GeneratedFixturePreset {
    use light_programmer::PresetFamily as Family;
    use light_wire::v2::preset_recording::{PresetRecordingAddress, PresetRecordingFamily as Wire};
    let (label, family) = match family {
        Family::Mixed => ("Mixed", Wire::Mixed),
        Family::Intensity => ("Intensity", Wire::Intensity),
        Family::Color => ("Color", Wire::Color),
        Family::Position => ("Position", Wire::Position),
        Family::Beam => ("Beam", Wire::Beam),
    };
    light_wire::v2::live_action::GeneratedFixturePreset {
        address: PresetRecordingAddress { family, number },
        number,
        name,
        family: label.into(),
    }
}

pub(super) fn generate_profile_presets_action(
    state: &AppState,
    fixture_ids: Vec<light_core::FixtureId>,
    auto_family: Option<AutoPresetFamily>,
    context: light_application::ActionContext,
    show_id: light_core::ShowId,
) -> Result<light_wire::v2::live_action::GenerateFixturePresetsOutcome, String> {
    if fixture_ids.is_empty() && auto_family.is_none() {
        return Err("select at least one fixture before generating presets".into());
    }
    let _activation = state
        .active_show
        .try_acquire()
        .map_err(|_| "the active show is changing; retry Preset generation".to_owned())?;
    let mut generated = generate_for_pool(state, fixture_ids.into_iter().collect(), auto_family)?;
    let (entry, store) = active_show_store(state)?;
    if entry.id != show_id {
        return Err("the requested show is no longer active".into());
    }
    let existing = store.objects("preset").map_err(|error| error.to_string())?;
    let mut used = HashMap::<light_programmer::PresetFamily, HashSet<u32>>::new();
    for object in &existing {
        let (address, stored) = decode_preset_object(object)?;
        // Preserve edits and occupied slots. Generating the same set again only fills gaps.
        if auto_family.is_some() {
            generated.retain(|candidate| {
                candidate.name != stored.name
                    || candidate.family != address.family
                    || candidate.values != stored.values
                    || candidate.universal_values != stored.universal_values
                    || !stored.group_values.is_empty()
            });
        }
        used.entry(address.family)
            .or_default()
            .insert(address.number);
    }
    let request_id = context
        .request_id
        .clone()
        .ok_or_else(|| "Preset generation requires a request_id".to_owned())?;
    if generated.is_empty() {
        let show_revision = store
            .portable_revision()
            .map_err(|error| error.to_string())?
            .value();
        if context.expected_revision != Some(show_revision) {
            return Err("Show revision changed. Retry preset generation.".into());
        }
        return Ok(light_wire::v2::live_action::GenerateFixturePresetsOutcome {
            request_id,
            correlation_id: context.correlation_id,
            replayed: false,
            show_revision,
            event_sequence: state.events.latest_sequence(),
            created: Vec::new(),
        });
    }
    let mut ids = Vec::with_capacity(generated.len());
    let mut bodies = Vec::with_capacity(generated.len());
    let mut created = Vec::with_capacity(generated.len());
    for preset in generated {
        let family = preset.family;
        let family_used = used.entry(family).or_default();
        let mut number = 1_u32;
        while family_used.contains(&number) {
            number += 1;
        }
        let address = light_programmer::PresetAddress::new(family, number)?;
        let storage_key = address.storage_key();
        family_used.insert(number);
        let stored = light_programmer::Preset {
            fixture_replacement_projections: Default::default(),
            group_replacement_projections: Default::default(),
            instance_id: None,
            name: preset.name.clone(),
            family,
            number,
            values: preset.values,
            group_values: HashMap::new(),
            aim_at_fixture_number: None,
            universal_values: preset.universal_values,
        };
        stored
            .validate_programming()
            .map_err(|error| error.to_string())?;
        let mut body = serde_json::to_value(stored).map_err(|error| error.to_string())?;
        body["generated_from_fixture_profile"] = serde_json::json!({
            "semantic_id":preset.semantic_id,
        });
        created.push(generated_summary(family, number, preset.name));
        ids.push(storage_key);
        bodies.push(body);
    }
    let mutations = ids
        .iter()
        .zip(&bodies)
        .map(|(id, body)| {
            put_active_show_object(
                light_application::ActiveShowObjectKind::Preset,
                id.clone(),
                0,
                body.clone(),
            )
        })
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.message)?;
    let action = active_show_object_action(context, entry.id, mutations);
    let result = run_active_show_object_action(state, action).map_err(|error| error.message)?;
    let revisions = result
        .changes
        .iter()
        .map(|change| change.object_revision)
        .collect::<Vec<_>>();
    for ((id, revision), item) in ids.iter().zip(revisions).zip(&created) {
        emit_command_object_changed(state, &entry, "preset", id, revision);
        emit(
            state,
            "preset_generated",
            serde_json::json!({"show_id":entry.id,"preset":item,"revision":revision}),
        );
    }
    Ok(light_wire::v2::live_action::GenerateFixturePresetsOutcome {
        request_id,
        correlation_id: result.context.correlation_id,
        replayed: false,
        show_revision: result.show_revision.value(),
        event_sequence: result.event_sequence,
        created,
    })
}

/// Color Intent programs one whole colour: wheel slots and other native colour functions are
/// resolver output, so they generate no presets of their own.
fn without_native_color_in_intent(
    state: &AppState,
    generated: Vec<GeneratedProfilePreset>,
) -> Vec<GeneratedProfilePreset> {
    if state.attributes.color_model() != light_core::ColorProgrammingModel::Intent {
        return generated;
    }
    generated
        .into_iter()
        .filter_map(|mut preset| {
            for values in preset.values.values_mut() {
                values.retain(|attribute, _| {
                    !super::attribute_configuration::is_native_color_attribute(&attribute.0)
                });
            }
            preset.values.retain(|_, values| !values.is_empty());
            (!preset.values.is_empty()).then_some(preset)
        })
        .collect()
}
