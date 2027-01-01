import { describe, expect, it } from "vitest";
import type { OutputReadoutSnapshot } from "../../../../api/familyEncoderModels";
import { dynamicCenters, withDynamicCenters } from "../dynamicCenters";
import { familySlotDisplay, positionSelectionState, type ProgrammerValueEntry } from "./familyEncoderDisplay";
import { FIXTURE_A, FIXTURE_B, PAN, TARGET_X, TILT } from "./familyEncoderTestSupport";
import {
	FROM_POINT_LABEL,
	FROM_TARGET_LABEL,
	FROM_XYZ_LABEL,
	positionTargetProvenance,
	selectionPositionEntries,
	withFrameRequests,
} from "./positionReadouts";

const POINT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_POINT_ID = "44444444-4444-4444-8444-444444444444";
const FIXTURE_C = "55555555-5555-4555-8555-555555555555";

const target = (reference: { kind: "origin" } | { kind: "point"; point_id: string }, x = 0) => ({
	kind: "position" as const,
	value: {
		kind: "target" as const,
		reference,
		offset_metres: [
			{ kind: "value" as const, value: x },
			{ kind: "value" as const, value: 0 },
			{ kind: "value" as const, value: 0 },
		] as [never, never, never],
	},
});
const angles = (pan: number, tilt = 0) => ({
	kind: "position" as const,
	value: {
		kind: "angles" as const,
		pan_degrees: { kind: "value" as const, value: pan },
		tilt_degrees: { kind: "value" as const, value: tilt },
	},
});
const entry = (fixtureId: string, value: ProgrammerValueEntry["value"], programmerOrder?: number) =>
	({ fixtureId, attribute: "position", value, programmerOrder }) as ProgrammerValueEntry;

function readouts(
	poses: Array<{ pan: number; tilt: number } | null>,
	requested: Array<ProgrammerValueEntry["value"] | null> = [],
): OutputReadoutSnapshot {
	return {
		lane: "normal",
		lease: 3,
		revision: 1,
		owners: poses.map((pose, index) => ({
			fixture_id: [FIXTURE_A, FIXTURE_B][index],
			requested: requested[index] ?? null,
			position: {
				available: pose !== null,
				commands: pose ? [{ destination: "d", emitter_id: "e", pan_degrees: pose.pan, tilt_degrees: pose.tilt }] : [],
				common: pose ? { pan_degrees: pose.pan, tilt_degrees: pose.tilt } : null,
			},
		})),
	} as unknown as OutputReadoutSnapshot;
}

