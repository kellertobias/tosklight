//! Command-line transport adapters.
//!
//! The HTTP and OSC surfaces share the same application service while keeping routing, domain
//! adaptation, event publication, and wire conversion independently readable and testable.

#[path = "command_http/preload_resources.rs"]
pub(in crate::runtime) mod preload_resources;

#[path = "command_http/adapter.rs"]
mod adapter;
#[path = "command_http/desk_keys.rs"]
mod desk_keys;
pub(super) use desk_keys::tap_gesture;
#[path = "command_http/color_attributes.rs"]
mod color_attributes;
#[path = "command_http/cue_deletion_command.rs"]
mod cue_deletion_command;
#[path = "command_http/cue_deletion_ports.rs"]
mod cue_deletion_ports;
#[path = "command_http/cue_deletion_programming_ports.rs"]
mod cue_deletion_programming_ports;
#[path = "command_http/cue_deletion_routes.rs"]
mod cue_deletion_routes;
#[path = "command_http/cue_deletion_wire.rs"]
mod cue_deletion_wire;
#[path = "command_http/cue_link_command.rs"]
mod cue_link_command;
#[path = "command_http/cue_link_programming_ports.rs"]
mod cue_link_programming_ports;
#[path = "command_http/cue_navigation_action.rs"]
mod cue_navigation_action;
#[path = "command_http/cue_navigation_command.rs"]
mod cue_navigation_command;
#[path = "command_http/cue_navigation_programming_ports.rs"]
mod cue_navigation_programming_ports;
#[path = "command_http/cue_recording_command.rs"]
mod cue_recording_command;
#[path = "command_http/cue_recording_environment.rs"]
mod cue_recording_environment;
#[path = "command_http/cue_recording_osc.rs"]
mod cue_recording_osc;
#[path = "command_http/cue_recording_ports.rs"]
mod cue_recording_ports;
#[path = "command_http/cue_recording_programming_ports.rs"]
mod cue_recording_programming_ports;
#[path = "command_http/cue_recording_routes.rs"]
mod cue_recording_routes;
#[path = "command_http/cue_recording_wire.rs"]
mod cue_recording_wire;
#[path = "command_http/cue_transfer_command.rs"]
mod cue_transfer_command;
#[path = "command_http/cue_transfer_ports.rs"]
mod cue_transfer_ports;
#[path = "command_http/cue_transfer_programming_ports.rs"]
mod cue_transfer_programming_ports;
#[path = "command_http/cue_transfer_routes.rs"]
mod cue_transfer_routes;
#[path = "command_http/cue_transfer_wire.rs"]
mod cue_transfer_wire;
#[path = "command_http/dynamics_wire.rs"]
mod dynamics_wire;
#[path = "command_http/events.rs"]
mod events;
#[path = "command_http/group_management_ports.rs"]
mod group_management_ports;
#[path = "command_http/group_management_routes.rs"]
mod group_management_routes;
#[path = "command_http/group_management_wire.rs"]
mod group_management_wire;
#[path = "command_http/group_recording_ports.rs"]
mod group_recording_ports;
#[path = "command_http/group_recording_routes.rs"]
mod group_recording_routes;
#[path = "command_http/group_recording_wire.rs"]
mod group_recording_wire;
#[path = "command_http/intent_wire.rs"]
mod intent_wire;
pub(crate) use intent_wire::ToIntentWire;
#[path = "command_http/displayed_source_wire.rs"]
mod displayed_source_wire;
use displayed_source_wire::{displayed_source, hold_reason};
#[path = "command_http/native_color_wire.rs"]
mod native_color_wire;
use native_color_wire::{color_adoption_report, color_adoption_request};
#[path = "command_http/interaction_wire.rs"]
mod interaction_wire;
#[path = "command_http/lifecycle_routes.rs"]
mod lifecycle_routes;
#[path = "command_http/lifecycle_wire.rs"]
mod lifecycle_wire;
#[path = "command_http/playback_address_command.rs"]
pub(crate) mod playback_address_command;
#[path = "command_http/playback_mutation_command.rs"]
mod playback_mutation_command;
#[path = "command_http/playback_off_command.rs"]
mod playback_off_command;
#[path = "command_http/playback_selection_command.rs"]
mod playback_selection_command;
#[path = "command_http/playback_selection_programming_ports.rs"]
mod playback_selection_programming_ports;
#[path = "command_http/preload_lifecycle_ports.rs"]
mod preload_lifecycle_ports;
#[path = "command_http/preload_lifecycle_routes.rs"]
mod preload_lifecycle_routes;
#[path = "command_http/preload_lifecycle_wire.rs"]
mod preload_lifecycle_wire;
#[path = "command_http/preload_playback_queue_routes.rs"]
mod preload_playback_queue_routes;
#[path = "command_http/preload_playback_queue_wire.rs"]
mod preload_playback_queue_wire;
#[path = "command_http/preload_values_routes.rs"]
mod preload_values_routes;
#[path = "command_http/preload_values_wire.rs"]
mod preload_values_wire;
#[path = "command_http/preset_recall_ports.rs"]
mod preset_recall_ports;
#[path = "command_http/preset_recall_routes.rs"]
mod preset_recall_routes;
#[path = "command_http/preset_recall_wire.rs"]
mod preset_recall_wire;
#[path = "command_http/preset_recording_ports.rs"]
mod preset_recording_ports;
#[path = "command_http/preset_recording_routes.rs"]
mod preset_recording_routes;
#[path = "command_http/preset_recording_wire.rs"]
mod preset_recording_wire;
#[path = "command_http/programmer_priority_routes.rs"]
mod programmer_priority_routes;
#[path = "command_http/programmer_priority_wire.rs"]
mod programmer_priority_wire;
#[path = "command_http/programming_ports.rs"]
mod programming_ports;
#[path = "command_http/record_update_option.rs"]
pub(crate) mod record_update_option;
#[path = "command_http/routes.rs"]
mod routes;
#[path = "command_http/selection_environment.rs"]
mod selection_environment;
#[path = "command_http/selection_routes.rs"]
mod selection_routes;
#[path = "command_http/selection_wire.rs"]
mod selection_wire;
#[path = "command_http/speed_group_action.rs"]
mod speed_group_action;
#[path = "command_http/speed_group_binding_command.rs"]
pub(crate) mod speed_group_binding_command;
#[path = "command_http/speed_group_command.rs"]
mod speed_group_command;
#[path = "command_http/speed_group_programming_ports.rs"]
mod speed_group_programming_ports;
#[path = "command_http/state_event.rs"]
mod state_event;
#[path = "command_http/update_add_cue_ports.rs"]
mod update_add_cue_ports;
#[path = "command_http/values_environment.rs"]
mod values_environment;
#[path = "command_http/values_routes.rs"]
mod values_routes;
#[path = "command_http/values_wire.rs"]
mod values_wire;
#[path = "command_http/wire.rs"]
mod wire;

