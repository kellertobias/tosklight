//! Immutable REC-family captures and one transactional, undoable show-default recording.
use super::*;
use light_application::fixture_defaults::{FixtureDefaultsCapture, extant_heads};
use light_core::EncoderGroup;
use light_wire::v2::fixture_defaults as defaults_wire;
use std::time::{Duration, Instant};

#[derive(Clone)]
pub(in crate::runtime) struct Capture {
    session_id: Uuid,
    show_id: light_core::ShowId,
    object_revision: u64,
    content: FixtureDefaultsCapture,
    created: Instant,
}
#[derive(Default)]
pub(in crate::runtime) struct Captures {
    entries: HashMap<Uuid, Capture>,
}
impl Captures {
    pub(in crate::runtime) fn get(&self, id: Uuid) -> Option<Capture> {
        self.entries.get(&id).cloned()
    }
    pub(in crate::runtime) fn insert(&mut self, capture: Capture) -> Uuid {
        self.entries
            .retain(|_, entry| entry.created.elapsed() < Duration::from_secs(300));
        if self.entries.len() >= 128 {
            if let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.created)
                .map(|(id, _)| *id)
            {
                self.entries.remove(&oldest);
            }
        }
        let id = Uuid::new_v4();
        self.entries.insert(id, capture);
        id
    }
}
fn family(name: &str) -> Result<(EncoderGroup, &'static str), ApiError> {
    Ok(match name.trim().to_ascii_lowercase().as_str() {
        "intensity" => (EncoderGroup::Intensity, "Intensity"),
        "color" => (EncoderGroup::Color, "Color"),
        "position" => (EncoderGroup::Position, "Position"),
        "beam" => (EncoderGroup::Beam, "Beam"),
        "shapers" => (EncoderGroup::Shapers, "Shapers"),
        "focus" => (EncoderGroup::Focus, "Focus"),
        "control" => (EncoderGroup::Control, "Control"),
        "media" => (EncoderGroup::Media, "Media"),
        _ => {
            return Err(ApiError::bad_request(
                "family must name an encoder attribute group",
            ));
        }
    })
}
fn read_defaults(
    state: &AppState,
    show_id: light_core::ShowId,
) -> Result<(u64, u64, light_engine::FixtureDefaults), ApiError> {
    let entry = active_entry(state, show_id)?;
    let store = ActiveShowRepository::open(&entry.path).map_err(ApiError::store)?;
    let (revision, object) = store
        .object_with_portable_revision("fixture_defaults", "main")
        .map_err(ApiError::store)?;
    let object_revision = object.as_ref().map_or(0, |object| object.revision);
    let defaults = object
        .map(|object| serde_json::from_value(object.body))
        .transpose()
        .map_err(|error| ApiError::bad_request(format!("invalid fixture defaults: {error}")))?
        .unwrap_or_default();
    Ok((revision.value(), object_revision, defaults))
}

pub(super) async fn preview(
    State(state): State<AppState>,
    context: ShowContext,
    headers: HeaderMap,
    TolerantJson(request): TolerantJson<defaults_wire::FixtureDefaultsPreviewRequest>,
) -> Result<Json<defaults_wire::FixtureDefaultsPreview>, ApiError> {
    let session = authenticate(&state, &headers)?;
    let _activation = state.active_show.acquire().await;
    let show_id = context.resolve_writable(&state)?;
    let (family, label) = family(&request.family)?;
    let snapshot = state.output.snapshot();
    let programmer = state
        .programming
        .capture_update_menu(session.id)
        .map_err(|_| ApiError::bad_request("Programmer is unavailable"))?;
    let (_show_revision, object_revision, defaults) = read_defaults(&state, show_id)?;
    let entry = active_entry(&state, show_id)?;
    let store = ActiveShowRepository::open(&entry.path).map_err(ApiError::store)?;
    let (_, objects) = store
        .objects_with_portable_revision("preset")
        .map_err(ApiError::store)?;
    let presets = objects
        .into_iter()
        .filter_map(|object| serde_json::from_value::<light_programmer::Preset>(object.body).ok())
        .filter_map(|preset| preset.instance_id.map(|id| (id, preset)))
        .collect();
    let content = light_application::fixture_defaults::capture(
        programmer,
        &snapshot,
        &defaults,
        &state.attributes.snapshot().configuration,
        family,
        &presets,
    )
    .map_err(ApiError::bad_request)?;
    let response = defaults_wire::FixtureDefaultsPreview {
        capture_id: Uuid::nil(),
        family: label.into(),
        head_count: content.heads.len() as u32,
        value_count: content.values.values().map(HashMap::len).sum::<usize>() as u32,
        default_count: content.reset_addresses.len() as u32,
        show_id: show_id.0,
    };
    let capture_id = state.replay.capture_fixture_defaults(Capture {
        session_id: session.id.0,
        show_id,
        object_revision,
        content,
        created: Instant::now(),
    });
    Ok(Json(defaults_wire::FixtureDefaultsPreview {
        capture_id,
        ..response
    }))
}

