use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, post},
};
use light_extensions_contract::{
    CanonicalControlIntent, ControlInput, FeedbackControlState, FeedbackDelta, FeedbackSnapshot,
    FeedbackValue, HighlightControlAction, LampState, ModifierKey, NavigationAction,
    PlaybackControl, ProgrammerKey, SpeedGroupControl,
};
use light_extensions_host::{
    BoundControlInput, ExtensionApplicationPorts, ExtensionManager, HostControlContext, PortError,
    TelemetryEnvelope, TimecodeEnvelope,
};
use light_wire::v2::extensions::{
    ExtensionDiagnostic, ExtensionInstanceDiagnosticSnapshot, ExtensionInstanceSnapshot,
    ExtensionPackageSnapshot, ExtensionRescanRequest, ExtensionRuntimeSnapshot,
};
use parking_lot::{Mutex, RwLock};

use super::{
    ApiError, AppState, ControlDesk, OSC_DESK_PATH, Session, application_millis, authenticate,
    command_http, copy_speed_group_runtime_to_configuration, emit, output_runtime_service,
    persist_server_configuration, refresh_speed_group_engine,
};
use crate::tolerant_json::TolerantJson;

/// The operator wording for keypad and cursor keys, kept apart from the runtime
/// because it is the desk's own vocabulary rather than an implementation detail.
#[path = "extensions_runtime/control_names.rs"]
mod control_names;
mod programmer;
mod surface;
use programmer::{PendingKeys, apply_programmer_key, apply_programmer_modifier};
use surface::{apply_speed_group, execute_playback};

use control_names::{action_value, control_label, programmer_key_name};

#[derive(Default)]
struct HeadlessExtensionPorts {
    feedback_revision: AtomicU64,
    telemetry: RwLock<BTreeMap<(String, String), light_extensions_contract::TelemetrySample>>,
    state: RwLock<Option<AppState>>,
}

impl ExtensionApplicationPorts for HeadlessExtensionPorts {
    fn feedback_snapshot(
        &self,
        context: &HostControlContext,
        bindings: &BTreeMap<String, CanonicalControlIntent>,
    ) -> FeedbackSnapshot {
        let state = self.state.read();
        surface::snapshot(
            state.as_ref(),
            context,
            bindings,
            self.feedback_revision.load(Ordering::Acquire),
        )
    }

    fn apply_control(
        &self,
        context: &HostControlContext,
        input: BoundControlInput,
    ) -> Result<Option<FeedbackDelta>, PortError> {
        let state = self
            .state
            .read()
            .clone()
            .ok_or_else(|| PortError::new("extension application authority is not ready"))?;
        // A valid key can be unavailable in the current show. Report that
        // rejection to the device without treating it as a protocol failure.
        let rejection = apply_bound_control(&state, context, &input).err();
        let base_revision = self.feedback_revision.fetch_add(1, Ordering::AcqRel);
        let mut feedback = self.feedback_snapshot(
            context,
            &BTreeMap::from([(
                control_id(&input.input.control).to_owned(),
                input.intent.clone(),
            )]),
        );
        if let Some(error) = rejection {
            for value in feedback.controls.values_mut() {
                if let FeedbackValue::Control(control) = value {
                    control.error = true;
                    control.text = Some(error.detail.clone());
                }
            }
        }
        Ok(Some(FeedbackDelta {
            context: feedback.context,
            base_revision,
            revision: base_revision + 1,
            changes: feedback
                .controls
                .into_iter()
                .map(
                    |(control_id, value)| light_extensions_contract::FeedbackChange {
                        control_id,
                        value: Some(value),
                    },
                )
                .collect(),
        }))
    }

    fn publish_telemetry(&self, telemetry: TelemetryEnvelope) -> Result<(), PortError> {
        self.telemetry.write().insert(
            (
                telemetry.extension_instance_id,
                telemetry.sample.channel_id.clone(),
            ),
            telemetry.sample,
        );
        Ok(())
    }

    fn publish_timecode(&self, timecode: TimecodeEnvelope) -> Result<(), PortError> {
        let state = self
            .state
            .read()
            .clone()
            .ok_or_else(|| PortError::new("timecode application port is not attached"))?;
        ingest_extension_timecode(&state, &timecode)
    }
}

