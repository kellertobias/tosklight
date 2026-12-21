import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";
import { COMMAND_HOLD_MS } from "../programmerKeypad";

/** A held or cancelled key must never send a tap when its release arrives. */
export class CommandPress {
	private timer: number | null = null;
	private shifted: boolean | null = null;
	private suppressTap = false;

	down(shifted: boolean, delay: number, hold: (shifted: boolean) => void) {
		if (this.shifted !== null) return;
		this.shifted = shifted;
		this.suppressTap = false;
		this.timer = window.setTimeout(() => {
			this.timer = null;
			this.suppressTap = true;
			hold(shifted);
		}, delay);
	}

	stopTimer() {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = null;
	}

	leave() {
		// Touch browsers can deliver pointerleave between pointerup and click.
		if (this.timer !== null || this.suppressTap) this.cancel();
	}

	cancel() {
		this.stopTimer();
		if (this.shifted !== null) this.suppressTap = true;
		this.shifted = null;
	}

	/** Keyboard releases require a press. A native click can also activate by itself. */
	complete(tap: (shifted: boolean) => void, clickShift?: boolean) {
		this.stopTimer();
		const shifted = this.shifted ?? clickShift;
		this.shifted = null;
		const suppressed = this.suppressTap;
		this.suppressTap = false;
		if (!suppressed && shifted !== undefined) tap(shifted);
	}
}

export function useCommandPress(
	tap: (shifted: boolean) => void,
	hold?: (shifted: boolean) => void,
	shifted = false,
	delay = COMMAND_HOLD_MS,
	enabled = true,
) {
	const press = useRef(new CommandPress()).current;
	const canHold = enabled && Boolean(hold);
	useEffect(() => {
		if (!canHold) return;
		const cancel = () => press.cancel();
		window.addEventListener("blur", cancel);
		return () => {
			window.removeEventListener("blur", cancel);
			cancel();
		};
	}, [canHold, press]);
	return {
		onPointerDown(event: PointerEvent<HTMLButtonElement>) {
			if (!enabled || !hold || event.button > 0) return;
			// A hold may open an overlay that consumes pointerup and click.
			press.cancel();
			press.down(shifted || Boolean(event.shiftKey), delay, hold);
		},
		onPointerUp: () => press.stopTimer(),
		onPointerCancel: () => press.cancel(),
		onPointerLeave: () => press.leave(),
		onContextMenu(event: MouseEvent<HTMLButtonElement>) {
			if (hold) event.preventDefault();
		},
		onClick(event: MouseEvent<HTMLButtonElement>) {
			if (enabled) press.complete(tap, shifted || event.shiftKey);
		},
	};
}
