use super::*;
use crate::{
    ActionContext, ActionEnvelope, ActionSource, ApplicationEvent, EventBus, EventCapability,
    EventFilter, EventObject, EventReplay, ProgrammingEvent, SubscriptionDelivery,
    SubscriptionOptions,
};
use light_core::{FixtureId, SessionId};
use light_programmer::command_line::{CommandKey, CommandKeyPhase};
use light_programmer::{
    HighlightRegistry, ProgrammerAlignmentMode, ProgrammerRegistry, ProgrammerSelection,
};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use uuid::Uuid;

#[path = "live_state_tests/capture_mode.rs"]
mod capture_mode;
#[path = "live_state_tests/group_recording.rs"]
mod group_recording;
mod key_edges;
#[path = "live_state_tests/lifecycle.rs"]
mod lifecycle;
#[path = "live_state_tests/lifecycle_preload_activity.rs"]
mod lifecycle_preload_activity;
#[path = "live_state_tests/lifecycle_publication.rs"]
mod lifecycle_publication;
#[path = "live_state_tests/preload_lifecycle.rs"]
mod preload_lifecycle;
#[path = "live_state_tests/preload_playback_queue.rs"]
mod preload_playback_queue;
#[path = "live_state_tests/preload_values_actions.rs"]
mod preload_values_actions;
#[path = "live_state_tests/preset_recall.rs"]
mod preset_recall;
#[path = "live_state_tests/preset_recording.rs"]
mod preset_recording;
#[path = "live_state_tests/priority.rs"]
mod priority;
#[path = "live_state_tests/replacement_publication.rs"]
mod replacement_publication;
#[path = "live_state_tests/routing.rs"]
mod routing;
#[path = "live_state_tests/selection_refresh.rs"]
mod selection_refresh;
#[path = "live_state_tests/values.rs"]
mod values;
#[path = "live_state_tests/values_actions.rs"]
mod values_actions;

#[derive(Default)]
struct LivePorts {
    authorization_error: Mutex<Option<crate::ActionError>>,
    preload_error: Mutex<Option<String>>,
    selection: Mutex<Vec<FixtureId>>,
    reconciled_selection: Mutex<Option<Vec<FixtureId>>>,
    reconciliations: Mutex<Vec<ProgrammingReconciliation>>,
    persisted_operations: Mutex<Vec<&'static str>>,
    registry: Option<ProgrammerRegistry>,
}

impl ProgrammingPorts for LivePorts {
    fn authorize(&self, _context: &ActionContext) -> Result<(), crate::ActionError> {
        self.authorization_error.lock().clone().map_or(Ok(()), Err)
    }

    fn execute(
        &self,
        programmers: &ProgrammerRegistry,
        context: &ActionContext,
        command: &str,
        _policy: ExecutionPolicy,
    ) -> ProgrammingExecution {
        if command == "SELECT"
            && let Some(session) = context.session_id.map(SessionId)
        {
            programmers.select(session, self.selection.lock().iter().copied());
        }
        ProgrammingExecution::Accepted {
            applied: 1,
            warning: None,
            replayed: false,
        }
    }

    fn persist(&self, _context: &ActionContext, operation: &'static str) -> Option<String> {
        self.persisted_operations.lock().push(operation);
        None
    }

    fn reconcile(&self, context: &ActionContext, reason: ProgrammingReconciliation) {
        self.reconciliations.lock().push(reason);
        let Some(selection) = self.reconciled_selection.lock().clone() else {
            return;
        };
        let (Some(registry), Some(session)) =
            (self.registry.as_ref(), context.session_id.map(SessionId))
        else {
            return;
        };
        registry.select(session, selection);
    }

    fn commit_preload(&self, _context: &ActionContext) -> Result<Option<String>, String> {
        self.preload_error.lock().clone().map_or(Ok(None), Err)
    }
}

struct LiveSetup {
    events: EventBus,
    highlight: Arc<HighlightRegistry>,
    service: ProgrammingService,
    context: ActionContext,
    ports: LivePorts,
}

