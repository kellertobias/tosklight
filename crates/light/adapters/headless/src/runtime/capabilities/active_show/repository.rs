//! Capability-owned boundary around portable Show persistence.
//!
//! Runtime adapters depend on this repository rather than opening or passing SQLite-backed
//! `ShowStore` values. The wrapper deliberately exposes only the persistence commands and immutable
//! projections used by the active-Show and Show-library capabilities.

use light_core::{Revision, ShowId};
use light_show::{
    AtomicObjectDelete, AtomicObjectWrite, CueThumbnail, CueThumbnailEntry, PortableShowCommit,
    PortableShowDocument, PortableShowObjectRedo, PortableShowObjectUndo, PortableShowRevision,
    PortableShowTransaction, RevisionCopySource, ScheduleOccurrenceClaim,
    ScheduleOccurrenceClaimResult, ScheduleOccurrenceRecord, ScheduleOccurrenceResolution,
    ShowStore, StoreError, VersionedObject,
};
use std::path::Path;

/// TL-552: direct object writes (`put_object`, `delete_object`, `mutate_objects_atomically`, for
/// example the object routes on an inactive show) stamp the show's programming-contract marker
/// with the contract this runtime binary supports, exactly as the unit-of-work commit does.
const WRITER_CONTRACT: u16 =
    crate::runtime::e2e_semantic_contract::supported_programming_contract();

pub(crate) struct ActiveShowRepository {
    store: ShowStore,
}

impl ActiveShowRepository {
    pub(crate) fn metadata_value(&self, key: &str) -> Result<Option<String>, StoreError> {
        self.store.metadata_value(key)
    }

    pub(crate) fn set_metadata_values(&self, values: &[(&str, &str)]) -> Result<(), StoreError> {
        self.store.set_metadata_values(values)
    }
    pub(crate) fn open(path: impl AsRef<Path>) -> Result<Self, StoreError> {
        ShowStore::open(path).map(|store| Self { store })
    }

    pub(crate) fn create_with_attribute_configuration(
        path: impl AsRef<Path>,
        name: &str,
        attributes: &light_core::AttributeConfiguration,
    ) -> Result<(), StoreError> {
        ShowStore::create_with_attribute_configuration(path, name, Some(attributes))?;
        Ok(())
    }

    pub(crate) fn checkpoint_for_replacement(&self) -> Result<(), StoreError> {
        self.store.checkpoint_for_replacement()
    }

    pub(crate) fn backup_to(&self, destination: impl AsRef<Path>) -> Result<(), StoreError> {
        self.store.backup_to(destination)
    }

    pub(crate) fn summary(
        path: &Path,
    ) -> Result<(String, u64, light_show::ShowVersionHistory), StoreError> {
        light_show::read_show_summary(path)
    }

    pub(crate) fn save_revision_to(&self, destination: impl AsRef<Path>) -> Result<(), StoreError> {
        self.store.save_revision_to(destination)
    }

    pub(crate) fn export_to(&self, destination: impl AsRef<Path>) -> Result<(), StoreError> {
        self.store.export_to(destination)
    }

    pub(crate) fn set_identity(
        &self,
        id: ShowId,
        name: &str,
        revision_copy: Option<&RevisionCopySource>,
    ) -> Result<(), StoreError> {
        self.store.set_identity(id, name, revision_copy)
    }

    pub(crate) fn id(&self) -> Result<ShowId, StoreError> {
        self.store.id()
    }

    pub(crate) fn revision_copy_source(&self) -> Result<Option<RevisionCopySource>, StoreError> {
        self.store.revision_copy_source()
    }

    /// Records this file as an offline copy whose current objects are the merge base (TL-858).
    pub(crate) fn record_merge_base(
        &self,
        lineage: &light_show::MergeLineage,
    ) -> Result<usize, StoreError> {
        self.store.record_merge_base(lineage)
    }

    pub(crate) fn merge_lineage(&self) -> Result<Option<light_show::MergeLineage>, StoreError> {
        self.store.merge_lineage()
    }

    pub(crate) fn merge_base_objects(
        &self,
    ) -> Result<Vec<light_show::MergeBaseObject>, StoreError> {
        self.store.merge_base_objects()
    }

    pub(crate) fn portable_document(&self) -> Result<PortableShowDocument, StoreError> {
        self.store.portable_document()
    }

