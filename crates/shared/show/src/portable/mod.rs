mod candidate;
mod cue_thumbnail;
mod document;
mod lossless_body;
mod lossless_json;
mod merge_base;
mod migration;
mod profile_revision;
mod reader_compatibility;
mod repository;
mod schedule_occurrence;
mod store;
mod sync_requests;
mod transaction;
mod venue_copies;
mod version_history;

pub use version_history::{ShowVersionHistory, read_show_summary, read_show_version_history};
pub(crate) use version_history::{check_metadata_key, stamp_creation};

pub use cue_thumbnail::{CueThumbnail, CueThumbnailEntry};
pub use document::{
    PortablePatchRevision, PortableShowDocument, PortableShowObject, PortableShowObjectKey,
    PortableShowObjectRedo, PortableShowObjectUndo, PortableShowRevision,
};
pub use lossless_body::{LosslessBody, PortableJson};
pub use lossless_json::{apply_delta, merge_typed, merge_typed_request, strip_zero_u64_echo};
pub use merge_base::{MergeBaseObject, MergeLineage};
pub use profile_revision::{
    FixtureProfileDigest, FixtureProfileRevision, FixtureProfileRevisionId,
    FixtureProfileRevisionInsertResult, FixtureProfileRevisionInsertStatus,
    LegacyInlineProfileSnapshot, canonical_fixture_profile_json,
    canonicalize_legacy_inline_profile_snapshots, discover_legacy_inline_profile_snapshots,
};
pub use schedule_occurrence::{
    ScheduleOccurrenceClaim, ScheduleOccurrenceClaimResult, ScheduleOccurrenceRecord,
    ScheduleOccurrenceResolution, ScheduleOccurrenceStatus, SkippedScheduleOccurrence,
};
pub use sync_requests::{SYNC_APPLIED_REQUEST_RETENTION, SyncAppliedRequest, SyncRequestRecord};
pub use transaction::{PortableShowCommit, PortableShowTransaction};

pub(crate) use migration::{
    BASE_SHOW_SCHEMA_VERSION, migrate_show, validate_reader_version, validate_show_connection,
    validate_show_connection_observed,
};
pub(crate) use repository::{
    delete_legacy_object, mutate_legacy_objects, prepare_redo, prepare_undo, put_legacy_object,
    seed_attribute_configuration, undo_legacy_object,
};
pub(crate) use store::{bump_revision, current_revision, initialise_revision};

#[cfg(test)]
mod candidate_tests;
#[cfg(test)]
mod merge_base_tests;
#[cfg(test)]
mod migration_tests;
#[cfg(test)]
mod schedule_occurrence_tests;
#[cfg(test)]
mod sync_requests_tests;
#[cfg(test)]
mod tests;
pub use candidate::{
    PortableShowCandidate, PortableShowCandidateObject, PortableShowCandidateObjects,
    PortableShowCandidateProfiles,
};
