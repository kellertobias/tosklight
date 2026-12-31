use super::*;
use light_wire::v2::{
    command_line::{
        CommandKey, CommandKeyPhase, CommandKeyRequest, ProgrammingSelectionAction,
        ProgrammingSelectionActionRequest,
    },
    live_action::{
        CommandLineExecuteLiveActionRequest, LiveAction, LiveActionFrame, LiveActionMessageType,
    },
    playback,
    preset_recording::PresetRecordingFamily,
};

pub(super) async fn dispatch(
    state: &AppState,
    session: &Session,
    frame: PhoneActionFrame,
) -> Result<(), String> {
    // Pin the show through target resolution AND dispatch. A tap already in flight must
    // never operate on a different show's fixture, preset or playback with the same number.
    let _active = state.active_show.acquire_shared().await;
    if current_show(state)?.id.0 != frame.show_id {
        return Err("The show has changed. Wait for the new show and try again.".into());
    }
    check_session(state, session)?;
    let value_edit = matches!(frame.action, PhoneAction::Value { .. });
    let action = match resolve(state, session, frame.action, &frame.request_id)? {
        Gesture::AddressHighlight(request) => {
            let state = state.clone();
            let session = session.clone();
            return tokio::task::spawn_blocking(move || {
                let _permit = _active;
                check_session(&state, &session)?;
                let context = programming_context(
                    &session,
                    light_application::ActionSource::UserInterface,
                    Some(&frame.request_id),
                );
                run_programming_interaction(
                    &state,
                    &session,
                    &context,
                    "iphone",
                    ProgrammingLockPolicy::RequireUnlocked,
                    || apply_address_highlight(&state, &session, &context, request),
                )
                .and_then(|result| result.output)
                .map(|_| ())
                .map_err(|error| error.message)
            })
            .await
            .map_err(|error| error.to_string())?;
        }
        Gesture::Live(action) => action,
    };
    let response = ws_dispatch::dispatch_live_action_live(
        state,
        session,
        LiveActionFrame {
            message_type: LiveActionMessageType::Action,
            protocol_version: 2,
            request_id: frame.request_id,
            session_id: session.id.0,
            action,
        },
    )
    .await;
    if !response.ok {
        return Err(response.error.unwrap_or_else(|| "Action failed".into()));
    }
    if let Some(payload) = response.payload {
        if payload["outcome"] == "rejected" {
            return Err(payload["error"]
                .as_str()
                .unwrap_or("Action rejected")
                .into());
        }
        if !payload["pending_choice"].is_null() {
            return Err("A choice is required at the desk.".into());
        }
        if value_edit && !payload["hold"].is_null() {
            return Err("Cannot read the current opening. Set Zoom with the slider first.".into());
        }
        if value_edit && payload["applied"] == 0 {
            return Err("No selected fixture supports this adjustment.".into());
        }
    }
    Ok(())
}

fn execute(value: String) -> Result<LiveAction, String> {
    if value.trim().is_empty() {
        return Err("Enter a command.".into());
    }
    command_http::validate_command(&value).map_err(|error| error.message)?;
    Ok(LiveAction::CommandLineExecute(
        CommandLineExecuteLiveActionRequest {
            value,
            pool_tap: None,
        },
    ))
}

enum Gesture {
    Live(LiveAction),
    AddressHighlight(AddressHighlightRequest),
}

