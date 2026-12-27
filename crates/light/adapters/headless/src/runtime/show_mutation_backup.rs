use super::{ActiveShowRepository, AppState, ShowEntry};
use light_application::{ActionError, ActionErrorKind, BackupIdentity};
use light_show::StoreError;
use std::path::PathBuf;

/// Retained same-store backup for a show mutation that has already been prepared.
pub(in crate::runtime) struct ShowMutationBackupPlan {
    directory: PathBuf,
    filename_prefix: String,
    retention: usize,
}

impl ShowMutationBackupPlan {
    pub(in crate::runtime) fn patch(state: &AppState, entry: &ShowEntry) -> Self {
        Self::new(
            state.installation.data_dir().join("backups"),
            entry,
            "patch",
            state.installation.configuration().backup_retention,
        )
    }

    pub(in crate::runtime) fn output_route(state: &AppState, entry: &ShowEntry) -> Self {
        Self::new(
            state.installation.data_dir().join("backups"),
            entry,
            "output-route",
            state.installation.configuration().backup_retention,
        )
    }

    pub(in crate::runtime) fn show_objects(state: &AppState, entry: &ShowEntry) -> Self {
        Self::new(
            state.installation.data_dir().join("backups"),
            entry,
            "show-object",
            state.installation.configuration().backup_retention,
        )
    }

    pub(in crate::runtime) fn migration(
        data_dir: &std::path::Path,
        entry: &ShowEntry,
        retention: usize,
    ) -> Self {
        Self::new(data_dir.join("backups"), entry, "migration", retention)
    }

    fn new(directory: PathBuf, entry: &ShowEntry, operation: &str, retention: usize) -> Self {
        Self {
            directory,
            filename_prefix: format!(
                "{}-{}-{}-",
                filename_component(&entry.name, 80),
                entry.id.0,
                operation,
            ),
            retention: retention.max(1),
        }
    }

    pub(in crate::runtime) fn create_mutation(
        &self,
        store: &ActiveShowRepository,
        identity: &BackupIdentity,
        current_revision: Option<u64>,
    ) -> Result<(), ActionError> {
        let identity = format!(
            "{}-{}",
            identity.correlation_id,
            filename_component(&identity.request_id, 48)
        );
        self.create(store, &identity, current_revision)
    }

    pub(in crate::runtime) fn create_migration(
        &self,
        store: &ActiveShowRepository,
        source_revision: u64,
    ) -> Result<(), ActionError> {
        self.create(
            store,
            &format!("source-revision-{source_revision}"),
            Some(source_revision),
        )
    }

    fn create(
        &self,
        store: &ActiveShowRepository,
        identity: &str,
        current_revision: Option<u64>,
    ) -> Result<(), ActionError> {
        std::fs::create_dir_all(&self.directory)
            .map_err(|error| unavailable(error, current_revision))?;
        let destination = self.destination(identity);
        // On Windows a long show name plus request and correlation IDs can
        // exceed SQLite's path limit, rejecting Record or Assign before commit.
        // Let SQLite close a short sibling first. Keep the final backup name
        // and retention policy unchanged, and fail the edit if publishing fails.
        #[cfg(windows)]
        if destination.as_os_str().as_encoded_bytes().len() >= 245 {
            let staged = self
                .directory
                .join(format!(".{}.tmp", uuid::Uuid::new_v4().simple()));
            let result = store
                .backup_to(&staged)
                .map_err(|error| store_error(error, current_revision))
                .and_then(|()| {
                    std::fs::rename(&staged, &destination)
                        .map_err(|error| unavailable(error, current_revision))
                });
            if let Err(error) = result {
                let _ = std::fs::remove_file(staged);
                return Err(error);
            }
            return self.enforce_retention(current_revision);
        }
        store
            .backup_to(destination)
            .map_err(|error| store_error(error, current_revision))?;
        self.enforce_retention(current_revision)
    }

    fn destination(&self, identity: &str) -> PathBuf {
        self.directory.join(format!(
            "{}{}-{}.show",
            self.filename_prefix,
            chrono::Utc::now().timestamp_millis(),
            filename_component(identity, 96),
        ))
    }

    fn enforce_retention(&self, current_revision: Option<u64>) -> Result<(), ActionError> {
        let mut backups = std::fs::read_dir(&self.directory)
            .map_err(|error| unavailable(error, current_revision))?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| self.is_managed_backup(path))
            .collect::<Vec<_>>();
        backups.sort();
        let remove_count = backups.len().saturating_sub(self.retention);
        for path in backups.into_iter().take(remove_count) {
            std::fs::remove_file(path).map_err(|error| unavailable(error, current_revision))?;
        }
        Ok(())
    }

    fn is_managed_backup(&self, path: &std::path::Path) -> bool {
        path.file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with(&self.filename_prefix) && name.ends_with(".show"))
    }
}

fn unavailable(error: impl std::fmt::Display, revision: Option<u64>) -> ActionError {
    with_revision(
        ActionError::new(ActionErrorKind::Unavailable, error.to_string()),
        revision,
    )
}

fn store_error(error: StoreError, fallback: Option<u64>) -> ActionError {
    let message = error.to_string();
    let (kind, revision) = match error {
        StoreError::RevisionConflict { current, .. } => {
            (ActionErrorKind::Conflict, fallback.or(Some(current)))
        }
        StoreError::DocumentRevisionConflict { current, .. } => {
            (ActionErrorKind::Conflict, Some(current.value()))
        }
        StoreError::FixtureProfileRevisionConflict { .. } => (ActionErrorKind::Conflict, fallback),
        StoreError::Sql(_) => (ActionErrorKind::Unavailable, fallback),
        StoreError::Uuid(_) | StoreError::Json(_) | StoreError::Invalid(_) => {
            (ActionErrorKind::Invalid, fallback)
        }
    };
    with_revision(ActionError::new(kind, message), revision)
}

fn with_revision(mut error: ActionError, revision: Option<u64>) -> ActionError {
    if let Some(revision) = revision {
        error = error.at_revision(revision);
    }
    error
}

fn filename_component(value: &str, limit: usize) -> String {
    let component = value
        .chars()
        .take(limit)
        .map(|character| match character {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '-' | '_' | '.' => character,
            _ => '_',
        })
        .collect::<String>();
    if component.is_empty() {
        "unnamed".into()
    } else {
        component
    }
}

#[cfg(all(test, windows))]
#[test]
fn long_mutation_backup_keeps_its_identity_and_restores_as_a_show() {
    let root = std::env::temp_dir().join(format!("backup-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let source = root.join("original.show");
    super::initialise_show(&source, "Playback assignment").unwrap();
    let store = ActiveShowRepository::open(&source).unwrap();
    let plan = ShowMutationBackupPlan {
        directory: root.join("backups"),
        filename_prefix: format!("{}-{}-show-object-", "s".repeat(80), uuid::Uuid::new_v4()),
        retention: 1,
    };
    let identity = "r".repeat(80);
    assert!(plan.destination(&identity).as_os_str().len() > 260);
    plan.create(&store, &identity, None).unwrap();
    let backups = std::fs::read_dir(&plan.directory)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect::<Vec<_>>();
    assert_eq!(backups.len(), 1);
    assert!(plan.is_managed_backup(&backups[0]));
    assert!(
        backups[0]
            .to_string_lossy()
            .ends_with(&format!("{identity}.show"))
    );
    let restored = root.join("restored.show");
    std::fs::copy(&backups[0], &restored).unwrap();
    ActiveShowRepository::open(&restored)
        .unwrap()
        .portable_document()
        .unwrap();
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}
