import { describe, expect, it } from "vitest";
import type { PatchedFixture } from "../../api/types";
import { showPatchSummary } from "./showSummary";

describe("showPatchSummary", () => {
	it("counts patched splits and multi-patches across unique universes", () => {
		const fixture = {
			fixture_id: "fixture-1",
			universe: 1,
			address: 1,
			definition: {
				manufacturer: "ToskLight",
				name: "Wash",
				footprint: 6,
				mode_id: "mode-1",
				profile_snapshot: {
					modes: [
						{
							id: "mode-1",
							splits: [
								{ number: 1, footprint: 2 },
								{ number: 2, footprint: 4 },
							],
						},
					],
				},
			},
			split_patches: [{ split: 2, universe: 2, address: 10 }],
			multipatch: [{ id: "copy", universe: 3, address: 20, split_patches: [] }],
		} as unknown as PatchedFixture;
		const otherMode = {
			...fixture,
			fixture_id: "fixture-2",
			universe: null,
			address: null,
			definition: { ...fixture.definition, mode_id: "mode-2" },
			split_patches: [],
			multipatch: [],
		} as PatchedFixture;
		const venueObject = {
			...otherMode,
			fixture_id: "truss",
			virtual_fixture_number: 1,
		};
		expect(showPatchSummary([venueObject, fixture, otherMode])).toEqual({
			universes: 3,
			universeNumbers: [1, 2, 3],
			parameters: 8,
			fixtureCount: 2,
			patchedFixtureCount: 1,
			copyCount: 1,
			venueObjectCount: 1,
			fixtureTypes: [["ToskLight Wash", 2]],
		});
	});
});