pub(super) use adapter::{
    ordered_ui_command_policy, prevalidate_external_command, prevalidate_typed_command,
    route_osc_command_gesture_outcome, route_osc_command_key_outcome,
    run_service_with_preload_resources, run_service_with_source,
};
pub(super) use color_attributes::{
    ColorAttributeIndex, ColorTarget, authored_color_attribute_index, color_attribute_index,
};
pub(crate) use cue_deletion_ports::ServerProgrammingCueDeletionPorts;
pub(crate) use cue_recording_osc::{
    PlaybackRecordTarget, intercept_armed_playback as intercept_armed_cue_playback,
};
pub(crate) use cue_transfer_ports::ServerProgrammingCueTransferPorts;
pub(crate) use events::publish_service_result;
pub(super) use interaction_wire::{alignment_projection, interaction_change};
pub(super) use lifecycle_wire::lifecycle_change;
pub(crate) use preload_lifecycle_wire::{
    command as preload_lifecycle_command, outcome as preload_lifecycle_outcome,
};
pub(super) use preload_playback_queue_wire::change as preload_playback_queue_change;
pub(super) use preload_values_wire::change as preload_values_change;
pub(crate) use preload_values_wire::{
    attribute_value as preload_attribute_value_wire, command as preload_values_command,
    outcome as preload_values_outcome,
};
pub(crate) use preset_recall_wire::outcome as preset_recall_outcome;
pub(crate) use preset_recording_wire::address as preset_address;
pub(super) use programmer_priority_wire::change as priority_change;
pub(crate) use programmer_priority_wire::outcome as programmer_priority_outcome;
pub(crate) use programming_ports::ServerProgrammingPorts;
pub(crate) use programming_ports::execute_manual_command_without_line_cleanup;
pub(crate) use routes::validate_command;
pub(super) use routes::{authenticate_desk_mutation, key_command, router, run_key};
pub(crate) use selection_routes::validate_request as validate_selection_request;
pub(crate) use selection_wire::{selection_command, selection_response};
pub(super) use speed_group_action::execute_compatibility as execute_compatibility_speed_group;
pub(super) use values_wire::{capture_mode_change, values_change, values_command, values_outcome};
pub(crate) use wire::command_line_from_state;
pub(super) use wire::wire_choice;

#[cfg(test)]
use adapter::compatibility_only_family;
pub(super) use adapter::osc_command_key;

#[cfg(test)]
#[path = "command_http/unit_tests.rs"]
mod unit_tests;
