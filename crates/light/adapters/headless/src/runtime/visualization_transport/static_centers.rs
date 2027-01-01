//! Programming readouts for the controls underneath a Dynamic. These are observational
//! like the Fixture Sheet, independent of the accepted frame's resolved values and leases.
//! Only Dynamic stack subscribers pay for them, at the existing coalesced stack cadence.
use super::super::{
    AppState, command_http::preload_attribute_value_wire,
    visualization_frame::PublishedVisualizationFrame,
};
use light_core::{AttributeKey, AttributeValue, FixtureId, programming::ProgrammingOwner};
use light_wire::v2::visualization::{
    VisualizationDynamicStackEntry as Entry, VisualizationStackEntryType as Kind,
};
use std::sync::Arc;

pub(super) fn append(
    state: &AppState,
    source: &PublishedVisualizationFrame,
    stack: &mut Vec<Entry>,
) {
    if !stack.iter().any(|entry| entry.entry_type == Kind::Dynamic) {
        return;
    }
    let engine = state.output.engine();
    if !Arc::ptr_eq(&source.source_snapshot, &engine.snapshot()) {
        return;
    }
    // Prefer the exact source the sampler used. Absolute lanes need not resolve an
    // ordinary frame, so share the Fixture Sheet's cached observation only in that case.
    let captured = source
        .dynamics
        .as_ref()
        .and_then(|sources| sources.ordinary.as_ref());
    let observed = captured
        .is_none()
        .then(|| state.output.cached_visualization_ordinary_values());
    if !Arc::ptr_eq(&source.source_snapshot, &engine.snapshot()) {
        return;
    }
    let start = stack.len();
    append_centers(stack, |fixture, attribute| {
        let key = AttributeKey(attribute.into());
        captured
            .and_then(|values| values.raw_value(fixture, &key))
            .or_else(|| observed.as_ref()?.get(&(fixture, key.clone())))
            .cloned()
            .or_else(|| {
                source
                    .source_snapshot
                    .fixture_defaults
                    .value(fixture, &key)
                    .cloned()
            })
            .or_else(|| {
                let owner = match attribute {
                    "position" => ProgrammingOwner::Position,
                    "focus" => ProgrammingOwner::Focus,
                    "zoom" => ProgrammingOwner::Zoom,
                    "color" => ProgrammingOwner::Color,
                    _ => return None,
                };
                engine.declared_default_family(&source.source_snapshot, fixture, owner)
            })
    });
    for entry in &mut stack[start..] {
        if entry.attribute != "position" {
            continue;
        }
        let owner = FixtureId(entry.fixture_id);
        if let Some(base) = source.values.edit_base(owner, ProgrammingOwner::Position) {
            entry.value = Some(preload_attribute_value_wire(base));
        }
        if let Some(pose) = source.values.position_center(owner) {
            let angles = light_core::programming::PositionIntent::angles(
                pose.pan_degrees,
                pose.tilt_degrees,
            );
            entry.resolved_value = Some(preload_attribute_value_wire(&AttributeValue::Position(
                Arc::new(angles),
            )));
        }
    }
}

pub(super) fn append_centers(
    stack: &mut Vec<Entry>,
    mut base: impl FnMut(FixtureId, &str) -> Option<AttributeValue>,
) {
    // The operator projection is ordered by fixture and attribute. Several controllers or
    // lanes can drive one owner, but its center is always a single value.
    let mut previous = None;
    for index in 0..stack.len() {
        let entry = &stack[index];
        if entry.entry_type != Kind::Dynamic {
            continue;
        }
        if previous.is_some_and(|last: usize| {
            stack[last].fixture_id == entry.fixture_id && stack[last].attribute == entry.attribute
        }) {
            continue;
        }
        previous = Some(index);
        let value = base(FixtureId(entry.fixture_id), &entry.attribute);
        stack.push(Entry {
            fixture_id: entry.fixture_id,
            attribute: entry.attribute.clone(),
            entry_type: Kind::OrdinaryStatic,
            priority: i16::MIN,
            changed_at_millis: 0,
            source: "Resolved ordinary stack".into(),
            dynamic_id: None,
            pool_number: None,
            name: "Static base".into(),
            runtime_instance_id: None,
            controller_id: None,
            lane_id: None,
            size: None,
            activation_mix: None,
            paused: false,
            hidden: true,
            pending: false,
            winning: false,
            // Missing means the fixture profile's ordinary default applies.
            value: value.as_ref().map(preload_attribute_value_wire),
            resolved_value: None,
        });
    }
}
