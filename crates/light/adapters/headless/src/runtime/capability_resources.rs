//! Capability-owned runtime resources.
//!
//! Runtime state is grouped by capability so the Axum composition root owns narrow resources
//! instead of a mutable state bag.

use super::attribute_configuration::{
    AttributeConfigurationReplayCache, InstalledAttributeConfiguration, ReplayKey,
};
use super::*;

#[cfg(test)]
type InstallationDeskStore = DeskStore;

/// Durable output-loop state behind a capability boundary.
///
/// The scheduler owns timing, not SQLite. Keeping the store here prevents the output loop from
/// becoming a second installation-persistence owner while still allowing automatic transitions
/// to checkpoint before the next process start.
#[derive(Clone)]
pub(in crate::runtime) struct OutputPersistenceResource {
    desk: Arc<Mutex<DeskStore>>,
}

impl OutputPersistenceResource {
    pub(in crate::runtime) fn open(data_dir: &std::path::Path) -> anyhow::Result<Self> {
        Ok(Self {
            desk: Arc::new(Mutex::new(DeskStore::open(data_dir.join("desk.sqlite"))?)),
        })
    }

    pub(in crate::runtime) fn setting(
        &self,
        key: &str,
    ) -> Result<Option<String>, light_show::StoreError> {
        self.desk.lock().setting(key)
    }

    pub(in crate::runtime) fn checkpoint_active_playbacks(
        &self,
        show_id: light_core::ShowId,
        serialized: &str,
    ) -> Result<(), light_show::StoreError> {
        self.desk
            .lock()
            .set_setting(&active_playbacks_setting(show_id), serialized)
    }
}

#[derive(Clone)]
pub(in crate::runtime) struct InstallationResource {
    // Shared by every surface. Only the boolean belongs on the input path.
    desk_locked: Arc<Mutex<Option<(bool, uuid::Uuid)>>>,
    desk: Arc<Mutex<DeskStore>>,
    #[cfg(not(test))]
    session_persistence: Arc<SessionPersistenceQueue>,
    fixture_library: Arc<Mutex<light_fixture::FixtureLibrary>>,
    data_dir: PathBuf,
    configuration: Arc<RwLock<DeskConfiguration>>,
    desk_token: Option<Arc<str>>,
}

#[cfg(not(test))]
struct SessionPersistenceQueue {
    sender: Mutex<Option<std::sync::mpsc::Sender<DeferredProgrammerPersistence>>>,
    worker: Mutex<Option<std::thread::JoinHandle<()>>>,
}

pub(in crate::runtime) struct DeferredProgrammerPersistence {
    pub(in crate::runtime) id: SessionId,
    pub(in crate::runtime) token: String,
    pub(in crate::runtime) programmer: light_programmer::ProgrammerState,
    pub(in crate::runtime) connected: bool,
    pub(in crate::runtime) updated_at: String,
}

#[cfg(not(test))]
impl SessionPersistenceQueue {
    fn new(desk: Arc<Mutex<DeskStore>>) -> Self {
        let (sender, receiver) = std::sync::mpsc::channel::<DeferredProgrammerPersistence>();
        let worker = std::thread::Builder::new()
            .name("light-programmer-persistence".into())
            .spawn(move || {
                while let Ok(first) = receiver.recv() {
                    let mut pending = HashMap::from([(first.id, first)]);
                    // Programmer actions can arrive at encoder/key-repeat cadence. Wait for one
                    // short quiet window and retain only the newest state per session so JSON
                    // serialization never competes with the acknowledgement or first output tick.
                    loop {
                        match receiver.recv_timeout(std::time::Duration::from_secs(1)) {
                            Ok(next) => {
                                pending.insert(next.id, next);
                            }
                            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
                            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                        }
                    }
                    for session in pending.into_values() {
                        let programmer_json = match serde_json::to_string(&session.programmer) {
                            Ok(programmer_json) => programmer_json,
                            Err(error) => {
                                tracing::error!(
                                    session_id = ?session.id,
                                    %error,
                                    "deferred Programmer serialization failed"
                                );
                                continue;
                            }
                        };
                        let persisted = PersistedSession {
                            id: session.id,
                            token: session.token,
                            programmer_json,
                            connected: session.connected,
                            updated_at: session.updated_at,
                        };
                        if let Err(error) = desk.lock().save_session(&persisted) {
                            tracing::error!(
                                session_id = ?session.id,
                                %error,
                                "deferred Programmer persistence failed"
                            );
                        }
                    }
                }
            })
            .expect("Programmer persistence worker must start");
        Self {
            sender: Mutex::new(Some(sender)),
            worker: Mutex::new(Some(worker)),
        }
    }

