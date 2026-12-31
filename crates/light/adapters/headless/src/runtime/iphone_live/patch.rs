//! DMX paperwork and live fixture identification for a paired phone.
use light_fixture::{PatchPolicy, PatchedFixture, SplitPatch};
use light_wire::v2::iphone_live::PhonePatchRow;

pub(in crate::runtime) fn append_rows(
    rows: &mut Vec<PhonePatchRow>,
    id: u32,
    fixture: &PatchedFixture,
) {
    let definition = &fixture.definition;
    if fixture.virtual_fixture_number.is_some() || definition.patch_policy() != PatchPolicy::Dmx {
        return;
    }
    let model = if definition.name.trim().is_empty() {
        definition.model.trim()
    } else {
        definition.name.trim()
    };
    let fixture_type = format!("{} {model}", definition.manufacturer.trim())
        .trim()
        .to_owned();
    let footprints = definition.split_footprints();
    let mut append = |instance: u32,
                      name: &str,
                      universe: Option<u16>,
                      address: Option<u16>,
                      patches: &[SplitPatch]| {
        for (&split, &footprint) in &footprints {
            // Older single-block fixtures stored just the parent address. Once a
            // split list exists it is authoritative, even for an unpatched block.
            let binding = if patches.is_empty() && footprints.len() == 1 {
                universe.zip(address)
            } else {
                patches
                    .iter()
                    .find(|p| p.split == split)
                    .and_then(|p| p.universe.zip(p.address))
            };
            let (universe, address) = binding.unzip();
            rows.push(PhonePatchRow {
                id,
                name: name.to_owned(),
                fixture_type: fixture_type.clone(),
                mode: definition.mode.clone(),
                instance,
                split,
                universe,
                address,
                footprint,
            });
        }
    };
    append(
        0,
        &fixture.name,
        fixture.universe,
        fixture.address,
        &fixture.split_patches,
    );
    for (index, copy) in fixture.multipatch.iter().enumerate() {
        let name = if copy.name.trim().is_empty() {
            &fixture.name
        } else {
            &copy.name
        };
        append(
            index as u32 + 1,
            name,
            copy.universe,
            copy.address,
            &copy.split_patches,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::output_scheduler::position_test_support as physical;
    use light_core::FixtureId;
    use light_fixture::{FixtureSplit, MultiPatchInstance};

    #[test]
    fn multi_patch_keeps_each_split_and_unpatched_assignment() {
        let mut profile = physical::moving_head();
        let mode = &mut profile.modes[0];
        mode.splits = vec![
            FixtureSplit {
                number: 1,
                footprint: 2,
            },
            FixtureSplit {
                number: 3,
                footprint: 2,
            },
        ];
        mode.channels[1].split = 3;
        mode.channels[1].secondary_slots = vec![2];
        let mut fixture = physical::patched(&profile, FixtureId::new(), 10);
        fixture.name = "Floor".into();
        fixture.split_patches = vec![
            SplitPatch {
                split: 1,
                universe: None,
                address: None,
            },
            SplitPatch {
                split: 3,
                universe: Some(1),
                address: Some(511),
            },
        ];
        fixture.multipatch.push(MultiPatchInstance {
            name: "Balcony".into(),
            split_patches: vec![
                SplitPatch {
                    split: 3,
                    universe: Some(4),
                    address: Some(401),
                },
                SplitPatch {
                    split: 1,
                    universe: Some(3),
                    address: Some(301),
                },
            ],
            ..Default::default()
        });
        let mut rows = vec![];
        append_rows(&mut rows, 7, &fixture);
        let assignments = rows
            .iter()
            .map(|r| (r.instance, r.split, r.universe, r.address, r.footprint))
            .collect::<Vec<_>>();
        assert_eq!(
            assignments,
            vec![
                (0, 1, None, None, 2),
                (0, 3, Some(1), Some(511), 2),
                (1, 1, Some(3), Some(301), 2),
                (1, 3, Some(4), Some(401), 2),
            ]
        );
        assert_eq!(rows[0].name, "Floor");
        assert_eq!(rows[2].name, "Balcony");
        assert_eq!(rows[2].fixture_type, format!("Test {}", profile.name));
        assert_eq!(rows[2].mode, fixture.definition.mode);
    }
}
