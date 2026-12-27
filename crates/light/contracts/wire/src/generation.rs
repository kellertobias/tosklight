//! Deterministic checked-in artifacts derived from the Rust wire DTOs.

mod declarations;
mod family_encoders;
mod native_color;
mod output;
mod output_readouts;
mod pending_output;

use std::{fs, io, path::Path};

use schemars::{JsonSchema, generate::SchemaSettings};
use ts_rs::Config;

use crate::v2::command_line::{
    CommandErrorResponse, CommandKeyRequest, CommandLineChangedEvent, CommandLineResponse,
    CommandOperationResponse, ExecuteCommandLineRequest, ProgrammingInteractionSnapshot,
    ProgrammingSelectionActionOutcome, ProgrammingSelectionActionRequest,
    ReplaceCommandLineRequest,
};
use crate::v2::cue_deletion::{CueDeletionErrorResponse, CueDeletionOutcome, CueDeletionRequest};
use crate::v2::cue_media_previews::{CueMediaPreviewFailure, CueMediaPreviewIndex};
use crate::v2::cue_recording::{CueRecordErrorResponse, CueRecordOutcome, CueRecordRequest};
use crate::v2::cue_thumbnails::{
    CueThumbnailErrorResponse, CueThumbnailIndex, CueThumbnailUpdateOutcome,
    CueThumbnailUpdateRequest,
};
use crate::v2::cue_transfer::{CueTransferErrorResponse, CueTransferOutcome, CueTransferRequest};
use crate::v2::dynamics::{DynamicSpatialPreviewRequest, DynamicSpatialPreviewResponse};
use crate::v2::events::{EventClientMessage, EventServerMessage, OutputRuntimeSnapshot};
use crate::v2::group_management::{
    GroupManagementErrorResponse, GroupManagementOutcome, GroupManagementRequest,
    GroupSettingsSnapshot,
};
use crate::v2::group_recording::{
    GroupRecordErrorResponse, GroupRecordOutcome, GroupRecordRequest,
};
use crate::v2::patch::{
    PatchDelta, PatchErrorResponse, PatchFixturePolicyActionRequest, PatchFixtureProjection,
    PatchFixtureUpdateRequest, PatchFixturesOutcome, PatchFixturesRequest,
    PatchProfileRevisionProjection, PatchSnapshot, StageSceneSnapshot,
};
use crate::v2::playback::{
    PlaybackActionOutcome, PlaybackActionRequest, PlaybackErrorResponse, PlaybackRuntimeSnapshot,
    PlaybackRuntimeSnapshotRequest,
};
use crate::v2::playback_topology::{
    PlaybackTopologyActionOutcome, PlaybackTopologyActionRequest, PlaybackTopologyErrorResponse,
};
use crate::v2::preload_lifecycle::{
    ProgrammingPreloadLifecycleErrorResponse, ProgrammingPreloadLifecycleOutcome,
    ProgrammingPreloadLifecycleRequest,
};
use crate::v2::preload_playback_queue::ProgrammingPreloadPlaybackQueueSnapshot;
use crate::v2::preload_values::{
    ProgrammingPreloadValuesActionOutcome, ProgrammingPreloadValuesActionRequest,
    ProgrammingPreloadValuesErrorResponse, ProgrammingPreloadValuesSnapshot,
};
use crate::v2::preset_recall::{
    PresetRecallErrorResponse, PresetRecallOutcome, PresetRecallRequest,
};
use crate::v2::preset_recording::{
    PresetRecordErrorResponse, PresetRecordOutcome, PresetRecordRequest,
};
use crate::v2::programmer_lifecycle::ProgrammingLifecycleSnapshot;
use crate::v2::programmer_priority::{
    ProgrammerPriorityActionOutcome, ProgrammerPriorityActionRequest,
    ProgrammerPriorityErrorResponse, ProgrammerPrioritySnapshot,
};
use crate::v2::programming::{
    ProgrammingCaptureModeSnapshot, ProgrammingValuesActionOutcome, ProgrammingValuesActionRequest,
    ProgrammingValuesErrorResponse, ProgrammingValuesSnapshot,
};
use crate::v2::programming_update::{
    ProgrammingUpdateActionOutcome, ProgrammingUpdateActionRequest, ProgrammingUpdateErrorResponse,
    ProgrammingUpdatePreviewRequest, ProgrammingUpdatePreviewResponse, ProgrammingUpdateSettings,
    ProgrammingUpdateSettingsProjection, ProgrammingUpdateTargetsRequest,
    ProgrammingUpdateTargetsResponse,
};
use crate::v2::schedules::{
    ScheduleCreateRequest, ScheduleDeleteRequest, ScheduleDuplicateRequest,
    ScheduleMutationOutcome, SchedulePreview, SchedulePreviewRequest, ScheduleSnapshot,
    ScheduleUpdateRequest,
};
use crate::v2::selective_import::{
    SelectiveImportApplyRequest, SelectiveImportCatalog, SelectiveImportErrorResponse,
    SelectiveImportOutcome, SelectiveImportPreview, SelectiveImportSelection,
};
use crate::v2::show_objects::DynamicUpdateActionRequest;
use crate::v2::show_sync::{
    ShowSyncErrorResponse, ShowSyncTransactionOutcome, ShowSyncTransactionRequest,
};
use crate::v2::speed_group::{
    SpeedGroupActionOutcome, SpeedGroupActionRequest, SpeedGroupErrorResponse, SpeedGroupSnapshot,
};
use crate::v2::stage_layout::{
    StageLayoutActionOutcome, StageLayoutActionRequest, StageLayoutErrorResponse,
};