pub(super) fn ingest_extension_timecode(
    state: &AppState,
    timecode: &TimecodeEnvelope,
) -> Result<(), PortError> {
    let rate = match timecode.sample.rate {
        light_extensions_contract::TimecodeRate::Fps24 => light_control::FrameRate::Fps24,
        light_extensions_contract::TimecodeRate::Fps25 => light_control::FrameRate::Fps25,
        light_extensions_contract::TimecodeRate::Fps2997 => {
            if !timecode.sample.drop_frame {
                return Err(PortError::new(
                    "29.97 extension timecode must use drop-frame numbering",
                ));
            }
            light_control::FrameRate::Fps2997Drop
        }
        light_extensions_contract::TimecodeRate::Fps30 => light_control::FrameRate::Fps30,
    };
    let received_at = i64::try_from(timecode.received_at_micros)
        .ok()
        .and_then(chrono::DateTime::from_timestamp_micros)
        .unwrap_or_else(chrono::Utc::now);
    super::osc_playback::ingest_timecode(
        state,
        light_control::SmpteTimecode {
            hours: timecode.sample.hours,
            minutes: timecode.sample.minutes,
            seconds: timecode.sample.seconds,
            frames: timecode.sample.frames,
            rate,
            source: format!(
                "extension:{}:{}",
                timecode.extension_id, timecode.extension_instance_id
            ),
            received_at,
        },
    );
    Ok(())
}

pub(super) fn feedback_context(
    state: Option<&AppState>,
    host: &HostControlContext,
) -> light_extensions_contract::FeedbackContext {
    let desk = state.and_then(|state| extension_desk(state, host));
    let show = state.and_then(|state| state.active_show.current());
    light_extensions_contract::FeedbackContext {
        desk_id: desk
            .map(|desk| desk.id.to_string())
            .unwrap_or_else(|| host.desk_id.clone()),
        show_id: show.as_ref().map(|show| show.id.0.to_string()),
        show_generation: show.map_or(0, |show| show.revision),
    }
}

fn extension_desk(state: &AppState, _context: &HostControlContext) -> Option<ControlDesk> {
    state.installation.desk().ok()
}

pub(super) fn apply_highlight_feedback(
    feedback: &mut FeedbackControlState,
    highlight: Option<&light_programmer::HighlightState>,
    action: HighlightControlAction,
) {
    feedback.available = highlight.is_some();
    let active = highlight.is_some_and(|state| state.active);
    feedback.enabled = match action {
        HighlightControlAction::Toggle => highlight.is_some(),
        HighlightControlAction::Previous => highlight.is_some_and(|state| state.can_previous),
        HighlightControlAction::Next => highlight.is_some_and(|state| state.can_next),
        HighlightControlAction::All => highlight.is_some_and(|state| {
            state.active || state.mode == light_programmer::HighlightMode::Step
        }),
    };
    feedback.selected = match action {
        HighlightControlAction::Toggle => active,
        HighlightControlAction::All => {
            active
                && highlight
                    .is_some_and(|state| state.mode == light_programmer::HighlightMode::Selection)
        }
        HighlightControlAction::Previous | HighlightControlAction::Next => false,
    };
    let lamp_on = match action {
        HighlightControlAction::Previous | HighlightControlAction::Next => feedback.enabled,
        HighlightControlAction::Toggle | HighlightControlAction::All => feedback.selected,
    };
    feedback.lamp = if lamp_on {
        LampState::On
    } else {
        LampState::Off
    };
}

#[derive(Clone)]
pub(super) struct ExtensionResource {
    manager: Arc<Mutex<ExtensionManager<HeadlessExtensionPorts>>>,
    ports: Arc<HeadlessExtensionPorts>,
    replay: Arc<Mutex<BTreeMap<(uuid::Uuid, String), ExtensionRuntimeSnapshot>>>,
    pending: Arc<Mutex<PendingKeys>>,
}

