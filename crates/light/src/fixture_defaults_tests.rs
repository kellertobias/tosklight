use super::*;
use light_dynamics::{DynamicSemanticValue, DynamicValueTiming};

fn group_value(value: AttributeValue) -> light_programmer::ProgrammerGroupUpdate {
    light_programmer::ProgrammerGroupUpdate {
        replacement_projections: HashMap::new(),
        preset_reference: None,
        group_id: "front".into(),
        attribute: AttributeKey::intensity(),
        value,
        programmer_order: 1,
        fade: true,
        fade_millis: Some(500),
        delay_millis: Some(100),
    }
}
#[test]
fn group_spreads_freeze_members_in_rank_order_and_current_preset_values() {
    let heads = [FixtureId::new(), FixtureId::new(), FixtureId::new()];
    let groups = HashMap::from([(
        "front".into(),
        light_programmer::GroupDefinition {
            id: "front".into(),
            fixtures: heads.to_vec(),
            ..Default::default()
        },
    )]);
    let mut value = group_value(AttributeValue::Spread(vec![0.1, 0.9]));
    let snapshot = EngineSnapshot::default();
    let expanded =
        expand_group(&value, &groups, &HashMap::new(), &snapshot, &HashMap::new()).unwrap();
    assert_eq!(
        expanded,
        vec![
            (heads[0], AttributeValue::Normalized(0.1)),
            (heads[1], AttributeValue::Normalized(0.5)),
            (heads[2], AttributeValue::Normalized(0.9))
        ]
    );
    let id = uuid::Uuid::new_v4();
    value.preset_reference = Some(light_core::PresetValueReference {
        preset_instance_id: id,
        source_owner: light_core::PresetValueOwner::Group {
            group_id: "front".into(),
        },
        source_attribute: AttributeKey::intensity(),
        sample_rank: None,
        member_fixture: None,
    });
    let preset = Preset {
        instance_id: Some(id),
        group_values: HashMap::from([(
            "front".into(),
            HashMap::from([(
                AttributeKey::intensity(),
                AttributeValue::Spread(vec![0.2, 0.6]),
            )]),
        )]),
        ..Default::default()
    };
    let expanded = expand_group(
        &value,
        &groups,
        &HashMap::new(),
        &snapshot,
        &HashMap::from([(id, preset)]),
    )
    .unwrap();
    assert_eq!(expanded[0].1, AttributeValue::Normalized(0.2));
    assert_eq!(expanded[2].1, AttributeValue::Normalized(0.6));
}
#[test]
fn static_semantic_and_fixed_values_are_captured_without_dynamic_sampling() {
    let timing = DynamicValueTiming::default();
    let static_value = AttributeValue::Position(std::sync::Arc::new(
        light_core::programming::PositionIntent::Angles {
            pan_degrees: light_core::programming::ScalarIntent::Value(30.0),
            tilt_degrees: light_core::programming::ScalarIntent::Value(40.0),
        },
    ));
    assert_eq!(
        static_dynamic_value(DynamicSemanticValue::Static {
            value: static_value.clone(),
            timing: timing.clone()
        }),
        Some(static_value)
    );
    assert_eq!(
        static_dynamic_value(DynamicSemanticValue::FixAt {
            value: 0.4,
            timing: timing.clone()
        }),
        Some(AttributeValue::Normalized(0.4))
    );
    assert!(
        static_dynamic_value(DynamicSemanticValue::DynamicOff {
            instance_link: uuid::Uuid::new_v4(),
            timing
        })
        .is_none()
    );
    assert!(static_dynamic_value(DynamicSemanticValue::Release).is_none());
}
#[test]
fn stored_semantic_and_component_forms_replace_conflicting_prior_defaults() {
    use light_core::programming::{PositionIntent, ProgrammingOwner};
    let mut values = HashMap::new();
    let semantic = AttributeValue::Position(std::sync::Arc::new(PositionIntent::Angles {
        pan_degrees: light_core::programming::ScalarIntent::Value(30.0),
        tilt_degrees: light_core::programming::ScalarIntent::Value(40.0),
    }));
    put_value(
        &mut values,
        ProgrammingOwner::Position.key(),
        semantic.clone(),
    );
    put_value(
        &mut values,
        AttributeKey("position.pan".into()),
        AttributeValue::Normalized(0.6),
    );
    assert!(!values.contains_key(ProgrammingOwner::Position.key_ref()));
    put_value(&mut values, ProgrammingOwner::Position.key(), semantic);
    assert!(!values.contains_key(&AttributeKey("position.pan".into())));
}
