import { describe, expect, it } from "vitest";
import { gridRange, locationGrid } from "./locationGrid";
import { selectedPatchFixtures } from "./selection";
import type { PatchedFixture } from "../../../api/types";

const ranges = { x: "-4 THRU 4", y: "2 THRU 4", z: "2.5 THRU -1.5" };

describe("Show Patch location grid", () => {
	it("splits both axes independently, assigning spare columns to the first range", () => {
		const split = { ...ranges, x: "-4 THRU -2 + 2 THRU 4", y: "4 THRU 3 + -1.5 THRU -2" };
		const grid = locationGrid(20, "XY", split, 5)!;
		expect(grid.slice(0, 5).map((point) => point.x)).toEqual([
			-4000, -3000, -2000, 2000, 4000,
		]);
		expect(grid.filter((_, i) => i % 5 === 0).map((point) => point.y)).toEqual([
			4000, 3000, -1500, -2000,
		]);
		expect(locationGrid(12, "XY", split, 3)).toBeNull();
		expect(locationGrid(12, "XY", split, 4)).toBeNull();
	});
	it("keeps a partial last row on the same column spacing", () => {
		expect(locationGrid(5, "XY", ranges, 3)).toEqual([
			{ x: -4000, y: 2000 },
			{ x: 0, y: 2000 },
			{ x: 4000, y: 2000 },
			{ x: -4000, y: 4000 },
			{ x: 0, y: 4000 },
		]);
	});
	it("uses the first endpoint for a single column and descends in Z", () => {
		expect(locationGrid(3, "XZ", ranges, 1)).toEqual([
			{ x: -4000, z: 2500 },
			{ x: -4000, z: 500 },
			{ x: -4000, z: -1500 },
		]);
	});
	it("fills a single row in YZ without writing X", () => {
		expect(locationGrid(3, "YZ", ranges, 5)).toEqual([
			{ y: 2000, z: 2500 },
			{ y: 3000, z: 2500 },
			{ y: 4000, z: 2500 },
		]);
	});
	it("rounds millimetres without accumulating step error", () => {
		expect(locationGrid(4, "XY", ranges, 4)?.map((p) => p.x)).toEqual([
			-4000, -1333, 1333, 4000,
		]);
	});
	it.each([
		"",
		"THRU 0",
		"1 THRU",
		"0 THRU -",
		"NaN THRU 4",
		"0 THRU 1 +",
		"0 THRU 1 ++ 2 THRU 3",
		"0 THRU 1 + 2 THRU",
		"0 THRU 1 + 2 THRU 999999999",
		"2 THRU 3 THRU 4",
		"1 THRU 999999999",
	])("rejects malformed or oversized range %s", (value) => {
		expect(gridRange(value)).toBeNull();
		expect(locationGrid(4, "XY", { ...ranges, y: value }, 2)).toBeNull();
	});
	it.each([
		0,
		-1,
		1.5,
		NaN,
		Infinity,
	])("rejects invalid columns %s", (columns) => {
		expect(locationGrid(6, "XY", ranges, columns)).toBeNull();
	});
	it("uses selection order, handles unpatched fixtures and moves a multi-head fixture once", () => {
		const multi = {
			fixture_id: "multi",
			logical_heads: [{ fixture_id: "a" }, { fixture_id: "b" }],
		} as PatchedFixture;
		const single = {
			fixture_id: "single",
			logical_heads: [],
			address: null,
		} as unknown as PatchedFixture;
		expect(
			selectedPatchFixtures([multi, single], ["single", "b", "a", "multi"]),
		).toEqual([single, multi]);
	});
});