impl ExtensionResource {
    pub(super) fn start(extensions_directory: PathBuf, configuration_path: PathBuf) -> Self {
        let ports = Arc::new(HeadlessExtensionPorts::default());
        let mut manager =
            ExtensionManager::new(extensions_directory, configuration_path, Arc::clone(&ports));
        match std::env::current_exe() {
            Ok(program) => manager = manager.with_simulator_host(program),
            Err(error) => {
                tracing::warn!(%error, "cannot locate desk executable for simulator refresh")
            }
        }
        manager.rescan();
        Self {
            manager: Arc::new(Mutex::new(manager)),
            ports,
            replay: Arc::new(Mutex::new(BTreeMap::new())),
            pending: Arc::default(),
        }
    }

    pub(super) fn attach_state(&self, mut state: AppState) {
        state.extensions = Self::detached();
        // Keep only transient gesture state shared. The manager owns the ports and
        // must never be retained by its own copy of the application state.
        state.extensions.pending = self.pending.clone();
        *self.ports.state.write() = Some(state.clone());

        let resource = self.clone();
        let mut native_connected = resource.control_surface_connected();
        let mut events = state.events.subscribe(
            light_application::EventFilter::default(),
            light_application::SubscriptionOptions::default(),
        );
        let lifecycle = state.lifecycle.clone();
        let task_lifecycle = lifecycle.clone();
        if let Err(error) = lifecycle.schedule(async move {
            let mut connectivity_poll =
                tokio::time::interval(std::time::Duration::from_millis(100));
            connectivity_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    _ = task_lifecycle.cancelled() => break,
                    _ = connectivity_poll.tick() => {
                        let next_native_connected = resource.control_surface_connected();
                        programmer::poll_holds(&resource, &state);
                        if next_native_connected != native_connected {
                            native_connected = next_native_connected;
                            emit(
                                &state,
                                "hardware_connection_changed",
                                serde_json::json!({
                                    "connected": state.hardware_connected_with(&resource),
                                }),
                            );
                        }
                    }
                    delivery = events.next() => {
                        if delivery.is_none() {
                            break;
                        }
                        resource.refresh_feedback_snapshots();
                    }
                }
            }
            Ok(())
        }) {
            tracing::error!(%error, "extension feedback unavailable; pending key gestures will finish on release");
        }
    }

    fn detached() -> Self {
        let ports = Arc::new(HeadlessExtensionPorts::default());
        Self {
            manager: Arc::new(Mutex::new(ExtensionManager::new(
                PathBuf::new(),
                PathBuf::new(),
                Arc::clone(&ports),
            ))),
            ports,
            replay: Arc::new(Mutex::new(BTreeMap::new())),
            pending: Arc::default(),
        }
    }

    pub(super) fn cancel_key_gestures(&self) {
        self.pending.lock().clear();
    }

    pub(super) fn rescan(&self) -> ExtensionRuntimeSnapshot {
        let mut manager = self.manager.lock();
        manager.rescan();
        project(manager.snapshot())
    }
    pub(super) fn snapshot(&self) -> ExtensionRuntimeSnapshot {
        project(self.manager.lock().snapshot())
    }

    pub(super) fn control_surface_connected(&self) -> bool {
        self.manager.lock().control_surface_connected()
    }

    pub(super) fn refresh_feedback_snapshots(&self) {
        self.ports.feedback_revision.fetch_add(1, Ordering::AcqRel);
        self.manager.lock().refresh_feedback_snapshots();
    }

    fn replayed_rescan(
        &self,
        session: light_core::SessionId,
        request_id: &str,
    ) -> ExtensionRuntimeSnapshot {
        let key = (session.0, request_id.to_owned());
        if let Some(snapshot) = self.replay.lock().get(&key).cloned() {
            return snapshot;
        }
        let snapshot = self.rescan();
        let mut replay = self.replay.lock();
        if replay.len() >= 128
            && let Some(oldest) = replay.keys().next().cloned()
        {
            replay.remove(&oldest);
        }
        replay.insert(key, snapshot.clone());
        snapshot
    }
}

pub(super) fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/extensions", get(snapshot_http))
        .route("/api/v2/extensions/rescan", post(rescan_http))
}