    pub(crate) fn portable_revision(&self) -> Result<PortableShowRevision, StoreError> {
        self.store.portable_revision()
    }

    pub(crate) fn portable_patch_revision(
        &self,
    ) -> Result<light_show::PortablePatchRevision, StoreError> {
        self.store.portable_patch_revision()
    }

    pub(crate) fn advance_replacement_revisions(
        &self,
        show: u64,
        patch: u64,
    ) -> Result<(), StoreError> {
        self.store.advance_replacement_revisions(show, patch)
    }

    pub(crate) fn adopt_sync_applied_requests(&self, source: &Self) -> Result<usize, StoreError> {
        self.store.adopt_sync_applied_requests(&source.store)
    }

    pub(crate) fn sync_applied_request(
        &self,
        association_id: uuid::Uuid,
        request_id: &str,
    ) -> Result<Option<light_show::SyncAppliedRequest>, StoreError> {
        self.store.sync_applied_request(association_id, request_id)
    }

    pub(crate) fn apply_portable_transaction(
        &self,
        transaction: PortableShowTransaction,
    ) -> Result<PortableShowCommit, StoreError> {
        self.store.apply_portable_transaction(transaction)
    }

    /// Resolves one immutable profile revision the show retains, which is what turns a stored
    /// patch reference back into a describable fixture.
    pub(crate) fn resolve_fixture_profile_revision(
        &self,
        profile_id: light_core::FixtureId,
        revision: Revision,
    ) -> Result<Option<light_show::FixtureProfileRevision>, StoreError> {
        self.store
            .resolve_fixture_profile_revision(profile_id, revision)
    }

    pub(crate) fn prepare_object_undo(
        &self,
        kind: &str,
        object_id: &str,
        expected: Revision,
    ) -> Result<PortableShowObjectUndo, StoreError> {
        self.store.prepare_object_undo(kind, object_id, expected)
    }

    pub(crate) fn prepare_object_redo(
        &self,
        kind: &str,
        object_id: &str,
        expected: Revision,
    ) -> Result<PortableShowObjectRedo, StoreError> {
        self.store.prepare_object_redo(kind, object_id, expected)
    }

    #[cfg(test)]
    pub(crate) fn undo_object(
        &self,
        kind: &str,
        object_id: &str,
        expected: Revision,
    ) -> Result<Revision, StoreError> {
        self.store.undo_object(kind, object_id, expected)
    }

    pub(crate) fn objects(&self, kind: &str) -> Result<Vec<VersionedObject>, StoreError> {
        self.store.objects(kind)
    }

    pub(crate) fn objects_with_portable_revision(
        &self,
        kind: &str,
    ) -> Result<(PortableShowRevision, Vec<VersionedObject>), StoreError> {
        self.store.objects_with_portable_revision(kind)
    }

    pub(crate) fn object_with_portable_revision(
        &self,
        kind: &str,
        object_id: &str,
    ) -> Result<(PortableShowRevision, Option<VersionedObject>), StoreError> {
        self.store.object_with_portable_revision(kind, object_id)
    }

    pub(crate) fn claim_schedule_occurrence(
        &self,
        claim: &ScheduleOccurrenceClaim,
    ) -> Result<ScheduleOccurrenceClaimResult, StoreError> {
        self.store.claim_schedule_occurrence(claim)
    }

    pub(crate) fn resolve_schedule_occurrence(
        &self,
        schedule_id: &str,
        occurrence_id: &str,
        resolution: ScheduleOccurrenceResolution,
        resolved_at: chrono::DateTime<chrono::Utc>,
    ) -> Result<ScheduleOccurrenceRecord, StoreError> {
        self.store
            .resolve_schedule_occurrence(schedule_id, occurrence_id, resolution, resolved_at)
    }

    pub(crate) fn schedule_occurrence_history(
        &self,
        schedule_id: &str,
    ) -> Result<Vec<ScheduleOccurrenceRecord>, StoreError> {
        self.store.schedule_occurrence_history(schedule_id)
    }

    pub(crate) fn interrupt_claimed_schedule_occurrences(
        &self,
        resolved_at: chrono::DateTime<chrono::Utc>,
        reason: &str,
    ) -> Result<usize, StoreError> {
        self.store
            .interrupt_claimed_schedule_occurrences(resolved_at, reason)
    }

