use super::*;

#[derive(Clone)]
pub(in crate::runtime) struct IntegrationResource {
    matter_bridge: Arc<matter::MatterBridgeAdapter>,
    matter_transport: Option<Arc<matter::MatterTransport>>,
    osc_subscribers: Arc<Mutex<HashMap<String, OscSubscriber>>>,
    osc_cue_record_suppression: Arc<Mutex<osc_cue_record_suppression::OscCueRecordSuppression>>,
    osc_playback_holds: Arc<Mutex<osc_playback::holds::OscPlaybackHolds>>,
    osc_playback_epoch: Arc<std::sync::atomic::AtomicU64>,
    desk_keys: HeldDeskKeys,
    previous_programmer_fade: Arc<std::sync::atomic::AtomicU64>,
    osc_feedback: Option<Arc<std::net::UdpSocket>>,
    osc_feedback_pending: Arc<std::sync::atomic::AtomicBool>,
    #[cfg(test)]
    highlight_action_clock: Option<Arc<dyn Fn() -> Instant + Send + Sync>>,
    #[cfg(test)]
    osc_feedback_capture: Arc<Mutex<Vec<CapturedOscMessage>>>,
}

impl IntegrationResource {
    pub(in crate::runtime) fn desk_keys(&self) -> &HeldDeskKeys {
        &self.desk_keys
    }

    pub(in crate::runtime) fn highlight_action_now(&self) -> Instant {
        // Production remains the system monotonic clock. The controlled test clock is
        // installed on this resource before the AppState is cloned by any adapter.
        #[cfg(test)]
        if let Some(clock) = &self.highlight_action_clock {
            return clock();
        }
        Instant::now()
    }

    #[cfg(test)]
    pub(in crate::runtime) fn with_highlight_action_clock(
        mut self,
        clock: Arc<dyn Fn() -> Instant + Send + Sync>,
    ) -> Self {
        self.highlight_action_clock = Some(clock);
        self
    }

    pub(in crate::runtime) fn new(
        matter_bridge: Arc<matter::MatterBridgeAdapter>,
        matter_transport: Option<Arc<matter::MatterTransport>>,
        osc_feedback: Option<Arc<std::net::UdpSocket>>,
    ) -> Self {
        Self {
            matter_bridge,
            matter_transport,
            osc_subscribers: Arc::default(),
            osc_cue_record_suppression: Arc::default(),
            osc_playback_holds: Arc::default(),
            osc_playback_epoch: Arc::default(),
            desk_keys: HeldDeskKeys::default(),
            previous_programmer_fade: Arc::default(),
            osc_feedback,
            osc_feedback_pending: Arc::default(),
            #[cfg(test)]
            highlight_action_clock: None,
            #[cfg(test)]
            osc_feedback_capture: Arc::default(),
        }
    }