async fn snapshot_http(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ExtensionRuntimeSnapshot>, ApiError> {
    let _ = authenticate(&state, &headers)?;
    Ok(Json(state.extensions.snapshot()))
}

async fn rescan_http(
    State(state): State<AppState>,
    headers: HeaderMap,
    TolerantJson(request): TolerantJson<ExtensionRescanRequest>,
) -> Result<Json<ExtensionRuntimeSnapshot>, ApiError> {
    let session = authenticate(&state, &headers)?;
    if request.request_id.trim().is_empty() || request.request_id.len() > 128 {
        return Err(ApiError::bad_request(
            "request_id must contain 1 to 128 characters",
        ));
    }
    Ok(Json(
        state
            .extensions
            .replayed_rescan(session.id, &request.request_id),
    ))
}

fn control_id(input: &ControlInput) -> &str {
    match input {
        ControlInput::Button { control_id, .. }
        | ControlInput::Absolute { control_id, .. }
        | ControlInput::Relative { control_id, .. } => control_id,
    }
}

pub(super) fn apply_bound_control(
    state: &AppState,
    host: &HostControlContext,
    bound: &BoundControlInput,
) -> Result<(), PortError> {
    let desk = state
        .installation
        .desk()
        .map_err(|error| PortError::new(format!("the desk is unavailable: {error}")))?;
    let session = state.sessions.operator_session_on_desk(desk.id);
    let context = light_application::ActionContext::system(
        desk.id,
        light_application::ActionSource::Extension,
    );
    match (&bound.intent, &bound.input.control) {
        (CanonicalControlIntent::PlaybackCurrent { slot, control }, input) => execute_playback(
            state,
            session.as_ref(),
            &desk,
            light_application::PlaybackAddress::CurrentPage { position: *slot },
            *control,
            input,
            host,
        ),
        (
            CanonicalControlIntent::PlaybackExplicit {
                page,
                slot,
                control,
            },
            input,
        ) => execute_playback(
            state,
            session.as_ref(),
            &desk,
            light_application::PlaybackAddress::Playback(
                light_playback::PlaybackAddress::new(
                    u8::try_from(*page)
                        .map_err(|_| PortError::new("Playback page out of range"))?,
                    *slot,
                )
                .map_err(PortError::new)?,
            ),
            *control,
            input,
            host,
        ),
        (CanonicalControlIntent::GrandMaster, ControlInput::Absolute { value, .. }) => {
            // The persisted checkpoint and selected show must belong to the same activation.
            // Like WS controls, refuse the brief commit boundary before touching any value.
            let _activation = state
                .active_show
                .try_acquire()
                .map_err(|_| PortError::new("show activation is in progress"))?;
            output_runtime_service::execute(
                state,
                session.as_ref(),
                context,
                output_runtime_service::command(Some(*value), None)
                    .map_err(|error| PortError::new(error.message))?,
            )
            .map_err(|error| PortError::new(error.message))?;
            Ok(())
        }
        (CanonicalControlIntent::Blackout, ControlInput::Button { pressed, .. }) => {
            // The persisted checkpoint and selected show must belong to the same activation.
            // Like WS controls, refuse the brief commit boundary before touching any value.
            let _activation = state
                .active_show
                .try_acquire()
                .map_err(|_| PortError::new("show activation is in progress"))?;
            output_runtime_service::execute(
                state,
                session.as_ref(),
                context,
                output_runtime_service::command(None, Some(*pressed))
                    .map_err(|error| PortError::new(error.message))?,
            )
            .map_err(|error| PortError::new(error.message))?;
            Ok(())
        }
        (CanonicalControlIntent::ProgrammerKey { key }, ControlInput::Button { pressed, .. }) => {
            apply_programmer_key(state, session.as_ref(), host, *key, *pressed)
        }
        (CanonicalControlIntent::CancelKey { key }, ControlInput::Button { pressed: true, .. }) => {
            programmer::cancel_key(state, host, *key);
            Ok(())
        }
        (
            CanonicalControlIntent::Modifier {
                modifier: ModifierKey::Shift,
            },
            ControlInput::Button { pressed, .. },
        ) => apply_programmer_modifier(state, session.as_ref(), host, *pressed),
        (CanonicalControlIntent::Highlight { action }, ControlInput::Button { pressed, .. }) => {
            let key = match action {
                HighlightControlAction::Toggle => ProgrammerKey::Highlight,
                HighlightControlAction::Previous => ProgrammerKey::Previous,
                HighlightControlAction::Next => ProgrammerKey::Next,
                HighlightControlAction::All => ProgrammerKey::All,
            };
            apply_programmer_key(state, session.as_ref(), host, key, *pressed)
        }
        (
            CanonicalControlIntent::Navigation {
                action: action @ (NavigationAction::PageUp | NavigationAction::PageDown),
            },
            ControlInput::Button { pressed, .. },
        ) => {
            let key = if *action == NavigationAction::PageUp {
                ProgrammerKey::PageUp
            } else {
                ProgrammerKey::PageDown
            };
            apply_programmer_key(state, session.as_ref(), host, key, *pressed)
        }
        (CanonicalControlIntent::SpeedGroup { group, control }, input) => {
            apply_speed_group(state, session.as_ref(), *group, *control, input)
        }
        (CanonicalControlIntent::FadeTime { target }, ControlInput::Absolute { value, .. })
            if (0.0..=1.0).contains(value) =>
        {
            super::osc_feedback::apply_fade(state, target.path(), *value);
            Ok(())
        }
        (intent, input) => {
            let Some(notification) = desk_action_notification(intent, input) else {
                return Ok(());
            };
            emit(
                state,
                "desk_action",
                serde_json::json!({
                    "path": OSC_DESK_PATH,
                    "desk_id": desk.id,
                    "session_id": session.as_ref().map(|session| session.id),
                    "action": notification.action,
                    "control": notification.control,
                    "value": notification.value,
                    "source": "extension",
                    "extension_id": host.extension_id,
                    "extension_instance_id": host.extension_instance_id,
                }),
            );
            Ok(())
        }
    }
}

fn require_session<'a>(
    session: Option<&'a Session>,
    control: &str,
) -> Result<&'a Session, PortError> {
    session.ok_or_else(|| PortError::new(format!("{control} requires a connected desk session")))
}