const TYPESCRIPT_PATH: &str = "apps/light-desktop/src/api/generated/light-wire.ts";
const SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-command-line";
const EVENT_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-events";
const PATCH_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-patch";
const PLAYBACK_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-playback";
const PROGRAMMING_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-programming";
const SELECTIVE_IMPORT_SCHEMA_DIRECTORY: &str =
    "crates/light/contracts/wire/schemas/v2-selective-import";
const SCHEDULE_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-schedules";
const STAGE_LAYOUT_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-stage-layout";
const SHOW_SYNC_SCHEMA_DIRECTORY: &str = "crates/light/contracts/wire/schemas/v2-show-sync";

/// One generated artifact relative to the workspace root.
#[derive(Debug, Eq, PartialEq)]
pub struct GeneratedArtifact {
    pub path: String,
    pub contents: String,
}

/// Render every checked-in artifact without touching the filesystem.
pub fn generated_artifacts() -> Vec<GeneratedArtifact> {
    let mut artifacts = command_and_event_artifacts();
    artifacts.push(GeneratedArtifact {
        path: "apps/patch-library/src/generated/programming-values.ts".into(),
        contents: render_typescript(declarations::programming_values(&Config::default())),
    });
    artifacts.extend(output::artifacts());
    artifacts.extend(family_encoders::artifacts());
    artifacts.extend(native_color::artifacts());
    artifacts.extend(programming_artifacts());
    artifacts.extend(playback_and_show_artifacts());
    artifacts.extend(schedule_artifacts());
    artifacts
}

fn schedule_artifacts() -> Vec<GeneratedArtifact> {
    vec![
        schedule_request_schema::<SchedulePreviewRequest>("preview-request"),
        schedule_response_schema::<SchedulePreview>("preview"),
        schedule_request_schema::<ScheduleCreateRequest>("create-request"),
        schedule_request_schema::<ScheduleUpdateRequest>("update-request"),
        schedule_request_schema::<ScheduleDuplicateRequest>("duplicate-request"),
        schedule_request_schema::<ScheduleDeleteRequest>("delete-request"),
        schedule_response_schema::<ScheduleMutationOutcome>("mutation-outcome"),
        schedule_response_schema::<ScheduleSnapshot>("snapshot"),
    ]
}

fn command_and_event_artifacts() -> Vec<GeneratedArtifact> {
    vec![
        GeneratedArtifact {
            path: TYPESCRIPT_PATH.into(),
            contents: typescript_bindings(),
        },
        request_schema_artifact::<ReplaceCommandLineRequest>("replace-command-line-request"),
        request_schema_artifact::<CommandKeyRequest>("command-key-request"),
        request_schema_artifact::<ExecuteCommandLineRequest>("execute-command-line-request"),
        request_schema_artifact::<ProgrammingSelectionActionRequest>(
            "programming-selection-action-request",
        ),
        response_schema_artifact::<CommandLineResponse>("command-line-response"),
        response_schema_artifact::<CommandOperationResponse>("command-operation-response"),
        response_schema_artifact::<CommandErrorResponse>("command-error-response"),
        response_schema_artifact::<CommandLineChangedEvent>("command-line-changed-event"),
        response_schema_artifact::<ProgrammingInteractionSnapshot>(
            "programming-interaction-snapshot",
        ),
        response_schema_artifact::<ProgrammingSelectionActionOutcome>(
            "programming-selection-action-outcome",
        ),
        event_request_schema::<EventClientMessage>("event-client-message"),
        event_response_schema::<EventServerMessage>("event-server-message"),
        event_response_schema::<OutputRuntimeSnapshot>("output-runtime-snapshot"),
        event_response_schema::<SpeedGroupSnapshot>("speed-group-snapshot"),
        playback_request_schema::<SpeedGroupActionRequest>("speed-group-action-request"),
        playback_response_schema::<SpeedGroupActionOutcome>("speed-group-action-outcome"),
        playback_response_schema::<SpeedGroupErrorResponse>("speed-group-error-response"),
    ]
}