impl LiveSetup {
    fn new(retention: usize) -> Self {
        let registry = ProgrammerRegistry::default();
        let desk = Uuid::new_v4();
        let session = SessionId::new();
        registry.start(session);
        assert!(registry.attach_command_context(session, SessionId(desk)));
        let events = EventBus::new(retention);
        let highlight = Arc::new(HighlightRegistry::default());
        let service =
            ProgrammingService::new(registry.clone(), events.clone(), Arc::clone(&highlight));
        Self {
            events,
            highlight,
            service,
            context: ActionContext::operator(desk, session.0, ActionSource::UserInterface),
            ports: LivePorts {
                registry: Some(registry),
                ..LivePorts::default()
            },
        }
    }

    fn handle(&self, command: ProgrammingCommand) -> ProgrammingResult {
        self.service
            .handle(
                ActionEnvelope {
                    context: self.context.clone(),
                    command,
                },
                &self.ports,
            )
            .unwrap()
    }

    fn press(&self, key: CommandKey) -> ProgrammingResult {
        self.handle(ProgrammingCommand::ApplyKey {
            key,
            phase: CommandKeyPhase::Press,
            gesture: None,
            execute_policy: ExecutionPolicy::AtomicProgrammer,
        })
    }

    fn command_filter(&self) -> EventFilter {
        EventFilter::for_desk(self.context.desk_id)
            .with_object(EventObject::programming_command_line(self.context.desk_id))
    }

    fn selection_filter(&self) -> EventFilter {
        EventFilter::for_desk(self.context.desk_id)
            .with_object(EventObject::programming_selection(self.context.desk_id))
    }
}

#[test]
fn escape_clear_record_and_legacy_preload_deactivate_align_without_reverting_values() {
    for key in [
        CommandKey::Escape,
        CommandKey::Clear,
        CommandKey::Record,
        CommandKey::Preload,
    ] {
        let setup = LiveSetup::new(8);
        let registry = setup.ports.registry.as_ref().unwrap();
        registry.select(
            SessionId(setup.context.session_id.unwrap()),
            [FixtureId::new()],
        );
        setup
            .service
            .set_alignment(
                &setup.context,
                &setup.ports,
                Some(ProgrammerAlignmentMode::Left),
            )
            .unwrap();

        let cursor = setup.events.latest_sequence();

        setup.press(key);

        assert!(
            registry
                .alignment(SessionId(setup.context.session_id.unwrap()))
                .is_none(),
            "{key:?} must deactivate Align",
        );
        let EventReplay::Events(events) = setup.events.replay(
            cursor,
            &EventFilter::default()
                .with_object(EventObject::programming_alignment(setup.context.desk_id)),
        ) else {
            panic!("Align events retained")
        };
        assert_eq!(events.len(), 1, "{key:?} publishes committed Off once");
        let ApplicationEvent::Programming(ProgrammingEvent::InteractionChanged(change)) =
            &events[0].payload
        else {
            panic!("interaction")
        };
        assert_eq!(change.alignment().unwrap().mode, None);
    }
}

#[test]
fn rejected_preload_go_keeps_align_projection_and_emits_no_off() {
    let setup = LiveSetup::new(16);
    let registry = setup.ports.registry.as_ref().unwrap();
    let session = SessionId(setup.context.session_id.unwrap());
    registry.select(session, [FixtureId::new()]);
    registry.arm_preload(session, false);
    setup
        .service
        .set_alignment(
            &setup.context,
            &setup.ports,
            Some(ProgrammerAlignmentMode::Left),
        )
        .unwrap();
    let before = registry.alignment_projection();
    let cursor = setup.events.latest_sequence();
    *setup.ports.preload_error.lock() = Some("test commit failure".into());
    let result = setup.press(CommandKey::Preload);
    assert!(matches!(
        result.outcome,
        ProgrammingOutcome::Rejected { .. }
    ));
    assert_eq!(registry.alignment_projection(), before);
    let EventReplay::Events(events) = setup.events.replay(
        cursor,
        &EventFilter::default()
            .with_object(EventObject::programming_alignment(setup.context.desk_id)),
    ) else {
        panic!("Align events retained")
    };
    assert!(events.is_empty());
}

