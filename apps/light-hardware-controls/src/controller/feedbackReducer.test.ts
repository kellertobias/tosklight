import { describe, expect, it } from "vitest";
import { feedbackReducer, reduceFeedback } from "./feedbackReducer";
import { initialFeedbackState } from "./types";

describe("hardware feedback reducer", () => {
	it("projects authoritative Align feedback in raw and wrapped OSC formats", () => {
		const address = "/light/main/feedback/programmer/align/active";
		const active = reduceFeedback(initialFeedbackState, {
			address,
			arguments: [{ Bool: true }],
		});
		expect(active.alignActive).toBe(true);
		expect(reduceFeedback(active, { address, arguments: [true] })).toBe(active);
		const off = reduceFeedback(active, { address, arguments: [false] });
		expect(off.alignActive).toBe(false);
		expect(off.highlight).toBe(initialFeedbackState.highlight);
	});
	it("marks the controller connected and projects desk state feedback", () => {
		const page = reduceFeedback(initialFeedbackState, {
			address: "/light/main/feedback/page",
			arguments: [{ Int: 7 }],
		});
		const armed = reduceFeedback(page, {
			address: "/light/main/feedback/update/armed",
			arguments: [{ Bool: true }],
		});

		expect(armed.connected).toBe(true);
		expect(armed.page).toBe(7);
		expect(armed.updateArmed).toBe(true);
	});

	it("keeps canonical Playback feedback separated by page", () => {
		const canonical = reduceFeedback(initialFeedbackState, {
			address: "/light/main/feedback/playback/2/4/fader",
			arguments: [{ Float: 0.625 }],
		});
		const legacy = reduceFeedback(canonical, {
			address: "/light/main/feedback/playback/2/4/button/2",
			arguments: [1, 0.5, 0, "slow"],
		});

		expect(legacy.levels["2/4"]).toBe(0.625);
		expect(legacy.lamps["2/4/2"]).toEqual({
			color: "rgb(255 128 0)",
			state: "slow",
		});
	});

	it("projects highlight availability and the active lamp independently", () => {
		const active = reduceFeedback(initialFeedbackState, {
			address: "/light/main/feedback/highlight/active",
			arguments: [true],
		});
		const withPrevious = reduceFeedback(active, {
			address: "/light/main/feedback/highlight/can-previous",
			arguments: [true],
		});
		const complete = reduceFeedback(withPrevious, {
			address: "/light/main/feedback/highlight/can-next",
			arguments: [true],
		});

		expect(complete.highlight).toEqual({
			active: true,
			canNext: true,
			canPrevious: true,
		});
		expect(complete.lamps.highlight).toEqual({
			color: "#27c4d8",
			state: "on",
		});
	});

	it("projects speed feedback with the exact BPM and beat lamp", () => {
		const state = reduceFeedback(initialFeedbackState, {
			address: "/light/main/feedback/speed-group/3",
			arguments: [128, 0.2, 0.4, 0.8, "fast"],
		});

		expect(state.speedBpms[3]).toBe(128);
		expect(state.lamps["speed/3"]).toEqual({
			bpm: 128,
			color: "rgb(51 102 204)",
			state: "on",
		});
	});

	it("clears stale projections while reconnecting", () => {
		const connected = {
			...initialFeedbackState,
			connected: true,
			page: 9,
			levels: { 2: 0.75 },
		};

		expect(
			feedbackReducer(connected, { type: "connection-requested" }),
		).toEqual(initialFeedbackState);
	});
});

it("keeps the absolute RATE separate from beat lamp tempo on both transports", () => {
	const address = "/light/main/feedback/speed-group/3";
	const rate = reduceFeedback(initialFeedbackState, {
		address: address + "/manual-bpm",
		arguments: [127.5],
	});
	const osc = reduceFeedback(rate, {
		address,
		arguments: [32, 0, 0.75, 0.95, "on"],
	});
	const native = feedbackReducer(initialFeedbackState, {
		type: "native-feedback",
		frame: {
			type: "feedback_snapshot",
			body: {
				controls: {
					"speed-group-3-encoder": {
						kind: "control",
						value: {
							enabled: true,
							selected: true,
							lamp: "on",
							value: (127.5 - 1) / 998,
							effective_bpm: 32,
						},
					},
				},
			},
		},
	});
	for (const state of [osc, native]) {
		expect(state.speedBpms[3]).toBe(127.5);
		expect(state.lamps["speed/3"].bpm).toBe(32);
	}
});

it("does not paint an OSC action name over a playback lamp", () => {
	const address = "/light/main/feedback/playback/1/1/button/1";
	const lit = reduceFeedback(initialFeedbackState, {
		address,
		arguments: [1, 0, 0, "on"],
	});
	expect(lit.lamps["1/1/1"].state).toBe("on");
	expect(
		reduceFeedback(lit, { address: address + "/action", arguments: ["flash"] }),
	).toBe(lit);
});
