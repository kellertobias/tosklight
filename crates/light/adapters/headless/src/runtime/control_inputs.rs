use super::*;
use anyhow::Context;
use futures_util::FutureExt;
use std::{future::Future, pin::Pin};

mod fader;
mod mappings;
mod subscriptions;
use mappings::{apply_control_mappings, mapped_control_origin};
pub(super) use subscriptions::{disconnect_orphaned_osc_session, handle_subscription_osc};

pub(super) type ControlInputTask =
    Pin<Box<dyn Future<Output = anyhow::Result<()>> + Send + 'static>>;

pub(super) fn control_input_tasks(
    state: &AppState,
    cancel: CancellationToken,
) -> Vec<ControlInputTask> {
    let configuration = state.installation.configuration();
    let mut tasks: Vec<ControlInputTask> = Vec::new();
    if !state.output.has_test_clock() {
        let feedback_state = state.clone();
        let feedback_cancel = cancel.clone();
        tasks.push(Box::pin(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(20));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut last_heartbeat = Instant::now() - Duration::from_millis(500);
            loop {
                tokio::select! {
                    _ = feedback_cancel.cancelled() => break,
                    _ = interval.tick() => {
                        super::timecode_clock_status::publish(&feedback_state);
                        let heartbeat = last_heartbeat.elapsed() >= Duration::from_millis(500);
                        if flush_control_feedback(&feedback_state, heartbeat) {
                            last_heartbeat = Instant::now();
                        }
                    },
                }
            }
            Ok(())
        }));
        let refresh_state = state.clone();
        let refresh_cancel = cancel.clone();
        tasks.push(Box::pin(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(50));
            loop {
                tokio::select! {
                    _ = refresh_cancel.cancelled() => break,
                    _ = interval.tick() => { refresh_speed_group_engine(&refresh_state); }
                }
            }
            Ok(())
        }));
    }
    for (address, protocol) in [
        (configuration.osc_bind, UdpInputProtocol::Osc),
        (
            configuration.art_timecode_bind,
            UdpInputProtocol::ArtTimeCode,
        ),
    ] {
        let Some(address) = address else {
            continue;
        };
        let state = state.clone();
        let cancel = cancel.clone();
        tasks.push(Box::pin(async move {
            let input = UdpControlInput::bind(address, protocol)
                .await
                .with_context(|| format!("control input could not bind {address}"))?;
            drive_control_input(state, cancel, input).await;
            Ok(())
        }));
    }
    tasks
}

pub(super) async fn drive_control_input<I: ControlInput>(
    state: AppState,
    cancel: CancellationToken,
    mut input: I,
) {
    let mut pending = None;
    let mut previous: Option<(fader::Sample, tokio::time::Instant)> = None;
    loop {
        if cancel.is_cancelled() {
            break;
        }
        let (mut event, admission) = if let Some(buffered) = pending.take() {
            buffered
        } else {
            let event = tokio::select! {
                _ = cancel.cancelled() => break,
                event = input.next_event() => event,
            };
            let Some(event) = event else { break };
            (
                event,
                osc_playback::OscInputAdmission::capture(&state, Some(cancel.clone())),
            )
        };
        // Start a gesture immediately, then sample the newest received position
        // once per output interval. A slow worker must never replay missed ticks.
        let mut sample = fader::Sample::read(&state, &event, &admission);
        if let Some(current) = &mut sample {
            let deadline = previous
                .as_ref()
                .and_then(|(last, due)| last.same_control(current).then_some(*due));
            for _ in 0..1024 {
                if current.is_endpoint() {
                    break;
                }
                // Drain ready data even at the deadline. Never reset the deadline
                // on a new packet. Buttons and other routes flush this slot first.
                let next = match input.next_event().now_or_never() {
                    Some(value) => value,
                    None => {
                        let Some(due) = deadline.filter(|d| *d > tokio::time::Instant::now())
                        else {
                            break;
                        };
                        tokio::select! {
                            _ = cancel.cancelled() => return,
                            value = input.next_event() => value,
                            _ = tokio::time::sleep_until(due) => continue,
                        }
                    }
                };
                let Some(next) = next else { break };
                let next_admission =
                    osc_playback::OscInputAdmission::capture(&state, Some(cancel.clone()));
                if let Some(candidate) = fader::Sample::read(&state, &next, &next_admission)
                    && current.same_control(&candidate)
                {
                    *current = candidate;
                    event = next;
                } else {
                    pending = Some((next, next_admission));
                    break;
                }
            }
        }
        previous = sample.map(|value| {
            let hz = state.output.frame_rate_hz().clamp(40, 60);
            let period = std::time::Duration::from_secs_f64(1.0 / f64::from(hz));
            (value, tokio::time::Instant::now() + period)
        });
        if matches!(event, ControlEvent::Osc { .. }) {
            // Capture before offloading. Await each worker: ordered UDP ingress is never
            // parallelized, and synchronous show admission cannot block the async executor.
            let worker = state.clone();
            if let Err(error) = tokio::task::spawn_blocking(move || {
                handle_control_event_admitted(&worker, event, &admission);
            })
            .await
            {
                tracing::error!(%error, "OSC control input worker failed");
            }
        } else {
            handle_control_event(&state, event);
        }
    }
}

