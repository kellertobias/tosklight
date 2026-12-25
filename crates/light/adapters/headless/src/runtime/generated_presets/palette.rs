use super::*;
use light_core::programming::{ColorIntent, ColorProgram, VirtualColorAuthoringV1, WhiteTarget};
use light_core::{AttributeKey, AttributeValue, FixtureId};
use light_fixture::{ChannelFunctionBehavior, FixtureMode, PatchedFixture};

const HUES: [&str; 12] = [
    "Red",
    "Orange",
    "Yellow",
    "Lime",
    "Green",
    "Spring Green",
    "Cyan",
    "Azure",
    "Blue",
    "Violet",
    "Magenta",
    "Rose",
];

fn in_scope(fixture: &PatchedFixture, selected: &HashSet<FixtureId>) -> bool {
    selected.is_empty()
        || selected.contains(&fixture.fixture_id)
        || fixture
            .logical_heads
            .iter()
            .any(|head| selected.contains(&head.fixture_id))
}

fn active_mode(fixture: &PatchedFixture) -> Option<&FixtureMode> {
    let definition = &fixture.definition;
    definition
        .profile_snapshot
        .as_deref()?
        .mode(definition.mode_id?)
}

fn head_owner(
    fixture: &PatchedFixture,
    mode: &FixtureMode,
    head_id: Uuid,
) -> Result<FixtureId, String> {
    // A profile revision can reorder heads without changing their stable identities.
    if let Some(head) = fixture
        .logical_heads
        .iter()
        .find(|head| head.profile_head_id == Some(head_id))
    {
        return Ok(head.fixture_id);
    }
    profile_head_owner(fixture, mode, head_id)
}

fn has_color(fixture: &PatchedFixture, selected: &HashSet<FixtureId>) -> Result<bool, String> {
    let all = selected.is_empty() || selected.contains(&fixture.fixture_id);
    if let Some(mode) = active_mode(fixture) {
        for head in &mode.heads {
            if !all && !selected.contains(&head_owner(fixture, mode, head.id)?) {
                continue;
            }
            if mode
                .color_physical
                .as_ref()
                .is_some_and(|model| model.paths.iter().any(|path| path.head_id == head.id))
                || !mode.intent_color_systems(head.id).is_empty()
                || light_fixture::media_color::has_media_color_identity(mode, head.id)
            {
                return Ok(true);
            }
        }
        return Ok(false);
    }
    Ok(fixture.definition.heads.iter().any(|head| {
        let included = all
            || fixture.logical_heads.iter().any(|owner| {
                owner.head_index == head.index && selected.contains(&owner.fixture_id)
            });
        included
            && head.parameters.iter().any(|parameter| {
                light_core::attribute_descriptor(&parameter.attribute).family
                    == light_core::AttributeClass::Color
            })
    }))
}

fn color_preset(name: &str, intent: ColorIntent) -> Result<GeneratedProfilePreset, String> {
    intent.validate().map_err(|error| error.to_string())?;
    let value = AttributeValue::ColorProgram(Arc::new(ColorProgram::Semantic { intent }));
    Ok(GeneratedProfilePreset {
        semantic_id: format!("color.{}", name.to_ascii_lowercase().replace(' ', "_")),
        name: name.into(),
        family: light_programmer::PresetFamily::Color,
        values: HashMap::new(),
        universal_values: HashMap::from([(AttributeKey::color(), value)]),
    })
}

/// The selection gates creation. A complete semantic color recalls on compatible heads in
/// either programming model, even when they were patched after the palette was created.
pub(super) fn colors(
    snapshot: &EngineSnapshot,
    selected: &HashSet<FixtureId>,
) -> Result<Vec<GeneratedProfilePreset>, String> {
    for fixture in snapshot.fixtures.iter() {
        if in_scope(fixture, selected) && has_color(fixture, selected)? {
            return color_palette();
        }
    }
    Ok(Vec::new())
}

fn color_palette() -> Result<Vec<GeneratedProfilePreset>, String> {
    let mut presets = Vec::with_capacity(HUES.len() + 3);
    for (index, name) in HUES.iter().enumerate() {
        let mut intent = ColorIntent::default();
        intent.recipe.rgb = light_core::hsv_to_rgb(light_core::PickerColor {
            hue: index as f32 / HUES.len() as f32,
            saturation: 1.0,
            brightness: 1.0,
        });
        intent.base_xyz = VirtualColorAuthoringV1::recipe_xyz(&intent.recipe)
            .map_err(|error| error.to_string())?;
        presets.push(color_preset(name, intent)?);
    }
    for (name, kelvin) in [("Warm White", 3200.0), ("Cold White", 6500.0)] {
        let intent = ColorIntent {
            white_blend: 1.0,
            white_target: WhiteTarget { kelvin, duv: 0.0 },
            ..Default::default()
        };
        presets.push(color_preset(name, intent)?);
    }
    // Open means neutral full RGB without a temperature request or intensity change.
    presets.push(color_preset("Open", ColorIntent::default())?);
    Ok(presets)
}

