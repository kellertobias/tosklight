// The fixture-profile model is shared with ToskLight Architect so both desks author, validate and
// project the same profiles. It lives in @tosklight/patch; this module keeps the desk's import path.
export * from "@tosklight/patch/fixture-profile-model";

import { mergeFixtureDefinitions } from "@tosklight/patch/fixture-profile-model";
import type { FixtureDefinition, FixtureProfile } from "../../api/types";

// Patch, the library and each discovered media output share the same immutable
// server snapshots. Project their DMX channels once, then release with the snapshots.
const catalogue = new WeakMap<
	readonly FixtureProfile[],
	{ legacy: readonly FixtureDefinition[]; definitions: FixtureDefinition[] }
>();

export function fixtureLibraryDefinitions(
	profiles: readonly FixtureProfile[],
	legacy: readonly FixtureDefinition[],
) {
	const cached = catalogue.get(profiles);
	if (cached?.legacy === legacy) return cached.definitions;
	const definitions = mergeFixtureDefinitions(profiles, legacy);
	catalogue.set(profiles, { legacy, definitions });
	return definitions;
}