pub(super) async fn update(
    State(state): State<AppState>,
    context: ShowContext,
    headers: HeaderMap,
    TolerantJson(request): TolerantJson<defaults_wire::FixtureDefaultsUpdateRequest>,
) -> Result<Json<wire::ShowObjectActionOutcome>, ApiError> {
    let session = authenticate(&state, &headers)?;
    validate_request_id(&request.request_id)?;
    let show_id = context.resolve_writable(&state)?;
    let replay_action = ReplayAction::FixtureDefaults(request.clone());
    let key = ReplayKey::new(&session, show_id, &request.request_id);
    if let Some(outcome) = state
        .replay
        .lookup_show_object_intent(&key, &replay_action)
        .await?
    {
        return Ok(Json(outcome));
    }
    let activation = state.active_show.acquire().await;
    if let Some(outcome) = state
        .replay
        .lookup_show_object_intent(&key, &replay_action)
        .await?
    {
        return Ok(Json(outcome));
    }
    if context.resolve_writable(&state)? != show_id {
        return Err(ApiError::conflict("show changed; capture defaults again"));
    }
    let capture = state
        .replay
        .fixture_defaults_capture(request.capture_id)
        .ok_or_else(|| {
            ApiError::conflict(
                "defaults capture expired; press Record and the attribute group again",
            )
        })?;
    if capture.session_id != session.id.0
        || capture.show_id != show_id
        || capture.created.elapsed() > Duration::from_secs(300)
    {
        return Err(ApiError::conflict(
            "defaults capture belongs to another session or show, or expired",
        ));
    }
    let (_show_revision, object_revision, mut defaults) = read_defaults(&state, show_id)?;
    if object_revision != capture.object_revision {
        return Err(ApiError::conflict(
            "fixture defaults changed; capture defaults again",
        ));
    }
    let extant = extant_heads(&state.output.snapshot());
    if capture
        .content
        .heads
        .iter()
        .chain(capture.content.values.keys())
        .chain(capture.content.reset_addresses.iter().map(|(head, _)| head))
        .any(|head| !extant.contains(head))
    {
        return Err(ApiError::conflict("a captured fixture head was deleted"));
    }
    match request.operation {
        defaults_wire::FixtureDefaultsOperation::Overwrite => capture
            .content
            .overwrite(&mut defaults)
            .map_err(ApiError::bad_request)?,
        defaults_wire::FixtureDefaultsOperation::Reset => capture.content.reset(&mut defaults),
    }
    let context = operator_action_context(&session, light_application::ActionSource::Http)
        .with_request_id(&request.request_id);
    let action = active_show_object_action(
        context.clone(),
        show_id,
        vec![put_active_show_object(
            light_application::ActiveShowObjectKind::FixtureDefaults,
            "main",
            object_revision,
            serde_json::to_value(defaults)
                .map_err(|error| ApiError::internal(error.to_string()))?,
        )?],
    );
    let (result, _activation) =
        run_active_show_object_action_async(&state, activation, action).await?;
    let outcome = committed_outcome(
        &state,
        show_id,
        "fixture_defaults",
        "main",
        request.request_id,
        Some(result.event_sequence),
    )?;
    state
        .programming
        .remember_recorded_show_mutation(
            &context,
            light_application::ProgrammingShowUndoTarget {
                show_id,
                objects: vec![light_application::ProgrammingShowUndoObject {
                    kind: light_application::ActiveShowObjectKind::FixtureDefaults,
                    object_id: "main".into(),
                    expected_object_revision: outcome.object.revision,
                    operation: if object_revision == 0 {
                        light_application::ProgrammingShowUndoOperation::DeleteCreated
                    } else {
                        light_application::ProgrammingShowUndoOperation::RestorePrevious
                    },
                }],
                portable_objects: Vec::new(),
            },
        )
        .map_err(|error| ApiError::internal(error.message))?;
    emit(
        &state,
        "show_object_changed",
        serde_json::json!({"show_id":show_id,"kind":"fixture_defaults","id":"main","revision":outcome.object.revision}),
    );
    state
        .replay
        .insert_show_object_intent(key, replay_action, outcome.clone())
        .await;
    Ok(Json(outcome))
}
