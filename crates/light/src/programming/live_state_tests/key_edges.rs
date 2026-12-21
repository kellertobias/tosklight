use super::*;
use light_programmer::command_line::{CommandGesture, CommandGestureKind};

#[test]
fn every_release_preserves_desk_state_even_with_press_metadata() {
    let keys = "SET GRP CUE PBK OFF UND CLR DEL MOV CPY TRU DIV BACKSPACE AT ENT PRE REC ESC SHIFT TIME DELAY LINK SELECT HIGH PREV NEXT ALL ENC PGUP PGDN ALIGN FADE + - . 0 1 2 3 4 5 6 7 8 9";
    let gestures = [
        CommandGestureKind::Regular,
        CommandGestureKind::Double,
        CommandGestureKind::Hold,
    ]
    .into_iter()
    .flat_map(|kind| [false, true].map(|shifted| Some(CommandGesture { kind, shifted })))
    .chain([None]);
    for gesture in gestures {
        for name in keys.split_whitespace() {
            let setup = LiveSetup::new(8);
            let key = CommandKey::try_from(name).unwrap();
            let input = |phase| ProgrammingCommand::ApplyKey {
                key,
                phase,
                gesture,
                execute_policy: ExecutionPolicy::AtomicProgrammer,
            };
            let press = setup.handle(input(CommandKeyPhase::Press));
            let cursor = setup.events.latest_sequence();
            let persisted = setup.ports.persisted_operations.lock().len();
            let release = setup.handle(input(CommandKeyPhase::Release));
            let expected = if key == CommandKey::Shift {
                ProgrammingAction::ShiftReleased
            } else {
                ProgrammingAction::IgnoredRelease
            };
            assert!(
                matches!(release.outcome, ProgrammingOutcome::Accepted { action, .. } if action == expected),
                "{name} {gesture:?}"
            );
            assert_eq!(release.command_line, press.command_line);
            assert_eq!(setup.events.latest_sequence(), cursor);
            assert_eq!(setup.ports.persisted_operations.lock().len(), persisted);
            // The very next valid input must still work on the same desk.
            setup.press(CommandKey::Escape);
            assert_eq!(
                setup
                    .press(CommandKey::Digit(2))
                    .command_line
                    .visible_text(),
                "F2"
            );
        }
    }
}

#[test]
fn desk_only_controls_never_edit_the_programmer_command() {
    for name in "HIGH PREV NEXT ALL ENC PGUP PGDN ALIGN FADE".split_whitespace() {
        let setup = LiveSetup::new(8);
        let before = setup.press(CommandKey::Digit(4));
        let result = setup.press(CommandKey::try_from(name).unwrap());
        assert_eq!(result.command_line, before.command_line);
        assert!(matches!(
            result.outcome,
            ProgrammingOutcome::Accepted {
                action: ProgrammingAction::NoChange,
                ..
            }
        ));
    }
}
