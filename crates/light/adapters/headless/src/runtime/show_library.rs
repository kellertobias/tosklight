use super::*;

pub(super) async fn save_show_revision(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<SaveShowRevision>,
) -> Result<(StatusCode, Json<ShowRevision>), ApiError> {
    let _session = authenticate(&state, &headers)?;
    let id = light_core::ShowId(id);
    let entry = state
        .installation
        .show(id)
        .map_err(ApiError::store)?
        .ok_or_else(|| ApiError::not_found("show"))?;
    if input.name.trim().is_empty() || input.name.trim().len() > 120 {
        return Err(ApiError::bad_request(
            "revision name must contain 1-120 characters",
        ));
    }
    let revision = store_named_revision(&state, &entry, input.name.trim())?;
    Ok((StatusCode::CREATED, Json(revision)))
}

/// Saves the show as it is now as a named revision and announces it.
pub(super) fn store_named_revision(
    state: &AppState,
    entry: &ShowEntry,
    name: &str,
) -> Result<ShowRevision, ApiError> {
    let directory = state
        .installation
        .data_dir()
        .join("revisions")
        .join(entry.id.0.to_string());
    std::fs::create_dir_all(&directory).map_err(ApiError::io)?;
    let destination = directory.join(format!("{}.show", Uuid::new_v4()));
    let source = ActiveShowRepository::open(&entry.path).map_err(ApiError::store)?;
    if let Err(error) = source.save_revision_to(&destination) {
        let _ = std::fs::remove_file(&destination);
        return Err(ApiError::store(error));
    }
    // A named save can update the writer without changing the content revision.
    if state
        .active_show
        .current()
        .is_some_and(|show| show.id == entry.id)
    {
        state.active_show.clear_document_cache();
    }
    let revision = match state.installation.add_show_revision(
        entry.id,
        name,
        &destination.display().to_string(),
    ) {
        Ok(revision) => revision,
        Err(error) => {
            let _ = std::fs::remove_file(destination);
            return Err(ApiError::store(error));
        }
    };
    emit(
        state,
        "show_revision_saved",
        serde_json::json!({"show_id":entry.id,"revision":revision}),
    );
    Ok(revision)
}