    fn schedule(&self, session: DeferredProgrammerPersistence) -> Result<(), String> {
        self.sender
            .lock()
            .as_ref()
            .ok_or_else(|| "Programmer persistence worker is unavailable".to_owned())?
            .send(session)
            .map_err(|_| "Programmer persistence worker is unavailable".to_owned())
    }
}

#[cfg(not(test))]
impl Drop for SessionPersistenceQueue {
    fn drop(&mut self) {
        // Disconnect first so recv_timeout wakes immediately, persists the newest queued state,
        // and lets graceful desk shutdown wait for the durable write instead of losing the last
        // second of Programmer interaction.
        self.sender.get_mut().take();
        if let Some(worker) = self.worker.get_mut().take() {
            let _ = worker.join();
        }
    }
}

impl InstallationResource {
    pub(in crate::runtime) fn open_fixture_library_for_startup(
        data_dir: &std::path::Path,
        fixture_package_dir: Option<&std::path::Path>,
    ) -> Result<light_fixture::FixtureLibrary, light_fixture::FixtureError> {
        tracing::info!(path=%data_dir.join("fixtures.sqlite").display(), "opening fixture library");
        let library = light_fixture::FixtureLibrary::open(data_dir.join("fixtures.sqlite"))?;
        if let Some(path) = fixture_package_dir {
            let report = library.load_fixture_package_directory(path)?;
            tracing::info!(
                path = %path.display(),
                installed = report.installed,
                updated = report.updated,
                unchanged = report.unchanged,
                preserved_operator_revisions = report.preserved_operator_revisions,
                "loaded transferable fixture packages"
            );
        }
        for warning in library.migration_warnings()? {
            tracing::warn!(%warning, "fixture library migration requires operator attention");
        }
        tracing::info!("fixture library ready");
        Ok(library)
    }

    pub(in crate::runtime) fn new(
        desk: DeskStore,
        fixture_library: light_fixture::FixtureLibrary,
        data_dir: PathBuf,
        configuration: DeskConfiguration,
        desk_token: Option<Arc<str>>,
    ) -> Self {
        let desk = Arc::new(Mutex::new(desk));
        Self {
            #[cfg(not(test))]
            session_persistence: Arc::new(SessionPersistenceQueue::new(Arc::clone(&desk))),
            desk,
            desk_locked: Arc::default(),
            fixture_library: Arc::new(Mutex::new(fixture_library)),
            data_dir,
            configuration: Arc::new(RwLock::new(configuration)),
            desk_token,
        }
    }

    #[cfg(test)]
    pub(in crate::runtime) fn open_test_installation(data_dir: PathBuf) -> anyhow::Result<Self> {
        let desk = DeskStore::open(data_dir.join("desk.sqlite"))?;
        let fixture_library =
            light_fixture::FixtureLibrary::open(data_dir.join("fixtures.sqlite"))?;
        Ok(Self::new(
            desk,
            fixture_library,
            data_dir,
            DeskConfiguration::default(),
            None,
        ))
    }
}

#[derive(Clone)]
pub(in crate::runtime) struct ProgrammingResource {
    // Belongs to a single dispatch clone, never to the shared desk session.
    direct_input: bool,
    programmers: ProgrammerRegistry,
    service: ProgrammingService,
    command_history: Arc<Mutex<HashMap<Uuid, VecDeque<CommandHistoryEntry>>>>,
    /// TL-548 C4: the desk's Pending (Preload) episode executor. Inert unless gated on.
    pending_episodes: output_scheduler::PendingEpisodeResource,
}

#[derive(Clone)]
pub(in crate::runtime) struct AttributeConfigurationResource {
    installed: Arc<RwLock<InstalledAttributeConfiguration>>,
    replay: Arc<tokio::sync::Mutex<AttributeConfigurationReplayCache>>,
}

impl AttributeConfigurationResource {
    pub(in crate::runtime) fn new(installed: InstalledAttributeConfiguration) -> Self {
        Self {
            installed: Arc::new(RwLock::new(installed)),
            replay: Arc::default(),
        }
    }

    pub(super) fn snapshot(&self) -> InstalledAttributeConfiguration {
        self.installed.read().clone()
    }

