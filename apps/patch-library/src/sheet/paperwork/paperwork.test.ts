import { describe, expect, it } from "vitest";
import type { FixtureDefinition, PatchedFixture } from "../../wire";
import { blankChannel, blankFixtureProfile } from "../fixtureProfileModel";
import { buildPaperwork, paperworkCsv } from "./paperwork";

const profile = blankFixtureProfile();
const mode = profile.modes[0];
mode.splits = [{ number: 1, footprint: 3 }, { number: 2, footprint: 1 }];
mode.channels = [
	{ ...blankChannel(mode), fixture_attribute: "pan", resolution: "u16", secondary_slots: [3] },
	{ ...blankChannel(mode), fixture_attribute: "tilt" },
	{ ...blankChannel(mode, 2), fixture_attribute: "intensity" },
];

const definition = {
	manufacturer: "Acme", name: "Spot", mode: "4ch", footprint: 3, profile_snapshot: profile, mode_id: mode.id,
} as FixtureDefinition;

function fixture(overrides: Partial<PatchedFixture> & { fixture_id: string }): PatchedFixture {
	return {
		fixture_number: null,
		name: "",
		universe: null,
		address: null,
		logical_heads: [],
		definition,
		...overrides,
	};
}

const truss = fixture({ fixture_id: "truss", virtual_fixture_number: 1, name: "FOH Truss" });
const rig = [
	truss,
	fixture({
		fixture_id: "c", fixture_number: 12, name: "Spot SR", position_master: "truss", note: "Check the clamp",
		split_patches: [{ split: 1, universe: 2, address: 1 }, { split: 2, universe: 1, address: 20 }],
		installed_appearance: { gel: { type: "built_in", catalog_id: "lee", entry_id: "201", embedded_fallback: { number: "L201", name: "Full CT Blue", display_srgb: "#88aaff", visualizer_srgb: "#88aaff" } } } as PatchedFixture["installed_appearance"],
	}),
	fixture({
		fixture_id: "a", fixture_number: 2, name: "Spot SL", position_master: "truss",
		split_patches: [{ split: 1, universe: 1, address: 17 }],
		multipatch: [{ id: "copy", name: "Spot SL copy", universe: 3, address: 1, location: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }],
	}),
	fixture({ fixture_id: "b", fixture_number: 7, name: "Floor wash", definition: { ...definition, name: "Wash", mode: "8ch" } }),
];

describe("paperwork", () => {
	it("lists physical fixtures and their modes, DMX, position and gel", () => {
		const report = buildPaperwork("fixture_list", rig);
		expect(report.columns).toEqual(["Fixture", "Name", "Type", "Mode", "DMX", "Position", "Color / Gel"]);
		expect(report.rows.map((row) => row[0])).toEqual(["2", "2", "7", "12"]);
		expect(report.rows[1]).toEqual(["2", "Spot SL copy", "Acme Spot", "4ch", "3.1", "FOH Truss", "Open white"]);
		expect(report.rows[2]).toEqual(["7", "Floor wash", "Acme Wash", "8ch", "Unpatched", "No position", "Open white"]);
		expect(report.rows[3]).toEqual(["12", "Spot SR", "Acme Spot", "4ch", "2.1, 1.20", "FOH Truss", "L201 Full CT Blue"]);
	});

	it("includes only operator notes when requested, reading both note stores", () => {
		const report = buildPaperwork("fixture_list", rig, {
			includeNotes: true,
			fixtureNotes: new Map([["b", { note: "Use frame, blue" }]]),
		});
		expect(report.columns.at(-1)).toBe("Note");
		expect(report.rows[2].at(-1)).toBe("Use frame, blue");
		expect(report.rows[3].at(-1)).toBe("Check the clamp");
		expect(paperworkCsv(report)).toContain('"Use frame, blue"');
	});

	it("sorts every occupied address by universe and address, including fine bytes, splits and copies", () => {
		const report = buildPaperwork("dmx_sheet", rig);
		expect(report.rows.map((row) => [row[0], row[1], row[2], ...row.slice(5)])).toEqual([
			["1", "17", "2", "1", "1", "Pan"],
			["1", "18", "2", "1", "2", "Tilt"],
			["1", "19", "2", "1", "3", "Pan Fine"],
			["1", "20", "12", "2", "1", "Intensity"],
			["2", "1", "12", "1", "1", "Pan"],
			["2", "2", "12", "1", "2", "Tilt"],
			["2", "3", "12", "1", "3", "Pan Fine"],
			["3", "1", "2", "1", "1", "Pan"],
			["3", "2", "2", "1", "2", "Tilt"],
			["3", "3", "2", "1", "3", "Pan Fine"],
		]);
	});

	it("uses component offsets and byte order for a legacy definition", () => {
		const oldFixture = fixture({
			fixture_id: "old", fixture_number: 1, universe: 1, address: 1,
			definition: {
				...definition, profile_snapshot: null,
				heads: [{ index: 0, name: "Main", shared: true, parameters: [{
					attribute: "pan", default: 0, virtual_dimmer: false, capabilities: [],
					components: [{ offset: 0, byte_order: "lsb_first" }, { offset: 2, byte_order: "lsb_first" }],
				}] }],
			},
		});
		expect(buildPaperwork("dmx_sheet", [oldFixture]).rows.map((row) => row.at(-1))).toEqual([
			"Pan Fine", "Reserved / unused", "Pan",
		]);
	});

	it("names the head when multiple heads offer the same channel", () => {
		const head = { id: "second", name: "Pixel 2", master_shared: false };
		const twoHeadMode = { ...mode, heads: [...mode.heads, head], channels: mode.channels.map((channel) => (
			channel.split === 2 ? { ...channel, head_id: head.id } : channel
		)) };
		const row = fixture({
			fixture_id: "pixels", fixture_number: 14,
			definition: { ...definition, profile_snapshot: { ...profile, modes: [twoHeadMode] } },
			split_patches: [{ split: 2, universe: 1, address: 1 }],
		});
		expect(buildPaperwork("dmx_sheet", [row]).rows[0].at(-1)).toBe("Pixel 2 · Intensity");
	});

	it("counts multipatch copies and unpatched fixtures by type", () => {
		expect(buildPaperwork("packing_list", rig).rows).toEqual([["Acme Spot", "3"], ["Acme Wash", "1"]]);
	});

	it("quotes CSV fields containing commas, line breaks or quotes", () => {
		const csv = paperworkCsv({ kind: "fixture_list", title: "Fixture List", columns: ["Color", "Note"], rows: [['Lee "201"', "1, 2\n3"]] });
		expect(csv).toBe('Color,Note\r\n"Lee ""201""","1, 2\n3"\r\n');
	});
});