    pub(crate) fn put_object(
        &self,
        kind: &str,
        object_id: &str,
        body: &serde_json::Value,
        expected: Revision,
    ) -> Result<Revision, StoreError> {
        self.store
            .put_object_at_contract(kind, object_id, body, expected, WRITER_CONTRACT)
    }

    pub(crate) fn cue_thumbnail_index(&self) -> Result<Vec<CueThumbnailEntry>, StoreError> {
        self.store.cue_thumbnail_index()
    }

    pub(crate) fn cue_thumbnail(&self, cue_id: &str) -> Result<Option<CueThumbnail>, StoreError> {
        self.store.cue_thumbnail(cue_id)
    }

    pub(crate) fn put_cue_thumbnails(
        &self,
        thumbnails: &[CueThumbnail],
    ) -> Result<usize, StoreError> {
        self.store.put_cue_thumbnails(thumbnails)
    }

    pub(crate) fn prune_cue_thumbnails(
        &self,
        live_cue_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.store.prune_cue_thumbnails(live_cue_ids)
    }

    pub(crate) fn delete_object(&self, kind: &str, object_id: &str) -> Result<bool, StoreError> {
        self.store
            .delete_object_at_contract(kind, object_id, WRITER_CONTRACT)
    }

    pub(crate) fn mutate_objects_atomically(
        &self,
        writes: &[AtomicObjectWrite<'_>],
        deletes: &[AtomicObjectDelete<'_>],
    ) -> Result<Vec<Revision>, StoreError> {
        self.store
            .mutate_objects_atomically_at_contract(writes, deletes, WRITER_CONTRACT)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_history_changes_on_persisted_migration_but_not_ordinary_normalization() {
        let path = std::env::temp_dir().join(format!("history-{}.show", uuid::Uuid::new_v4()));
        light_show::initialise_show(&path, "Legacy group").unwrap();
        let repository = ActiveShowRepository::open(&path).unwrap();
        let group = serde_json::json!({"name":"Front","fixtures":[]});
        for legacy in [false, true] {
            if legacy {
                repository.put_object("group", "2", &group, 0).unwrap();
            }
            // Simulate an existing file from before this software release.
            rusqlite::Connection::open(&path)
                .unwrap()
                .execute(
                    "UPDATE metadata SET value='previous' WHERE key='light.file_application_version'",
                    [],
                )
                .unwrap();
            let document = repository.portable_document().unwrap();
            let mut changes = document.transaction();
            if !legacy {
                changes.put("group", "1", group.clone());
            }
            let prepared = light_application::prepare_show_candidate(&document, changes).unwrap();
            let (staged, _) = prepared.into_parts();
            let summary = || ActiveShowRepository::summary(&path).unwrap();
            assert_eq!(summary().2.file_version.as_deref(), Some("previous"));
            assert!(!staged.is_empty());
            repository.apply_portable_transaction(staged).unwrap();
            let expected = if legacy {
                light_show::APPLICATION_VERSION
            } else {
                "previous"
            };
            assert_eq!(summary().2.file_version.as_deref(), Some(expected));
            let document = repository.portable_document().unwrap();
            let (reopened, _) =
                light_application::prepare_show_candidate(&document, document.transaction())
                    .unwrap()
                    .into_parts();
            assert!(reopened.is_empty());
        }
        drop(repository);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn repository_preserves_portable_revision_and_backup_identity() {
        let directory = std::env::temp_dir().join(format!(
            "light-active-show-repository-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let source = directory.join("source.show");
        let backup = directory.join("backup.show");
        let show_id = light_show::initialise_show(&source, "Repository boundary").unwrap();
        let repository = ActiveShowRepository::open(&source).unwrap();

        repository
            .put_object(
                "group",
                "1",
                &serde_json::json!({"name":"Front","fixtures":[]}),
                0,
            )
            .unwrap();
        let source_document = repository.portable_document().unwrap();
        assert_eq!(source_document.id(), show_id);
        assert!(source_document.revision().value() > 0);

        repository.backup_to(&backup).unwrap();
        let backup_document = ActiveShowRepository::open(&backup)
            .unwrap()
            .portable_document()
            .unwrap();
        assert_eq!(backup_document.id(), source_document.id());
        assert_eq!(backup_document.revision(), source_document.revision());
        assert_eq!(
            backup_document.objects().collect::<Vec<_>>(),
            source_document.objects().collect::<Vec<_>>()
        );

        std::fs::remove_dir_all(directory).unwrap();
    }
}