#[test]
fn committed_show_boundary_publishes_off_even_when_topology_and_selection_are_unchanged() {
    let setup = LiveSetup::new(16);
    let registry = setup.ports.registry.as_ref().unwrap();
    let session = SessionId(setup.context.session_id.unwrap());
    registry.select(session, [FixtureId::new()]);
    setup
        .service
        .set_alignment(
            &setup.context,
            &setup.ports,
            Some(ProgrammerAlignmentMode::Left),
        )
        .unwrap();
    let selected = registry.selection(session);
    let before = registry.alignment_projection();
    let cursor = setup.events.latest_sequence();
    setup
        .service
        .run_value_gesture_boundary(&setup.context, || {
            setup.service.run_selection_refresh(&setup.context, || ());
        });
    assert_eq!(registry.selection(session), selected);
    let after = registry.alignment_projection();
    assert_eq!(after.mode, None);
    assert!(after.revision > before.revision);
    let EventReplay::Events(events) = setup.events.replay(
        cursor,
        &EventFilter::default()
            .with_object(EventObject::programming_alignment(setup.context.desk_id)),
    ) else {
        panic!("Align events retained")
    };
    assert_eq!(events.len(), 1);
}

#[test]
fn handle_publishes_one_sparse_authoritative_change_per_interaction() {
    let setup = LiveSetup::new(8);
    let first = setup.press(CommandKey::Digit(1));
    assert_eq!(first.interaction_event_sequence, Some(1));

    let fixtures = [FixtureId::new(), FixtureId::new()];
    setup.ports.selection.lock().extend(fixtures);
    let selected = setup.handle(ProgrammingCommand::Execute {
        command: Some("SELECT".into()),
        policy: ExecutionPolicy::AtomicProgrammer,
        origin: CommandOrigin::CommandLine,
    });
    assert_eq!(selected.interaction_event_sequence, Some(2));

    let EventReplay::Events(events) = setup.events.replay(
        0,
        &EventFilter::for_desk(setup.context.desk_id).with_capability(EventCapability::Desk),
    ) else {
        panic!("retained interaction events should be replayable")
    };
    assert_eq!(events.len(), 2);
    let ApplicationEvent::Programming(ProgrammingEvent::InteractionChanged(command_change)) =
        &events[0].payload
    else {
        panic!("expected a typed Programming interaction event")
    };
    assert!(command_change.command_line().is_some());
    assert!(command_change.selection().is_none());
    let ApplicationEvent::Programming(ProgrammingEvent::InteractionChanged(change)) =
        &events[1].payload
    else {
        panic!("expected a typed Programming interaction event")
    };
    assert_eq!(change.desk_id(), setup.context.desk_id);
    assert_eq!(change.command_line().unwrap().visible_text(), "FIXTURE");
    assert_eq!(change.selection().unwrap().selected, fixtures);
    let EventReplay::Events(selection_events) = setup.events.replay(0, &setup.selection_filter())
    else {
        panic!("selection changes should be independently routable")
    };
    assert_eq!(selection_events.len(), 1);
    let EventReplay::Events(command_events) = setup.events.replay(0, &setup.command_filter())
    else {
        panic!("command-line changes should be independently routable")
    };
    assert_eq!(command_events.len(), 2);
    assert_eq!(
        events[1].correlation_id,
        Some(selected.context.correlation_id)
    );
}

#[test]
fn unchanged_command_does_not_publish_and_replay_keeps_the_original_cursor() {
    let mut setup = LiveSetup::new(8);
    setup.context = setup.context.clone().with_request_id("release-1");
    let command = ProgrammingCommand::ApplyKey {
        key: CommandKey::Digit(1),
        phase: CommandKeyPhase::Release,
        gesture: None,
        execute_policy: ExecutionPolicy::AtomicProgrammer,
    };
    let first = setup.handle(command.clone());
    let replay = setup.handle(command);

    assert_eq!(first.interaction_event_sequence, None);
    assert_eq!(replay.interaction_event_sequence, None);
    assert!(replay.replayed);
    assert_eq!(setup.events.latest_sequence(), 0);
}