pub(super) async fn open_show_revision(
    State(state): State<AppState>,
    Path((id, revision)): Path<(Uuid, u64)>,
    headers: HeaderMap,
    TolerantJson(input): TolerantJson<OpenShow>,
) -> Result<Json<ShowEntry>, ApiError> {
    let session = authenticate(&state, &headers)?;
    let id = light_core::ShowId(id);
    let entry = state
        .installation
        .show(id)
        .map_err(ApiError::store)?
        .ok_or_else(|| ApiError::not_found("show"))?;
    let saved_revision = state
        .installation
        .show_revision(id, revision)
        .map_err(ApiError::store)?
        .ok_or_else(|| ApiError::not_found("show revision"))?;
    if !FsPath::new(&saved_revision.path).exists() {
        return Err(ApiError::bad_request("saved show revision is unavailable"));
    }
    let copied_at = chrono::Utc::now();
    let revision_copy = RevisionCopySource {
        show_id: entry.id,
        show_name: entry.name.clone(),
        revision: saved_revision.revision,
        revision_name: saved_revision.name.clone(),
        copied_at: copied_at.to_rfc3339(),
    };
    let copy_name = revision_copy_name(&state, &entry.name, revision, copied_at.date_naive())?;
    let copy_path = state
        .installation
        .data_dir()
        .join("shows")
        .join(format!("{copy_name}.show"));
    std::fs::copy(&saved_revision.path, &copy_path).map_err(ApiError::io)?;
    if let Err(error) = validate_show_file(&copy_path) {
        let _ = std::fs::remove_file(&copy_path);
        return Err(ApiError::store(error));
    }
    let copy = match state.installation.upsert_show_with_revision_copy(
        &copy_name,
        &copy_path.display().to_string(),
        false,
        Some(&revision_copy),
    ) {
        Ok(copy) => copy,
        Err(error) => {
            let _ = std::fs::remove_file(&copy_path);
            return Err(ApiError::store(error));
        }
    };
    if let Err(error) = ActiveShowRepository::open(&copy.path)
        .and_then(|store| store.set_identity(copy.id, &copy.name, copy.revision_copy.as_ref()))
    {
        let _ = state.installation.remove_show(copy.id);
        let _ = std::fs::remove_file(&copy_path);
        return Err(ApiError::store(error));
    }
    let show_change = state.active_show.acquire_show_change().await;
    let output_runtime = load_output_runtime_for_show(&state, copy.id)?;
    let prepared = match prepare_show_activation_for_runtime(&state, &copy) {
        Ok(prepared) => prepared,
        Err(error) => {
            let _ = state.installation.remove_show(copy.id);
            let _ = std::fs::remove_file(&copy_path);
            return Err(error);
        }
    };
    let previous = state.active_show.current().clone();
    let transition = input.transition.unwrap_or(Transition::SafeBlackout);
    let context = operator_action_context(&session, light_application::ActionSource::Http);
    let activated = activate_prepared_show(
        &state,
        prepared,
        &context,
        &transition,
        input.transition_millis,
        copy.clone(),
        output_runtime,
        ActivationCompletion::RevisionCopy {
            previous,
            source: revision_copy,
        },
        show_change,
    )
    .await;
    if activated.is_err() {
        discard_unactivated_destination(&state, &copy).await;
    }
    Ok(Json(activated?))
}
pub(super) async fn upload_show(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UploadShow>,
) -> Result<(StatusCode, Json<ShowEntry>), ApiError> {
    let _session = authenticate(&state, &headers)?;
    validate_show_name(&input.name)?;
    let path = state
        .installation
        .data_dir()
        .join("shows")
        .join(format!("{}.show", input.name));
    let mut uploaded_revision_copy = None;
    if let Some(data) = input.data_base64 {
        let bytes = STANDARD
            .decode(data)
            .map_err(|_| ApiError::bad_request("data_base64 is invalid"))?;
        if bytes.len() < 100 || !bytes.starts_with(b"SQLite format 3\0") {
            return Err(ApiError::bad_request(
                "uploaded show is not a SQLite database",
            ));
        }
        let staged = state
            .installation
            .data_dir()
            .join("shows")
            .join(format!(".upload-{}.tmp", Uuid::new_v4()));
        std::fs::write(&staged, bytes).map_err(ApiError::io)?;
        if let Err(error) = validate_show_file(&staged) {
            let _ = std::fs::remove_file(&staged);
            return Err(ApiError::store(error));
        }
        uploaded_revision_copy = ActiveShowRepository::open(&staged)
            .map_err(ApiError::store)?
            .revision_copy_source()
            .map_err(ApiError::store)?;
        if path.exists() && !input.overwrite {
            let _ = std::fs::remove_file(&staged);
            return Err(ApiError::conflict("a show with that name already exists"));
        }
        if path.exists()
            && let Some(existing) = state
                .installation
                .show_library()
                .map_err(ApiError::store)?
                .into_iter()
                .find(|entry| entry.name.eq_ignore_ascii_case(&input.name))
        {
            backup_show(&state, &existing)?;
        }
        std::fs::rename(&staged, &path).map_err(ApiError::io)?;
    } else if !path.exists() {
        if input.name == default_show::name() {
            default_show::initialise(&path).map_err(ApiError::store)?;
            super::new_show_defaults::apply_new_show_defaults_to_seeded_show(&state, &path)?;
        } else {
            super::new_show_defaults::initialise_new_show(&state, &path, &input.name)?;
        }
    }
    let entry = state
        .installation
        .upsert_show_with_revision_copy(
            &input.name,
            &path.display().to_string(),
            input.overwrite,
            uploaded_revision_copy.as_ref(),
        )
        .map_err(ApiError::store)?;
    ActiveShowRepository::open(&entry.path)
        .map_err(ApiError::store)?
        .set_identity(entry.id, &entry.name, entry.revision_copy.as_ref())
        .map_err(ApiError::store)?;
    emit(&state, "show_uploaded", serde_json::json!({"show":entry}));
    Ok((StatusCode::CREATED, Json(entry)))
}
