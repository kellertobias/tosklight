//! Phone focus tools use the selected heads' actual channels and the desk programmer.
use super::*;
use light_core::{AttributeKey, AttributeValue, FixtureId, programming::ColorProgram};
use light_wire::v2::{live_action::LiveAction, preload_values as pending, programming as normal};

#[derive(Default)]
pub(super) struct Controls {
    pub dimmers: Vec<FixtureId>,
    pub colors: Vec<FixtureId>,
    pub machines: BTreeMap<&'static str, Vec<(FixtureId, AttributeKey, f32)>>,
}

// A fogger may program output as Intensity, and some profiles call a fan
// Effects Speed. Keep the engine key for writes, and inspect the physical
// function before presenting a slider. Never treat a heater menu as fan speed.
fn channel_role<'a>(
    device: &str,
    channels: Option<(&light_fixture::FixtureMode, Uuid)>,
    key: &'a AttributeKey,
) -> &'a str {
    let name = key.0.as_ref();
    let machine = matches!(device, "fogger" | "hazer" | "smoke");
    if !matches!(
        name,
        "intensity" | "fan" | "fixture.fan_control" | "fixture.effects_speed"
    ) {
        return name;
    }
    let Some((mode, head)) = channels else {
        return name;
    };
    let mut role = name;
    for ch in mode
        .channels
        .iter()
        .filter(|ch| ch.head_id == head && &ch.attribute == key)
    {
        if name == "intensity" {
            if matches!(ch.fixture_attribute.0.as_ref(), "fog" | "haze" | "smoke")
                || (machine
                    && (ch.functions.iter().any(|f| {
                        f.name.split_whitespace().any(|word| {
                            word.eq_ignore_ascii_case("fog") || word.eq_ignore_ascii_case("haze")
                        })
                    }) || !mode.channels.iter().any(|c| {
                        c.attribute.0.starts_with("color.") || c.attribute.0.as_ref() == "shutter"
                    })))
            {
                return "fog";
            }
        } else if name == "fan"
            || machine
                && (name == "fixture.fan_control"
                    || ch
                        .functions
                        .iter()
                        .any(|f| f.name.eq_ignore_ascii_case("fan speed")))
        {
            if ch.functions.iter().any(|f| {
                !matches!(
                    f.behavior,
                    light_fixture::ChannelFunctionBehavior::Continuous { .. }
                )
            }) {
                return "";
            }
            role = "fan";
        }
    }
    role
}