struct DeskActionProjection {
    action: Option<String>,
    control: Option<String>,
    value: Option<String>,
}

fn desk_action_notification(
    intent: &CanonicalControlIntent,
    input: &ControlInput,
) -> Option<DeskActionProjection> {
    let action = match intent {
        CanonicalControlIntent::Modifier { .. } => match input {
            ControlInput::Button { pressed, .. } => Some(if *pressed {
                "shift-down".into()
            } else {
                "shift-up".into()
            }),
            _ => return None,
        },
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Diff,
        } => pressed(input).then(|| "diff".into()),
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Menu,
        } => pressed(input).then(|| "menu".into()),
        CanonicalControlIntent::Navigation {
            action: NavigationAction::Escape,
        } => pressed(input).then(|| "escape".into()),
        CanonicalControlIntent::ProgrammerKey { key } => {
            pressed(input).then(|| programmer_key_name(*key).into())
        }
        CanonicalControlIntent::Highlight { action } => pressed(input).then(|| {
            match action {
                HighlightControlAction::Toggle => "highlight-toggle",
                HighlightControlAction::Previous => "highlight-previous",
                HighlightControlAction::Next => "highlight-next",
                HighlightControlAction::All => "highlight-all",
            }
            .into()
        }),
        CanonicalControlIntent::SpeedGroup { group, control } => pressed(input).then(|| {
            format!("speed-group-{}-{control:?}", group.to_ascii_lowercase()).to_ascii_lowercase()
        }),
        CanonicalControlIntent::DeskCommand { command } => {
            pressed(input).then(|| format!("desk-{command:?}").to_ascii_lowercase())
        }
        CanonicalControlIntent::Navigation { .. }
        | CanonicalControlIntent::Encoder { .. }
        | CanonicalControlIntent::SecondaryEncoder { .. } => None,
        CanonicalControlIntent::FadeTime { .. } | CanonicalControlIntent::CancelKey { .. } => {
            return None;
        }
        CanonicalControlIntent::PlaybackCurrent { .. }
        | CanonicalControlIntent::PlaybackExplicit { .. }
        | CanonicalControlIntent::GrandMaster
        | CanonicalControlIntent::Blackout => return None,
    };
    let (control, value) = match intent {
        CanonicalControlIntent::Navigation { action }
            if pressed(input) && action_value(*action).is_some() =>
        {
            (Some("nav".into()), action_value(*action).map(str::to_owned))
        }
        CanonicalControlIntent::SecondaryEncoder { index } => {
            let ControlInput::Relative { delta, .. } = input else {
                return None;
            };
            (
                Some(format!("encode/{index}")),
                Some(if *delta > 0 { "right" } else { "left" }.into()),
            )
        }
        CanonicalControlIntent::Encoder { index } => {
            let value = match input {
                ControlInput::Button { pressed: true, .. } => Some("press"),
                ControlInput::Button { pressed: false, .. } => None,
                ControlInput::Relative { delta, .. } if *delta > 0 => Some("up"),
                ControlInput::Relative { delta, .. } if *delta < 0 => Some("down"),
                _ => None,
            }?;
            (Some(format!("encode/{index}")), Some(value.into()))
        }
        _ => (None, None),
    };
    (action.is_some() || control.is_some()).then_some(DeskActionProjection {
        action,
        control,
        value,
    })
}