fn gobo_wheel(attribute: &AttributeKey) -> Option<u8> {
    let wheel = attribute.0.strip_prefix("gobo.")?.parse::<u8>().ok()?;
    (1..=8).contains(&wheel).then_some(wheel)
}

/// Fixed/indexed also describes open holes, stops and discrete motion macros on real wheels.
/// Inspect whole words so a named pattern (for example, Stars) remains selectable.
fn steady_gobo(semantic_id: &str, label: &str) -> bool {
    !semantic_id.trim().is_empty()
        && [semantic_id, label].iter().all(|text| {
            let text = text.trim().to_ascii_lowercase();
            text != "white"
                && !text
                    .split(|ch: char| !ch.is_ascii_alphanumeric())
                    .any(|word| {
                        matches!(
                            word,
                            "open"
                                | "hole"
                                | "clear"
                                | "off"
                                | "none"
                                | "stop"
                                | "closed"
                                | "reset"
                                | "control"
                                | "macro"
                                | "random"
                                | "audio"
                                | "speed"
                                | "cw"
                                | "ccw"
                                | "scroll"
                                | "shake"
                                | "shaking"
                                | "spin"
                                | "spinning"
                        ) || word.starts_with("rotat")
                    })
        })
}

pub(super) fn gobos(
    snapshot: &EngineSnapshot,
    selected: &HashSet<FixtureId>,
) -> Result<Vec<GeneratedProfilePreset>, String> {
    let mut slots = BTreeMap::<(u8, String), (u32, GeneratedProfilePreset)>::new();
    for fixture in snapshot.fixtures.iter().filter(|f| in_scope(f, selected)) {
        let Some(mode) = active_mode(fixture) else {
            continue;
        };
        let all = selected.is_empty() || selected.contains(&fixture.fixture_id);
        for channel in &mode.channels {
            if channel.behavior != light_fixture::ChannelBehavior::Controlled {
                continue;
            }
            for function in &channel.functions {
                let Some(wheel) = gobo_wheel(&function.attribute) else {
                    continue;
                };
                let (ChannelFunctionBehavior::Fixed {
                    semantic_id, label, ..
                }
                | ChannelFunctionBehavior::Indexed {
                    semantic_id, label, ..
                }) = &function.behavior
                else {
                    continue;
                };
                if !steady_gobo(semantic_id, label) {
                    continue;
                }
                let owner = head_owner(fixture, mode, channel.head_id)?;
                if !all && !selected.contains(&owner) {
                    continue;
                }
                let name = if label.trim().is_empty() {
                    semantic_id
                } else {
                    label
                };
                let (order, preset) =
                    slots
                        .entry((wheel, semantic_id.clone()))
                        .or_insert_with(|| {
                            let preset = GeneratedProfilePreset {
                                semantic_id: format!("gobo.{wheel}:{semantic_id}"),
                                name: name.clone(),
                                family: light_programmer::PresetFamily::Beam,
                                values: HashMap::new(),
                                universal_values: HashMap::new(),
                            };
                            (function.dmx_from, preset)
                        });
                *order = (*order).min(function.dmx_from);
                if name < &preset.name {
                    preset.name.clone_from(name);
                }
                preset.values.entry(owner).or_default().insert(
                    function.attribute.clone(),
                    AttributeValue::Discrete(semantic_id.clone()),
                );
            }
        }
    }
    // Keep wheel order and slot order (e.g. 2 before 10), independent of patch order.
    let mut ordered: Vec<_> = slots.into_iter().collect();
    ordered.sort_by_key(|((wheel, _), (order, _))| (*wheel, *order));
    let multiple_wheels =
        ordered.first().map(|entry| entry.0.0) != ordered.last().map(|entry| entry.0.0);
    Ok(ordered
        .into_iter()
        .map(|((wheel, _), (_, mut preset))| {
            if multiple_wheels {
                preset.name = format!("Wheel {wheel} · {}", preset.name);
            }
            preset
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> PatchedFixture {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../assets/fixture-library")
            .join(format!("{name}.toskfixture"));
        let profile = light_fixture::read_fixture_package(&std::fs::read(path).unwrap()).unwrap();
        let definition = profile.resolved_definition(profile.modes[0].id).unwrap();
        serde_json::from_value(serde_json::json!({
            "fixture_id": FixtureId::new(),
            "definition": definition,
        }))
        .unwrap()
    }

    fn snapshot(fixtures: Vec<PatchedFixture>) -> EngineSnapshot {
        EngineSnapshot {
            fixtures: Arc::new(fixtures),
            ..Default::default()
        }
    }

    fn intent(preset: &GeneratedProfilePreset) -> &ColorIntent {
        assert_eq!(preset.family, light_programmer::PresetFamily::Color);
        assert!(preset.values.is_empty());
        assert_eq!(preset.universal_values.len(), 1);
        let value = &preset.universal_values[&AttributeKey::color()];
        let AttributeValue::ColorProgram(program) = value else {
            panic!("expected a whole color")
        };
        let ColorProgram::Semantic { intent } = program.as_ref() else {
            panic!("unexpected native recipe")
        };
        intent
    }

    #[test]
    fn auto_color_uses_universal_hues_and_distinct_white_targets() {
        let rgb = fixture("generic--rgb-led");
        let dimmer = fixture("generic--dimmer");
        let dimmer_id = dimmer.fixture_id;
        let rgb_id = rgb.fixture_id;
        let snapshot = snapshot(vec![rgb, dimmer]);
        assert!(
            colors(&snapshot, &HashSet::from([dimmer_id]))
                .unwrap()
                .is_empty()
        );
        let presets = colors(&snapshot, &HashSet::from([rgb_id])).unwrap();
        assert_eq!(presets.len(), 15);
        for (index, preset) in presets.iter().take(12).enumerate() {
            assert_eq!(preset.name, HUES[index]);
            let color = intent(preset);
            let [r, g, b] = color.recipe.rgb;
            let (hue, saturation, brightness) = light_core::rgb_to_hsv(r, g, b);
            assert!((hue * 12.0 - index as f32).abs() < 0.0001);
            assert_eq!((saturation, brightness), (1.0, 1.0));
            assert_eq!(color.base_xyz, light_core::srgb_to_xyz(r, g, b));
        }
        let warm = intent(&presets[12]);
        let cold = intent(&presets[13]);
        assert_eq!((warm.white_blend, warm.white_target.kelvin), (1.0, 3200.0));
        assert_eq!((cold.white_blend, cold.white_target.kelvin), (1.0, 6500.0));
        assert_eq!(presets[14].name, "Open");
        assert_eq!(intent(&presets[14]), &ColorIntent::default());
        let visible = |color| light_fixture::forward::requested_visible_xyz(color).unwrap();
        assert!(visible(warm).z < visible(cold).z);
        assert_ne!(visible(cold), visible(intent(&presets[14])));
    }

    #[test]
    fn auto_beam_separates_fixed_wheels_and_combines_matching_fixture_owners() {
        let one = fixture("claypaky--stage-zoom-1200");
        let mut two = one.clone();
        two.fixture_id = FixtureId::new();
        let ids = [one.fixture_id, two.fixture_id];
        let snapshot = snapshot(vec![one, two]);
        let presets = gobos(&snapshot, &HashSet::from(ids)).unwrap();
        assert_eq!(presets.len(), 8);
        for (index, preset) in presets.iter().enumerate() {
            let wheel = index / 4 + 1;
            let slot = index % 4 + 1;
            assert_eq!(preset.family, light_programmer::PresetFamily::Beam);
            assert!(preset.universal_values.is_empty());
            assert_eq!(preset.name, format!("Wheel {wheel} · Gobo {slot}"));
            for id in ids {
                assert_eq!(
                    preset.values[&id],
                    HashMap::from([(
                        AttributeKey(format!("gobo.{wheel}").into()),
                        AttributeValue::Discrete(format!("gobo_{slot}"))
                    )])
                );
            }
        }
        let one_only = gobos(&snapshot, &HashSet::from([ids[0]])).unwrap();
        assert!(one_only.iter().all(|preset| preset.values.len() == 1));
    }

    #[test]
    fn auto_beam_excludes_rotating_duplicates_open_stops_and_audio_on_indexed_wheels() {
        for (profile, count) in [
            ("martin--mac-250-entour", 17),
            ("robe--robin-dls-profile", 7),
            ("claypaky--sharpy", 17),
        ] {
            let lamp = fixture(profile);
            let selected = HashSet::from([lamp.fixture_id]);
            let presets = gobos(&snapshot(vec![lamp]), &selected).unwrap();
            assert_eq!(presets.len(), count, "{profile}");
            assert!(
                presets
                    .iter()
                    .all(|preset| preset.name.to_ascii_lowercase().contains("gobo "))
            );
        }
    }

    #[test]
    fn auto_beam_uses_exact_logical_head_selection_for_unpatched_fixtures() {
        let mut lamp = fixture("claypaky--stage-zoom-1200");
        let mode_id = lamp.definition.mode_id.unwrap();
        let profile = Arc::make_mut(lamp.definition.profile_snapshot.as_mut().unwrap());
        let mode = profile
            .modes
            .iter_mut()
            .find(|mode| mode.id == mode_id)
            .unwrap();
        mode.heads[0].master_shared = false;
        let child = FixtureId::new();
        lamp.logical_heads = vec![light_fixture::PatchedHead {
            profile_head_id: Some(mode.heads[0].id),
            head_index: 0,
            fixture_id: child,
        }];
        let parent = lamp.fixture_id;
        let snapshot = snapshot(vec![lamp]);
        for id in [child, parent] {
            let presets = gobos(&snapshot, &HashSet::from([id])).unwrap();
            assert_eq!(presets.len(), 8);
            for preset in presets {
                assert_eq!(preset.values.len(), 1);
                assert!(preset.values.contains_key(&child));
            }
        }
        assert!(
            gobos(&snapshot, &HashSet::from([FixtureId::new()]))
                .unwrap()
                .is_empty()
        );
    }
}