describe("Position readouts (TL-652)", () => {
	it("resolves each grouped pose before presenting Tilt, retaining newer individual edits", () => {
		const fixtureIds = [FIXTURE_A, FIXTURE_B];
		const group = {
			groupId: "7", attribute: "position", programmerOrder: 5,
			value: {
				kind: "group_family",
				value: {
					owner: "position",
					template: angles(0, 1),
					members: { [FIXTURE_A]: angles(40, 31), [FIXTURE_B]: angles(-40, 51) },
				},
			},
		} as const;
		const input = { fixtureIds, groupValues: [group], groupId: "7" };
		const projected = selectionPositionEntries({ ...input, fixtureValues: [] });
		expect(positionSelectionState(projected, fixtureIds).representation).toBe("angles");
		expect(familySlotDisplay(TILT, { programmerValues: projected, readouts: null }))
			.toMatchObject({ text: "31°...51°", value: null });
		const edited = selectionPositionEntries({
			...input,
			fixtureIds: [...fixtureIds, FIXTURE_C],
			fixtureValues: [entry(FIXTURE_A, angles(20, 10), 4), entry(FIXTURE_B, angles(5, 6), 6)],
		});
		expect(new Map(edited.map(({ fixtureId, value }) => [fixtureId, value]))).toEqual(new Map([
			[FIXTURE_A, angles(40, 31)], [FIXTURE_B, angles(5, 6)], [FIXTURE_C, angles(0, 1)],
		]));
	});

	it("projects the selected group's Position onto its members, newest programmer order first", () => {
		const group = [{ groupId: "1", attribute: "position", value: target({ kind: "origin" }, 0.2), programmerOrder: 5 }];
		const projected = selectionPositionEntries({
			fixtureValues: [entry(FIXTURE_A, angles(10), 2)],
			groupValues: group,
			groupId: "1",
			fixtureIds: [FIXTURE_A, FIXTURE_B],
		});
		expect(positionSelectionState(projected, [FIXTURE_A, FIXTURE_B])).toEqual({
			representation: "target",
			reference: { kind: "origin" },
		});
		expect(familySlotDisplay(TARGET_X, { programmerValues: projected, readouts: null }).text).toBe("0.2 m");
		// A newer fixture value wins over the older group value for that fixture.
		const newer = selectionPositionEntries({
			fixtureValues: [entry(FIXTURE_A, angles(10), 9)],
			groupValues: group,
			groupId: "1",
			fixtureIds: [FIXTURE_A, FIXTURE_B],
		});
		expect(positionSelectionState(newer, [FIXTURE_A, FIXTURE_B]).representation).toBeUndefined();
		// Another group's value, or no selected group, projects nothing.
		const none = selectionPositionEntries({ fixtureValues: [], groupValues: group, groupId: "2", fixtureIds: [FIXTURE_A] });
		expect(none).toEqual([]);
	});

	it("reads X/Y/Z from the displayed frame's request when the Programmer holds nothing", () => {
		const frame = readouts([null, null], [target({ kind: "origin" }, 1.5), target({ kind: "origin" }, 1.5)]);
		expect(familySlotDisplay(TARGET_X, { programmerValues: [], readouts: frame })).toMatchObject({ text: "1.5 m", source: "requested" });
		// The Programmer's own value is preferred for a fixture that holds one.
		expect(withFrameRequests([entry(FIXTURE_A, target({ kind: "origin" }, 0.3))], frame, [FIXTURE_A, FIXTURE_B])).toHaveLength(2);
	});

	it("shows the solved center of a moving Target, retaining XYZ and newer member edits", () => {
		const fixtureIds = [FIXTURE_A, FIXTURE_B];
		const stage = target({ kind: "origin" }, -1);
		const centers = dynamicCenters(fixtureIds.map((fixture_id, index) => ({
			fixture_id, entry_type: "ordinary_static" as const, attribute: "position",
			value: stage, resolved_value: index ? angles(-18, -49) : angles(18, -61),
			source: "Static", name: "Center", changed_at_millis: 0, priority: 0,
			paused: false, pending: false, hidden: true, winning: false,
		})), new Set(fixtureIds));
		const frame = readouts([{ pan: 33, tilt: -68 }, { pan: -3, tilt: -56 }]);
		const display = (programmed: ProgrammerValueEntry[]) => ({
			programmerValues: withDynamicCenters(programmed, centers), readouts: frame, centers,
		});
		expect(familySlotDisplay(TILT, display([]))).toMatchObject({
			text: "-61°...-49°", source: "resolved", provenance: FROM_XYZ_LABEL,
		});
		expect(familySlotDisplay(TARGET_X, display([])).text).toBe("-1 m");
		expect(familySlotDisplay(TILT, display([entry(FIXTURE_A, angles(18, -60))])).text).toBe("-60°...-49°");
		// A mismatched old solve must never be shown as the pose of a new Target.
		const changed = fixtureIds.map((id) => entry(id, target({ kind: "origin" }, 2)));
		expect(familySlotDisplay(TILT, display(changed)).source).toBe("none");
		expect(familySlotDisplay(TILT, display([changed[0], entry(FIXTURE_B, angles(-18, -48))])).source).toBe("none");
	});

	it("shows differing numbers as their real minimum...maximum instead of Mixed", () => {
		const values = [entry(FIXTURE_A, target({ kind: "origin" }))];
		expect(familySlotDisplay(TILT, { programmerValues: values, readouts: readouts([{ pan: 0, tilt: 88.58 }, { pan: 0, tilt: 12.4 }]) })).toEqual({
			value: null,
			text: "12.4°...88.6°",
			source: "resolved",
			provenance: FROM_XYZ_LABEL,
		});
		// Equal at display resolution: one value, no range.
		expect(familySlotDisplay(TILT, { programmerValues: [], readouts: readouts([{ pan: 0, tilt: 88.58 }, { pan: 0, tilt: 88.61 }]) }).text).toBe("88.6°");
		// Requested Angles that differ read as a range too.
		const spread = [entry(FIXTURE_A, angles(270)), entry(FIXTURE_B, angles(-270))];
		expect(familySlotDisplay(PAN, { programmerValues: spread, readouts: null })).toEqual({ value: null, text: "-270°...270°", source: "requested" });
	});

	it("names the Target the resolved angles come from", () => {
		const fixtures = [FIXTURE_A, FIXTURE_B];
		const both = (left: ProgrammerValueEntry["value"], right: ProgrammerValueEntry["value"]) => [entry(FIXTURE_A, left), entry(FIXTURE_B, right)];
		const point = { kind: "point" as const, point_id: POINT_ID };
		expect(positionTargetProvenance(both(target({ kind: "origin" }), target({ kind: "origin" })), fixtures)).toBe(FROM_XYZ_LABEL);
		expect(positionTargetProvenance(both(target(point), target(point)), fixtures)).toBe(FROM_POINT_LABEL);
		expect(positionTargetProvenance(both(target(point), target({ kind: "point", point_id: OTHER_POINT_ID })), fixtures)).toBe(FROM_TARGET_LABEL);
		expect(positionTargetProvenance(both(target(point), target({ kind: "origin" })), fixtures)).toBe(FROM_TARGET_LABEL);
		expect(positionTargetProvenance(both(target(point), angles(0)), fixtures)).toBeNull();
		expect(positionTargetProvenance([], fixtures)).toBeNull();
		const display = familySlotDisplay(PAN, { programmerValues: both(target(point), target(point)), readouts: readouts([{ pan: 5, tilt: 1 }, { pan: 5, tilt: 1 }]) });
		expect(display).toEqual({ value: 5, text: "5°", source: "resolved", provenance: FROM_POINT_LABEL });
	});
});
