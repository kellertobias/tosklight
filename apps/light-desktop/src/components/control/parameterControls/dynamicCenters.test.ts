import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { OutputReadoutSnapshot } from "../../../api/familyEncoderModels";
import type { VisualizationSnapshot } from "../../../api/types";
import { dynamicCenters, withDynamicCenters } from "./dynamicCenters";
import { familySlotDisplay } from "./familyEncoders/familyEncoderDisplay";
import {
	FIXTURE_A,
	FIXTURE_B,
	PAN,
} from "./familyEncoders/familyEncoderTestSupport";
import { normalizedParameterDisplay } from "./parameterProgrammerState";
import {
	useResolvedValues,
	type ParameterProjection,
} from "./useParameterProjection";

const ids = [FIXTURE_A, FIXTURE_B];
const row = {
	entry_type: "ordinary_static" as const,
	priority: 0,
	changed_at_millis: 0,
	source: "Static",
	name: "Center",
	paused: false,
	pending: false,
	hidden: true,
	winning: false,
};
const angles = (value: number) => ({
	kind: "position" as const,
	value: {
		kind: "angles" as const,
		pan_degrees: { kind: "value" as const, value },
		tilt_degrees: { kind: "value" as const, value: 10 },
	},
});
function pulse(
	first: number,
	second: number,
	centers: [number, number] | null,
): VisualizationSnapshot {
	return {
		revision: 1,
		generated_at: "now",
		grand_master: 1,
		blackout: false,
		values: [first, second].map((value, index) => ({
			fixture_id: ids[index],
			attribute: "intensity",
			value: { kind: "normalized", value },
		})),
		dynamic_stack: centers?.flatMap((value, index) => {
			const entry = { ...row, fixture_id: ids[index], attribute: "intensity" };
			return [
				{ ...entry, entry_type: "dynamic" as const, winning: true, hidden: false },
				{ ...entry, value: { kind: "normalized" as const, value } },
			];
		}),
	};
}

describe("selected fixture Dynamic centers", () => {
	it("resolves each member's static Position underneath a Dynamic", () => {
		const value = {
			kind: "group_family",
			value: { owner: "position", template: angles(-20), members: { [FIXTURE_B]: angles(40) } },
		} as const;
		const centers = dynamicCenters(
			ids.map((fixture_id) => ({ ...row, fixture_id, attribute: "position", value })),
			new Set(ids),
		);
		expect(centers.get(FIXTURE_A)?.get("position")?.value).toEqual(angles(-20));
		expect(centers.get(FIXTURE_B)?.get("position")?.value).toEqual(angles(40));
	});

	it("reads the static intensity on every phase and preserves real differences after release", () => {
		const { result, rerender } = renderHook(
			(snapshot) => useResolvedValues(snapshot, ids, []),
			{ initialProps: pulse(0.1, 0.9, [0.5, 0.5]) },
		);
		const display = () =>
			normalizedParameterDisplay(
				{
					...result.current,
					selectedFixtureIds: ids,
					programmerValues: [],
					selectedFixtures: [],
				} as unknown as ParameterProjection,
				"intensity",
			);
		expect(display()).toBe("50%");
		rerender(pulse(0.8, 0.2, [0.5, 0.5]));
		expect(display()).toBe("50%");
		expect(result.current.normalized.get("intensity")).toBe(0.5);
		rerender(pulse(0.8, 0.2, [0.35, 0.65]));
		expect(display()).toBe("35%...65%");
		rerender(pulse(0.8, 0.2, null));
		expect(display()).toBe("20%...80%");
	});

	it("shows one Pan center for opposite phases and reverts to commanded angles on release", () => {
		const centers = dynamicCenters(
			ids.map((fixture_id) => ({
				...row,
				fixture_id,
				attribute: "position",
				value: angles(30),
			})),
			new Set(ids),
		);
		const readouts = {
			lane: "normal",
			scope: { show_id: null },
			revision: 1,
			lease: 4,
			owners: ids.map((fixture_id, index) => ({
				fixture_id,
				requested: angles(index ? -60 : 90),
				position: {
					available: true,
					commands: [],
					common: { pan_degrees: index ? -60 : 90, tilt_degrees: 10 },
				},
			})),
		} satisfies OutputReadoutSnapshot;
		expect(
			familySlotDisplay(PAN, {
				programmerValues: withDynamicCenters([], centers),
				readouts,
				centers,
			}),
		).toMatchObject({ text: "30°", value: 30, source: "requested" });
		const edit = ids.map((fixtureId) => ({
			fixtureId,
			attribute: "position",
			value: angles(45),
		}));
		expect(
			familySlotDisplay(PAN, {
				programmerValues: withDynamicCenters(edit, centers),
				readouts,
				centers,
			}),
		).toMatchObject({ text: "45°", value: 45 });
		expect(
			familySlotDisplay(PAN, { programmerValues: [], readouts }),
		).toMatchObject({ value: null, source: "resolved" });
		const partial = dynamicCenters(
			[{ ...row, fixture_id: FIXTURE_A, attribute: "position", value: angles(30) }],
			new Set(ids),
		);
		expect(
			familySlotDisplay(PAN, {
				programmerValues: withDynamicCenters([], partial),
				readouts,
				centers: partial,
			}),
		).toMatchObject({ text: "-60°...30°" });
		const unknown = dynamicCenters(
			ids.map((fixture_id) => ({
				...row,
				entry_type: "dynamic" as const,
				fixture_id,
				attribute: "position",
			})),
			new Set(ids),
		);
		expect(
			familySlotDisplay(PAN, { programmerValues: [], readouts, centers: unknown }),
		).toMatchObject({ text: "—", source: "none" });
	});
});
