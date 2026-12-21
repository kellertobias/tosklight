//! Emit static desktop predictions from the same functions used to handle physical keys.
use light_programmer::command_line::{
    CommandGesture, CommandGestureKind, CommandKey, command_token, gesture_binding, root_token,
};
use serde_json::{Value, json};
use std::path::PathBuf;

fn output() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../apps/light-desktop/src/components/control/keypadBindings.json")
}

fn bindings() -> Result<String, serde_json::Error> {
    let mut table = json!({"root": {}, "tokens": {}, "hold": {}, "shift_hold": {},
        "double": {}, "shift_double": {}, "shift_regular": {}});
    let keys = "SET GRP CUE PLAYBACK OFF UND CLR DEL MOV CPY TRU DIV BACKSPACE AT ENT PRE REC ESC SHIFT TIME DELAY LINK SELECT HIGH PREV NEXT ALL ENC PGUP PGDN ALIGN FADE + - . 0 1 2 3 4 5 6 7 8 9";
    for name in keys.split_whitespace() {
        let Ok(key) = CommandKey::try_from(name) else {
            continue;
        };
        if let Some(root) = root_token(key) {
            table["root"][name] = Value::from(root);
        }
        let token = command_token(key);
        if !token.is_empty() && token != name {
            table["tokens"][name] = Value::from(token);
        }
        use CommandGestureKind::{Double, Hold, Regular};
        for (layer, kind, shifted) in [
            ("hold", Hold, false),
            ("shift_hold", Hold, true),
            ("double", Double, false),
            ("shift_double", Double, true),
            ("shift_regular", Regular, true),
        ] {
            if let Some(binding) = gesture_binding(key, CommandGesture { kind, shifted }) {
                table[layer][name] = serde_json::to_value(binding)?;
            }
        }
    }
    Ok(serde_json::to_string_pretty(&table)? + "\n")
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    std::fs::write(output(), bindings()?)?;
    Ok(())
}

#[test]
fn desktop_predictions_are_current() {
    assert_eq!(
        std::fs::read_to_string(output()).unwrap(),
        bindings().unwrap(),
        "run cargo run -p light-programmer --example generate-keypad"
    );
}