pub(super) fn handle_control_event(state: &AppState, event: ControlEvent) {
    let admission = osc_playback::OscInputAdmission::capture(state, None);
    handle_control_event_admitted(state, event, &admission);
}

fn handle_control_event_admitted(
    state: &AppState,
    event: ControlEvent,
    admission: &osc_playback::OscInputAdmission,
) {
    if let ControlEvent::Timecode(timecode) = &event {
        ingest_timecode(state, timecode.clone());
    }
    let playback_lease = match &event {
        ControlEvent::Osc {
            address, source, ..
        } if osc_playback::is_playback_osc_route(address) => {
            osc_playback::capture_playback_source(state, address, source.as_deref()).ok()
        }
        _ => None,
    };
    let input_locked = if let ControlEvent::Osc { address, .. } = &event {
        let parts = address.trim_matches('/').split('/').collect::<Vec<_>>();
        parts
            .get(1)
            .and_then(|_| osc_control_desk(state))
            .is_some_and(|_| state.installation.desk_locked())
    } else {
        false
    };
    if let ControlEvent::Osc {
        address, arguments, ..
    } = &event
        && let Some(configuration) = &state.installation.configuration().osc_timecode
        && &configuration.address == address
        && let [
            OscArgument::Int(hours),
            OscArgument::Int(minutes),
            OscArgument::Int(seconds),
            OscArgument::Int(frames),
            ..,
        ] = arguments.as_slice()
        && (0..24).contains(hours)
        && (0..60).contains(minutes)
        && (0..60).contains(seconds)
        && (0..i32::from(configuration.rate.nominal_frames())).contains(frames)
    {
        ingest_timecode(
            state,
            SmpteTimecode {
                hours: *hours as u8,
                minutes: *minutes as u8,
                seconds: *seconds as u8,
                frames: *frames as u8,
                rate: configuration.rate,
                source: format!("osc:{address}"),
                received_at: chrono::Utc::now(),
            },
        );
    }
    if let ControlEvent::Osc {
        address,
        arguments,
        source,
    } = &event
    {
        // Only the explicit local lock controls can reach the lock policy
        // while locked. Never pass them to ordinary show mappings.
        if handle_local_desk_lock(state, address, arguments, source.as_deref()) {
            return;
        }
        let playback_route = osc_playback::is_playback_osc_route(address);
        let action_timing =
            begin_authenticated_osc_action_timing(state, address, arguments, source.as_deref());
        let mut measured_action_succeeded = false;
        let mut target_consumed = false;
        if !handle_subscription_osc(state, address, arguments, source.as_deref())
            && !input_locked
            && (!playback_route || playback_lease.is_some())
        {
            // A guest operates playback and nothing else. It never reaches the Programmer, so
            // there is no Record to capture, no Update to arm and no encoder to move — which is
            // the whole point of it being able to work beside somebody who is programming.
            let result = osc_playback::handle_playback_osc_admitted(
                state,
                address,
                arguments,
                source.as_deref(),
                admission,
                playback_lease.as_ref(),
            );
            measured_action_succeeded |= result.accepted();
            target_consumed = result == osc_playback::SurfaceResult::Consumed;
            if !playback_route && osc_source_capability(state, source.as_deref()).may_program() {
                handle_timing_osc(state, address, arguments, source.as_deref());
                handle_highlight_osc(state, address, arguments, source.as_deref());
                measured_action_succeeded |=
                    handle_dynamics_osc(state, address, arguments, source.as_deref());
                measured_action_succeeded |= super::osc_family_values::handle_family_values_osc(
                    state,
                    address,
                    arguments,
                    source.as_deref(),
                )
                .unwrap_or_else(|| {
                    handle_programmer_osc(state, address, arguments, source.as_deref())
                });
                handle_encoder_osc(state, address, arguments, source.as_deref());
            }
        }
        if address.ends_with("/fader")
            || [
                "/programmer/prog-fade",
                "/programmer/cue-fade",
                "/programmer/release-fade",
            ]
            .iter()
            .any(|suffix| address.ends_with(suffix))
        {
            // Apply every control action immediately; publish one current LED/state
            // snapshot per feedback frame instead of blocking ingress on each sample.
            state.integrations.request_osc_feedback();
        } else {
            state.integrations.take_osc_feedback_request();
            send_osc_feedback(state, false);
        }
        if let Some(action_timing) = action_timing {
            action_timing.acknowledge(state, measured_action_succeeded);
        }
        if target_consumed {
            return;
        }
    }
    if input_locked {
        return;
    }
    apply_admitted_control_mappings(state, event, admission, playback_lease.as_ref());
}

