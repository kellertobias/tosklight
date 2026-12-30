import { useEffect, useRef, type PointerEvent } from "react";
import type { NativeStagePane } from "./useNativeStagePane";

type Contact = { x: number; y: number };

function measure(contacts: Map<number, Contact>) {
	if (contacts.size !== 2) return null;
	const [a, b] = contacts.values();
	return {
		x: (a.x + b.x) / 2,
		y: (a.y + b.y) / 2,
		// Avoid huge jumps when two fingertips cross.
		span: Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)),
	};
}

/** Once a pinch starts, neither contact may turn into a pick or orbit on release. */
export function useStagePinch(active: boolean, send: NativeStagePane["send"]) {
	const contacts = useRef(new Map<number, Contact>());
	const baseline = useRef<ReturnType<typeof measure>>(null);
	const frame = useRef<number | null>(null);

	useEffect(() => {
		if (!active) return;
		const reset = () => {
			if (frame.current !== null) cancelAnimationFrame(frame.current);
			frame.current = null;
			contacts.current.clear();
			baseline.current = null;
		};
		window.addEventListener("blur", reset);
		return () => {
			window.removeEventListener("blur", reset);
			reset();
		};
	}, [active]);

	function flush() {
		if (frame.current !== null) cancelAnimationFrame(frame.current);
		frame.current = null;
		const from = baseline.current;
		const to = measure(contacts.current);
		if (!active || !from || !to) return;
		baseline.current = to;
		// Both native views multiply visible distance by 0.9 per wheel notch.
		if (from.span !== to.span) {
			send("zoom", 0, Math.log(from.span / to.span) / Math.log(0.9));
		}
		if (from.x !== to.x || from.y !== to.y) {
			send("pan", to.x - from.x, to.y - from.y);
		}
	}

	return {
		down(event: PointerEvent) {
			if (event.pointerType !== "touch") return false;
			flush();
			contacts.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
			baseline.current = measure(contacts.current);
			return contacts.current.size > 1;
		},
		move(event: PointerEvent) {
			const point = contacts.current.get(event.pointerId);
			if (!point) return;
			point.x = event.clientX;
			point.y = event.clientY;
			// A browser sends separate moves for each contact. Use the complete
			// pair once per frame to avoid spurious zoom during a parallel drag.
			if (baseline.current && frame.current === null) {
				frame.current = requestAnimationFrame(flush);
			}
		},
		end(pointerId: number) {
			if (!contacts.current.has(pointerId)) return;
			flush();
			contacts.current.delete(pointerId);
			baseline.current = measure(contacts.current);
		},
	};
}
