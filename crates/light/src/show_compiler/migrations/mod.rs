mod attribute_aliases;
mod control_mappings;
pub(crate) mod identity;
mod objects;
mod patch;
mod patch_heads;
mod records;
mod stage_position;

use super::invalid_candidate;
use crate::ActionError;
use light_show::{
    PortableShowCandidate, PortableShowCandidateObject, PortableShowDocument,
    PortableShowObjectKey, PortableShowTransaction,
};
use serde_json::Value;

/// Stages compatibility migrations into an existing candidate transaction without touching its
/// backing store. A failed migration leaves the supplied transaction exactly as it was.
pub(crate) fn stage_candidate_migrations(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
) -> Result<(), ActionError> {
    stage_candidate_migrations_preserving(document, transaction, None)
}

/// Stages compatibility normalization only for objects explicitly touched by a transaction.
///
/// The active document has already passed the full show-open migration oracle. Rechecking the
/// changed object bodies preserves legacy-input compatibility without sweeping unrelated objects.
pub(super) fn stage_touched_object_migrations(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
) -> Result<(), ActionError> {
    let keys = transaction
        .changed_object_keys()
        .cloned()
        .collect::<Vec<_>>();
    let mut staged = transaction.clone();
    super::dynamic_presets::stage_retention(document, &mut staged, None)?;
    stage_written_identities(document, &mut staged, None)?;
    let updates = {
        let candidate = candidate(document, &staged)?;
        keys.iter()
            .filter_map(|key| candidate.object(key.kind(), key.id()))
            .filter_map(|object| objects::migrate(object).transpose())
            .collect::<Result<Vec<_>, _>>()?
    };
    stage_updates(&mut staged, updates, None);
    candidate(document, &staged)?;
    *transaction = staged;
    Ok(())
}

/// Keeps or assigns the instance identity of every Group and Preset the transaction writes.
fn stage_written_identities(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
    preserved: Option<&PortableShowObjectKey>,
) -> Result<(), ActionError> {
    let written = transaction
        .object_writes()
        .map(|(key, _)| key.clone())
        .collect();
    let updates = identity::collect(document, transaction, Some(&written))?;
    stage_updates(transaction, updates, preserved);
    Ok(())
}

/// Gives every Group and Preset in the show an instance identity. Written objects get theirs as
/// they are staged; this stamps the objects nobody has written since identities were introduced,
/// before a show is forked for offline programming.
pub(crate) fn stage_instance_identities(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
) -> Result<(), ActionError> {
    let updates = identity::collect(document, transaction, None)?;
    if !updates.is_empty() {
        transaction.mark_migrated();
    }
    stage_updates(transaction, updates, None);
    Ok(())
}

pub(crate) fn stage_candidate_migrations_preserving_object(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
    kind: &str,
    object_id: &str,
) -> Result<(), ActionError> {
    let preserved = PortableShowObjectKey::new(kind, object_id);
    stage_candidate_migrations_preserving(document, transaction, Some(&preserved))
}

fn stage_candidate_migrations_preserving(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
    preserved: Option<&PortableShowObjectKey>,
) -> Result<(), ActionError> {
    let mut staged = transaction.clone();
    super::dynamic_presets::stage_retention(document, &mut staged, preserved)?;
    // Normalizing a newly written object (or retaining a live Preset dependency)
    // is an edit. A migration rewrites existing objects outside of those edits.
    let edited = staged
        .changed_object_keys()
        .cloned()
        .collect::<std::collections::BTreeSet<_>>();
    control_mappings::stage_removal_report(document, &mut staged)?;
    stage_written_identities(document, &mut staged, preserved)?;
    stage_object_migrations(document, &mut staged, preserved)?;
    patch::stage_inline_migrations(document, &mut staged, preserved)?;
    patch::stage_lean_migrations(document, &mut staged, preserved)?;
    candidate(document, &staged)?;
    if staged
        .changed_object_keys()
        .any(|key| !edited.contains(key) && document.object(key.kind(), key.id()).is_some())
    {
        staged.mark_migrated();
    }
    *transaction = staged;
    Ok(())
}

fn stage_object_migrations(
    document: &PortableShowDocument,
    transaction: &mut PortableShowTransaction,
    preserved: Option<&PortableShowObjectKey>,
) -> Result<(), ActionError> {
    let updates = {
        let candidate = candidate(document, transaction)?;
        objects::collect(candidate)?
    };
    stage_updates(transaction, updates, preserved);
    Ok(())
}

pub(super) fn stage_updates(
    transaction: &mut PortableShowTransaction,
    updates: Vec<ObjectUpdate>,
    preserved: Option<&PortableShowObjectKey>,
) {
    for update in updates {
        if !preserved.is_some_and(|key| update.targets(key)) {
            if update.kind == "patched_fixture" {
                transaction.mark_patch_changed();
            }
            transaction.put(update.kind, update.id, update.body);
        }
    }
}

pub(super) fn candidate<'a>(
    document: &'a PortableShowDocument,
    transaction: &'a PortableShowTransaction,
) -> Result<PortableShowCandidate<'a>, ActionError> {
    document
        .candidate(transaction)
        .map_err(|error| invalid_candidate(format!("invalid portable show candidate: {error}")))
}

pub(super) fn invalid_object(
    object: PortableShowCandidateObject<'_>,
    error: impl std::fmt::Display,
) -> ActionError {
    invalid_candidate(format!(
        "invalid {} {}: {error}",
        object.key().kind(),
        object.key().id()
    ))
}

pub(super) struct ObjectUpdate {
    kind: String,
    id: String,
    body: Value,
}

impl ObjectUpdate {
    pub(super) fn from_object(object: PortableShowCandidateObject<'_>, body: Value) -> Self {
        Self {
            kind: object.key().kind().to_owned(),
            id: object.key().id().to_owned(),
            body,
        }
    }

    fn targets(&self, key: &PortableShowObjectKey) -> bool {
        self.kind == key.kind() && self.id == key.id()
    }
}