    pub(in crate::runtime) fn osc_playback_holds(&self) -> OscPlaybackHoldLease<'_> {
        let mut holds = self.osc_playback_holds.lock();
        holds.synchronize(self.osc_playback_epoch());
        OscPlaybackHoldLease { held: holds }
    }
    pub(in crate::runtime) fn osc_playback_epoch(&self) -> u64 {
        self.osc_playback_epoch.load(Ordering::Acquire)
    }
    /// Only accepted cold runtime replacement invalidates ingress receipts. Configuration edits
    /// preserve held controls; no receipt mutex is acquired inside the activation transaction.
    pub(in crate::runtime) fn replace_osc_playback_runtime(&self) {
        self.osc_playback_epoch.fetch_add(1, Ordering::AcqRel);
    }

    pub(in crate::runtime) fn matter_bridge(&self) -> &matter::MatterBridgeAdapter {
        &self.matter_bridge
    }

    pub(in crate::runtime) fn matter_transport(&self) -> Option<&matter::MatterTransport> {
        self.matter_transport.as_deref()
    }

    pub(in crate::runtime) fn osc_hardware_connected(&self) -> bool {
        !self.osc_subscribers.lock().is_empty()
    }

    pub(in crate::runtime) fn request_osc_feedback(&self) {
        self.osc_feedback_pending.store(true, Ordering::Release);
    }

    pub(in crate::runtime) fn take_osc_feedback_request(&self) -> bool {
        self.osc_feedback_pending.swap(false, Ordering::AcqRel)
    }

    pub(in crate::runtime) fn osc_subscriber(&self, client_id: &str) -> Option<OscSubscriber> {
        self.osc_subscribers.lock().get(client_id).cloned()
    }

    #[cfg(test)]
    pub(in crate::runtime) fn set_osc_last_seen(&self, client_id: &str, last_seen: Instant) {
        if let Some(subscriber) = self.osc_subscribers.lock().get_mut(client_id) {
            subscriber.last_seen = last_seen;
        }
    }

    pub(in crate::runtime) fn osc_control_source_for_source(
        &self,
        source: SocketAddr,
    ) -> Option<String> {
        self.osc_subscribers
            .lock()
            .iter()
            .find(|(_, subscriber)| subscriber.command_source == source)
            .map(|(client_id, _)| format!("hardware:{client_id}"))
    }

    pub(in crate::runtime) fn osc_subscriber_for_source(
        &self,
        source: SocketAddr,
    ) -> Option<OscSubscriber> {
        self.osc_subscribers
            .lock()
            .values()
            .find(|subscriber| subscriber.command_source == source)
            .cloned()
    }

    pub(in crate::runtime) fn accept_highlight_action(
        &self,
        source: SocketAddr,
        path: &str,
        action: HighlightAction,
        now: Instant,
    ) -> Option<SessionId> {
        let mut subscribers = self.osc_subscribers.lock();
        let subscriber = subscribers
            .values_mut()
            .find(|subscriber| subscriber.command_source == source && subscriber.path == path)?;
        if is_duplicate_osc_action(
            subscriber
                .last_highlight_action
                .as_ref()
                .map(|(previous, received_at)| (previous.as_str(), *received_at)),
            action,
            now,
        ) {
            return None;
        }
        subscriber.last_highlight_action = Some((action.osc_dedupe_key().to_owned(), now));
        Some(subscriber.session_id)
    }

    #[cfg(test)]
    pub(in crate::runtime) fn register_osc_subscriber(
        &self,
        client_id: String,
        subscriber: OscSubscriber,
    ) -> Option<OscSubscriber> {
        self.osc_subscribers.lock().insert(client_id, subscriber)
    }

    /// Renew a live control identity atomically without overwriting held gesture state.
    pub(in crate::runtime) fn renew_osc_subscriber(
        &self,
        client_id: &str,
        renewal: &OscSubscriber,
    ) -> bool {
        let mut subscribers = self.osc_subscribers.lock();
        let Some(current) = subscribers.get_mut(client_id) else {
            return false;
        };
        if current.command_source != renewal.command_source
            || !current.path.eq_ignore_ascii_case(&renewal.path)
            || current.session_id != renewal.session_id
            || current.capability != renewal.capability
            || current.last_seen.elapsed() >= Duration::from_secs(20)
        {
            return false;
        }
        current.target = renewal.target;
        current.last_seen = renewal.last_seen;
        true
    }

    /// A command socket has one control identity; retire collisions in the insertion lock.
    pub(in crate::runtime) fn replace_osc_subscription(
        &self,
        client_id: String,
        subscriber: OscSubscriber,
    ) -> Vec<(String, OscSubscriber)> {
        let mut subscribers = self.osc_subscribers.lock();
        let retired_ids = subscribers
            .iter()
            .filter(|(id, current)| {
                **id == client_id || current.command_source == subscriber.command_source
            })
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        let retired = retired_ids
            .into_iter()
            .filter_map(|id| subscribers.remove(&id).map(|old| (id, old)))
            .collect();
        subscribers.insert(client_id, subscriber);
        retired
    }

    pub(in crate::runtime) fn unregister_osc_subscriber(
        &self,
        client_id: &str,
    ) -> Option<OscSubscriber> {
        self.osc_subscribers.lock().remove(client_id)
    }

    pub(in crate::runtime) fn clear_osc_subscribers(&self) {
        self.osc_subscribers.lock().clear();
    }

    pub(in crate::runtime) fn has_osc_session(&self, session_id: SessionId) -> bool {
        self.osc_subscribers
            .lock()
            .values()
            .any(|subscriber| subscriber.session_id == session_id)
    }

    pub(in crate::runtime) fn osc_session_is_exclusive_to_client(
        &self,
        client_id: &str,
        session_id: SessionId,
    ) -> bool {
        self.osc_subscribers
            .lock()
            .iter()
            .all(|(id, subscriber)| id == client_id || subscriber.session_id != session_id)
    }

    pub(in crate::runtime) fn toggle_programmer_fade(&self, current: u64) -> u64 {
        use std::sync::atomic::Ordering;
        if current > 0 {
            self.previous_programmer_fade
                .store(current, Ordering::Relaxed);
            0
        } else {
            match self.previous_programmer_fade.load(Ordering::Relaxed) {
                0 => 3000,
                millis => millis,
            }
        }
    }

    pub(in crate::runtime) fn cancel_key_gestures(&self) {
        for target in self.osc_subscribers.lock().values_mut() {
            target.shifted = false;
            target.shift_held = false;
            target.record_shifted = None;
        }
    }

    pub(in crate::runtime) fn set_shift(&self, source: SocketAddr, pressed: bool) {
        let mut subscribers = self.osc_subscribers.lock();
        let Some(target) = subscribers
            .values_mut()
            .find(|candidate| candidate.command_source == source)
        else {
            return;
        };
        if pressed {
            target.shift_held = true;
        } else {
            target.shift_held = false;
            target.shifted = false;
        }
    }

    pub(in crate::runtime) fn clear_shift(&self, source: SocketAddr) {
        if let Some(target) = self
            .osc_subscribers
            .lock()
            .values_mut()
            .find(|candidate| candidate.command_source == source)
        {
            target.shifted = false;
        }
    }

    /// Shifted ALL/PREV/NEXT were formerly selection-grid gestures. They are deliberately
    /// unassigned now and must not leak into ordinary Highlight navigation.
    pub(in crate::runtime) fn consume_unassigned_shifted_highlight(
        &self,
        source: SocketAddr,
        path: &str,
        action: HighlightAction,
    ) -> bool {
        let mut subscribers = self.osc_subscribers.lock();
        let Some(target) = subscribers
            .values_mut()
            .find(|target| target.command_source == source && target.path == path)
        else {
            return false;
        };
        if !target.shifted && !target.shift_held {
            return false;
        }
        match action {
            HighlightAction::All | HighlightAction::Next | HighlightAction::Previous => {
                target.shifted = false;
                true
            }
            HighlightAction::On | HighlightAction::Off | HighlightAction::Toggle => false,
        }
    }

    pub(in crate::runtime) fn record_tap(&self, source: SocketAddr, pressed: bool) -> Option<bool> {
        let mut subscribers = self.osc_subscribers.lock();
        let target = subscribers
            .values_mut()
            .find(|candidate| candidate.command_source == source)?;
        if !pressed {
            return target.record_shifted.take();
        }
        if target.shifted && !target.shift_held {
            target.shifted = false;
            target.record_shifted = None;
            return Some(true);
        }
        target.record_shifted.get_or_insert(target.shift_held);
        None
    }

    pub(in crate::runtime) fn cancel_record_tap(&self, source: SocketAddr) {
        let _ = self.record_tap(source, false);
    }

    pub(in crate::runtime) fn active_osc_subscribers(
        &self,
        now: Instant,
        timeout: Duration,
    ) -> (
        Vec<OscSubscriber>,
        Vec<(String, SessionId, SocketAddr)>,
        bool,
    ) {
        let mut subscribers = self.osc_subscribers.lock();
        let before = subscribers.len();
        let expired = subscribers
            .iter()
            .filter(|(_, subscriber)| now.duration_since(subscriber.last_seen) >= timeout)
            .map(|(client_id, subscriber)| {
                (
                    client_id.clone(),
                    subscriber.session_id,
                    subscriber.command_source,
                )
            })
            .collect::<Vec<_>>();
        subscribers.retain(|_, subscriber| now.duration_since(subscriber.last_seen) < timeout);
        let changed = before != subscribers.len();
        let active = subscribers.values().cloned().collect();
        (active, expired, changed)
    }

    pub(in crate::runtime) fn remove_suppression_source(
        &self,
        session_id: SessionId,
        source: SocketAddr,
    ) {
        self.osc_cue_record_suppression
            .lock()
            .remove_source(session_id, source);
    }

    pub(in crate::runtime) fn remove_session_suppression(&self, session_id: SessionId) {
        self.osc_cue_record_suppression
            .lock()
            .remove_session(session_id);
    }

    pub(in crate::runtime) fn suppresses_osc_input(
        &self,
        input: osc_cue_record_suppression::OscSuppressionInput<'_>,
        now: Instant,
    ) -> bool {
        self.osc_cue_record_suppression
            .lock()
            .suppresses_input(input, now)
    }

    pub(in crate::runtime) fn remember_osc_intercept(
        &self,
        input: osc_cue_record_suppression::OscSuppressionInput<'_>,
        now: Instant,
    ) {
        self.osc_cue_record_suppression
            .lock()
            .remember_intercept(input, now);
    }

    pub(in crate::runtime) fn send_osc(
        &self,
        target: SocketAddr,
        address: String,
        arguments: Vec<OscArgument>,
    ) {
        #[cfg(test)]
        self.osc_feedback_capture
            .lock()
            .push((target, address.clone(), arguments.clone()));
        if let (Some(socket), Ok(packet)) =
            (&self.osc_feedback, encode_osc_message(&address, &arguments))
        {
            let _ = socket.send_to(&packet, target);
        }
    }

    #[cfg(test)]
    pub(in crate::runtime) fn captured_osc_feedback(&self) -> Vec<CapturedOscMessage> {
        self.osc_feedback_capture.lock().clone()
    }
}

/// Opaque ingress lease: callers can manage receipts while retaining the capture-before-Playback
/// lock order, without exposing the integration mutex or its storage through the capability API.
pub(in crate::runtime) struct OscPlaybackHoldLease<'a> {
    held: parking_lot::MutexGuard<'a, osc_playback::holds::OscPlaybackHolds>,
}
impl OscPlaybackHoldLease<'_> {
    pub(in crate::runtime) fn receipt(
        &self,
        key: &osc_playback::holds::HoldKey,
    ) -> Option<osc_playback::holds::HeldPlayback> {
        self.held.receipts.get(key).copied()
    }
    pub(in crate::runtime) fn remember(
        &mut self,
        key: osc_playback::holds::HoldKey,
        receipt: osc_playback::holds::HeldPlayback,
    ) {
        self.held.receipts.insert(key, receipt);
    }
    pub(in crate::runtime) fn forget(&mut self, key: &osc_playback::holds::HoldKey) {
        self.held.receipts.remove(key);
    }
    pub(in crate::runtime) fn remove_surface(&mut self, desk_id: Uuid, surface_id: &str) {
        self.held.remove_surface(desk_id, surface_id);
    }
}
