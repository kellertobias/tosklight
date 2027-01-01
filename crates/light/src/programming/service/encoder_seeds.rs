//! Presets write exact fixtures even when the selection is a live Group. A subsequent
//! encoder turn must start at the last authored value of each owner in this lane. Keep this
//! projection local to edit planning: stored ownership, provenance and Group curves stay intact.
use crate::{
    ActionError, ActionErrorKind, ProgrammingValueIntent, ProgrammingValueOperation,
    ProgrammingValuesEnvironment,
};
use light_core::{
    AttributeKey, AttributeValue, FixtureId, ProgrammerEditStamp, TimedValue, programming::*,
};
use light_programmer::ProgrammerState;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

type FixtureValues = HashMap<(FixtureId, AttributeKey), AttributeValue>;
type GroupValues = HashMap<(String, AttributeKey), AttributeValue>;

pub(super) fn active_value_maps(
    state: &ProgrammerState,
    preload: bool,
    intent: &ProgrammingValueIntent,
    environment: &ProgrammingValuesEnvironment,
) -> Result<(FixtureValues, GroupValues), ActionError> {
    let (fixtures, groups) = if preload {
        (&state.preload_pending, &state.preload_group_pending)
    } else {
        (state.values.as_ref(), state.group_values.as_ref())
    };
    let mut active: FixtureValues = fixtures
        .iter()
        .map(|v| ((v.fixture_id, v.attribute.clone()), v.value.clone()))
        .collect();
    let mut scoped: GroupValues = groups
        .iter()
        .flat_map(|(id, values)| {
            values
                .iter()
                .map(move |(key, v)| ((id.clone(), key.clone()), v.value.clone()))
        })
        .collect();
    if groups.is_empty() {
        return Ok((active, scoped));
    }
    let family = match &intent.operation {
        ProgrammingValueOperation::ComponentEdits(edits)
            if !edits.is_empty() && absolute_position_pair(edits).is_none() =>
        {
            Some(edits[0].owner())
        }
        ProgrammingValueOperation::RelativeStep(_) => None,
        _ => return Ok((active, scoped)),
    };
    let key = &intent.attribute;
    let selected = intent.group_id.as_ref();
    let members = match selected {
        Some(id) => match environment.group_members.get(id) {
            Some(members) => members.as_slice(),
            None => return Ok((active, scoped)),
        },
        None => intent.fixture_ids.as_slice(),
    };
    let wanted = members.iter().copied().collect::<HashSet<_>>();
    let mut stamps = HashMap::new();
    for v in fixtures
        .iter()
        .filter(|v| v.attribute == *key && wanted.contains(&v.fixture_id))
    {
        stamps.insert(v.fixture_id, fixture_stamp(v));
    }
    // Project other live Groups only onto the members being edited. The selected
    // Group retains its own template, curves and dormant exceptions.
    for (id, values) in groups {
        if selected == Some(id) {
            continue;
        }
        let (Some(group), Some(source)) = (values.get(key), environment.group_members.get(id))
        else {
            continue;
        };
        let stamp = ProgrammerEditStamp {
            changed_at: group.changed_at,
            programmer_order: group.programmer_order,
        };
        for (ordinal, &owner) in source.iter().enumerate() {
            if !wanted.contains(&owner)
                || stamps
                    .get(&owner)
                    .is_some_and(|old| !stamp.supersedes(old.changed_at, old.programmer_order))
            {
                continue;
            }
            let value = match &group.value {
                AttributeValue::GroupFamily(assignment) => assignment.for_member(owner),
                value => value,
            };
            let seed = fixture_seed(value, environment, id, owner, ordinal)?;
            stamps.insert(owner, stamp);
            active.insert((owner, key.clone()), seed);
        }
    }
    if let Some(id) = selected
        && let Some(group) = groups.get(id).and_then(|values| values.get(key))
    {
        stamps.retain(|_, stamp| stamp.supersedes(group.changed_at, group.programmer_order));
        if !stamps.is_empty() {
            let address = (id.clone(), key.clone());
            if let Some(owner) = family {
                let mut seed = match &group.value {
                    AttributeValue::GroupFamily(assignment) => assignment.as_ref().clone(),
                    value => GroupFamilyAssignment {
                        owner,
                        template: value.clone(),
                        members: Default::default(),
                    },
                };
                for fixture in stamps.keys() {
                    if let Some(value) = active.get(&(*fixture, key.clone())) {
                        seed.members.insert(fixture.0, value.clone());
                    }
                }
                scoped.insert(address, AttributeValue::GroupFamily(Arc::new(seed)));
            } else {
                // A scalar Group stores a single value or a spread. Rebuild the
                // spread from exact bases only when a newer edit superseded it.
                scoped.remove(&address);
                for (ordinal, &owner) in members.iter().enumerate() {
                    if !stamps.contains_key(&owner) {
                        let seed = fixture_seed(&group.value, environment, id, owner, ordinal)?;
                        active.insert((owner, key.clone()), seed);
                    }
                }
            }
        }
    }
    Ok((active, scoped))
}

