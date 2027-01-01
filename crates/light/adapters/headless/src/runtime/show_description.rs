//! Portable operator descriptions; absent legacy metadata reads as an empty description.
use super::*;

const DESCRIPTION_KEY: &str = "description";

pub(super) fn summary(path: &str) -> (String, Option<(u64, light_show::ShowVersionHistory)>) {
    // An unavailable library file must remain browsable through recovery/load UI.
    if FsPath::new(path).is_file() {
        match ActiveShowRepository::summary(FsPath::new(path)) {
            Ok((description, revision, history)) => {
                return (description, Some((revision, history)));
            }
            Err(error) => {
                tracing::warn!(%error,"show metadata unavailable; keeping recovery entry browsable")
            }
        }
    }
    (String::new(), None)
}

pub(super) fn set_description(
    state: &AppState,
    show_id: Uuid,
    description: &str,
) -> Result<ShowEntry, ApiError> {
    if description.chars().count() > 2000 {
        return Err(ApiError::bad_request(
            "description must contain at most 2000 characters",
        ));
    }
    let entry = state
        .installation
        .show(light_core::ShowId(show_id))
        .map_err(ApiError::store)?
        .ok_or_else(|| ApiError::not_found("show"))?;
    let description = description.trim();
    let store = ActiveShowRepository::open(&entry.path).map_err(ApiError::store)?;
    if store
        .metadata_value(DESCRIPTION_KEY)
        .map_err(ApiError::store)?
        .unwrap_or_default()
        == description
    {
        return Ok(entry);
    }
    store
        .set_metadata_values(&[(DESCRIPTION_KEY, description)])
        .map_err(ApiError::store)?;
    state
        .installation
        .mark_show_updated(entry.id)
        .map_err(ApiError::store)?;
    let updated = state
        .installation
        .show(entry.id)
        .map_err(ApiError::store)?
        .ok_or_else(|| ApiError::not_found("show"))?;
    if state
        .active_show
        .current()
        .is_some_and(|show| show.id == entry.id)
    {
        state.active_show.clear_document_cache();
        state.active_show.replace_current(Some(updated.clone()));
    }
    emit(
        state,
        "show_description_changed",
        serde_json::json!({"show_id":entry.id}),
    );
    Ok(updated)
}