fn pressed(input: &ControlInput) -> bool {
    matches!(input, ControlInput::Button { pressed: true, .. })
}

fn project(snapshot: &light_extensions_host::ExtensionManagerSnapshot) -> ExtensionRuntimeSnapshot {
    ExtensionRuntimeSnapshot {
        extensions_directory: snapshot.extensions_directory.display().to_string(),
        configuration_path: snapshot.configuration_path.display().to_string(),
        configuration_diagnostic: snapshot.configuration_diagnostic.clone(),
        packages: snapshot
            .packages
            .iter()
            .map(|package| ExtensionPackageSnapshot {
                id: package
                    .manifest
                    .as_ref()
                    .map(|manifest| manifest.id.clone()),
                name: package
                    .manifest
                    .as_ref()
                    .map(|manifest| manifest.name.clone()),
                version: package
                    .manifest
                    .as_ref()
                    .map(|manifest| manifest.version.clone()),
                directory: package.directory.display().to_string(),
                package_digest: package.package_digest.clone(),
                readiness: format!("{:?}", package.readiness).to_ascii_lowercase(),
                locally_approved_unsigned: package.locally_approved_unsigned,
                diagnostics: package
                    .diagnostics
                    .iter()
                    .map(|diagnostic| ExtensionDiagnostic {
                        code: format!("{:?}", diagnostic.code).to_ascii_lowercase(),
                        detail: diagnostic.detail.clone(),
                    })
                    .collect(),
            })
            .collect(),
        instances: snapshot
            .instances
            .iter()
            .map(|instance| {
                let health = instance.health.clone();
                ExtensionInstanceSnapshot {
                    id: instance.instance_id.clone(),
                    extension_id: instance.extension_id.clone(),
                    package_digest: instance.package_digest.clone(),
                    executable: instance.executable.display().to_string(),
                    capabilities: instance
                        .capabilities
                        .iter()
                        .map(|capability| match capability {
                            light_extensions_contract::ExtensionCapability::ControlSurface => {
                                "control_surface"
                            }
                            light_extensions_contract::ExtensionCapability::TelemetrySource => {
                                "telemetry_source"
                            }
                            light_extensions_contract::ExtensionCapability::TimecodeSource => {
                                "timecode_source"
                            }
                        })
                        .map(str::to_owned)
                        .collect(),
                    state: health.as_ref().map_or_else(
                        || "starting".into(),
                        |health| format!("{:?}", health.state).to_ascii_lowercase(),
                    ),
                    last_error: health.as_ref().and_then(|health| health.last_error.clone()),
                    launches: health.as_ref().map_or(0, |health| health.launches),
                    crashes: health.as_ref().map_or(0, |health| health.crashes),
                    protocol_errors: health.as_ref().map_or(0, |health| health.protocol_errors),
                    inbound_drops: health.as_ref().map_or(0, |health| health.inbound_drops),
                    outbound_drops: health.as_ref().map_or(0, |health| health.outbound_drops),
                }
            })
            .collect(),
        instance_diagnostics: snapshot
            .instance_diagnostics
            .iter()
            .map(|diagnostic| ExtensionInstanceDiagnosticSnapshot {
                instance_id: diagnostic.instance_id.clone(),
                code: format!("{:?}", diagnostic.code).to_ascii_lowercase(),
                detail: diagnostic.detail.clone(),
            })
            .collect(),
    }
}
