import { initialFeedbackState, type FeedbackState } from "./types";

interface Control {
	kind: "control";
	value: {
		selected: boolean;
		error?: boolean;
		effective_bpm?: number;
		enabled: boolean;
		lamp: string;
		text?: string;
		resolved_rgb?: number[];
		value?: number;
	};
}

export type NativeFrame =
	| { type: "feedback_snapshot"; body: { controls: Record<string, Control> } }
	| {
			type: "feedback_delta";
			body: { changes: Array<{ control_id: string; value: Control | null }> };
	  }
	| { type: "error" | "disconnected"; detail: string };

// Apply one frame in one reducer pass. A full snapshot replaces every lamp,
// including controls that disappeared during a reconnect or layout change.
export function reduceNative(
	previous: FeedbackState,
	frame: NativeFrame,
): FeedbackState {
	if (frame.type !== "feedback_snapshot" && frame.type !== "feedback_delta")
		return previous;
	const full = frame.type === "feedback_snapshot";
	const source = full ? initialFeedbackState : previous;
	const controls = full
		? frame.body?.controls
		: Array.isArray(frame.body?.changes)
			? Object.fromEntries(
					frame.body.changes
						.filter((x) => x?.control_id)
						.map((x) => [x.control_id, x.value]),
				)
			: null;
	if (!controls) return previous;
	const next = {
		...source,
		connected: true,
		lamps: { ...source.lamps },
		levels: { ...source.levels },
		highlight: { ...source.highlight },
		fades: { ...source.fades },
		speedBpms: { ...source.speedBpms },
	};
	const page = Number(
		controls["programmer-page-up"]?.value?.text ??
			controls["programmer-page-down"]?.value?.text,
	);
	if (Number.isInteger(page) && page >= 1 && page <= 99) next.page = page;
	for (const [id, control] of Object.entries(controls)) {
		const value = control?.kind === "control" ? control.value : null;
		const level = Number.isFinite(value?.value) ? Number(value?.value) : 0;
		const selected = value?.selected === true;
		if (id === "programmer-align") next.alignActive = selected;
		if (id === "programmer-record") next.updateArmed = selected;
		if (id === "highlight-toggle") {
			next.highlight.active = selected;
			next.lamps.highlight = {
				color: selected ? "#27c4d8" : "#25303a",
				state: selected ? "on" : "off",
			};
		}
		if (id === "highlight-previous")
			next.highlight.canPrevious = value?.enabled === true;
		if (id === "highlight-next")
			next.highlight.canNext = value?.enabled === true;
		if (/^programmer-(prog|cue|release)-fade$/u.test(id))
			next.fades[id.slice("programmer-".length)] = level;
		const speed = /^speed-group-([1-5])-encoder$/u.exec(id);
		if (speed) {
			const bpm = Math.round((1 + 998 * level) * 10000) / 10000;
			next.speedBpms[Number(speed[1])] = bpm;
			next.lamps[`speed/${speed[1]}`] = {
				bpm: Number.isFinite(value?.effective_bpm) ? value?.effective_bpm : bpm,
				color: "rgb(0 191 242)",
				state: selected ? "on" : "off",
			};
		}
		const pb = /^page-playback-(\d+)-(fader|button-([123]))$/u.exec(id);
		if (!pb) continue;
		const address = `${next.page}/${pb[1]}`;
		if (pb[2] === "fader") next.levels[address] = level;
		else
			next.lamps[`${address}/${pb[3]}`] = {
				color: Array.isArray(value?.resolved_rgb)
					? `rgb(${value.resolved_rgb.join(" ")})`
					: "#25303a",
				state:
					value?.lamp === "on"
						? "on"
						: value?.lamp === "blink_fast"
							? "fast"
							: value?.lamp === "blink_slow"
								? "slow"
								: "off",
			};
	}
	return next;
}