pub(super) fn controls(snapshot: &EngineSnapshot, selected: &[FixtureId]) -> Controls {
    let mut result = Controls::default();
    let selected: HashSet<_> = selected.iter().copied().collect();
    for fixture in snapshot.fixtures.iter() {
        let parent = selected.contains(&fixture.fixture_id);
        if !parent && fixture.logical_heads.is_empty() {
            continue;
        }
        let mode = fixture
            .definition
            .profile_snapshot
            .as_ref()
            .and_then(|profile| profile.mode(fixture.definition.mode_id?));
        for head in &fixture.definition.heads {
            let id = if parent {
                fixture.fixture_id
            } else if let Some(cell) = fixture
                .logical_heads
                .iter()
                .find(|h| h.head_index == head.index && selected.contains(&h.fixture_id))
            {
                cell.fixture_id
            } else {
                continue;
            };
            let channels = mode.and_then(|m| m.heads.get(head.index as usize).map(|h| (m, h.id)));
            for parameter in &head.parameters {
                let key = &parameter.attribute;
                let role = channel_role(&fixture.definition.device_type, channels, key);
                match role {
                    "fog" | "haze" | "smoke" | "fan" => {
                        let name = if role == "fan" { "fan" } else { "fog" };
                        let channel = result.machines.entry(name).or_default();
                        if channel.last().is_none_or(|(target, _, _)| *target != id) {
                            channel.push((id, key.clone(), parameter.default));
                        }
                    }
                    "intensity" => {
                        if result.dimmers.last() != Some(&id) {
                            result.dimmers.push(id);
                        }
                    }
                    name if name == "color" || name.starts_with("color.") => {
                        if result.colors.last() != Some(&id) {
                            result.colors.push(id);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    result
}

pub(super) const COLOR_FIELDS: [(&str, [f32; 2]); 6] = [
    ("red", [0., 1.]),
    ("green", [0., 1.]),
    ("blue", [0., 1.]),
    ("white_blend", [0., 100.]),
    ("temperature", [1000., 20000.]),
    ("duv", [-0.03, 0.03]),
];

pub(super) fn color_readouts(value: &AttributeValue) -> Option<[f32; 6]> {
    let xyz = match value {
        AttributeValue::ColorProgram(program) => match program.as_ref() {
            ColorProgram::Semantic { intent } => {
                let [r, g, b] = intent.recipe.rgb;
                return Some([
                    r,
                    g,
                    b,
                    intent.white_blend * 100.,
                    intent.white_target.kelvin,
                    intent.white_target.duv,
                ]);
            }
            ColorProgram::Direct { portable, .. } => portable.visible.as_ref()?.xyz,
        },
        AttributeValue::ColorXyz(xyz) => *xyz,
        _ => return None,
    };
    let (r, g, b) = light_core::xyz_to_srgb(xyz);
    Some([r, g, b, 0., 6500., 0.])
}

pub(super) fn white_control(
    state: &AppState,
    session: &Session,
    request_id: &str,
    attribute: PhoneAttribute,
    value: f32,
    relative: bool,
) -> Result<LiveAction, String> {
    use light_wire::v2::programming_intent::{
        ProgrammingColorComponent as C, ProgrammingComponent, ProgrammingComponentEdit,
        ProgrammingScalarEdit, ProgrammingScalarIntent,
    };
    let (component, index, scale) = match attribute {
        PhoneAttribute::WhiteBlend => (C::WhiteBlend, 3, 100.),
        PhoneAttribute::Temperature => (C::Temperature, 4, 1.),
        PhoneAttribute::Duv => (C::Duv, 5, 1.),
        _ => return Err("Expected a white balance control.".into()),
    };
    let (name, [min, max]) = COLOR_FIELDS[index];
    if relative || !(min..=max).contains(&value) {
        return Err(format!("Set {name} between {min} and {max}."));
    }
    let registry = state.programming.programmers();
    let expected_capture_mode_revision = registry.capture_mode_revision();
    let programmer = registry.get(session.id).ok_or("No programmer")?;
    let targets = controls(&state.output.snapshot(), &programmer.selected).colors;
    if targets.is_empty() {
        return Err("Select a fixture with Color.".into());
    }
    let group_ids = programmer
        .selection_expression
        .as_ref()
        .map(light_programmer::SelectionExpression::live_group_owners)
        .unwrap_or_default();
    let group_id = (group_ids.len() == 1).then(|| group_ids[0].clone());
    let fixture_ids = if group_id.is_some() {
        vec![]
    } else {
        targets.into_iter().map(|id| id.0).collect()
    };
    let edits = vec![ProgrammingComponentEdit::Scalar {
        component: ProgrammingComponent::Color(component),
        operation: ProgrammingScalarEdit::Set(ProgrammingScalarIntent::Value(value / scale)),
    }];
    if programmer.blind && programmer.preload_capture_programmer {
        use pending::*;
        Ok(LiveAction::ProgrammerPreloadValues(
            ProgrammingPreloadValuesActionRequest {
                request_id: request_id.into(),
                expected_revision: registry.preload_values_revision(),
                expected_capture_mode_revision,
                action: ProgrammingPreloadValuesAction::ApplyIntent {
                    fixture_ids,
                    group_id,
                    attribute: "color".into(),
                    operation: ProgrammingPreloadValueOperation::ComponentEdits { edits },
                    undo_group: None,
                    timing: Default::default(),
                    displayed_source: None,
                    native_reference: None,
                    explicit_color_start: None,
                },
            },
        ))
    } else {
        use normal::*;
        Ok(LiveAction::ProgrammingValues(
            ProgrammingValuesActionRequest {
                request_id: request_id.into(),
                expected_revision: registry.normal_values_revision(),
                expected_capture_mode_revision,
                action: ProgrammingValuesAction::ApplyIntent {
                    fixture_ids,
                    group_id,
                    attribute: "color".into(),
                    operation: ProgrammingValueOperation::ComponentEdits { edits },
                    undo_group: None,
                    timing: Default::default(),
                    displayed_source: None,
                    native_reference: None,
                    explicit_color_start: None,
                },
            },
        ))
    }
}

pub(super) fn machine_level(
    state: &AppState,
    session: &Session,
    request_id: &str,
    name: &str,
    amount: f32,
) -> Result<LiveAction, String> {
    let registry = state.programming.programmers();
    let expected_capture_mode_revision = registry.capture_mode_revision();
    let programmer = registry.get(session.id).ok_or("No programmer")?;
    let controls = controls(&state.output.snapshot(), &programmer.selected);
    let dimmers;
    let targets = if name == "dimmer" {
        dimmers = controls
            .dimmers
            .iter()
            .map(|id| (*id, AttributeKey::intensity(), 0.))
            .collect::<Vec<_>>();
        &dimmers
    } else {
        controls
            .machines
            .get(name)
            .ok_or("This channel is unavailable on the selection.")?
    };
    let (_, key, _) = targets.first().ok_or("Select a machine first.")?;
    if targets.iter().any(|(_, attribute, _)| attribute != key) {
        return Err("Select machines with the same output attribute.".into());
    }
    let attribute = key.0.to_string();
    let fixture_ids = targets.iter().map(|(id, _, _)| id.0).collect();
    if programmer.blind && programmer.preload_capture_programmer {
        use pending::*;
        Ok(LiveAction::ProgrammerPreloadValues(
            ProgrammingPreloadValuesActionRequest {
                request_id: request_id.into(),
                expected_revision: registry.preload_values_revision(),
                expected_capture_mode_revision,
                action: ProgrammingPreloadValuesAction::ApplyIntent {
                    fixture_ids,
                    group_id: None,
                    attribute,
                    operation: ProgrammingPreloadValueOperation::AbsoluteSet {
                        value: ProgrammingPreloadAttributeValue::Normalized(amount),
                    },
                    undo_group: None,
                    timing: Default::default(),
                    displayed_source: None,
                    native_reference: None,
                    explicit_color_start: None,
                },
            },
        ))
    } else {
        use normal::*;
        Ok(LiveAction::ProgrammingValues(
            ProgrammingValuesActionRequest {
                request_id: request_id.into(),
                expected_revision: registry.normal_values_revision(),
                expected_capture_mode_revision,
                action: ProgrammingValuesAction::ApplyIntent {
                    fixture_ids,
                    group_id: None,
                    attribute,
                    operation: ProgrammingValueOperation::AbsoluteSet {
                        value: ProgrammingAttributeValue::Normalized(amount),
                    },
                    undo_group: None,
                    timing: Default::default(),
                    displayed_source: None,
                    native_reference: None,
                    explicit_color_start: None,
                },
            },
        ))
    }
}
