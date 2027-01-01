#![forbid(unsafe_code)]
//! User-scoped selection and programmer state, shared by all of a user's sessions.

mod alignment;
mod capture_mode;
mod command_choice;
mod command_state;
mod cue_recording;
mod desk_authority;
mod desk_stamp;
mod dynamic_values;
mod editor_preview;
mod family_alignment;
mod fixture_value_batch;
mod group_recording;
mod groups;
pub mod highlight;
mod history;
mod lifecycle_projection;
mod normal_values;
mod output_capture;
mod preload;
mod preload_playback_queue;
mod preload_release;
mod preload_values;
mod preset_capture;
mod preset_provenance;
mod presets;
mod programming_validation;
mod registry;
mod replacement_provenance;
mod selection;
mod sessions;
mod state;
mod transactions;
mod update_capture;
mod values;

pub mod command_line;

pub use alignment::{
    ProgrammerAlignedFixtureValue, ProgrammerAlignmentBase, ProgrammerAlignmentBinding,
    ProgrammerAlignmentError, ProgrammerAlignmentMode, ProgrammerAlignmentPlan,
    ProgrammerAlignmentProjection, ProgrammerAlignmentProjectionBinding, ProgrammerAlignmentState,
    apply_programmer_alignment_delta, programmer_alignment_weight,
};
pub use capture_mode::ProgrammerCaptureMode;
pub use command_choice::{
    CueMoveCopyChoice, CueTransferOperation, DynamicInstanceChoice, DynamicInstanceChoiceOption,
    PendingCommandChoice, ProgrammingChoiceOption, ProgrammingChoiceOptionId,
};
pub use command_state::{
    CommandLineReplaceError, CommandLineState, CommandTarget, ProgrammerInteractionContextVersion,
    ProgrammerInteractionState, ProgrammerInteractionVersion,
};
pub use cue_recording::{
    CueRecordingCapture, CueRecordingCaptureError, CueRecordingCapturedSource,
    CueRecordingFixtureValue, CueRecordingGroupValue, CueRecordingSource,
};
pub use desk_authority::DeskAuthority;
pub use dynamic_values::{
    DynamicProgrammerValueMutation, GroupReleaseProgrammerValue, ReleaseProgrammerFixtureValue,
    ReleaseProgrammerGroupValue,
};
pub use family_alignment::*;
pub use group_recording::{GroupRecordingCapture, group_delete_blocker};
pub use groups::{
    DerivedGroup, FrozenGroup, GroupDefinition, GroupFixtureSource, GroupMappingProvenance,
    GroupMasterMode, GroupProgrammerValue, GroupReference, MAX_GROUP_REFERENCE_DEPTH,
    MAX_GROUP_REFERENCE_EVALUATIONS, MAX_GROUP_RESOLVED_FIXTURES, ResolvedGroup,
    merge_ordered_group_membership, resolve_group, resolve_group_spatial,
};
pub use highlight::{
    HighlightAction, HighlightFixture, HighlightMode, HighlightOutputLayer, HighlightOutputRole,
    HighlightRegistry, HighlightSelectionWrite, HighlightState, HighlightTransition,
    OSC_REPEAT_GUARD, is_duplicate_osc_action,
};
pub use lifecycle_projection::{ProgrammerLifecycleSession, ProgrammerLifecycleSummary};
pub use normal_values::{
    NormalPresetRecallTransition, NormalProgrammerValueMutation, NormalProgrammerValueTiming,
    preset_fade_millis,
};
pub use output_capture::{
    ProgrammerOutputSourceCapture, ProgrammerPreloadOutputSource, ProgrammerPreloadPendingOutput,
};
pub use preload::PreloadPlaybackAction;
pub use preload_playback_queue::PreloadPlaybackQueueAction;
pub use preload_release::{ReleasedPreloadColors, ReleasedPreloadFixtureColor};
pub use preload_values::{
    PreloadProgrammerFixtureValue, PreloadProgrammerGroupValue, PreloadProgrammerValueMutation,
    PreloadProgrammerValueTiming, PreloadProgrammerValuesContent,
};
pub use presets::{Preset, PresetAddress, PresetFamily, PresetStoreMode};
pub use registry::{ActiveDynamicSessionSource, ProgrammerRegistry};
pub use selection::{
    ProgrammerSelection, SelectionExpression, SelectionReference, SelectionReplaceError,
    SelectionRule, apply_selection_rule, resolve_selection_references,
};
pub use state::{
    ProgrammerFixtureUpdate, ProgrammerGroupUpdate, ProgrammerOutputState, ProgrammerSnapshot,
    ProgrammerState, ProgrammerUpdateContent, TransientProgrammerAction,
};
pub use transactions::ProgrammerTransactionSnapshot;
pub use update_capture::{
    ProgrammerUpdateCaptureError, ProgrammerUpdateMenuCapture, ProgrammerUpdateSelectionCapture,
    ProgrammerUpdateValue, ProgrammerUpdateValuesCapture,
};

#[cfg(test)]
mod tests;
