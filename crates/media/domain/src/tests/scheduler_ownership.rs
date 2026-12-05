use crate::{
    Applied, Command, CommandKind, CommandSource, LayerPersonality, MediaState, OutputId,
    OutputState, Timestamp, apply,
};

fn command(output: OutputId, source: CommandSource, millis: u64, active: bool) -> Command {
    Command::new(
        CommandKind::SetSchedulerOwnership {
            output,
            active,
            dmx_silence_millis: 10_000,
        },
        source,
        Timestamp::from_millis(millis),
    )
}

#[test]
fn dmx_preempts_autonomous_playback_and_unchanged_packets_refresh_its_deadline() {
    let output = OutputId::new();
    let mut state =
        MediaState::with_outputs(vec![OutputState::new(output, LayerPersonality::TwoLayers)]);
    assert_eq!(
        apply(
            &mut state,
            &command(output, CommandSource::Scheduler, 0, true)
        ),
        Applied::Changed
    );
    let generation = state.output(output).unwrap().ownership.generation;
    let dmx = |millis| {
        Command::new(
            CommandKind::SetLayerDimmer {
                output,
                layer: 0,
                dimmer: 0.5,
            },
            CommandSource::ArtNet,
            Timestamp::from_millis(millis),
        )
    };
    apply(&mut state, &dmx(100));
    assert!(!state.output(output).unwrap().ownership.scheduler_active);
    assert!(state.output(output).unwrap().ownership.generation > generation);
    apply(&mut state, &dmx(9000));
    assert_eq!(
        apply(
            &mut state,
            &command(output, CommandSource::Scheduler, 18999, true)
        ),
        Applied::RejectedNotOwner
    );
    assert_eq!(
        apply(
            &mut state,
            &command(output, CommandSource::Scheduler, 19000, true)
        ),
        Applied::Changed
    );
}

#[test]
fn a_manual_owner_blocks_scheduler_writes_and_a_failed_batch_changes_nothing() {
    let output = OutputId::new();
    let mut state =
        MediaState::with_outputs(vec![OutputState::new(output, LayerPersonality::TwoLayers)]);
    apply(
        &mut state,
        &command(output, CommandSource::Scheduler, 0, true),
    );
    apply(
        &mut state,
        &Command::new(
            CommandKind::TakeOverPlayback {
                output,
                take_over: true,
            },
            CommandSource::Web,
            Timestamp::ZERO,
        ),
    );
    assert!(!state.output(output).unwrap().ownership.scheduler_active);
    assert_eq!(
        apply(
            &mut state,
            &command(output, CommandSource::Scheduler, 20000, true)
        ),
        Applied::RejectedNotOwner
    );
    let before = state.clone();
    let commands = [
        Command::new(
            CommandKind::SetLayerDimmer {
                output,
                layer: 0,
                dimmer: 0.4,
            },
            CommandSource::Web,
            Timestamp::ZERO,
        ),
        Command::new(
            CommandKind::SetLayerDimmer {
                output,
                layer: 99,
                dimmer: 0.2,
            },
            CommandSource::Web,
            Timestamp::ZERO,
        ),
    ];
    assert_eq!(
        crate::state::reduce_commands(&state, &commands),
        Err(Applied::RejectedUnknownLayer)
    );
    assert_eq!(state, before);
}

#[test]
fn a_scheduler_cannot_write_before_acquisition_or_use_a_shorter_dmx_lease() {
    let output = OutputId::new();
    let mut state =
        MediaState::with_outputs(vec![OutputState::new(output, LayerPersonality::TwoLayers)]);
    let write = Command::new(
        CommandKind::SetLayerDimmer {
            output,
            layer: 0,
            dimmer: 0.2,
        },
        CommandSource::Scheduler,
        Timestamp::ZERO,
    );
    assert_eq!(apply(&mut state, &write), Applied::RejectedNotOwner);
    apply(
        &mut state,
        &Command::new(write.kind, CommandSource::Sacn, Timestamp::ZERO),
    );
    let acquire = Command::new(
        CommandKind::SetSchedulerOwnership {
            output,
            active: true,
            dmx_silence_millis: 1,
        },
        CommandSource::Scheduler,
        Timestamp::from_millis(2499),
    );
    assert_eq!(apply(&mut state, &acquire), Applied::RejectedNotOwner);
}

#[test]
fn autonomous_playback_reclaims_usable_homes_after_an_empty_desk_universe() {
    let output = OutputId::new();
    let mut state =
        MediaState::with_outputs(vec![OutputState::new(output, LayerPersonality::TwoLayers)]);
    let frame =
        crate::personality::decode::frame(LayerPersonality::TwoLayers, 1, &vec![0; 512]).unwrap();
    apply(
        &mut state,
        &Command::new(
            CommandKind::SetDmxFrame {
                output,
                frame: Box::new(frame),
            },
            CommandSource::ArtNet,
            Timestamp::ZERO,
        ),
    );
    assert_eq!(state.output(output).unwrap().master.scale_x, -4.0);
    apply(
        &mut state,
        &command(output, CommandSource::Scheduler, 10_000, true),
    );
    let restored = state.output(output).unwrap();
    assert_eq!(restored.master.scale_x, 1.0);
    assert_eq!(restored.layers[0].scale_x, 1.0);
    assert!(restored.ownership.scheduler_active);
}

#[test]
fn local_dmx_scales_the_authored_master_without_owning_playback_and_expires() {
    let output = OutputId::new();
    let mut state =
        MediaState::with_outputs(vec![OutputState::new(output, LayerPersonality::TwoLayers)]);
    let at = Timestamp::from_millis;
    let master = |source, millis, dimmer| {
        Command::new(
            CommandKind::SetMasterControls {
                output,
                controls: Box::new(crate::command::MasterControls {
                    dimmer: Some(dimmer),
                    ..Default::default()
                }),
            },
            source,
            at(millis),
        )
    };
    apply(
        &mut state,
        &command(output, CommandSource::Scheduler, 0, true),
    );
    apply(&mut state, &master(CommandSource::Scheduler, 10, 0.8));
    let generation = state.output(output).unwrap().ownership.generation;
    apply(
        &mut state,
        &Command::new(
            CommandKind::SetDmxMasterDimmer {
                output,
                dimmer: 0.25,
            },
            CommandSource::ArtNet,
            at(100),
        ),
    );
    let authored = state.output(output).unwrap();
    assert!(authored.ownership.scheduler_active);
    assert_eq!(authored.ownership.generation, generation);
    assert_eq!(authored.ownership.dmx, None);
    assert_eq!(authored.master.dimmer, 0.8);
    assert_eq!(authored.effective_master(at(100)).dimmer, 0.2);
    apply(&mut state, &master(CommandSource::Scheduler, 200, 0.4));
    let authored = state.output(output).unwrap();
    assert_eq!(authored.effective_master(at(2599)).dimmer, 0.1);
    assert_eq!(authored.effective_master(at(2600)).dimmer, 0.4);

    apply(
        &mut state,
        &Command::new(
            CommandKind::TakeOverPlayback {
                output,
                take_over: true,
            },
            CommandSource::Web,
            at(250),
        ),
    );
    apply(&mut state, &master(CommandSource::Web, 250, 0.6));
    assert_eq!(
        state
            .output(output)
            .unwrap()
            .effective_master(at(250))
            .dimmer,
        0.6
    );
}