#[test]
fn snapshot_cursor_repairs_a_gap_without_missing_the_next_change() {
    let setup = LiveSetup::new(1);
    setup.press(CommandKey::Digit(1));
    setup.press(CommandKey::Digit(2));
    let subscription = setup.events.subscribe(
        setup.command_filter(),
        SubscriptionOptions {
            after_sequence: Some(0),
            ..SubscriptionOptions::default()
        },
    );
    assert!(matches!(
        subscription.try_next(),
        Some(SubscriptionDelivery::Gap(_))
    ));

    let snapshot = setup
        .service
        .snapshot(&setup.context, &setup.ports)
        .unwrap();
    assert_eq!(snapshot.event_sequence, 2);
    assert_eq!(snapshot.interaction.command_line.visible_text(), "F12");
    subscription
        .repair_from_snapshot(snapshot.event_sequence)
        .unwrap();

    let result = setup.press(CommandKey::Plus);
    assert_eq!(result.interaction_event_sequence, Some(3));
    assert!(matches!(
        subscription.try_next(),
        Some(SubscriptionDelivery::Event(event)) if event.sequence == 3
    ));
}

#[test]
fn final_change_is_captured_after_selection_reconciliation() {
    let setup = LiveSetup::new(8);
    let initial = [FixtureId::new(), FixtureId::new()];
    let reconciled = vec![initial[1]];
    setup.ports.selection.lock().extend(initial);
    *setup.ports.reconciled_selection.lock() = Some(reconciled.clone());

    let result = setup.handle(ProgrammingCommand::Execute {
        command: Some("SELECT".into()),
        policy: ExecutionPolicy::AtomicProgrammer,
        origin: CommandOrigin::CommandLine,
    });
    let EventReplay::Events(events) = setup.events.replay(0, &setup.selection_filter()) else {
        panic!("the final selection change should be replayable")
    };
    assert_eq!(events.len(), 1);
    let ApplicationEvent::Programming(ProgrammingEvent::InteractionChanged(change)) =
        &events[0].payload
    else {
        panic!("expected a typed Programming interaction event")
    };
    assert_eq!(change.selection().unwrap().selected, reconciled);
    assert_eq!(
        result.selection_revision,
        change.selection().unwrap().revision
    );
    assert_eq!(
        *setup.ports.reconciliations.lock(),
        vec![ProgrammingReconciliation::SelectionChanged]
    );
}

#[test]
fn external_interaction_publishes_the_final_state_even_when_adapter_output_is_an_error() {
    let setup = LiveSetup::new(8);
    let session = SessionId(setup.context.session_id.unwrap());
    let registry = setup.ports.registry.as_ref().unwrap();
    let first = FixtureId::new();
    let final_fixture = FixtureId::new();

    let completed = setup
        .service
        .run_external_interaction(&setup.context, &setup.ports, || {
            registry.select(session, [first]);
            registry.select(session, [final_fixture]);
            Err::<(), _>("adapter persistence failed")
        })
        .unwrap();

    assert_eq!(completed.output, Err("adapter persistence failed"));
    assert_eq!(completed.event_sequence, Some(1));
    let EventReplay::Events(events) = setup.events.replay(0, &setup.selection_filter()) else {
        panic!("the external interaction event should be replayable")
    };
    let ApplicationEvent::Programming(ProgrammingEvent::InteractionChanged(change)) =
        &events[0].payload
    else {
        panic!("expected a typed Programming interaction event")
    };
    assert_eq!(change.selection().unwrap().selected, vec![final_fixture]);
    assert_eq!(events[0].correlation_id, Some(setup.context.correlation_id));
    assert_eq!(
        events[0].source,
        crate::EventSource::Action(ActionSource::UserInterface)
    );
}

#[test]
fn external_interaction_error_without_a_mutation_does_not_publish() {
    let setup = LiveSetup::new(8);

    let completed = setup
        .service
        .run_external_interaction(&setup.context, &setup.ports, || Err::<(), _>("rejected"))
        .unwrap();

    assert_eq!(completed.output, Err("rejected"));
    assert_eq!(completed.event_sequence, None);
    assert_eq!(setup.events.latest_sequence(), 0);
}

#[test]
fn external_interaction_requires_an_operator_session_before_running_adapter_work() {
    let setup = LiveSetup::new(8);
    let context = ActionContext::system(setup.context.desk_id, ActionSource::System);
    let ran = AtomicBool::new(false);

    let error = setup
        .service
        .run_external_interaction(&context, &setup.ports, || {
            ran.store(true, Ordering::Relaxed)
        })
        .unwrap_err();

    assert_eq!(error.kind, crate::ActionErrorKind::Unauthorized);
    assert!(!ran.load(Ordering::Relaxed));
    assert_eq!(setup.events.latest_sequence(), 0);
}