fn programming_artifacts() -> Vec<GeneratedArtifact> {
    vec![
        programming_request_schema::<ProgrammingValuesActionRequest>(
            "programming-values-action-request",
        ),
        programming_response_schema::<ProgrammingValuesActionOutcome>(
            "programming-values-action-outcome",
        ),
        programming_response_schema::<ProgrammingValuesErrorResponse>(
            "programming-values-error-response",
        ),
        programming_response_schema::<ProgrammingValuesSnapshot>("programming-values-snapshot"),
        programming_response_schema::<ProgrammingCaptureModeSnapshot>(
            "programming-capture-mode-snapshot",
        ),
        programming_response_schema::<ProgrammingLifecycleSnapshot>(
            "programming-lifecycle-snapshot",
        ),
        programming_request_schema::<ProgrammerPriorityActionRequest>(
            "programmer-priority-action-request",
        ),
        programming_response_schema::<ProgrammerPriorityActionOutcome>(
            "programmer-priority-action-outcome",
        ),
        programming_response_schema::<ProgrammerPriorityErrorResponse>(
            "programmer-priority-error-response",
        ),
        programming_response_schema::<ProgrammerPrioritySnapshot>("programmer-priority-snapshot"),
        programming_request_schema::<ProgrammingPreloadValuesActionRequest>(
            "programming-preload-values-action-request",
        ),
        programming_response_schema::<ProgrammingPreloadValuesActionOutcome>(
            "programming-preload-values-action-outcome",
        ),
        programming_response_schema::<ProgrammingPreloadValuesErrorResponse>(
            "programming-preload-values-error-response",
        ),
        programming_response_schema::<ProgrammingPreloadValuesSnapshot>(
            "programming-preload-values-snapshot",
        ),
        programming_response_schema::<ProgrammingPreloadPlaybackQueueSnapshot>(
            "programming-preload-playback-queue-snapshot",
        ),
        programming_request_schema::<ProgrammingPreloadLifecycleRequest>(
            "programming-preload-lifecycle-request",
        ),
        programming_response_schema::<ProgrammingPreloadLifecycleOutcome>(
            "programming-preload-lifecycle-outcome",
        ),
        programming_response_schema::<ProgrammingPreloadLifecycleErrorResponse>(
            "programming-preload-lifecycle-error-response",
        ),
        programming_request_schema::<PresetRecordRequest>("preset-record-request"),
        programming_response_schema::<PresetRecordOutcome>("preset-record-outcome"),
        programming_response_schema::<PresetRecordErrorResponse>("preset-record-error-response"),
        programming_request_schema::<PresetRecallRequest>("preset-recall-request"),
        programming_response_schema::<PresetRecallOutcome>("preset-recall-outcome"),
        programming_response_schema::<PresetRecallErrorResponse>("preset-recall-error-response"),
        programming_request_schema::<GroupManagementRequest>("group-management-request"),
        programming_response_schema::<GroupManagementOutcome>("group-management-outcome"),
        programming_response_schema::<GroupManagementErrorResponse>(
            "group-management-error-response",
        ),
        programming_response_schema::<GroupSettingsSnapshot>("group-settings-snapshot"),
        programming_request_schema::<DynamicUpdateActionRequest>("dynamic-update-action-request"),
        programming_request_schema::<DynamicSpatialPreviewRequest>(
            "dynamic-spatial-preview-request",
        ),
        programming_response_schema::<DynamicSpatialPreviewResponse>(
            "dynamic-spatial-preview-response",
        ),
        programming_request_schema::<GroupRecordRequest>("group-record-request"),
        programming_response_schema::<GroupRecordOutcome>("group-record-outcome"),
        programming_response_schema::<GroupRecordErrorResponse>("group-record-error-response"),
        programming_request_schema::<CueRecordRequest>("cue-record-request"),
        programming_response_schema::<CueRecordOutcome>("cue-record-outcome"),
        programming_response_schema::<CueRecordErrorResponse>("cue-record-error-response"),
        programming_request_schema::<CueDeletionRequest>("cue-deletion-request"),
        programming_response_schema::<CueDeletionOutcome>("cue-deletion-outcome"),
        programming_response_schema::<CueDeletionErrorResponse>("cue-deletion-error-response"),
        programming_request_schema::<CueThumbnailUpdateRequest>("cue-thumbnail-update-request"),
        programming_response_schema::<CueThumbnailUpdateOutcome>("cue-thumbnail-update-outcome"),
        programming_response_schema::<CueThumbnailIndex>("cue-thumbnail-index"),
        programming_response_schema::<CueThumbnailErrorResponse>("cue-thumbnail-error-response"),
        programming_response_schema::<CueMediaPreviewIndex>("cue-media-preview-index"),
        programming_response_schema::<CueMediaPreviewFailure>("cue-media-preview-failure"),
        programming_request_schema::<CueTransferRequest>("cue-transfer-request"),
        programming_response_schema::<CueTransferOutcome>("cue-transfer-outcome"),
        programming_response_schema::<CueTransferErrorResponse>("cue-transfer-error-response"),
        programming_request_schema::<ProgrammingUpdatePreviewRequest>(
            "programming-update-preview-request",
        ),
        programming_response_schema::<ProgrammingUpdatePreviewResponse>(
            "programming-update-preview-response",
        ),
        programming_request_schema::<ProgrammingUpdateTargetsRequest>(
            "programming-update-targets-request",
        ),
        programming_response_schema::<ProgrammingUpdateTargetsResponse>(
            "programming-update-targets-response",
        ),
        programming_request_schema::<ProgrammingUpdateActionRequest>(
            "programming-update-action-request",
        ),
        programming_response_schema::<ProgrammingUpdateActionOutcome>(
            "programming-update-action-outcome",
        ),
        programming_response_schema::<ProgrammingUpdateErrorResponse>(
            "programming-update-error-response",
        ),
        programming_request_schema::<ProgrammingUpdateSettings>("programming-update-settings"),
        programming_response_schema::<ProgrammingUpdateSettingsProjection>(
            "programming-update-settings-projection",
        ),
    ]
}