fn resolve(
    state: &AppState,
    session: &Session,
    action: PhoneAction,
    request_id: &str,
) -> Result<Gesture, String> {
    match action {
        PhoneAction::AddressHighlight(request) => {
            return Ok(Gesture::AddressHighlight(request));
        }
        PhoneAction::Command { text } => execute(text),
        PhoneAction::Key { key } if key == "full" => {
            let line = state
                .programming
                .command_line_state(session.id)
                .ok_or("No programmer")?;
            let text = if line.pristine {
                ""
            } else {
                line.visible_text().trim()
            };
            if text.to_ascii_uppercase().ends_with("AT") {
                execute(format!("{text} 100"))
            } else {
                execute(format!("{text} AT 100").trim().to_owned())
            }
        }
        PhoneAction::Key { key } => Ok(LiveAction::CommandKey(CommandKeyRequest {
            key: keypad(&key)?,
            phase: CommandKeyPhase::Press,
            gesture: None,
            request_id: request_id.into(),
        })),
        PhoneAction::Fixture { id: 0, .. }
        | PhoneAction::Group { id: 0, .. }
        | PhoneAction::Preset { id: 0, .. } => Err("Numbers start at 1".into()),
        PhoneAction::Fixture { id, add, remove } => {
            let snapshot = state.output.snapshot();
            let fixture = command_parse::fixture_by_number(&snapshot.fixtures, id)
                .ok_or_else(|| format!("Fixture {id} does not exist"))?;
            if !remove {
                return execute(if add {
                    format!("+ {id}")
                } else {
                    format!("FIXTURE {id}")
                })
                .map(Gesture::Live);
            }
            let selection = state
                .programming
                .selection(session.id)
                .ok_or("No selection")?;
            let fixtures = selection
                .selected
                .iter()
                .filter(|&&other| {
                    other != fixture.fixture_id
                        && !fixture
                            .logical_heads
                            .iter()
                            .any(|head| head.fixture_id == other)
                })
                .map(|id| id.0)
                .collect();
            Ok(LiveAction::ProgrammingSelection(
                ProgrammingSelectionActionRequest {
                    request_id: request_id.into(),
                    action: ProgrammingSelectionAction::Replace {
                        fixtures,
                        expected_revision: selection.revision,
                    },
                },
            ))
        }
        PhoneAction::Group { id, add } => execute(if add {
            format!("+ GROUP {id}")
        } else {
            format!("GROUP {id}")
        }),
        PhoneAction::Preset { id, family } => {
            let keyword = match family {
                PresetRecordingFamily::Mixed => "ALL",
                PresetRecordingFamily::Intensity => "INTENSITY",
                PresetRecordingFamily::Color => "COLOR",
                PresetRecordingFamily::Position => "POSITION",
                PresetRecordingFamily::Beam => "BEAM",
            };
            execute(format!("AT {keyword} PRESET {id}"))
        }
        PhoneAction::Value {
            attribute,
            value,
            relative,
        } => {
            if !value.is_finite() {
                return Err("Expected a finite value".into());
            }
            let prefix = match attribute {
                PhoneAttribute::Dimmer => "AT",
                PhoneAttribute::Pan => "AT POSITION",
                PhoneAttribute::Tilt => "AT POSITION DIV",
                PhoneAttribute::Zoom => {
                    return zoom(state, session, request_id, value, relative).map(Gesture::Live);
                }
                PhoneAttribute::Focus => "AT FOCUS",
            };
            // A single minus is relative in the desk grammar.
            let number = if relative {
                format!("{} {}", if value < 0.0 { "-" } else { "+" }, value.abs())
            } else if value < 0.0 {
                format!("- - {}", -value)
            } else {
                value.abs().to_string()
            };
            execute(format!("{prefix} {number}"))
        }
        PhoneAction::Playback { page, slot, action } => {
            light_playback::PlaybackAddress::new(page, slot)?;
            let snapshot = state.output.snapshot();
            let definition = snapshot
                .playback_pages
                .iter()
                .find(|candidate| candidate.number == page)
                .and_then(|page| page.assignments.get(&slot))
                .ok_or("Playback is no longer assigned.")?;
            if !playback_actions(&definition.target).contains(&action) {
                return Err("This playback does not support that action.".into());
            }
            Ok(LiveAction::Playback(playback::PlaybackActionRequest {
                address: playback::PlaybackAddress::Playback {
                    page,
                    position: slot,
                },
                action: match action {
                    PhonePlaybackAction::Go => playback::PlaybackAction::Go { pressed: true },
                    PhonePlaybackAction::On => playback::PlaybackAction::On { pressed: true },
                    PhonePlaybackAction::Off => playback::PlaybackAction::Off { pressed: true },
                },
                control_source: playback::PlaybackControlSource {
                    surface_id: "iphone".into(),
                    control_id: slot,
                },
            }))
        }
    }
    .map(Gesture::Live)
}

