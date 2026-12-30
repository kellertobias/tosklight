use super::*;

fn active_osc_subscribers(state: &AppState) -> Vec<OscSubscriber> {
    let now = Instant::now();
    let (active, expired, changed) = state
        .integrations
        .active_osc_subscribers(now, Duration::from_secs(20));
    for (client_id, session_id, source) in expired {
        state
            .integrations
            .desk_keys()
            .cancel(state, |owner| *owner == KeyOwner::Osc(source));
        if let Some(session) = state.sessions.session(session_id) {
            if let Err(error) = super::playback_control_disconnect::cancel_for_desk(
                state,
                session.desk.id,
                &format!("hardware:{client_id}"),
            ) {
                tracing::error!(error=%error.message,"Expired OSC held controls could not be fully released");
            }
        } else {
            tracing::error!(
                ?session_id,
                "Expired OSC control owner session is unavailable"
            );
        }
        state
            .integrations
            .remove_suppression_source(session_id, source);
        disconnect_orphaned_osc_session(state, session_id);
    }
    if changed {
        emit(
            state,
            "hardware_connection_changed",
            serde_json::json!({"connected":state.hardware_connected()}),
        );
    }
    active
}

pub(super) fn send_osc_feedback(state: &AppState, _full: bool) {
    let subscribers = active_osc_subscribers(state);
    // Desk illumination also applies before a show is open.
    if let Some(desk) = osc_control_desk(state) {
        let timing = state.installation.configuration();
        let locked = state.installation.desk_locked();
        let levels = [
            ("prog-fade", timing.programmer_fade_millis as f32 / 20_000.0),
            (
                "cue-fade",
                timing.sequence_master_fade_millis as f32 / 60_000.0,
            ),
            ("release-fade", timing.release_fade_millis as f32 / 60_000.0),
        ];
        for subscriber in &subscribers {
            send_osc(
                state,
                subscriber.target,
                format!("/light/{}/feedback/locked", subscriber.path),
                vec![OscArgument::Bool(locked)],
            );
            if subscriber.capability.may_program() {
                for (key, level) in levels {
                    send_osc(
                        state,
                        subscriber.target,
                        format!("/light/{}/feedback/programmer/{key}", subscriber.path),
                        vec![OscArgument::Float(level.clamp(0.0, 1.0))],
                    );
                }
            }
            send_osc(
                state,
                subscriber.target,
                format!("/light/{}/feedback/hardware/illumination", subscriber.path),
                illumination_arguments(&desk),
            );
        }
    }
    let Some(show) = state.active_show.current().clone() else {
        return;
    };
    let snapshot = state.output.snapshot();
    let runtime = state.output.playback_runtime_status();
    let speed_groups = state
        .output
        .speed_group_snapshots(application_millis(state));
    let highlight_fixtures = highlight_fixture_summaries(&snapshot.fixtures);
    let groups = highlight_groups(&snapshot);
    for subscriber in subscribers {
        let Some(desk) = osc_control_desk(state) else {
            continue;
        };
        let page = state
            .installation
            .playback_surfaces(desk.id)
            .ok()
            .and_then(|surfaces| light_show::resolve_playback_surface_pages(&surfaces).ok())
            .and_then(|pages| pages.get(&desk.surface_id).copied())
            .unwrap_or(1);
        let selected = state
            .installation
            .selected_playback(desk.id, show.id)
            .ok()
            .flatten();
        send_programmer_osc_feedback(
            state,
            &subscriber,
            &desk,
            page,
            &highlight_fixtures,
            &groups,
        );
        send_playback_osc_feedback(OscPlaybackFeedback {
            state,
            subscriber: &subscriber,
            desk: &desk,
            page,
            selected_playback: selected.and_then(|selection| {
                light_playback::PlaybackAddress::new(selection.page, selection.position).ok()
            }),
            snapshot: &snapshot,
            runtime: &runtime,
            speed_groups: &speed_groups,
        });
    }
    sync_highlight_output(state);
}

pub(super) fn illumination_arguments(desk: &ControlDesk) -> Vec<OscArgument> {
    vec![
        OscArgument::Int(i32::from(desk.hardware_led_brightness)),
        OscArgument::Int(i32::from(desk.hardware_gooseneck_brightness)),
        OscArgument::Int(i32::from(desk.hardware_gooseneck_color)),
    ]
}
