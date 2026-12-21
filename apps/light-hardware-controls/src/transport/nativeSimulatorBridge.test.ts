import { describe, expect, it } from "vitest";
import { simulatorControl, simulatorControls } from "./nativeSimulatorBridge";

describe("native simulator protocol mapping", () => {
	it("emits typed controls rather than OSC addresses", () => {
		expect(simulatorControl("programmer/record", [true, "request"])).toEqual({
			kind: "button",
			control_id: "programmer-record",
			pressed: true,
		});
		expect(simulatorControl("playback/7/3/fader", [0.625])).toEqual({
			kind: "absolute",
			control_id: "page-playback-3-fader",
			value: 0.625,
		});
		expect(simulatorControl("encode/2", ["right"])).toEqual({
			kind: "relative",
			control_id: "encoder-2-secondary",
			delta: 1,
		});
		expect(simulatorControl("nav", ["press"])).toEqual({
			kind: "button",
			control_id: "navigation-press",
			pressed: true,
		});
		expect(simulatorControl("speed-group/3/encoder", [500])).toEqual({
			kind: "absolute",
			control_id: "speed-group-3-encoder",
			value: 0.5,
		});
	});
});

it("matches installed current-page bindings for all slots, faders and button edges", () => {
	for (let slot = 1; slot <= 96; slot++) {
		for (const page of [1, 3]) {
			for (const button of [1, 2, 3]) {
				for (const pressed of [true, false]) {
					expect(
						simulatorControls(`playback/${page}/${slot}/button/${button}`, [
							pressed,
						]),
					).toEqual([
						{
							kind: "button",
							control_id: `page-playback-${slot}-button-${button}`,
							pressed,
						},
					]);
				}
			}
			expect(
				simulatorControls(`playback/${page}/${slot}/fader`, [0.4]),
			).toEqual([
				{
					kind: "absolute",
					control_id: `page-playback-${slot}-fader`,
					value: 0.4,
				},
			]);
		}
	}
});
it("balances navigation and encoder clicks and preserves the secondary axis", () => {
	for (const nav of ["press", "up", "down", "left", "right"]) {
		expect(simulatorControls("nav", [nav])).toEqual(
			[true, false].map((pressed) => ({
				kind: "button",
				control_id: `navigation-${nav}`,
				pressed,
			})),
		);
	}
	for (let index = 1; index <= 6; index++) {
		const path = `encode/${index}`;
		expect(simulatorControls(path, ["press"])).toEqual(
			[true, false].map((pressed) => ({
				kind: "button",
				control_id: `encoder-${index}-press`,
				pressed,
			})),
		);
		for (const [turn, axis, delta] of [
			["up", "turn", 1],
			["down", "turn", -1],
			["left", "secondary", -1],
			["right", "secondary", 1],
		] as const) {
			expect(simulatorControls(path, [turn])).toEqual([
				{ kind: "relative", control_id: `encoder-${index}-${axis}`, delta },
			]);
		}
	}
});