    pub(super) fn install_entry(&self, entry: Option<&ShowEntry>) {
        *self.installed.write() = InstalledAttributeConfiguration::for_entry(entry);
    }

    pub(super) fn install_document(&self, document: &light_show::PortableShowDocument) {
        *self.installed.write() = InstalledAttributeConfiguration::for_document(document);
    }

    /// Memory-only installation of a configuration already derived from the compiled document.
    #[cfg_attr(not(test), allow(dead_code))] // Called by TL-584's owned activation workflow.
    pub(super) fn install_prepared(&self, installed: InstalledAttributeConfiguration) {
        *self.installed.write() = installed;
    }

    /// The active show's colour programming model, which the engine must follow.
    pub(super) fn color_model(&self) -> light_core::ColorProgrammingModel {
        self.installed.read().configuration.color_model
    }

    #[cfg(test)]
    pub(super) fn replace_installed(&self, installed: InstalledAttributeConfiguration) {
        *self.installed.write() = installed;
    }

    pub(super) fn activation_links(
        &self,
    ) -> HashMap<light_core::AttributeKey, Vec<light_core::AttributeKey>> {
        self.installed.read().configuration.activation_links()
    }

    pub(super) async fn replay(
        &self,
        key: &ReplayKey,
        request: &light_wire::v2::attribute_configuration::AttributeConfigurationUpdateRequest,
    ) -> Result<
        Option<light_wire::v2::attribute_configuration::AttributeConfigurationUpdateOutcome>,
        ApiError,
    > {
        self.replay.lock().await.get(key, request)
    }

    pub(super) async fn remember(
        &self,
        key: ReplayKey,
        request: light_wire::v2::attribute_configuration::AttributeConfigurationUpdateRequest,
        outcome: light_wire::v2::attribute_configuration::AttributeConfigurationUpdateOutcome,
    ) {
        self.replay.lock().await.insert(key, request, outcome);
    }
}

impl ProgrammingResource {
    pub(in crate::runtime) fn use_direct_input(&mut self) {
        self.direct_input = true;
    }

    pub(in crate::runtime) fn direct_input(&self) -> bool {
        self.direct_input
    }

    pub(in crate::runtime) fn new(
        programmers: ProgrammerRegistry,
        service: ProgrammingService,
    ) -> Self {
        Self {
            programmers,
            service,
            direct_input: false,
            command_history: Arc::default(),
            pending_episodes: Default::default(),
        }
    }

    pub(in crate::runtime) fn programmers(&self) -> ProgrammerRegistry {
        self.programmers.clone()
    }

    pub(in crate::runtime) fn pending_episodes(&self) -> &output_scheduler::PendingEpisodeResource {
        &self.pending_episodes
    }
}

#[derive(Clone)]
pub(in crate::runtime) struct HighlightResource {
    registry: Arc<HighlightRegistry>,
    service: light_application::HighlightService,
    patch_preview: Arc<Mutex<HashMap<SessionId, HashSet<light_core::FixtureId>>>>,
}

impl HighlightResource {
    pub(in crate::runtime) fn new(registry: Arc<HighlightRegistry>) -> Self {
        Self {
            service: light_application::HighlightService::new(Arc::clone(&registry)),
            registry,
            patch_preview: Arc::default(),
        }
    }

    /// Creates isolated Highlight ownership for a detached Programmer transaction.
    /// Raw registry construction stays inside the capability resource boundary.
    pub(in crate::runtime) fn detached_registry() -> Arc<HighlightRegistry> {
        Arc::new(HighlightRegistry::default())
    }
}

/// Owns a dedicated runtime worker thread. Keeping the join handle in the capability resource
/// boundary makes the thread's shutdown an explicit part of its owner's lifecycle: the owner
/// signals the worker to stop, then joins it (dropping joins as well).
pub(in crate::runtime) struct OwnedWorkerThread {
    worker: Option<std::thread::JoinHandle<()>>,
}

impl OwnedWorkerThread {
    pub(in crate::runtime) fn spawn(
        name: &str,
        run: impl FnOnce() + Send + 'static,
    ) -> std::io::Result<Self> {
        let worker = std::thread::Builder::new().name(name.into()).spawn(run)?;
        Ok(Self {
            worker: Some(worker),
        })
    }

