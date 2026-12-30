import type { KeyboardEvent, MouseEvent, PointerEvent, SyntheticEvent } from "react";
import {
	canonicalPoolMutationOperation,
	poolMutationTarget,
	type PoolMutationTarget,
} from "../../../features/controlSurfaceInteraction/poolCommandTarget";
import type { PlaybackBankController } from "./controller";

export function playbackMutationTarget(text: string): PoolMutationTarget | null {
	const target = poolMutationTarget(text);
	if (target?.phase !== "destination") return target;
	// A typed, undotted source belongs to the selected desk surface. Do not
	// resolve it on the potentially different surface receiving the tap.
	const address = /^PBK (\d+)(?:\s*\.\s*(\d+))?$/u.exec(target.source);
	if (!address) return null;
	return address[2] ? { ...target, source: `PBK ${address[1]} . ${address[2]}` } : target;
}

// A fader or rotary adjustment must never select (or delete) a playback.
// The encoder's center push is a playback button in its own right.
function isLevelControl(target: EventTarget | null) {
	return target instanceof Element &&
		!target.closest("[data-playback-button-index]") &&
		Boolean(target.closest(".vertical-touch-fader, .hardware-fader, .expanded-playback-fader, .playback-rotary-control"));
}

/** Own the entire button gesture, including held buttons and hardware card selection. */
export function playbackMutationHandlers(
	controller: PlaybackBankController,
	target: PoolMutationTarget,
) {
	const activate = (element: EventTarget | null) => {
		const { activePageNumber, commandLineActions, slots } = controller;
		if (!(element instanceof Element) || activePageNumber == null || !commandLineActions)
			return;
		const position = Number(
			element.closest<HTMLElement>("[data-playback-slot]")?.dataset.playbackSlot,
		);
		const cell = slots.find((slot) => slot.slot === position);
		if (!cell || (target.phase === "source" && !cell.playback)) return;
		const address = `PBK ${activePageNumber} . ${position}`;
		const operation = canonicalPoolMutationOperation(target.operation);
		if (target.phase === "destination") {
			// Occupancy and conflicts are checked by the authoritative command.
			void commandLineActions.execute(`${operation} ${target.source} AT ${address}`);
		} else if (target.operation === "delete") {
			void commandLineActions.execute(`DELETE ${address}`);
		} else {
			void commandLineActions.replace(`${operation} ${address} AT`);
		}
	};
	const block = (event: SyntheticEvent) => {
		if (isLevelControl(event.target)) return false;
		event.preventDefault();
		event.stopPropagation();
		return true;
	};
	return {
		selecting: true,
		block,
		// Cancelling pointer-down can suppress the WebView's touch click.
		pointerDown: (event: PointerEvent) => {
			if (!isLevelControl(event.target)) event.stopPropagation();
		},
		click: (event: MouseEvent) => {
			if (block(event)) activate(event.target);
		},
		keyDown: (event: KeyboardEvent) => {
			if (event.key !== " " && event.key !== "Enter") return;
			if (block(event) && !event.repeat) activate(event.target);
		},
	};
}