pub(super) fn apply_admitted_control_mappings(
    state: &AppState,
    event: ControlEvent,
    admission: &osc_playback::OscInputAdmission,
    playback_lease: Option<&osc_playback::OscPlaybackLease>,
) {
    let playback_route = matches!(&event, ControlEvent::Osc { address, .. }
        if osc_playback::is_playback_osc_route(address));
    let mappings = state.output.snapshot().control_mappings.clone();
    if mappings.iter().any(|mapping| mapping.matches(&event)) {
        let origin = mapped_control_origin(state, &event);
        let activation = if playback_route {
            Some(state.active_show.acquire_shared_blocking())
        } else {
            state.active_show.try_acquire().ok()
        };
        if let Some(_activation) = activation {
            if playback_route
                && (!admission.accepts(state, "mapped OSC Playback input")
                    || playback_lease.is_none_or(|lease| !lease.accepts(state, None)))
            {
                return;
            }
            apply_control_mappings(
                state,
                &origin,
                mappings
                    .iter()
                    .filter(|mapping| mapping.matches(&event))
                    .map(|mapping| &mapping.action),
            );
        } else {
            tracing::warn!("mapped control action skipped during active show transition");
        }
    }
    emit(
        state,
        "control_event",
        serde_json::to_value(event)
            .unwrap_or_else(|_| serde_json::json!({"error":"serialization failed"})),
    );
}

fn handle_local_desk_lock(
    state: &AppState,
    address: &str,
    arguments: &[OscArgument],
    source: Option<&str>,
) -> bool {
    let mut parts = address.split('/');
    let (Some(""), Some("light"), Some(path), Some("programmer"), Some(action), None) = (
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
    ) else {
        return false;
    };
    let lock = match action {
        "desk-lock" => true,
        "desk-unlock" => false,
        _ => return false,
    };
    if !matches!(arguments, [OscArgument::Bool(true), OscArgument::String(id)] if !id.is_empty()) {
        return true;
    }
    let Some(source) = source
        .and_then(|value| value.parse::<SocketAddr>().ok())
        .filter(|addr| addr.ip().is_loopback())
    else {
        return true;
    };
    let Some((subscriber, session)) = programmer_osc_session(state, Some(source)) else {
        return true;
    };
    if !subscriber.path.eq_ignore_ascii_case(path)
        || !subscriber.capability.may_program()
        || !session.capability.may_program()
        || !session.connected
        || state.sessions.role(session.id).is_read_only()
        || subscriber.last_seen.elapsed() >= Duration::from_secs(20)
    {
        return true;
    }
    state.programming.run_desk_operation(session.desk.id, || {
        let mut configuration = read_desk_lock(state);
        if configuration.locked == lock {
            return;
        }
        // The local key is equivalent to the on-screen Unlock button only.
        // Credential entry and validation remain in the existing PIN flow.
        if !lock && (configuration.unlock_mode != "button" || configuration.pin_hash.is_some()) {
            return;
        }
        configuration.locked = lock;
        if let Err(error) = write_desk_lock(state, &configuration) {
            tracing::warn!(error = %error.message, "Could not update desk lock");
            return;
        }
        emit(
            state,
            "desk_lock_changed",
            serde_json::json!({"desk_id":session.desk.id,"locked":lock}),
        );
        state.integrations.request_osc_feedback();
    });
    true
}

pub(super) fn flush_control_feedback(state: &AppState, heartbeat: bool) -> bool {
    let pending = state.integrations.take_osc_feedback_request();
    if heartbeat || pending {
        send_osc_feedback(state, false);
        true
    } else {
        false
    }
}

/// What the surface that sent this message is allowed to do.
///
/// An unknown source has not subscribed, so it has no surface and reaches nothing; treating it as
/// a guest keeps the programming path closed to anything that never announced itself.
fn osc_source_capability(state: &AppState, source: Option<&str>) -> light_core::SurfaceCapability {
    source
        .and_then(|source| source.parse().ok())
        .and_then(|source| state.integrations.osc_subscriber_for_source(source))
        .map_or(light_core::SurfaceCapability::PlaybackOnly, |subscriber| {
            subscriber.capability
        })
}

