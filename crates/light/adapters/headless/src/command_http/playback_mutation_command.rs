//! Whole assignments share the PBK grammar with Cue commands but never edit the target object.
use super::playback_address_command::{self, CommandPlaybackTarget};
use super::programming_ports::{
    CommandLineProgrammer, ServerProgrammingPorts, clear_command_line, recording_context,
};
use light_application::{
    ActionContext, ActionEnvelope, PlaybackTopologyAction, PlaybackTopologyAddress,
    PlaybackTopologyCommand, ProgrammingExecution,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Mutation {
    Move,
    Copy,
    Delete,
}

impl Mutation {
    fn from_token(token: &str) -> Option<Self> {
        match token {
            "MOVE" | "MOV" => Some(Self::Move),
            "COPY" | "CPY" => Some(Self::Copy),
            "DELETE" | "DEL" => Some(Self::Delete),
            _ => None,
        }
    }

    pub(super) fn pending(command: &str) -> Option<Self> {
        let mut words = command.split_whitespace();
        let operation = Self::from_token(words.next()?)?;
        if words.next().is_none() {
            return Some(operation);
        }
        let (tokens, timing) = super::super::tokenize_programmer_command(command).ok()?;
        if timing.fade || timing.fade_millis.is_some() || timing.delay_millis.is_some() {
            return None;
        }
        let (_, rest) = playback_address_command::parse(&tokens[1..]).ok()?;
        (operation != Self::Delete && rest == ["AT"]).then_some(operation)
    }
}

pub(super) struct ParsedMutation {
    source: CommandPlaybackTarget,
    transfer: Option<(CommandPlaybackTarget, bool)>,
}

pub(super) fn parse(command: &str) -> Result<Option<ParsedMutation>, String> {
    let mut words = command.split_whitespace();
    let Some(operation) = words
        .next()
        .and_then(|word| Mutation::from_token(&word.to_ascii_uppercase()))
    else {
        return Ok(None);
    };
    if !words
        .next()
        .is_some_and(|word| word.eq_ignore_ascii_case("PBK"))
    {
        return Ok(None);
    }
    let (tokens, timing) = super::super::tokenize_programmer_command(command)?;
    let (source, rest) = playback_address_command::parse(&tokens[1..])?;
    if operation == Mutation::Delete && rest.first().is_some_and(|word| word == "CUE") {
        return Ok(None);
    }
    if timing.fade || timing.fade_millis.is_some() || timing.delay_millis.is_some() {
        return Err("Playback edits do not accept timing".into());
    }
    let transfer = match operation {
        Mutation::Delete if rest.is_empty() => None,
        Mutation::Delete => return Err("Unexpected tokens after Playback address".into()),
        Mutation::Move | Mutation::Copy => {
            if rest.first().is_none_or(|word| word != "AT") {
                return Err("MOVE and COPY require AT and a destination Playback".into());
            }
            let (destination, rest) = playback_address_command::parse(&rest[1..])?;
            if !rest.is_empty() {
                return Err("Unexpected tokens after destination Playback".into());
            }
            Some((destination, operation == Mutation::Copy))
        }
    };
    Ok(Some(ParsedMutation { source, transfer }))
}

impl ServerProgrammingPorts<'_> {
    pub(super) fn mutate_playback_command(
        &self,
        programmers: &dyn CommandLineProgrammer,
        context: &ActionContext,
        command: &str,
    ) -> Option<ProgrammingExecution> {
        let parsed = match parse(command) {
            Ok(Some(parsed)) => parsed,
            Ok(None) => return None,
            Err(error) => return Some(self.recording_execution(context, command, Err(error))),
        };
        let result = (|| {
            let state = self.state();
            let (show, store) = super::super::command_presets::active_show_store(state)?;
            let revision = store
                .portable_revision()
                .map_err(|error| error.to_string())?
                .value();
            let pages = store
                .objects("playback_page")
                .map_err(|error| error.to_string())?;
            // Read the selected surface at most once, even for two undotted addresses.
            let selected = std::cell::OnceCell::new();
            let endpoint = |target| -> Result<PlaybackTopologyAddress, String> {
                let (page, position) = match target {
                    CommandPlaybackTarget::ExplicitPage { page, position } => (page, position),
                    CommandPlaybackTarget::CurrentPage { position } => (
                        selected
                            .get_or_init(|| {
                                state
                                    .installation
                                    .command_page(context.desk_id)
                                    .map_err(|error| error.to_string())
                            })
                            .clone()?,
                        position,
                    ),
                };
                let object = pages.iter().find(|object| object.body["number"] == page);
                Ok(PlaybackTopologyAddress {
                    address: light_playback::PlaybackAddress::new(page, position)?,
                    expected_page_revision: object.map_or(0, |object| object.revision),
                    expected_page_object_id: object.map(|object| object.id.clone()),
                })
            };
            let source = endpoint(parsed.source)?;
            let action = match parsed.transfer {
                Some((destination, copy)) => PlaybackTopologyAction::TransferPlayback {
                    source,
                    destination: endpoint(destination)?,
                    copy,
                },
                None => PlaybackTopologyAction::ClearPlayback {
                    address: source.address,
                    expected_page_revision: source.expected_page_revision,
                    expected_page_object_id: source.expected_page_object_id,
                },
            };
            let context =
                recording_context(context, "playback-edit").with_expected_revision(revision);
            let ports = super::super::ServerPlaybackTopologyPorts::within_active_show(
                state.clone(),
                self.session().clone(),
                show.id,
            );
            state
                .playback
                .handle_topology(
                    ActionEnvelope {
                        context: context.clone(),
                        command: PlaybackTopologyCommand {
                            show_id: show.id,
                            action,
                        },
                    },
                    &ports,
                )
                .map_err(|error| error.message)?;
            clear_command_line(programmers, self.session())?;
            Ok((
                1,
                self.accepted_recording_command(&context, command, 1),
                false,
            ))
        })();
        Some(self.recording_execution(context, command, result))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_bare_operation_or_complete_source_arms_playback_buttons() {
        for (command, operation) in [
            ("MOV", Mutation::Move),
            ("COPY", Mutation::Copy),
            ("DELETE", Mutation::Delete),
            ("MOVE PBK 99 . 1000 AT", Mutation::Move),
            ("CPY PBK 1 AT", Mutation::Copy),
            ("COPY PBK 3.71 AT", Mutation::Copy),
        ] {
            assert_eq!(Mutation::pending(command), Some(operation), "{command}");
        }
        for command in [
            "DELETE PBK 1 AT",
            "MOVE PBK 1 . AT",
            "COPY PBK 100.1 AT",
            "COPY PBK 2.71",
            "MOVE GROUP 4 AT",
            "COPY CUELIST 42 CUE 1 AT",
        ] {
            assert_eq!(Mutation::pending(command), None, "{command}");
        }
    }

    #[test]
    fn whole_playback_commands_leave_cues_and_other_objects_to_their_own_handlers() {
        for command in [
            "DELETE PBK 1 CUE 2",
            "DELETE PBK 2.5 CUE",
            "COPY CUE 1 AT CUE 2",
            "MOVE GROUP 2 AT GROUP 3",
        ] {
            assert!(parse(command).unwrap().is_none(), "{command}");
        }
        for command in [
            "MOVE PBK 1",
            "COPY PBK 2 AT",
            "COPY PBK 3 AT PBK 1001",
            "DEL PBK 4 TIME 1",
            "DELETE PBK 3 AT PBK 1",
        ] {
            assert!(parse(command).is_err(), "{command}");
        }
    }
}
