//! Feeding the reducer from the network.
//!
//! Packets arrive on a background task, are decoded through the canonical personality, and become
//! typed commands. The reducer applies them and publishes an immutable snapshot; the render loop
//! reads that snapshot without ever taking a lock the network can hold.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;

use arc_swap::ArcSwap;
use media_application::configuration::{DmxProtocol, MediaConfiguration};
use media_domain::personality::decode;
use media_domain::{Command, CommandKind, MediaState, OutputId, Timestamp, apply};
use media_net::UniverseFrame;

pub use crate::dmx_listeners::spawn;

/// The authoritative state, published for readers.
///
/// The reducer is the only writer. A reader swaps in a whole new `Arc` rather than mutating, so
/// the render loop never blocks on a packet arriving and never sees a half-applied frame.
pub type SharedState = Arc<ArcSwap<MediaState>>;

pub type SharedDiagnostics = Arc<Mutex<HashMap<OutputId, IngressSample>>>;

/// Fresh complete desk universes used by pixel-output handoffs.
pub type SharedUniverseInputs = Arc<Mutex<HashMap<(DmxProtocol, u16), CachedUniverse>>>;

#[derive(Debug, Clone)]
pub struct CachedUniverse {
    slots: [u8; media_domain::pixel_map::DMX_SLOTS],
    received_at: std::time::Instant,
}

