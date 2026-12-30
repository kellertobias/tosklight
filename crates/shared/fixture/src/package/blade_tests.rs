use super::read_fixture_package;
use std::{fs, path::Path};

#[test]
fn jb_blade_b_is_an_independent_position_and_never_a_blue_emitter() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library");
    let mut checked = 0;
    for file in fs::read_dir(dir).unwrap() {
        let file = file.unwrap();
        if !file
            .file_name()
            .to_string_lossy()
            .starts_with("jb-lighting--")
        {
            continue;
        }
        let profile = read_fixture_package(&fs::read(file.path()).unwrap()).unwrap();
        for mode in &profile.modes {
            let slots = mode.primary_slots().unwrap();
            let mut blades = 0;
            for blade in 1..=4 {
                let name = format!("Blade{blade}B");
                let Some(b) = mode
                    .channels
                    .iter()
                    .find(|c| c.functions.iter().any(|f| f.name == name))
                else {
                    continue;
                };
                let a_name = format!("Blade{blade}A");
                let a = mode
                    .channels
                    .iter()
                    .find(|c| c.functions.iter().any(|f| f.name == a_name))
                    .unwrap();
                let key = format!("shaper.blade.{blade}.position");
                assert_eq!(&*a.attribute.0, key);
                assert_eq!(b.attribute, a.attribute);
                assert_eq!(b.fixture_attribute, b.attribute);
                assert_ne!(a.head_id, b.head_id);
                assert_eq!((b.default_raw, b.highlight_raw), (0, 0));
                assert!(!b.reacts_to_virtual_intensity && !b.snap);
                if profile.name == "M15 Profile" {
                    let offset = [0, 2, 1, 3][blade - 1];
                    match mode.name.as_str() {
                        "Mode 1 (47 ch)" => {
                            assert_eq!(slots[&b.id], 17 + 2 * offset);
                            assert!(b.secondary_slots.is_empty());
                        }
                        "Mode 2 (71 ch)" => {
                            assert_eq!(slots[&b.id], 24 + 4 * offset);
                            assert_eq!(b.secondary_slots, [25 + 4 * offset]);
                        }
                        _ => {}
                    }
                }
                blades += 1;
            }
            if blades > 0 {
                assert_eq!(blades, 4);
                let blue = mode
                    .channels
                    .iter()
                    .find(|c| &*c.attribute.0 == "color.blue")
                    .unwrap();
                assert!(!blue.reacts_to_virtual_intensity && !blue.virtual_intensity_inverted);
                assert!(
                    mode.heads
                        .iter()
                        .any(|h| h.id == blue.head_id && h.master_shared)
                );
                checked += 1;
            }
        }
    }
    assert!(checked >= 100);
}
