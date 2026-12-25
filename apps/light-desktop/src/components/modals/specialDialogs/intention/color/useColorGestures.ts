import { immediateParameterTiming } from "../../../../control/parameterControls/parameterValueMutations";
import { useEffect, useRef, useState } from "react";
import { colorAdoptionNotice } from "../../../../../features/familyEncoders/colorAdoptionNotice";
import { useFamilyEncodersContext } from "../../../../../features/familyEncoders/FamilyEncodersProvider";
import {
	type ColorComponentChange,
	type ColorGestureChange,
	createColorGestureSession,
} from "../../../../../features/programmerValues/familyGestureFamilies";
import {
	attachGestureWindowGuards,
	type FamilyGestureCancelReason,
	type FamilyGestureHandle,
	type FamilyGestureSession,
} from "../../../../../features/programmerValues/familyGestureSession";
import { familyGestureWriter } from "../../../../control/parameterControls/familyEncoders/useFamilyEncoderBinding";
import type {
	RangeGesture,
	RangeGestureCallbacks,
	RangeGestureCancelReason,
} from "../HorizontalRangeFader";
import type { ColorDialogLane } from "./useColorDialogLane";

/** The pickers' cancel reasons in the family session's vocabulary. */
export function familyCancelReason(
	reason: RangeGestureCancelReason,
): FamilyGestureCancelReason {
	return reason === "external" ? "superseded" : reason;
}

export interface ColorGestures extends Required<RangeGestureCallbacks> {
	/** Sends one change sample of the gesture that started with `gesture`. */
	change(gesture: RangeGesture, components: readonly ColorComponentChange[]): void;
	/**
	 * Keep the local draft while a contact is held or its edits await acknowledgement.
	 * The displayed projection can arrive after the write response.
	 */
	settling: boolean;
}

interface ColorContact {
	handle: FamilyGestureHandle<ColorGestureChange>;
	sending: boolean;
	waiting?: readonly ColorComponentChange[];
}

/**
 * One Color `FamilyGestureSession` for the open dialog (TL-556 Color builder).
 *
 * Every picker or fader gesture becomes one family gesture on the lane it started on, with a
 * fresh Undo group, the selection's displayed-source lease and exactly one Finish. A gesture
 * with no applicable selection never starts: it is a quiet no-op that sends nothing.
 */
export function useColorGestures(
	lane: ColorDialogLane,
	onDisplayedSourceHold: () => void,
): ColorGestures {
	const context = useFamilyEncodersContext();
	const latest = useRef({ lane, context, onDisplayedSourceHold });
	latest.current = { lane, context, onDisplayedSourceHold };
	const [session, setSession] = useState<FamilyGestureSession<ColorGestureChange> | null>(null);
	const handles = useRef(new Map<number, ColorContact>());
	const nextId = useRef(1);
	const outstanding = useRef(0);
	const [settling, setSettling] = useState(false);
	useEffect(() => {
		const created = createColorGestureSession({
			writerFor: (name) =>
				familyGestureWriter(latest.current.lane.writers[name]),
			// The covering lease of the dialog's Color fixtures, never merely the newest.
			displayedSource: (name) =>
				latest.current.context?.readouts.displayedSource(
					name,
					latest.current.lane.colorFixtureIds,
				) ?? null,
			onDisplayedSourceHold: () => latest.current.onDisplayedSourceHold(),
			// TL-554: the explicit-start notice and the reported adoption.
			// Leaving Preload mid-gesture continues the motion on the Normal Programmer.
			currentLane: () => latest.current.lane.lane,
			laneTiming: (name) => (name === "normal" ? immediateParameterTiming() : null),
			onHold: (_lane, reason) => colorAdoptionNotice.held(reason),
			onOutcome: (_lane, outcome) => colorAdoptionNotice.outcome(outcome),
			// Writer and transport failures surface through the lane writer's own error
			// projection; a local refusal is a programming error the tests pin down.
			onError: () => undefined,
		});
		const detach = attachGestureWindowGuards(created);
		const open = handles.current;
		setSession(created);
		return () => {
			detach();
			created.dispose();
			open.clear();
			setSession((current) => (current === created ? null : current));
		};
	}, []);
	const contactOf = (gesture: RangeGesture) =>
		typeof gesture.id === "number" ? handles.current.get(gesture.id) : undefined;
	// All pointer samples from one picker are absolute. Keep at most one waiting
	// position while the lane writer is busy, even during a very long drag.
	const send = (contact: ColorContact, components: readonly ColorComponentChange[]) => {
		const sent = contact.handle.change({ components });
		if (!sent) return;
		contact.sending = true;
		outstanding.current += 1;
		setSettling(true);
		void sent.then(() => {
			contact.sending = false;
			outstanding.current -= 1;
			const next = contact.waiting;
			contact.waiting = undefined;
			if (next && contact.handle.isOpen) send(contact, next);
			if (!outstanding.current && !handles.current.size) setSettling(false);
		});
	};
	return {
		onGestureStart() {
			const { lane: target } = latest.current;
			const hasTargets = target.colorFixtureIds.length > 0 || Boolean(target.groupId);
			if (!session || !target.lane || !hasTargets) return undefined;
			const handle = session.start({
				lane: target.lane,
				fixtureIds: target.groupId ? [] : target.colorFixtureIds,
				groupId: target.groupId,
				timing: target.timing,
				colorAdoption: colorAdoptionNotice.semanticInput(),
			});
			if (!handle) return undefined;
			const id = nextId.current++;
			handles.current.set(id, { handle, sending: false });
			handle.addProducerStop(() => {
				handles.current.delete(id);
				if (!outstanding.current && !handles.current.size) setSettling(false);
			});
			return id;
		},
		settling,
		change(gesture, components) {
			const contact = contactOf(gesture);
			if (!contact?.handle.isOpen || !components.length) return;
			if (gesture.source === "pointer" && contact.sending) {
				contact.waiting = components;
			} else send(contact, components);
		},
		onGestureEnd(gesture) {
			const contact = contactOf(gesture);
			if (!contact) return;
			// Admit the endpoint before Finish, even if a new touch follows immediately.
			// The lane writer preserves order, Undo identity and the displayed source.
			if (contact.waiting) send(contact, contact.waiting);
			contact.waiting = undefined;
			contact.handle.commit();
		},
		onGestureCancel(gesture, reason) {
			contactOf(gesture)?.handle.cancel(familyCancelReason(reason));
		},
	};
}
