import type { FixtureDefinition, PatchedFixture } from "../../../api/types";
import {
	type FixtureLibraryFamily,
	normalizeFixtureSearch,
} from "../fixtureLibrary/model";

type Filters = { query: string; manufacturer: string; typeFilter: string };

export function hasPartialMapping(mode: FixtureDefinition) {
	return mode.mode.startsWith("Partial - ") &&
		mode.profile_snapshot?.modes.some(
			(candidate) => candidate.id === mode.mode_id && candidate.notes?.startsWith("Partial mapping"),
		) === true;
}

function profileId(mode: FixtureDefinition) {
	return mode.profile_id ?? mode.id;
}

function matchRank(mode: FixtureDefinition, query: string) {
	if (!query) return 0;
	const brand = normalizeFixtureSearch(mode.manufacturer);
	const name = normalizeFixtureSearch(mode.name);
	const model = normalizeFixtureSearch(mode.model);
	const names = [name, model, brand + name, brand + model];
	if (names.includes(query)) return 0;
	if (names.some((value) => value.startsWith(query))) return 1;
	const details = normalizeFixtureSearch(`${mode.mode} ${mode.device_type}`);
	if (
		(brand + name + details).includes(query) ||
		(brand + model + details).includes(query) ||
		(brand + name + model + details).includes(query)
	)
		return 2;
	return null;
}

/** Reuse the show's most common families without displacing a closer model match. */
export function browserFamilies(
	families: FixtureLibraryFamily[],
	fixtures: readonly PatchedFixture[],
	{ query, manufacturer, typeFilter }: Filters,
) {
	const needle = normalizeFixtureSearch(query);
	const counts = new Map<string, number>();
	// Generic has a documented category order when browsing that manufacturer.
	if (manufacturer.toLowerCase() !== "generic") {
		for (const { definition } of fixtures) {
			const id = profileId(definition);
			counts.set(id, (counts.get(id) ?? 0) + 1);
		}
	}
	const matches = [];
	for (const family of families) {
		if (manufacturer && family.manufacturer !== manufacturer) continue;
		let rank = Infinity;
		const modes = family.modes.filter((mode) => {
			if (typeFilter && mode.device_type !== typeFilter) return false;
			const score = matchRank(mode, needle);
			if (score === null) return false;
			rank = Math.min(rank, score);
			return true;
		});
		if (!modes.length) continue;
		// Modes and revisions of a profile share a single popularity count.
		let count = 0;
		for (const id of new Set(family.modes.map(profileId)))
			count += counts.get(id) ?? 0;
		const partial = Number(modes.every(hasPartialMapping));
		matches.push({ family: { ...family, modes }, rank, count, partial });
	}
	// A stable sort keeps the library's established order for ties.
	return matches
		.sort((a, b) => a.rank - b.rank || b.count - a.count || a.partial - b.partial)
		.map(({ family }) => family);
}
