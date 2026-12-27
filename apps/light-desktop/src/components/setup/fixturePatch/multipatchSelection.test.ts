import { describe, expect, it, vi } from "vitest";
import type { PatchedFixture } from "../../../api/types";
import type { MultiPatchEdit, PatchController, PatchRowMouseEvent } from "./controller";
import {
	beginPhysicalVectorEdit,
	PRIMARY_PHYSICAL_PATCH as primary,
	saveMultipatchVectorInput,
	selectPhysicalPatchRow,
} from "./multipatchActions";

function setup() {
	const fixture = {
		fixture_id: "lamp",
		logical_heads: [{ fixture_id: "left" }, { fixture_id: "right" }],
		location: { x: 1, y: 2, z: 3 },
		multipatch: ["a", "b", "c"].map((id) => ({
			id,
			location: { x: 11, y: 12, z: 13 },
		})),
	} as unknown as PatchedFixture;
	const selected: string[] = [];
	const replace = vi.fn(({ resolvedFixtures }: { resolvedFixtures: string[] }) => {
		selected.splice(0, selected.length, ...resolvedFixtures);
	});
	const ui = {
		selectionAnchor: { current: null },
		physicalSelectionAnchor: { current: null },
		physicalSelectionFixture: null as string | null,
		physicalSelectionIds: [] as string[],
		multipatchEdit: null as MultiPatchEdit,
		setPhysicalSelectionFixture(id: string) { ui.physicalSelectionFixture = id; },
		setPhysicalSelectionIds(ids: string[]) { ui.physicalSelectionIds = ids; },
		setMultipatchEdit(edit: MultiPatchEdit) { ui.multipatchEdit = edit; },
		setEditError: vi.fn(),
		setSelectedFixture: vi.fn(),
		setEditText: vi.fn(),
		setVector: vi.fn(),
	};
	const updateFixture = vi.fn().mockResolvedValue(true);
	const dispatch = vi.fn();
	const controller = {
		data: { all: [fixture], visible: [fixture] },
		selection: { orderedFixtureIds: selected, actions: { replace } },
		ui,
		appState: { patchSetArmed: false },
		patch: { selectPatchInstance: vi.fn(), updateFixture },
		dispatch,
	} as unknown as PatchController;
	const click = (id: string, keys: Partial<PatchRowMouseEvent> = {}) =>
		selectPhysicalPatchRow(controller, fixture, id, keys as PatchRowMouseEvent);
	return { click, fixture, selected, replace, controller, ui, updateFixture, dispatch };
}

describe("Show Patch physical copy selection", () => {
	it("retains the range when SET is pressed on the primary and places all four lamps", async () => {
		const { click, fixture, controller, ui, updateFixture, dispatch, selected } = setup();
		click(primary);
		click("a", { shiftKey: true });
		click("c", { shiftKey: true });
		expect(ui.physicalSelectionIds).toEqual([primary, "a", "b", "c"]);
		expect(selected).toEqual(["left", "right"]);
		controller.appState.patchSetArmed = true;
		beginPhysicalVectorEdit(controller, fixture, null, "location", "x");
		click(primary);
		expect(ui.physicalSelectionIds).toEqual([primary, "a", "b", "c"]);
		await saveMultipatchVectorInput(controller, "-4 THRU -2 + 2 THRU 4");
		expect(updateFixture).toHaveBeenCalledExactlyOnceWith("lamp", {
			location: { x: -4000, y: 2, z: 3 },
			stage_position_set: true,
			multipatch: [-2000, 2000, 4000].map((x) =>
				expect.objectContaining({ location: { x, y: 12, z: 13 }, stage_position_set: true }),
			),
		});
		expect(dispatch).toHaveBeenCalledWith({ type: "SET_PATCH_ARMED", value: false });
	});

	it.each(["ctrlKey", "metaKey"])("keeps click order and one logical fixture with %s", async (modifier) => {
		const { click, fixture, controller, ui, selected, replace, updateFixture } = setup();
		click("c");
		click("b", { [modifier]: true });
		click("a", { [modifier]: true });
		click("b", { [modifier]: true });
		expect(ui.physicalSelectionIds).toEqual(["c", "a"]);
		expect(replace).toHaveBeenCalledOnce();
		expect(selected).toEqual(["left", "right"]);
		beginPhysicalVectorEdit(controller, fixture, fixture.multipatch![0], "location", "y");
		await saveMultipatchVectorInput(controller, "1 THRU 2");
		const [, changes] = updateFixture.mock.calls[0];
		expect(changes).not.toHaveProperty("location");
		expect(changes.multipatch[0].location.y).toBe(2000);
		expect(changes.multipatch[1]).toEqual(fixture.multipatch![1]);
		expect(changes.multipatch[2].location.y).toBe(1000);
		click("c", { [modifier]: true });
		click("a", { [modifier]: true });
		expect(selected).toEqual([]);
	});

	it("rejects a stale range if a target was removed during editing", async () => {
		const { click, fixture, controller, ui, updateFixture } = setup();
		click(primary);
		click("c", { shiftKey: true });
		beginPhysicalVectorEdit(controller, fixture, null, "location", "z");
		fixture.multipatch!.pop();
		await saveMultipatchVectorInput(controller, "1 THRU 3");
		expect(ui.setEditError).toHaveBeenCalledWith(expect.stringContaining("removed"));
		expect(updateFixture).not.toHaveBeenCalled();
	});
});