pub fn universe_inputs() -> SharedUniverseInputs {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn fresh_universe(
    inputs: &SharedUniverseInputs,
    protocol: DmxProtocol,
    universe: u16,
    maximum_age: std::time::Duration,
) -> Option<[u8; media_domain::pixel_map::DMX_SLOTS]> {
    let inputs = inputs.lock().ok()?;
    let frame = inputs.get(&(protocol, universe))?;
    (frame.received_at.elapsed() <= maximum_age).then_some(frame.slots)
}

#[cfg(test)]
pub fn remember_universe_for_test(
    inputs: &SharedUniverseInputs,
    protocol: DmxProtocol,
    universe: u16,
    slots: [u8; media_domain::pixel_map::DMX_SLOTS],
    age: std::time::Duration,
) {
    if let Ok(mut inputs) = inputs.lock() {
        inputs.insert(
            (protocol, universe),
            CachedUniverse {
                slots,
                received_at: std::time::Instant::now() - age,
            },
        );
    }
}

#[derive(Debug, Clone)]
pub struct IngressSample {
    protocol: DmxProtocol,
    universe: u16,
    start_address: u16,
    source: String,
    frames_per_second: f32,
    received_at: Timestamp,
    takes_playback: bool,
    slots: Vec<u8>,
}

pub fn diagnostics() -> SharedDiagnostics {
    Arc::new(Mutex::new(HashMap::new()))
}

/// Last matching input that requests desk playback, including input during manual takeover.
pub(crate) fn last_playback_dmx(
    diagnostics: &SharedDiagnostics,
    output: OutputId,
) -> Option<Timestamp> {
    diagnostics
        .lock()
        .ok()?
        .get(&output)
        .filter(|sample| sample.takes_playback)
        .map(|sample| sample.received_at)
}

pub fn diagnostic_snapshot(
    diagnostics: &SharedDiagnostics,
    now: Timestamp,
) -> Vec<media_http::DmxTelemetry> {
    diagnostics
        .lock()
        .map(|samples| {
            samples
                .iter()
                .map(|(output, sample)| {
                    let age_millis = now.since(sample.received_at).as_millis() as u64;
                    media_http::DmxTelemetry {
                        output: *output,
                        protocol: match sample.protocol {
                            DmxProtocol::ArtNet => "art-net",
                            DmxProtocol::Sacn => "sacn",
                        }
                        .to_owned(),
                        universe: sample.universe,
                        start_address: sample.start_address,
                        source: sample.source.clone(),
                        frames_per_second: sample.frames_per_second,
                        age_millis,
                        active: age_millis <= 2_500,
                        slots: sample.slots.clone(),
                    }
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Which outputs a universe feeds, and how to address them.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Route {
    output: OutputId,
    pub(crate) universe: u16,
    pub(crate) protocol: DmxProtocol,
    start_address: u16,
    personality: media_domain::LayerPersonality,
    local_playback_enabled: bool,
}

/// Builds the routing table from configuration.
pub(crate) fn routes(configuration: &MediaConfiguration) -> Vec<Route> {
    configuration
        .outputs
        .iter()
        .filter(|output| output.enabled)
        .map(|output| Route {
            output: output.id,
            universe: output.universe,
            protocol: output.protocol,
            start_address: output.start_address,
            personality: output.personality,
            local_playback_enabled: configuration.automation.outputs.iter().any(|settings| {
                settings.output_id == output.id && settings.dmx_local_playback_enabled
            }),
        })
        .collect()
}

/// Applies one received universe to every output patched to it.
///
/// A frame that does not reach an output's footprint is skipped with a reason rather than applied
/// half-decoded.
pub(crate) fn apply_frame_with_diagnostics(
    state: &SharedState,
    routes: &[Route],
    frame: &UniverseFrame,
    diagnostics: &SharedDiagnostics,
) {
    let matching: Vec<&Route> = routes
        .iter()
        .filter(|route| {
            route.universe == frame.universe
                && matches!(
                    (route.protocol, frame.source),
                    (DmxProtocol::ArtNet, media_domain::CommandSource::ArtNet)
                        | (DmxProtocol::Sacn, media_domain::CommandSource::Sacn)
                )
        })
        .collect();
    if matching.is_empty() {
        return;
    }

    // Decode once; replay only the pure reducer if another writer publishes concurrently.
    let mut commands = Vec::new();

    for route in matching {
        let start = usize::from(route.start_address.saturating_sub(1));
        let end = start.saturating_add(usize::from(route.personality.footprint().total()));
        match decode::frame(route.personality, route.start_address, &frame.slots) {
            Ok(decoded) => {
                // Master Mask uses the file byte in bank 1. Both 0 and 255 keep the mask blank.
                let local = route.local_playback_enabled && decoded.master.mask.file == 255;
                let kind = if local {
                    CommandKind::SetDmxMasterDimmer {
                        output: route.output,
                        dimmer: decoded.master.dimmer,
                    }
                } else if route.local_playback_enabled {
                    CommandKind::SetDeskPlaybackFrame {
                        output: route.output,
                        frame: Box::new(decoded),
                    }
                } else {
                    CommandKind::SetDmxFrame {
                        output: route.output,
                        frame: Box::new(decoded),
                    }
                };
                if let Ok(mut samples) = diagnostics.lock()
                    && samples
                        .get(&route.output)
                        .is_none_or(|previous| previous.received_at <= frame.received_at)
                {
                    let frames_per_second = samples
                        .get(&route.output)
                        .map(|previous| frame.received_at.since(previous.received_at).as_micros())
                        .filter(|micros| *micros > 0)
                        .map(|micros| 1_000_000.0 / micros as f32)
                        .unwrap_or(0.0);
                    samples.insert(
                        route.output,
                        IngressSample {
                            protocol: route.protocol,
                            universe: route.universe,
                            start_address: route.start_address,
                            source: frame.source_label.clone(),
                            frames_per_second,
                            received_at: frame.received_at,
                            takes_playback: !local,
                            slots: frame.slots[start..end].to_vec(),
                        },
                    );
                }
                commands.push(Command::new(kind, frame.source, frame.received_at));
            }
            Err(error) => {
                tracing::debug!(
                    universe = frame.universe,
                    output = %route.output,
                    %error,
                    "the frame does not cover this output's footprint"
                );
            }
        }
    }

    state.rcu(|current| {
        let mut next = MediaState::clone(current);
        let mut changed = false;
        for command in &commands {
            changed |= apply(&mut next, command) == media_domain::Applied::Changed;
        }
        if changed {
            Arc::new(next)
        } else {
            Arc::clone(current)
        }
    });
}

pub(crate) fn capture_handoff_frame(
    frame: &UniverseFrame,
    wanted: &[(DmxProtocol, u16)],
    inputs: &SharedUniverseInputs,
) {
    let protocol = match frame.source {
        media_domain::CommandSource::ArtNet => DmxProtocol::ArtNet,
        media_domain::CommandSource::Sacn => DmxProtocol::Sacn,
        _ => return,
    };
    if !wanted.contains(&(protocol, frame.universe))
        || frame.slots.len() < media_domain::pixel_map::DMX_SLOTS
    {
        return;
    }
    let mut slots = [0; media_domain::pixel_map::DMX_SLOTS];
    slots.copy_from_slice(&frame.slots[..media_domain::pixel_map::DMX_SLOTS]);
    if let Ok(mut inputs) = inputs.lock() {
        inputs.insert(
            (protocol, frame.universe),
            CachedUniverse {
                slots,
                received_at: std::time::Instant::now(),
            },
        );
    }
}

#[cfg(test)]
fn apply_frame(state: &SharedState, routes: &[Route], frame: &UniverseFrame) {
    apply_frame_with_diagnostics(state, routes, frame, &diagnostics());
}

#[cfg(test)]
mod tests {
    use media_application::configuration::OutputConfiguration;
    use media_domain::{LayerPersonality, MediaAddress, OutputState};

    use super::*;

    fn configuration(protocol: DmxProtocol, universe: u16, start: u16) -> MediaConfiguration {
        let mut output = OutputConfiguration::new("Main");
        output.protocol = protocol;
        output.universe = universe;
        output.start_address = start;
        output.personality = LayerPersonality::TwoLayers;
        MediaConfiguration {
            outputs: vec![output],
            ..Default::default()
        }
    }

    fn state_for(configuration: &MediaConfiguration) -> SharedState {
        Arc::new(ArcSwap::from_pointee(MediaState::with_outputs(
            configuration
                .outputs
                .iter()
                .map(|output| OutputState::new(output.id, output.personality))
                .collect(),
        )))
    }

    /// A universe where the first layer selects folder 1, file 4 at full dimmer.
    fn slots(start: u16) -> Vec<u8> {
        let mut slots = vec![0u8; 512];
        let base = usize::from(start - 1);
        slots[base] = 1; // folder
        slots[base + 1] = 4; // file
        slots[base + 14] = 255; // dimmer
        slots
    }

    #[test]
    fn opt_in_master_mask_hands_off_ownership_without_changing_dmx_personalities() {
        use media_domain::CommandSource;
        use media_domain::personality::channels::master;
        use media_domain::playlist::AutomationOutput;

        for (personality, protocol, source, start) in [
            (
                LayerPersonality::TwoLayers,
                DmxProtocol::ArtNet,
                CommandSource::ArtNet,
                100,
            ),
            (
                LayerPersonality::EightLayers,
                DmxProtocol::Sacn,
                CommandSource::Sacn,
                1,
            ),
        ] {
            let mut config = configuration(protocol, 3, start);
            config.outputs[0].personality = personality;
            let output = config.outputs[0].id;
            config.automation.outputs.push(AutomationOutput {
                output_id: output,
                enabled: true,
                fallback_playlist_id: None,
                dmx_silence_seconds: 10,
                dmx_local_playback_enabled: true,
            });
            let state = state_for(&config);
            let diag = diagnostics();
            let master_offset = usize::from(start - 1 + personality.footprint().master_offset());
            let send = |routes: &[Route], mask, millis| {
                let mut values = slots(start);
                values[master_offset + master::DIMMER] = 128;
                values[master_offset + master::MASK] = mask;
                apply_frame_with_diagnostics(
                    &state,
                    routes,
                    &UniverseFrame {
                        universe: 3,
                        source,
                        source_label: "desk".to_owned(),
                        slots: values,
                        received_at: Timestamp::from_millis(millis),
                    },
                    &diag,
                );
            };
            let local_routes = routes(&config);
            let at = Timestamp::from_millis;
            send(&local_routes, 255, 100);
            {
                let snapshot = state.load();
                let pixel = snapshot.output(output).unwrap();
                assert!(pixel.layers[0].address.is_blank());
                assert_eq!(pixel.effective_master(at(100)).dimmer, 128.0 / 255.0);
                assert_eq!(last_playback_dmx(&diag, output), None);
                assert_eq!(diagnostic_snapshot(&diag, at(100)).len(), 1);
            }
            send(&local_routes, 254, 200);
            {
                let snapshot = state.load();
                let pixel = snapshot.output(output).unwrap();
                assert_eq!(pixel.layers[0].address, MediaAddress::new(1, 4));
                assert_eq!(pixel.master.mask, MediaAddress::new(1, 254));
                assert_eq!(last_playback_dmx(&diag, output), Some(at(200)));
            }
            send(&local_routes, 255, 300);
            send(&local_routes, 0, 250);
            assert_eq!(last_playback_dmx(&diag, output), None);
            {
                let snapshot = state.load();
                let pixel = snapshot.output(output).unwrap();
                assert_eq!(pixel.ownership.dmx, None);
                assert_eq!(pixel.master.dimmer, 1.0);
                assert!(pixel.master.mask.is_blank());
                assert_eq!(pixel.effective_master(at(300)).dimmer, 128.0 / 255.0);
            }
            send(&local_routes, 0, 400);
            assert_eq!(last_playback_dmx(&diag, output), Some(at(400)));

            config.automation.outputs[0].dmx_local_playback_enabled = false;
            send(&routes(&config), 255, 500);
            let snapshot = state.load();
            let pixel = snapshot.output(output).unwrap();
            assert!(pixel.master.mask.is_blank());
            assert_eq!(pixel.layers[0].address, MediaAddress::new(1, 4));
            assert_eq!(last_playback_dmx(&diag, output), Some(at(500)));
        }
    }

    #[test]
    fn concurrent_protocol_frames_preserve_both_outputs() {
        let mut configuration = configuration(DmxProtocol::ArtNet, 3, 1);
        let mut second = configuration.outputs[0].clone();
        second.id = OutputId::new();
        second.protocol = DmxProtocol::Sacn;
        configuration.outputs.push(second);
        let state = state_for(&configuration);
        let routes = routes(&configuration);
        let barrier = std::sync::Barrier::new(2);
        let lost_update = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|scope| {
            for source in [
                media_domain::CommandSource::ArtNet,
                media_domain::CommandSource::Sacn,
            ] {
                let state = &state;
                let routes = &routes;
                let barrier = &barrier;
                let configuration = &configuration;
                let lost_update = &lost_update;
                scope.spawn(move || {
                    for file in 1..=200 {
                        let mut values = slots(1);
                        values[1] = file;
                        barrier.wait();
                        apply_frame(
                            state,
                            routes,
                            &UniverseFrame {
                                universe: 3,
                                source,
                                source_label: "desk".to_owned(),
                                slots: values,
                                received_at: Timestamp::from_millis(u64::from(file)),
                            },
                        );
                        barrier.wait();
                        let snapshot = state.load();
                        for output in &configuration.outputs {
                            if snapshot.output(output.id).unwrap().layers[0].address
                                != MediaAddress::new(1, file)
                            {
                                lost_update.store(true, std::sync::atomic::Ordering::Relaxed);
                            }
                        }
                        barrier.wait();
                    }
                });
            }
        });
        assert!(!lost_update.load(std::sync::atomic::Ordering::Relaxed));
    }

    #[test]
    fn a_frame_reaches_the_output_patched_to_its_universe() {
        let configuration = configuration(DmxProtocol::ArtNet, 3, 1);
        let state = state_for(&configuration);
        let routes = routes(&configuration);
        let id = configuration.outputs[0].id;

        apply_frame(
            &state,
            &routes,
            &UniverseFrame {
                universe: 3,
                source: media_domain::CommandSource::ArtNet,
                source_label: "desk".to_owned(),
                slots: slots(1),
                received_at: Timestamp::from_millis(0),
            },
        );

        let loaded = state.load();
        let layer = &loaded.output(id).unwrap().layers[0];
        assert_eq!(layer.address, MediaAddress::new(1, 4));
        assert_eq!(layer.dimmer, 1.0);
        assert_eq!(
            loaded.output(id).unwrap().ownership.dmx.unwrap().source,
            media_domain::CommandSource::ArtNet,
            "the first valid frame records the permanent standby transition"
        );
    }

    #[test]
    fn a_frame_on_another_universe_is_ignored() {
        let configuration = configuration(DmxProtocol::ArtNet, 3, 1);
        let state = state_for(&configuration);
        let before = state.load_full();

        apply_frame(
            &state,
            &routes(&configuration),
            &UniverseFrame {
                universe: 9,
                source: media_domain::CommandSource::ArtNet,
                source_label: "desk".to_owned(),
                slots: slots(1),
                received_at: Timestamp::from_millis(0),
            },
        );
        assert!(
            Arc::ptr_eq(&before, &state.load_full()),
            "nothing was published"
        );
    }

    #[test]
    fn an_output_patched_to_sacn_ignores_art_net_on_the_same_universe() {
        let configuration = configuration(DmxProtocol::Sacn, 3, 1);
        let state = state_for(&configuration);
        let before = state.load_full();

        apply_frame(
            &state,
            &routes(&configuration),
            &UniverseFrame {
                universe: 3,
                source: media_domain::CommandSource::ArtNet,
                source_label: "desk".to_owned(),
                slots: slots(1),
                received_at: Timestamp::from_millis(0),
            },
        );
        assert!(Arc::ptr_eq(&before, &state.load_full()));
    }

    #[test]
    fn the_start_address_is_honoured() {
        let configuration = configuration(DmxProtocol::ArtNet, 0, 100);
        let state = state_for(&configuration);
        let id = configuration.outputs[0].id;

        apply_frame(
            &state,
            &routes(&configuration),
            &UniverseFrame {
                universe: 0,
                source: media_domain::CommandSource::ArtNet,
                source_label: "desk".to_owned(),
                slots: slots(100),
                received_at: Timestamp::from_millis(0),
            },
        );
        assert_eq!(
            state.load().output(id).unwrap().layers[0].address,
            MediaAddress::new(1, 4)
        );
    }

    #[test]
    fn a_frame_too_short_for_the_footprint_publishes_nothing() {
        let configuration = configuration(DmxProtocol::ArtNet, 0, 500);
        let state = state_for(&configuration);
        let before = state.load_full();

        apply_frame(
            &state,
            &routes(&configuration),
            &UniverseFrame {
                universe: 0,
                source: media_domain::CommandSource::ArtNet,
                source_label: "desk".to_owned(),
                slots: vec![0u8; 512],
                received_at: Timestamp::from_millis(0),
            },
        );
        assert!(
            Arc::ptr_eq(&before, &state.load_full()),
            "a half-decoded frame is not applied"
        );
    }

    #[test]
    fn both_protocols_produce_the_same_state_from_the_same_slots() {
        let art_net = configuration(DmxProtocol::ArtNet, 3, 1);
        let mut sacn = art_net.clone();
        sacn.outputs[0].protocol = DmxProtocol::Sacn;

        let make = |configuration: &MediaConfiguration, source| {
            let state = state_for(configuration);
            apply_frame(
                &state,
                &routes(configuration),
                &UniverseFrame {
                    universe: 3,
                    source,
                    source_label: "desk".to_owned(),
                    slots: slots(1),
                    received_at: Timestamp::from_millis(0),
                },
            );
            state
                .load()
                .output(configuration.outputs[0].id)
                .unwrap()
                .layers
                .clone()
        };

        assert_eq!(
            make(&art_net, media_domain::CommandSource::ArtNet),
            make(&sacn, media_domain::CommandSource::Sacn),
            "identical payloads reach identical state whichever protocol carried them"
        );
    }

    #[test]
    fn diagnostics_keep_the_exact_footprint_source_rate_and_staleness() {
        let configuration = configuration(DmxProtocol::ArtNet, 3, 100);
        let state = state_for(&configuration);
        let diagnostics = diagnostics();
        let id = configuration.outputs[0].id;
        let mut frame = UniverseFrame {
            universe: 3,
            source: media_domain::CommandSource::ArtNet,
            source_label: "10.0.0.8".to_owned(),
            slots: slots(100),
            received_at: Timestamp::from_millis(100),
        };
        apply_frame_with_diagnostics(&state, &routes(&configuration), &frame, &diagnostics);
        frame.received_at = Timestamp::from_millis(140);
        frame.slots[99] = 7;
        apply_frame_with_diagnostics(&state, &routes(&configuration), &frame, &diagnostics);

        let live = diagnostic_snapshot(&diagnostics, Timestamp::from_millis(200));
        assert_eq!(live[0].output, id);
        assert_eq!(live[0].source, "10.0.0.8");
        assert_eq!(live[0].slots[0], 7);
        assert_eq!(
            live[0].slots.len(),
            usize::from(configuration.outputs[0].personality.footprint().total())
        );
        assert!((live[0].frames_per_second - 25.0).abs() < f32::EPSILON);
        assert!(live[0].active);

        let stale = diagnostic_snapshot(&diagnostics, Timestamp::from_millis(3_000));
        assert!(!stale[0].active);
        assert_eq!(stale[0].age_millis, 2_860);
    }

    #[test]
    fn pixel_handoff_capture_requires_the_configured_protocol_universe_and_a_full_frame() {
        let inputs = universe_inputs();
        let wanted = vec![(DmxProtocol::ArtNet, 9)];
        let frame = |source, universe, slots| UniverseFrame {
            universe,
            source,
            source_label: "desk".into(),
            slots,
            received_at: Timestamp::from_millis(0),
        };
        capture_handoff_frame(
            &frame(media_domain::CommandSource::ArtNet, 9, vec![7; 511]),
            &wanted,
            &inputs,
        );
        assert!(
            fresh_universe(&inputs, DmxProtocol::ArtNet, 9, std::time::Duration::MAX).is_none()
        );

        capture_handoff_frame(
            &frame(media_domain::CommandSource::Sacn, 9, vec![8; 512]),
            &wanted,
            &inputs,
        );
        assert!(
            fresh_universe(&inputs, DmxProtocol::ArtNet, 9, std::time::Duration::MAX).is_none()
        );

        capture_handoff_frame(
            &frame(media_domain::CommandSource::ArtNet, 9, vec![9; 512]),
            &wanted,
            &inputs,
        );
        assert_eq!(
            fresh_universe(&inputs, DmxProtocol::ArtNet, 9, std::time::Duration::MAX).unwrap()[0],
            9
        );
    }
}