fn keypad(key: &str) -> Result<CommandKey, String> {
    Ok(match key {
        "0" => CommandKey::Digit0,
        "1" => CommandKey::Digit1,
        "2" => CommandKey::Digit2,
        "3" => CommandKey::Digit3,
        "4" => CommandKey::Digit4,
        "5" => CommandKey::Digit5,
        "6" => CommandKey::Digit6,
        "7" => CommandKey::Digit7,
        "8" => CommandKey::Digit8,
        "9" => CommandKey::Digit9,
        "backspace" => CommandKey::Backspace,
        "dot" => CommandKey::Dot,
        "plus" => CommandKey::Plus,
        "minus" => CommandKey::Minus,
        "thru" => CommandKey::Thru,
        "div" => CommandKey::Divide,
        "group" => CommandKey::Group,
        "at" => CommandKey::At,
        "clear" => CommandKey::Clear,
        "enter" => CommandKey::Enter,
        "all" => CommandKey::All,
        "prev" => CommandKey::Previous,
        "next" => CommandKey::Next,
        "highlight" => CommandKey::Highlight,
        "escape" => CommandKey::Escape,
        _ => return Err(format!("Unknown remote key {key}")),
    })
}

pub(super) fn playback_actions(
    target: &light_playback::PlaybackTarget,
) -> &'static [PhonePlaybackAction] {
    use PhonePlaybackAction::{Go, Off, On};
    use light_playback::PlaybackTarget::*;
    match target {
        CueList { .. } | Timecode { .. } => &[Go, Off],
        Macro { .. } => &[Go],
        Dynamic { .. } => &[On, Off],
        Group { .. } | SpeedGroup { .. } | ProgrammerFade | CueFade | GrandMaster => &[],
    }
}

// A slider specifies the complete opening in degrees, including its optical convention.
// A component edit would need an existing accepted Zoom sample even for the first
// absolute value. Only nudges should require that sample.
fn zoom(
    state: &AppState,
    session: &Session,
    request_id: &str,
    value: f32,
    relative: bool,
) -> Result<LiveAction, String> {
    use light_wire::v2::{preload_values as pending, programming as normal, programming_intent::*};
    let registry = state.programming.programmers();
    let expected_capture_mode_revision = registry.capture_mode_revision();
    let programmer = registry.get(session.id).ok_or("No programmer")?;
    let slot = programmer_family_values::published_slots(state, &programmer.selected)
        .into_iter()
        .find(|s| s.id == "zoom" && !s.fixture_ids.is_empty())
        .ok_or("No Zoom on this selection.")?;
    let convention = slot
        .convention
        .ok_or("Select fixtures with the same Zoom convention.")?;
    let groups = programmer
        .selection_expression
        .as_ref()
        .map(light_programmer::SelectionExpression::live_group_owners)
        .unwrap_or_default();
    if groups.len() > 1 {
        // Preserve the command layer's fan-out to each live group owner.
        return execute(format!(
            "AT FOCUS DIV {} {}",
            if relative {
                if value < 0. { "-" } else { "+" }
            } else {
                ""
            },
            value.abs()
        ));
    }
    let group_id = groups.into_iter().next();
    let fixture_ids = if group_id.is_some() {
        vec![]
    } else {
        slot.fixture_ids
    };
    let absolute = ProgrammingZoomIntent {
        opening_degrees: ProgrammingScalarIntent::Value(value),
        convention,
    };
    let edits = vec![ProgrammingComponentEdit::Scalar {
        component: ProgrammingComponent::Zoom,
        operation: ProgrammingScalarEdit::Relative(value),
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
                    attribute: "zoom".into(),
                    operation: if relative {
                        ProgrammingPreloadValueOperation::ComponentEdits { edits }
                    } else {
                        ProgrammingPreloadValueOperation::AbsoluteSet {
                            value: ProgrammingPreloadAttributeValue::Zoom(absolute),
                        }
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
                    group_id,
                    attribute: "zoom".into(),
                    operation: if relative {
                        ProgrammingValueOperation::ComponentEdits { edits }
                    } else {
                        ProgrammingValueOperation::AbsoluteSet {
                            value: ProgrammingAttributeValue::Zoom(absolute),
                        }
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
