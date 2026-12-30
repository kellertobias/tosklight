import { describe, expect, it } from "vitest";
import type { FixtureDefinition, PatchedFixture } from "../../../api/types";
import {
	blankFixtureProfile,
	fixtureDefinitionFromProfileMode,
	groupFixtureFamilies,
} from "../fixtureProfileModel";
import { browserFamilies } from "./browserFamilies";

const all = { query: "", manufacturer: "", typeFilter: "" };

function mode(name: string, manufacturer = "Acme") {
	const profile = blankFixtureProfile();
	profile.name = profile.short_name = name;
	profile.manufacturer = manufacturer;
	return fixtureDefinitionFromProfileMode(profile, profile.modes[0]);
}

function show(...modes: FixtureDefinition[]): PatchedFixture[] {
	return modes.map((definition, index) => ({
		fixture_id: String(index),
		universe: null,
		address: null,
		logical_heads: [],
		definition,
	}));
}

describe("Add fixture family ranking", () => {
	it("counts fixtures across revisions without counting extra modes as extra uses", () => {
		const wash = mode("Wash");
		const spot = mode("Spot");
		const basic = { ...spot, mode: "Basic" };
		const extended = { ...spot, mode: "Extended", mode_id: "extended" };
		const library = groupFixtureFamilies([extended, basic, wash]);
		const fixtures = show(wash, { ...wash, revision: 42 }, basic);
		const ranked = browserFamilies(library, fixtures, all);
		expect(ranked.map((family) => family.name)).toEqual(["Wash", "Spot"]);
		expect(ranked[1].modes).toEqual([extended, basic]);
		const matching = browserFamilies(library, fixtures, {
			...all,
			query: "spot basic",
		});
		expect(matching.map((family) => family.modes)).toEqual([[basic]]);
		expect(browserFamilies(library, [], all)).toEqual(library);
	});

	it("keeps partial mappings discoverable behind fully mapped families", () => {
		const profile = blankFixtureProfile();
		profile.name = profile.short_name = "Alpha";
		profile.manufacturer = "Acme";
		profile.modes[0].name = "Partial - 8ch";
		profile.modes[0].notes = "Partial mapping from a coarse index.";
		const partial = fixtureDefinitionFromProfileMode(profile, profile.modes[0]);
		const library = groupFixtureFamilies([partial, mode("Beta")]);
		expect(browserFamilies(library, [], all).map((family) => family.name)).toEqual(["Beta", "Alpha"]);
		expect(browserFamilies(library, [], { ...all, query: "Alpha" })[0].modes).toEqual([partial]);
	});

	it("keeps Generic in category order and leaves rare models selectable", () => {
		const fogger = { ...mode("Fogger", "Generic"), device_type: "fogger" };
		const dimmer = mode("Dimmer", "Generic");
		const rare = { ...mode("Fogger", "Other"), device_type: "fogger" };
		const library = groupFixtureFamilies([rare, fogger, dimmer]);
		const fixtures = show(fogger);
		const generic = browserFamilies(library, fixtures, {
			...all,
			manufacturer: "Generic",
		});
		expect(generic.map((family) => family.name)).toEqual(["Dimmer", "Fogger"]);
		const filtered = browserFamilies(library, fixtures, {
			...all,
			manufacturer: "Other",
			typeFilter: "fogger",
		});
		expect(filtered.map((family) => family.modes)).toEqual([[rare]]);
	});
});
