#![forbid(unsafe_code)]
//! Versioned SQLite persistence for desk state and portable, self-contained show files.

mod connection;
mod desk;
mod error;
mod model;
mod playback_contract;
mod portable;
mod programming_contract;
mod show_store;

/// Application version used by release builds, with an explicit label for unversioned builds.
pub const APPLICATION_VERSION: &str = match option_env!("LIGHT_RELEASE_VERSION") {
    Some(version) if !version.is_empty() => version,
    _ => "development",
};
/// Last application to commit portable show content, independent of its reader schema floor.
pub const WRITER_APPLICATION_VERSION_METADATA_KEY: &str = "light.writer_application_version";

pub use desk::{
    DeskPlaybackIncompatibility, DeskStore, PlaybackSurfaceRegistry,
    inspect_desk_playback_contract, resolve_playback_surface_pages,
};
pub use error::StoreError;
pub use model::{
    ClientDesk, ControlDesk, FixedScreenFixtureColumn, FixedScreenFixtureCompactMode,
    FixedScreenFixtureIncludedHeads, FixedScreenFixtureOrder, FixedScreenPane, FixedScreenSide,
    FixedScreenStageRenderQuality, FixedScreenTextMode, PersistedSession,
    PlaybackControlPresentation, PlaybackPageSource, PlaybackSelection,
    PlaybackSurfaceConfiguration, PlaybackSurfaceLayout, PlaybackSurfaceRow,
    ProgrammerControlSurfaceConfiguration, RevisionCopySource, ScreenConfiguration, ScreenContent,
    ShowEntry, ShowRevision, VersionedObject,
};
pub use portable::{
    CueThumbnail, CueThumbnailEntry, FixtureProfileDigest, FixtureProfileRevision,
    FixtureProfileRevisionId, FixtureProfileRevisionInsertResult,
    FixtureProfileRevisionInsertStatus, LegacyInlineProfileSnapshot, LosslessBody, MergeBaseObject,
    MergeLineage, PortableJson, PortablePatchRevision, PortableShowCandidate,
    PortableShowCandidateObject, PortableShowCandidateObjects, PortableShowCandidateProfiles,
    PortableShowCommit, PortableShowDocument, PortableShowObject, PortableShowObjectKey,
    PortableShowObjectRedo, PortableShowObjectUndo, PortableShowRevision, PortableShowTransaction,
    SYNC_APPLIED_REQUEST_RETENTION, ScheduleOccurrenceClaim, ScheduleOccurrenceClaimResult,
    ScheduleOccurrenceRecord, ScheduleOccurrenceResolution, ScheduleOccurrenceStatus,
    ShowVersionHistory, SkippedScheduleOccurrence, SyncAppliedRequest, SyncRequestRecord,
    apply_delta, canonical_fixture_profile_json, canonicalize_legacy_inline_profile_snapshots,
    discover_legacy_inline_profile_snapshots, merge_typed, merge_typed_request, read_show_summary,
    read_show_version_history, strip_zero_u64_echo,
};
pub use programming_contract::{
    LegacyProgrammingFamily, LegacyProgrammingFinding, PROGRAMMING_CONTRACT_METADATA_KEY,
    PROGRAMMING_OBJECT_KINDS, ProgrammingContractMarker, ProgrammingContractRejection,
    ShowProgrammingContractReport, check_programming_object_writes,
    inspect_show_programming_contract, legacy_attribute_value, legacy_live_write_message,
    legacy_programming_address, legacy_programming_attributes, legacy_programming_family,
    required_object_programming_contract, validate_show_programming_contract,
    writer_stamps_programming_contract,
};
pub use show_store::{
    ATTRIBUTE_CONFIGURATION_ID, ATTRIBUTE_CONFIGURATION_KIND, AtomicObjectDelete,
    AtomicObjectWrite, ObjectStamp, ShowStore, ShowStoreOpenPhase, initialise_show,
    validate_show_file, validate_show_reader_version,
};

pub(crate) use connection::set_schema_version;

#[cfg(test)]
mod tests;

pub use playback_contract::{
    PLAYBACK_CONTRACT_METADATA_KEY, PLAYBACK_CONTRACT_VERSION, validate_playback_object,
    validate_playback_runtime, validate_show_playback_contract,
};