fn playback_and_show_artifacts() -> Vec<GeneratedArtifact> {
    vec![
        playback_request_schema::<PlaybackActionRequest>("playback-action-request"),
        playback_response_schema::<PlaybackActionOutcome>("playback-action-outcome"),
        playback_response_schema::<PlaybackErrorResponse>("playback-error-response"),
        playback_request_schema::<PlaybackRuntimeSnapshotRequest>(
            "playback-runtime-snapshot-request",
        ),
        playback_response_schema::<PlaybackRuntimeSnapshot>("playback-runtime-snapshot"),
        playback_topology_request_schema::<PlaybackTopologyActionRequest>(
            "playback-topology-action-request",
        ),
        playback_topology_response_schema::<PlaybackTopologyActionOutcome>(
            "playback-topology-action-outcome",
        ),
        playback_topology_response_schema::<PlaybackTopologyErrorResponse>(
            "playback-topology-error-response",
        ),
        patch_request_schema::<PatchFixturesRequest>("patch-fixtures-request"),
        patch_request_schema::<PatchFixturePolicyActionRequest>(
            "patch-fixture-policy-action-request",
        ),
        patch_request_schema::<PatchFixtureUpdateRequest>("patch-fixture-update-request"),
        patch_response_schema::<PatchFixturesOutcome>("patch-fixtures-outcome"),
        patch_response_schema::<PatchErrorResponse>("patch-error-response"),
        patch_response_schema::<PatchSnapshot>("patch-snapshot"),
        patch_response_schema::<StageSceneSnapshot>("stage-scene-snapshot"),
        patch_response_schema::<PatchDelta>("patch-delta"),
        patch_response_schema::<PatchFixtureProjection>("patch-fixture-projection"),
        patch_response_schema::<PatchProfileRevisionProjection>(
            "patch-profile-revision-projection",
        ),
        stage_layout_request_schema::<StageLayoutActionRequest>("stage-layout-action-request"),
        stage_layout_response_schema::<StageLayoutActionOutcome>("stage-layout-action-outcome"),
        stage_layout_response_schema::<StageLayoutErrorResponse>("stage-layout-error-response"),
        selective_import_request_schema::<SelectiveImportSelection>("preview-request"),
        selective_import_request_schema::<SelectiveImportApplyRequest>("apply-request"),
        selective_import_response_schema::<SelectiveImportCatalog>("catalog"),
        selective_import_response_schema::<SelectiveImportPreview>("preview"),
        selective_import_response_schema::<SelectiveImportOutcome>("outcome"),
        selective_import_response_schema::<SelectiveImportErrorResponse>("error-response"),
        show_sync_schema::<ShowSyncTransactionRequest>(
            "transaction-request",
            SchemaSettings::draft2020_12().for_deserialize(),
        ),
        show_sync_schema::<ShowSyncTransactionOutcome>(
            "transaction-outcome",
            SchemaSettings::draft2020_12().for_serialize(),
        ),
        show_sync_schema::<ShowSyncErrorResponse>(
            "error-response",
            SchemaSettings::draft2020_12().for_serialize(),
        ),
    ]
}