fn fixture_stamp(value: &TimedValue) -> ProgrammerEditStamp {
    ProgrammerEditStamp {
        changed_at: value.changed_at,
        programmer_order: value.programmer_order,
    }
}

// A fixture cannot inherit a live spread. Sample its original spatial rank,
// even when editing only one member or selecting in a different order.
fn fixture_seed(
    value: &AttributeValue,
    environment: &ProgrammingValuesEnvironment,
    id: &str,
    owner: FixtureId,
    ordinal: usize,
) -> Result<AttributeValue, ActionError> {
    if value.spread_control_points() == 0 {
        return Ok(value.clone());
    }
    let size = environment.group_members[id].len();
    let count = environment
        .group_rank_counts
        .get(id)
        .copied()
        .unwrap_or(size);
    let rank = match environment.group_ranks.get(id) {
        Some(ranks) => ranks.get(&owner).copied(),
        None => (count == size).then_some(ordinal),
    }
    .ok_or_else(|| {
        ActionError::new(
            ActionErrorKind::Invalid,
            "Encoder Group member is missing its rank",
        )
    })?;
    let context = environment
        .family_contexts
        .get(&owner)
        .map(|ctx| ctx.borrowed())
        .unwrap_or_default();
    compile_programming_ranks(value, count, &[rank], &context)
        .map_err(|error| ActionError::new(ActionErrorKind::Invalid, error.to_string()))?
        .at_rank(0)
        .cloned()
        .ok_or_else(|| {
            ActionError::new(
                ActionErrorKind::Invalid,
                "Encoder Group rank is unavailable",
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ProgrammingFamilyContext, ProgrammingValueMutation};
    use light_core::SessionId;
    use light_programmer::{NormalProgrammerValueMutation, ProgrammerRegistry};

    fn angles(pan: f32, tilt: f32) -> AttributeValue {
        AttributeValue::Position(Arc::new(PositionIntent::angles(pan, tilt)))
    }

    fn turn(
        state: &ProgrammerState,
        preload: bool,
        environment: &ProgrammingValuesEnvironment,
        fixture_ids: Vec<FixtureId>,
    ) -> ProgrammingValueMutation {
        let intent = ProgrammingValueIntent {
            group_id: fixture_ids.is_empty().then(|| "spot".into()),
            fixture_ids,
            attribute: ProgrammingOwner::Position.key(),
            operation: ProgrammingValueOperation::ComponentEdits(vec![
                ComponentEdit::ActivateAngles,
                ComponentEdit::Scalar {
                    component: ProgrammingComponent::Tilt,
                    operation: ScalarEdit::Relative(1.0),
                },
            ]),
            undo_group: Some("wheel".into()),
            timing: Default::default(),
            displayed_source: None,
            color_adoption: Default::default(),
        };
        let (active, groups) = active_value_maps(state, preload, &intent, environment).unwrap();
        let mut planned =
            super::super::plan_value_intent(&intent, environment, active, groups).unwrap();
        assert_eq!(planned.len(), 1);
        planned.remove(0)
    }

    #[test]
    fn both_lanes_turn_from_newer_fixture_targets_then_accumulate_on_the_group() {
        let [a, b, dormant] = [FixtureId::new(), FixtureId::new(), FixtureId::new()];
        let key = ProgrammingOwner::Position.key();
        let mut environment = ProgrammingValuesEnvironment::default();
        environment.group_members.insert("spot".into(), vec![a, b]);
        for (id, pan, tilt) in [(a, -35., -61.), (b, 35., -49.)] {
            environment.family_contexts.insert(
                id,
                ProgrammingFamilyContext {
                    solved_angles: Some(JointAngles {
                        pan_degrees: pan,
                        tilt_degrees: tilt,
                    }),
                    ..Default::default()
                },
            );
        }
        let session = SessionId::new();
        let registry = ProgrammerRegistry::default();
        registry.start(session);
        registry.apply_normal_values(
            session,
            &[NormalProgrammerValueMutation::SetGroup {
                group_id: "spot".into(),
                attribute: key.clone(),
                value: AttributeValue::GroupFamily(Arc::new(GroupFamilyAssignment {
                    owner: ProgrammingOwner::Position,
                    template: angles(0., 1.),
                    members: [(dormant.0, angles(-200., 17.))].into(),
                })),
                timing: Default::default(),
            }],
        );
        let stage_center = AttributeValue::Position(Arc::new(PositionIntent::target(
            TargetReference::Origin,
            [0.; 3],
        )));
        registry
            .apply_normal_preset_recall(
                session,
                &[a, b].map(|fixture_id| NormalProgrammerValueMutation::SetFixture {
                    fixture_id,
                    attribute: key.clone(),
                    value: stage_center.clone(),
                    timing: Default::default(),
                }),
                "Stage Center".into(),
            )
            .unwrap();
        for preload in [false, true] {
            let mut state = registry.get(session).unwrap();
            let groups = if preload {
                state.preload_pending = std::mem::take(Arc::make_mut(&mut state.values));
                state.preload_group_pending =
                    std::mem::take(Arc::make_mut(&mut state.group_values));
                &mut state.preload_group_pending
            } else {
                Arc::make_mut(&mut state.group_values)
            };
            let stored = groups.get_mut("spot").unwrap().get_mut(&key).unwrap();
            // The higher desk order must beat a wall-clock correction.
            stored.changed_at += chrono::Duration::minutes(1);
            for step in [1., 2.] {
                let ProgrammingValueMutation::SetGroup {
                    value: AttributeValue::GroupFamily(group),
                    ..
                } = turn(&state, preload, &environment, vec![])
                else {
                    panic!("one live Group expected")
                };
                assert_eq!(group.template, angles(0., 1. + step));
                assert_eq!(group.for_member(a), &angles(-35., -61. + step));
                assert_eq!(group.for_member(b), &angles(35., -49. + step));
                assert_eq!(group.for_member(dormant), &angles(-200., 17.));
                let groups = if preload {
                    &mut state.preload_group_pending
                } else {
                    Arc::make_mut(&mut state.group_values)
                };
                let stored = groups.get_mut("spot").unwrap().get_mut(&key).unwrap();
                stored.value = AttributeValue::GroupFamily(group);
                stored.programmer_order += 10;
            }
            let ProgrammingValueMutation::SetFixture { value, .. } =
                turn(&state, preload, &environment, vec![b])
            else {
                panic!("one exact fixture expected")
            };
            assert_eq!(value, angles(35., -46.));
        }
    }

    #[test]
    fn intensity_and_focus_offset_each_members_latest_value() {
        let [a, b, c] = [FixtureId::new(), FixtureId::new(), FixtureId::new()];
        let mut environment = ProgrammingValuesEnvironment::default();
        environment
            .group_members
            .insert("spot".into(), vec![a, b, c]);
        environment.group_members.insert("other".into(), vec![c]);
        for (attribute, operation) in [
            (
                AttributeKey::intensity(),
                ProgrammingValueOperation::RelativeStep(0.125),
            ),
            (
                ProgrammingOwner::Focus.key(),
                ProgrammingValueOperation::ComponentEdits(vec![ComponentEdit::Scalar {
                    component: ProgrammingComponent::Focus,
                    operation: ScalarEdit::Relative(0.125),
                }]),
            ),
        ] {
            let session = SessionId::new();
            let registry = ProgrammerRegistry::default();
            registry.start(session);
            let group = |id: &str, value| NormalProgrammerValueMutation::SetGroup {
                group_id: id.into(),
                attribute: attribute.clone(),
                value: AttributeValue::Normalized(value),
                timing: Default::default(),
            };
            registry.apply_normal_values(session, &[group("spot", 0.125)]);
            registry.apply_normal_values(
                session,
                &[NormalProgrammerValueMutation::SetFixture {
                    fixture_id: b,
                    attribute: attribute.clone(),
                    value: AttributeValue::Normalized(0.375),
                    timing: Default::default(),
                }],
            );
            registry.apply_normal_values(session, &[group("other", 0.625)]);
            let intent = ProgrammingValueIntent {
                group_id: Some("spot".into()),
                fixture_ids: vec![],
                attribute,
                operation,
                undo_group: None,
                timing: Default::default(),
                displayed_source: None,
                color_adoption: Default::default(),
            };
            let state = registry.get(session).unwrap();
            let (active, groups) = active_value_maps(&state, false, &intent, &environment).unwrap();
            let planned =
                super::super::plan_value_intent(&intent, &environment, active, groups).unwrap();
            let [ProgrammingValueMutation::SetGroup { value, .. }] = planned.as_slice() else {
                panic!("expected a single live group edit")
            };
            let expected = vec![0.25, 0.5, 0.75];
            if let AttributeValue::GroupFamily(group) = value {
                for (id, value) in [a, b, c].into_iter().zip(expected) {
                    assert_eq!(group.for_member(id), &AttributeValue::Normalized(value));
                }
            } else {
                assert_eq!(value, &AttributeValue::Spread(expected));
            }
        }
    }

    #[test]
    fn a_single_fixture_uses_its_spatial_group_rank() {
        let [a, b, c] = [FixtureId::new(), FixtureId::new(), FixtureId::new()];
        let mut environment = ProgrammingValuesEnvironment::default();
        environment
            .group_members
            .insert("spot".into(), vec![a, b, c]);
        environment
            .group_ranks
            .insert("spot".into(), [(a, 1), (b, 0), (c, 1)].into());
        environment.group_rank_counts.insert("spot".into(), 2);
        let session = SessionId::new();
        let registry = ProgrammerRegistry::default();
        registry.start(session);
        registry.apply_normal_values(
            session,
            &[NormalProgrammerValueMutation::SetGroup {
                group_id: "spot".into(),
                attribute: ProgrammingOwner::Position.key(),
                value: AttributeValue::Position(Arc::new(PositionIntent::Angles {
                    pan_degrees: ScalarIntent::Value(57.),
                    tilt_degrees: ScalarIntent::Spread(vec![-20., 40.]),
                })),
                timing: Default::default(),
            }],
        );
        let state = registry.get(session).unwrap();
        for (id, expected) in [(a, 41.), (b, -19.), (c, 41.)] {
            let ProgrammingValueMutation::SetFixture { value, .. } =
                turn(&state, false, &environment, vec![id])
            else {
                panic!("one exact fixture expected")
            };
            assert_eq!(value, angles(57., expected));
        }
    }
}
