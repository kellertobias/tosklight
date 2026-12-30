import type { PlaybackProjection } from "./contracts";
import type { PlaybackRuntimeStore } from "./store";

function faderPosition(projection: PlaybackProjection | undefined) {
	switch (projection?.target) {
		case "cue_list":
			return projection.runtime?.fader_position;
		case "group":
			return projection.fader_position;
		case "dynamic":
			return projection.runtime?.fader_value;
		case "grand_master":
			return projection.runtime.level;
	}
}

/**
 * The store and action handlers consume every ordered event immediately.
 * Only the mounted card's paint can wait for a frame. A pending frame never
 * captures an old value, and either end stop flushes it immediately.
 */
export function subscribeSlotDisplay(
	store: PlaybackRuntimeStore,
	snapshot: () => PlaybackProjection | undefined,
	notify: () => void,
) {
	let previous = snapshot();
	let frame: number | null = null;
	function cancelFrame() {
		if (frame !== null) cancelAnimationFrame(frame);
		frame = null;
	}
	const release = store.subscribe(() => {
		const next = snapshot();
		if (next === previous) return;
		const position = faderPosition(next);
		const moving =
			next?.target === previous?.target &&
			position != null && position > 0 && position < 1 &&
			faderPosition(previous) !== position;
		previous = next;
		if (moving && typeof requestAnimationFrame === "function") {
			frame ??= requestAnimationFrame(() => {
				frame = null;
				notify();
			});
			return;
		}
		cancelFrame();
		notify();
	});
	return () => {
		release();
		cancelFrame();
	};
}