    /// Waits for the worker to return. Call after signalling it to stop; idempotent.
    pub(in crate::runtime) fn join(&mut self) {
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for OwnedWorkerThread {
    fn drop(&mut self) {
        self.join();
    }
}

/// Owns the native Timecode audio worker lifecycle and its request channel.
///
/// The CPAL stream must remain on its creating thread on CoreAudio. Keeping the join handle in a
/// capability resource makes shutdown an explicit part of server-owned audio rather than adapter
/// task ownership.
#[cfg(feature = "native-audio-output")]
pub(in crate::runtime) struct TimecodeAudioWorkerResource {
    sender: std::sync::mpsc::Sender<TimecodeAudioWorkerRequest>,
    worker: Mutex<Option<std::thread::JoinHandle<()>>>,
}

#[cfg(feature = "native-audio-output")]
pub(in crate::runtime) struct TimecodeAudioWorkerRequest {
    pub(in crate::runtime) command: super::timecode_audio_output::NativeCommand,
    pub(in crate::runtime) reply: std::sync::mpsc::Sender<Result<(), String>>,
}

#[cfg(feature = "native-audio-output")]
impl TimecodeAudioWorkerResource {
    pub(in crate::runtime) fn new(
        sender: std::sync::mpsc::Sender<TimecodeAudioWorkerRequest>,
        worker: std::thread::JoinHandle<()>,
    ) -> Self {
        Self {
            sender,
            worker: Mutex::new(Some(worker)),
        }
    }

    pub(in crate::runtime) fn request(
        &self,
        command: super::timecode_audio_output::NativeCommand,
    ) -> Result<(), String> {
        let (reply, response) = std::sync::mpsc::channel();
        self.sender
            .send(TimecodeAudioWorkerRequest { command, reply })
            .map_err(|_| "Timecode audio output worker is unavailable".to_owned())?;
        response.recv().map_err(|_| {
            "Timecode audio output worker stopped before applying a command".to_owned()
        })?
    }
}

#[cfg(feature = "native-audio-output")]
impl Drop for TimecodeAudioWorkerResource {
    fn drop(&mut self) {
        let (reply, _response) = std::sync::mpsc::channel();
        let _ = self.sender.send(TimecodeAudioWorkerRequest {
            command: super::timecode_audio_output::NativeCommand::Shutdown,
            reply,
        });
        if let Some(worker) = self.worker.get_mut().take() {
            let _ = worker.join();
        }
    }
}

/// What every refused show-content write answers in show recovery (409).
pub(in crate::runtime) const SHOW_RECOVERY_WRITE_REFUSED: &str =
    "The active show could not be loaded; load the built-in default or a new empty show first";

#[derive(Clone)]
pub(in crate::runtime) struct ActiveShowResource {
    activation: ActiveShowCoordinator,
    show_change: Arc<tokio::sync::Mutex<()>>,
    active: Arc<RwLock<Option<ShowEntry>>>,
    document: Arc<Mutex<Option<light_show::PortableShowDocument>>>,
    backup_checkpoint: Arc<Mutex<Option<(light_core::ShowId, u64)>>>,
    /// The last show revision announced on the sync feed, so a commit can tell when the show
    /// moved without an announcement and publish a gap first.
    sync_watermark: Arc<Mutex<Option<(light_core::ShowId, u64)>>>,
    error: Arc<RwLock<Option<String>>>,
    service: ActiveShowService,
    patch: ShowPatchService,
    selective_import: SelectiveShowImportService,
    mvr_imports: Arc<Mutex<HashMap<Uuid, StagedMvrImport>>>,
    /// TL-560: the programming contract at which the legacy-programming show gate is engaged
    /// (0 = dormant). Only the real startup path (`build_app_state`) sets it, to the contract the
    /// runtime started with; synthetic test states keep it dormant.
    legacy_programming_gate: Arc<std::sync::atomic::AtomicU16>,
    #[cfg(test)]
    patch_profile_resolution: Arc<PatchProfileResolutionPause>,
    #[cfg(test)]
    http_lifecycle: Arc<ActiveShowLifecyclePause>,
    #[cfg(test)]
    preload_store_release_lifecycle: Arc<ActiveShowLifecyclePause>,
    #[cfg(test)]
    patch_lifecycle: Arc<ActiveShowLifecyclePause>,
    #[cfg(test)]
    activation_before_admission: Arc<ActiveShowLifecyclePause>,
    #[cfg(test)]
    activation_before_commit: Arc<ActiveShowLifecyclePause>,
    #[cfg(test)]
    activation_after_admission: Arc<ActiveShowLifecyclePause>,
    #[cfg(test)]
    activation_completed: Arc<ActiveShowLifecyclePause>,
}

impl ActiveShowResource {
    /// TL-560: engages the show-activation legacy-programming gate at `contract` (≥ 1 engages).
    pub(in crate::runtime) fn engage_legacy_programming_gate(&self, contract: u16) {
        self.legacy_programming_gate
            .store(contract, std::sync::atomic::Ordering::Release);
    }

    /// The contract the activation gate validates against; 0 means dormant.
    pub(in crate::runtime) fn legacy_programming_gate(&self) -> u16 {
        self.legacy_programming_gate
            .load(std::sync::atomic::Ordering::Acquire)
    }

    pub(in crate::runtime) fn new(
        activation: ActiveShowCoordinator,
        active: Arc<RwLock<Option<ShowEntry>>>,
        error: Option<String>,
        service: ActiveShowService,
        patch: ShowPatchService,
        selective_import: SelectiveShowImportService,
    ) -> Self {
        Self {
            activation,
            show_change: Arc::default(),
            active,
            document: Arc::default(),
            backup_checkpoint: Arc::default(),
            sync_watermark: Arc::default(),
            error: Arc::new(RwLock::new(error)),
            service,
            patch,
            selective_import,
            mvr_imports: Arc::default(),
            legacy_programming_gate: Arc::default(),
            #[cfg(test)]
            patch_profile_resolution: Arc::default(),
            #[cfg(test)]
            http_lifecycle: Arc::default(),
            #[cfg(test)]
            preload_store_release_lifecycle: Arc::default(),
            #[cfg(test)]
            patch_lifecycle: Arc::default(),
            #[cfg(test)]
            activation_before_admission: Arc::default(),
            #[cfg(test)]
            activation_before_commit: Arc::default(),
            #[cfg(test)]
            activation_after_admission: Arc::default(),
            #[cfg(test)]
            activation_completed: Arc::default(),
        }
    }
}

#[derive(Clone)]
pub(in crate::runtime) struct EventResource {
    application: EventBus,
    audit: Arc<Mutex<VecDeque<Event>>>,
    revision: Arc<AtomicU64>,
}

impl EventResource {
    const AUDIT_CAPACITY: usize = 2_048;

    pub(in crate::runtime) fn new(application: EventBus) -> Self {
        Self {
            application,
            audit: Arc::new(Mutex::new(VecDeque::with_capacity(Self::AUDIT_CAPACITY))),
            revision: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Whether a live subscription opted into `topic`; opt-in families publish only then.
    pub(in crate::runtime) fn has_subscriber_for(
        &self,
        topic: light_application::EventTopic,
    ) -> bool {
        self.application.has_subscriber_for(topic)
    }
}

#[derive(Clone)]
pub(in crate::runtime) struct ReplayResource {
    fixture_defaults: Arc<Mutex<show_object_intents_v2::fixture_defaults::Captures>>,
    show_library_action: Arc<tokio::sync::Mutex<()>>,
    show_library: Arc<tokio::sync::Mutex<show_library_v2::ShowLibraryReplayCache>>,
    fixture_library: Arc<tokio::sync::Mutex<fixture_api_replay::FixtureLibraryReplayCache>>,
    show_object: Arc<tokio::sync::Mutex<show_objects_v2::ShowObjectReplayCache>>,
    show_object_intent:
        Arc<tokio::sync::Mutex<show_object_intents_v2::ShowObjectIntentReplayCache>>,
    schedules: Arc<tokio::sync::Mutex<schedules_v2::ScheduleReplayCache>>,
    preset_generation: Arc<tokio::sync::Mutex<live_action_http::PresetGenerationReplayCache>>,
    playback_surfaces: Arc<Mutex<playback_surfaces_http::SurfaceReplayCache>>,
    screen_configuration:
        Arc<tokio::sync::Mutex<screen_configuration_v2::ScreenConfigurationReplayCache>>,
    control_desk_configuration:
        Arc<tokio::sync::Mutex<control_desk_configuration_v2::ControlDeskConfigurationReplayCache>>,
    desk_management: Arc<tokio::sync::Mutex<desk_management_v2::DeskManagementReplayCache>>,
    cue_thumbnails: Arc<Mutex<cue_thumbnails_http::CueThumbnailReplayCache>>,
    psn: Arc<Mutex<psn_http::PsnReplayCache>>,
    stage_layout: Arc<Mutex<stage_layout_http::StageLayoutReplayCache>>,
    playback_preload: Arc<Mutex<playback_preload_http::PreloadReplayCache>>,
    playback_solo: Arc<Mutex<playback_solo_http::PlaybackSoloReplayCache>>,
    visualizer_view: Arc<Mutex<visualizer_view_http::VisualizerViewReplayCache>>,
    change_lead: Arc<Mutex<change_lead_http::ChangeLeadReplayCache>>,
}

impl Default for ReplayResource {
    fn default() -> Self {
        Self {
            fixture_defaults: Arc::default(),
            show_library_action: Arc::default(),
            show_library: Arc::default(),
            fixture_library: Arc::default(),
            show_object: Arc::default(),
            show_object_intent: Arc::default(),
            schedules: Arc::default(),
            preset_generation: Arc::default(),
            playback_surfaces: Arc::default(),
            screen_configuration: Arc::default(),
            control_desk_configuration: Arc::default(),
            desk_management: Arc::default(),
            cue_thumbnails: Arc::default(),
            psn: Arc::default(),
            stage_layout: Arc::default(),
            playback_solo: Arc::default(),
            playback_preload: Arc::default(),
            visualizer_view: Arc::default(),
            change_lead: Arc::default(),
        }
    }
}

impl ReplayResource {
    pub(in crate::runtime) fn capture_fixture_defaults(
        &self,
        capture: show_object_intents_v2::fixture_defaults::Capture,
    ) -> Uuid {
        self.fixture_defaults.lock().insert(capture)
    }
    pub(in crate::runtime) fn fixture_defaults_capture(
        &self,
        id: Uuid,
    ) -> Option<show_object_intents_v2::fixture_defaults::Capture> {
        self.fixture_defaults.lock().get(id)
    }
    pub(in crate::runtime) fn playback_preload_update(
        &self,
        key: (Uuid, String),
        request: (
            Uuid,
            light_wire::v2::playback::PlaybackPreloadScopeUpdateRequest,
        ),
        apply: impl FnOnce() -> Result<
            light_wire::v2::playback::PlaybackPreloadScopeUpdateOutcome,
            ApiError,
        >,
    ) -> Result<light_wire::v2::playback::PlaybackPreloadScopeUpdateOutcome, ApiError> {
        let mut replay = self.playback_preload.lock();
        if let Some(outcome) = replay.get(&key, &request)? {
            return Ok(outcome);
        }
        let outcome = apply()?;
        replay.insert(key, request, outcome.clone());
        Ok(outcome)
    }

    pub(in crate::runtime) fn playback_surfaces_update(
        &self,
        key: (Uuid, String),
        request: (
            String,
            light_wire::v2::playback_surfaces::PlaybackSurfacesUpdateRequest,
        ),
        apply: impl FnOnce() -> Result<
            light_wire::v2::playback_surfaces::PlaybackSurfacesSnapshot,
            ApiError,
        >,
    ) -> Result<light_wire::v2::playback_surfaces::PlaybackSurfacesSnapshot, ApiError> {
        self.playback_surfaces.lock().apply(key, request, apply)
    }

    /// TL-659: a resend of a change lead time update answers with the first outcome; anything
    /// else runs `apply` once, under the replay window, and remembers what it returned.
    pub(in crate::runtime) fn change_lead_update(
        &self,
        key: change_lead_http::ReplayKey,
        request: light_wire::v2::runtime::RuntimeChangeLeadTimeUpdateRequest,
        apply: impl FnOnce() -> light_wire::v2::runtime::RuntimeChangeLeadTimeUpdateOutcome,
    ) -> Result<light_wire::v2::runtime::RuntimeChangeLeadTimeUpdateOutcome, ApiError> {
        let mut replay = self.change_lead.lock();
        if let Some(outcome) = replay.get(&key, &request)? {
            return Ok(outcome);
        }
        let outcome = apply();
        replay.insert(key, request, outcome.clone());
        Ok(outcome)
    }
}

mod active_show;
mod desk_keys;
mod events;
mod installation;
pub(super) use desk_keys::*;
mod integrations;
mod lifecycle;
mod media_replay;
pub(in crate::runtime) mod output;
mod playback_highlight;
mod programming;
mod session;

pub(super) use active_show::*;
pub(super) use integrations::*;
pub(super) use lifecycle::*;
pub(super) use media_replay::*;
pub(super) use output::*;
pub(super) use playback_highlight::*;
pub(super) use session::*;

#[cfg(test)]
mod tests;