fn show_sync_schema<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    namespaced_schema::<T>(SHOW_SYNC_SCHEMA_DIRECTORY, name, settings)
}

/// Rewrite all generated artifacts below `workspace_root`.
pub fn write_generated_artifacts(workspace_root: &Path) -> io::Result<()> {
    for artifact in generated_artifacts() {
        let destination = workspace_root.join(&artifact.path);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(destination, artifact.contents)?;
    }
    Ok(())
}

fn request_schema_artifact<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    schema_artifact::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn response_schema_artifact<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    schema_artifact::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn event_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    event_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn event_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    event_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn schedule_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    namespaced_schema::<T>(
        SCHEDULE_SCHEMA_DIRECTORY,
        name,
        SchemaSettings::draft2020_12().for_deserialize(),
    )
}

fn schedule_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    namespaced_schema::<T>(
        SCHEDULE_SCHEMA_DIRECTORY,
        name,
        SchemaSettings::draft2020_12().for_serialize(),
    )
}

fn patch_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    patch_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn patch_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    patch_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn playback_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    playback_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn playback_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    playback_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn playback_topology_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    playback_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn playback_topology_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    playback_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn programming_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    programming_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn programming_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    programming_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn stage_layout_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    stage_layout_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn stage_layout_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    stage_layout_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn selective_import_request_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    selective_import_schema::<T>(name, SchemaSettings::draft2020_12().for_deserialize())
}

fn selective_import_response_schema<T: JsonSchema>(name: &str) -> GeneratedArtifact {
    selective_import_schema::<T>(name, SchemaSettings::draft2020_12().for_serialize())
}

fn event_schema<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    namespaced_schema::<T>(EVENT_SCHEMA_DIRECTORY, name, settings)
}

fn patch_schema<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    namespaced_schema::<T>(PATCH_SCHEMA_DIRECTORY, name, settings)
}

fn playback_schema<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    namespaced_schema::<T>(PLAYBACK_SCHEMA_DIRECTORY, name, settings)
}

fn programming_schema<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    namespaced_schema::<T>(PROGRAMMING_SCHEMA_DIRECTORY, name, settings)
}

fn stage_layout_schema<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    namespaced_schema::<T>(STAGE_LAYOUT_SCHEMA_DIRECTORY, name, settings)
}

fn selective_import_schema<T: JsonSchema>(
    name: &str,
    settings: SchemaSettings,
) -> GeneratedArtifact {
    namespaced_schema::<T>(SELECTIVE_IMPORT_SCHEMA_DIRECTORY, name, settings)
}

fn namespaced_schema<T: JsonSchema>(
    directory: &str,
    name: &str,
    settings: SchemaSettings,
) -> GeneratedArtifact {
    let mut artifact = schema_artifact::<T>(name, settings);
    artifact.path = format!("{directory}/{name}.schema.json");
    artifact
}

fn schema_artifact<T: JsonSchema>(name: &str, settings: SchemaSettings) -> GeneratedArtifact {
    let schema = settings.into_generator().into_root_schema_for::<T>();
    let mut contents =
        serde_json::to_string_pretty(&schema).expect("JSON Schema always serializes as JSON");
    contents.push('\n');
    GeneratedArtifact {
        path: format!("{SCHEMA_DIRECTORY}/{name}.schema.json"),
        contents,
    }
}

fn typescript_bindings() -> String {
    let config = Config::default();
    let mut declarations = declarations::all(&config);
    declarations.extend(output_readouts::declarations(&config));
    declarations.extend(family_encoders::declarations(&config));
    declarations.extend(native_color::declarations(&config));
    declarations.extend(pending_output::declarations(&config));
    render_typescript(declarations)
}

fn render_typescript(declarations: Vec<String>) -> String {
    let declarations = declarations
        .into_iter()
        .map(export_declaration)
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "// This file is generated by `cargo run -p light-wire --example generate-contracts`.\n\
         // Do not edit it by hand.\n\n{declarations}\n"
    )
}

fn export_declaration(declaration: String) -> String {
    let declaration = declaration
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n");
    format!("export {declaration}")
}
