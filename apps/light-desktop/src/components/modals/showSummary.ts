import { configuredServerUrl } from "../../api/client/serverLocation";
import type { BootstrapSnapshot, PatchedFixture } from "../../api/types";
import {
	definitionSplits,
	effectiveSplitPatches,
} from "../setup/fixturePatch/patchModel";
import { isVisualOnly } from "../setup/patchUtils";

export function showDate(value?: string | null): string {
	if (!value) return "Unknown";
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

/** The shared web bundle can run against different server builds. */
export function deskIdentity(bootstrap: BootstrapSnapshot | null) {
	return {
		name: bootstrap?.desk?.name?.trim() || "Unknown",
		address: bootstrap?.desk_ip?.trim() || new URL(configuredServerUrl()).hostname,
		version: bootstrap?.software_version?.trim() || "Unknown",
		build: bootstrap?.software_build?.trim() || "Unknown",
	};
}

/** Count physical DMX slots in the patch, including split and multi-patch bindings. */
export function showPatchSummary(fixtures: readonly PatchedFixture[]) {
	const patchedUniverses = new Set<number>();
	const fixtureTypes = new Map<string, number>();
	let parameters = 0;
	let fixtureCount = 0;
	let patchedFixtureCount = 0;
	let copyCount = 0;
	let venueObjectCount = 0;
	for (const fixture of fixtures) {
		const { definition } = fixture;
		if (fixture.virtual_fixture_number != null || isVisualOnly(definition)) {
			venueObjectCount += 1;
			continue;
		}
		fixtureCount += 1;
		const type =
			[definition.manufacturer, definition.name || definition.model]
				.filter(Boolean)
				.join(" ") || "Unknown fixture type";
		fixtureTypes.set(type, (fixtureTypes.get(type) ?? 0) + 1);
		const copies = fixture.multipatch ?? [];
		copyCount += copies.length;
		const splits = definitionSplits(definition);
		let patched = false;
		for (const owner of [fixture, ...copies]) {
			const assignments = effectiveSplitPatches(
				definition,
				owner.split_patches,
				owner.universe,
				owner.address,
			);
			for (const [index, assignment] of assignments.entries()) {
				if (assignment.universe == null || assignment.address == null) continue;
				patched = true;
				patchedUniverses.add(assignment.universe);
				parameters += splits[index].footprint;
			}
		}
		if (patched) patchedFixtureCount += 1;
	}
	return {
		universes: patchedUniverses.size,
		universeNumbers: [...patchedUniverses].sort((a, b) => a - b),
		parameters,
		fixtureCount,
		patchedFixtureCount,
		copyCount,
		venueObjectCount,
		fixtureTypes: [...fixtureTypes].sort(([left], [right]) =>
			left.localeCompare(right),
		),
	};
}

export type ShowPatchSummary = ReturnType<typeof showPatchSummary>;