#[test]
fn external_interaction_tolerates_a_session_without_a_live_programmer() {
    // An authenticated operator session whose Programmer authority was released (for example by a
    // short-lived command/OSC transport) while the desk session itself remains open must still run
    // playback and other external interactions. The wrapped operation runs and, with no Programmer
    // state to reconcile, no spurious Programmer change is published. Playback GO/release over the
    // compatibility routes depends on this tolerance.
    let setup = LiveSetup::new(8);
    let context =
        ActionContext::operator(setup.context.desk_id, Uuid::new_v4(), ActionSource::Http);
    let ran = AtomicBool::new(false);

    let result = setup
        .service
        .run_external_interaction(&context, &setup.ports, || {
            ran.store(true, Ordering::Relaxed)
        });

    assert!(
        result.is_ok(),
        "external interaction should run without a live programmer"
    );
    assert!(ran.load(Ordering::Relaxed));
    assert_eq!(setup.events.latest_sequence(), 0);
}

#[test]
fn external_interaction_authorizes_before_running_adapter_work() {
    let setup = LiveSetup::new(8);
    *setup.ports.authorization_error.lock() = Some(crate::ActionError::new(
        crate::ActionErrorKind::Forbidden,
        "forged action context",
    ));
    let ran = AtomicBool::new(false);

    let error = setup
        .service
        .run_external_interaction(&setup.context, &setup.ports, || {
            ran.store(true, Ordering::Relaxed)
        })
        .unwrap_err();

    assert_eq!(error.kind, crate::ActionErrorKind::Forbidden);
    assert!(!ran.load(Ordering::Relaxed));
    assert_eq!(setup.events.latest_sequence(), 0);
}

#[test]
fn preload_capture_reconciliation_is_included_in_the_same_final_event() {
    let setup = LiveSetup::new(8);
    let fixture = FixtureId::new();
    *setup.ports.reconciled_selection.lock() = Some(vec![fixture]);

    let result = setup.handle(ProgrammingCommand::Preload {
        capture_programmer: false,
    });
    let EventReplay::Events(events) = setup.events.replay(0, &setup.selection_filter()) else {
        panic!("the reconciled PRELOAD selection should be replayable")
    };
    assert_eq!(events.len(), 1);
    let ApplicationEvent::Programming(ProgrammingEvent::InteractionChanged(change)) =
        &events[0].payload
    else {
        panic!("expected a typed Programming interaction event")
    };
    assert_eq!(change.selection().unwrap().selected, vec![fixture]);
    assert_eq!(result.interaction_event_sequence, Some(events[0].sequence));
    assert_eq!(
        *setup.ports.reconciliations.lock(),
        vec![ProgrammingReconciliation::CaptureModeChanged]
    );
}

#[test]
fn external_interaction_and_handle_share_the_private_desk_gate() {
    let setup = LiveSetup::new(8);
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let service = setup.service.clone();
    let context = setup.context.clone();
    let registry = setup.ports.registry.as_ref().unwrap().clone();
    let session = SessionId(context.session_id.unwrap());
    let fixture = FixtureId::new();
    let operation = thread::spawn(move || {
        service.run_external_interaction(&context, &LivePorts::default(), || {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            registry.select(session, [fixture]);
        })
    });
    entered_rx.recv().unwrap();

    let worker_service = setup.service.clone();
    let worker_context = setup.context.clone();
    let worker = thread::spawn(move || {
        worker_service.handle(
            ActionEnvelope {
                context: worker_context,
                command: ProgrammingCommand::ApplyKey {
                    key: CommandKey::Digit(1),
                    phase: CommandKeyPhase::Press,
                    gesture: None,
                    execute_policy: ExecutionPolicy::AtomicProgrammer,
                },
            },
            &LivePorts::default(),
        )
    });
    assert_eq!(setup.events.latest_sequence(), 0);
    release_tx.send(()).unwrap();

    let completed = operation.join().unwrap().unwrap();
    let result = worker.join().unwrap().unwrap();
    assert_eq!(completed.event_sequence, Some(1));
    assert_eq!(result.interaction_event_sequence, Some(3));
}

#[test]
fn service_shares_the_injected_highlight_registry() {
    let setup = LiveSetup::new(8);
    assert!(Arc::ptr_eq(
        setup.service.highlight_registry(),
        &setup.highlight
    ));
}
