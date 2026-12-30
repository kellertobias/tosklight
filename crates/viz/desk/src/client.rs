//! Authenticated scene client for the desk-compatible API. Show reads remain read-only; only a
//! planning source accepts renderer-local settings written by its connected Visualizer.

use crate::wire::{
    ObjectCollection, PatchSnapshot, Readiness, SessionResponse, VisualizerViewSnapshot,
};
use std::time::Duration;
use viz_scene::ProviderError;

pub struct DeskClient {
    http: reqwest::Client,
    base: String,
    token: Option<String>,
    session_id: Option<uuid::Uuid>,
}

pub(crate) enum OutputReply<T> {
    Picture(T, Option<u64>),
    Unchanged(u64),
}

impl DeskClient {
    pub fn new(host: &str, port: u16) -> Result<Self, ProviderError> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|error| ProviderError::new("http client", error.to_string(), false))?;
        Ok(Self {
            http,
            base: format!("http://{host}:{port}"),
            token: None,
            session_id: None,
        })
    }

    pub fn endpoint(&self) -> &str {
        &self.base
    }

    pub fn token(&self) -> Option<&str> {
        self.token.as_deref()
    }

    pub async fn readiness(&self) -> Result<Readiness, ProviderError> {
        self.get_json("/api/v2/readiness", "readiness").await
    }

    /// Open the read-only visualizer session.
    ///
    /// Servers that predate the role fall back to a normal session; the renderer still never
    /// issues a mutating request, but it says so in diagnostics.
    pub async fn open_session(&mut self) -> Result<bool, ProviderError> {
        let response = self
            .http
            .post(format!("{}/api/v2/sessions", self.base))
            .json(&serde_json::json!({"role": "visualizer"}))
            .send()
            .await
            .map_err(|error| ProviderError::new("authentication", error.to_string(), true))?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(ProviderError::new(
                "authentication",
                format!("{status}: {body}"),
                status.is_server_error(),
            ));
        }
        let session: SessionResponse = response
            .json()
            .await
            .map_err(|error| ProviderError::new("authentication", error.to_string(), false))?;
        let read_only = session.role.as_deref() == Some("visualizer");
        self.token = Some(session.token);
        self.session_id = Some(session.session_id);
        Ok(read_only)
    }

    pub async fn close_session(&mut self) {
        let (Some(token), Some(id)) = (self.token.clone(), self.session_id) else {
            return;
        };
        let _ = self
            .http
            .delete(format!("{}/api/v2/sessions/{id}", self.base))
            .bearer_auth(token)
            .send()
            .await;
        self.token = None;
        self.session_id = None;
    }

    pub async fn patch(&self) -> Result<PatchSnapshot, ProviderError> {
        self.get_json("/api/v2/patch", "patch snapshot").await
    }

    /// What the desk is telling its renderers to look at.
    ///
    /// A desk that predates the view answers 404, which is not a failure: the renderer keeps the
    /// view the operator selected, exactly as it did before there was anything to follow.
    pub async fn visualizer_views(&self) -> Option<VisualizerViewSnapshot> {
        self.get_json::<VisualizerViewSnapshot>("/api/v2/visualizer-views", "visualizer view")
            .await
            .ok()
    }

    /// The preview values a planning window is driving, if this source has any.
    ///
    /// A lighting desk answers 404 and that is the correct answer, not a failure: the two-plane
    /// rule says a desk's live values arrive as real Art-Net or sACN. So this is `None` for a desk
    /// and the renderer simply never has a preview plane to merge.
    pub async fn preview_values(&self) -> Option<crate::wire::PreviewSnapshot> {
        self.get_json::<crate::wire::PreviewSnapshot>("/api/v2/preview-values", "preview values")
            .await
            .ok()
    }

    /// Identity-based editor/CAD selection, served only by a planning source.
    pub async fn selection(&self) -> Option<crate::wire::SelectionSnapshot> {
        self.get_json::<crate::wire::SelectionSnapshot>("/api/v2/selection", "selection")
            .await
            .ok()
    }

    pub async fn renderer_settings(&self) -> Option<viz_scene::RendererSettingsUpdate> {
        self.get_json::<viz_scene::RendererSettingsUpdate>(
            "/api/v2/renderer-settings",
            "renderer settings",
        )
        .await
        .ok()
    }

    pub async fn update_renderer_settings(
        &self,
        intent: &viz_scene::RendererSettingsIntent,
    ) -> Result<viz_scene::RendererSettingsUpdate, ProviderError> {
        let mut request = self
            .http
            .post(format!("{}/api/v2/renderer-settings/update", self.base))
            .json(intent);
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }
        let response = request
            .send()
            .await
            .map_err(|error| ProviderError::new("renderer settings", error.to_string(), true))?;
        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(ProviderError::new(
                "renderer settings",
                format!("{status}: {body}"),
                status.is_server_error() || status.as_u16() == 409,
            ));
        }
        response
            .json()
            .await
            .map_err(|error| ProviderError::new("renderer settings", error.to_string(), false))
    }

    /// The desk's own live output universes.
    ///
    /// For a renderer drawing the desk's Stage inside the desk's own window. It is the same
    /// numbers the desk is sending, read from the desk rather than heard from the network, because
    /// there may be no network: a desk with no output routes still has a Stage to draw.
    /// Only a renderer following Preload needs its additional native/compatibility lane.
    pub(crate) async fn output_after(
        &self,
        include_preload: bool,
        after: Option<u64>,
    ) -> Option<OutputReply<crate::wire::OutputDmxSnapshot>> {
        let path = match (include_preload, after) {
            (true, _) => "/api/v2/output/dmx?include_preload=true".to_owned(),
            (false, Some(sequence)) => format!("/api/v2/output/dmx?after_sequence={sequence}"),
            _ => "/api/v2/output/dmx".to_owned(),
        };
        let response = self
            .get_response(&path, "desk output")
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        if response.status() == reqwest::StatusCode::NO_CONTENT && !include_preload {
            let sequence = response
                .headers()
                .get("x-tosk-live-sequence")?
                .to_str()
                .ok()?
                .parse()
                .ok()?;
            return (sequence >= after?).then_some(OutputReply::Unchanged(sequence));
        }
        let can_wait = !include_preload
            && response
                .headers()
                .get("x-tosk-live-wait")
                .is_some_and(|v| v == "1");
        let snapshot: crate::wire::OutputDmxSnapshot = response.json().await.ok()?;
        let cursor = snapshot
            .frame
            .as_ref()
            .filter(|_| can_wait)
            .map(|frame| frame.sequence);
        Some(OutputReply::Picture(snapshot, cursor))
    }

    /// The desk's preload, for a renderer drawing its Stage.
    pub async fn preload_projection(&self) -> Option<crate::wire::PreloadProjection> {
        self.get_json::<crate::wire::PreloadSnapshot>(
            "/api/v2/programmer/preload-values/snapshot",
            "preload values",
        )
        .await
        .ok()
        .map(|snapshot| snapshot.projection)
    }

    pub async fn stage_scene(
        &self,
    ) -> Result<Option<crate::provider::scene_read::SceneRead>, ProviderError> {
        self.read_json("/api/v2/stage-scene", "scene snapshot", true)
            .await
    }

    pub async fn objects(
        &self,
        kind: &str,
        optional: bool,
    ) -> Result<Option<ObjectCollection>, ProviderError> {
        self.read_json(&format!("/api/v2/objects/{kind}"), "show objects", optional)
            .await
    }

    async fn get_json<T: serde::de::DeserializeOwned>(
        &self,
        path: &str,
        boundary: &'static str,
    ) -> Result<T, ProviderError> {
        self.read_json(path, boundary, false)
            .await?
            .ok_or_else(|| ProviderError::new(boundary, "missing response", false))
    }

    async fn get_response(
        &self,
        path: &str,
        boundary: &'static str,
    ) -> Result<reqwest::Response, ProviderError> {
        let mut request = self.http.get(format!("{}{path}", self.base));
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }
        request
            .send()
            .await
            .map_err(|error| ProviderError::new(boundary, error.to_string(), true))
    }

    async fn read_json<T: serde::de::DeserializeOwned>(
        &self,
        path: &str,
        boundary: &'static str,
        optional: bool,
    ) -> Result<Option<T>, ProviderError> {
        let response = self.get_response(path, boundary).await?;
        let status = response.status();
        if optional && status == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(ProviderError::new(
                boundary,
                format!("{status}: {body}"),
                status.is_server_error() || status.as_u16() == 409,
            ));
        }
        response
            .json()
            .await
            .map(Some)
            .map_err(|error| ProviderError::new(boundary, error.to_string(), false))
    }
}