struct AuthenticatedOscActionTiming {
    receipt: ActionTimingReceipt,
    path: String,
    feedback_target: SocketAddr,
}

impl AuthenticatedOscActionTiming {
    fn acknowledge(self, state: &AppState, succeeded: bool) {
        let timing = self.receipt.acknowledge(succeeded);
        send_action_timing_feedback(state, &self.path, self.feedback_target, &timing);
    }
}

fn begin_authenticated_osc_action_timing(
    state: &AppState,
    address: &str,
    arguments: &[OscArgument],
    source: Option<&str>,
) -> Option<AuthenticatedOscActionTiming> {
    let parts = address.trim_matches('/').split('/').collect::<Vec<_>>();
    let [light, ..] = parts.as_slice() else {
        return None;
    };
    if *light != "light" {
        return None;
    }
    let source = source?.parse::<SocketAddr>().ok()?;
    let subscriber = state.integrations.osc_subscriber_for_source(source)?;
    if state.sessions.session(subscriber.session_id).is_none() {
        return None;
    }
    let path = parts
        .get(1)
        .filter(|alias| !matches!(**alias, "playback" | "cuelist" | "qlist"))
        .copied()
        .unwrap_or(&subscriber.path);
    if !subscriber.path.eq_ignore_ascii_case(path) {
        return None;
    }
    let (action, may_change_output) = osc_action_timing(&parts, arguments)?;
    let request_id = arguments
        .get(1)
        .and_then(|argument| match argument {
            OscArgument::String(value) if !value.trim().is_empty() => Some(value.clone()),
            _ => None,
        })
        .unwrap_or_else(|| format!("osc-{}", Uuid::new_v4()));
    if action == "encoder" {
        state.action_timing.begin_causal_origin(
            subscriber.session_id.0.to_string(),
            "osc",
            request_id,
            state.output.frame_rate_hz(),
            OscActionFeedback {
                path: path.to_owned(),
                target: subscriber.target,
            },
        );
        return None;
    }
    Some(AuthenticatedOscActionTiming {
        receipt: state.action_timing.begin(
            "osc",
            action,
            request_id,
            state.output.frame_rate_hz(),
            may_change_output,
        ),
        path: path.to_owned(),
        feedback_target: subscriber.target,
    })
}

fn osc_action_timing(parts: &[&str], arguments: &[OscArgument]) -> Option<(String, bool)> {
    if let ["light", _, capability, rest @ ..] = parts {
        match *capability {
            "programmer" if !rest.is_empty() && osc_pressed(arguments) => {
                return Some((
                    "programmer_key".into(),
                    rest.first().is_some_and(|action| {
                        matches!(*action, "at" | "clear" | "enter" | "preload" | "undo")
                    }),
                ));
            }
            "dynamic" if !rest.is_empty() => return Some(("dynamic".into(), true)),
            "encode" if !rest.is_empty() => return Some(("encoder".into(), false)),
            "nav" => return Some(("encoder".into(), false)),
            _ => {}
        }
    }
    let (_, action_index) = osc_playback_address(parts)?;
    let action = match parts.get(action_index).copied()? {
        "go" => "playback_go",
        "flash" if osc_pressed(arguments) => "playback_flash_press",
        "flash" => "playback_flash_release",
        "fader" | "master" => "playback_master",
        "back" | "go-minus" => "playback_back",
        "pause" => "playback_pause",
        "release" => "playback_release",
        _ => "playback_action",
    };
    Some((action.into(), true))
}

#[cfg(test)]
mod action_timing_tests {
    use super::*;

    #[test]
    fn osc_playback_timing_distinguishes_press_release_and_fader() {
        let press = [OscArgument::Bool(true)];
        let release = [OscArgument::Bool(false)];
        assert_eq!(
            osc_action_timing(&["light", "main", "playback", "1", "1", "go"], &press),
            Some(("playback_go".into(), true))
        );
        assert_eq!(
            osc_action_timing(&["light", "main", "playback", "1", "1", "flash"], &press),
            Some(("playback_flash_press".into(), true))
        );
        assert_eq!(
            osc_action_timing(&["light", "main", "playback", "1", "1", "flash"], &release),
            Some(("playback_flash_release".into(), true))
        );
        assert_eq!(
            osc_action_timing(
                &["light", "main", "playback", "1", "1", "fader"],
                &[OscArgument::Float(0.5)]
            ),
            Some(("playback_master".into(), true))
        );
    }
}
