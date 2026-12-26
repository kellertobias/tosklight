import type { VisualizationSnapshot } from "../../../api/types";
import type { AttributeValue } from "../../../api/types/playback";
import type { ProgrammerValueEntry } from "./familyEncoders/familyEncoderDisplay";

export type DynamicCenters = ReadonlyMap<
	string,
	ReadonlyMap<string, AttributeValue | null>
>;

/** One ordinary value per selected owner. Null means use the fixture's own default. */
export function dynamicCenters(
	stack: VisualizationSnapshot["dynamic_stack"],
	selected: ReadonlySet<string>,
): DynamicCenters {
	const centers = new Map<string, Map<string, AttributeValue | null>>();
	for (const entry of stack ?? []) {
		if (!selected.has(entry.fixture_id)) continue;
		if (
			entry.entry_type !== "ordinary_static" &&
			entry.entry_type !== "dynamic"
		)
			continue;
		const row = centers.get(entry.fixture_id) ?? new Map();
		if (entry.entry_type === "ordinary_static")
			row.set(entry.attribute, entry.value ?? null);
		else if (!row.has(entry.attribute)) row.set(entry.attribute, null);
		centers.set(entry.fixture_id, row);
	}
	return centers;
}

/** Preserve Programmer precedence and explicit group order. A displayed center is never a write. */
export function withDynamicCenters(
	values: readonly ProgrammerValueEntry[],
	centers: DynamicCenters | undefined,
) {
	if (!centers?.size) return values;
	const held = new Map<string, Set<string>>();
	for (const { fixtureId, attribute } of values) {
		const row = held.get(fixtureId) ?? new Set<string>();
		row.add(attribute);
		held.set(fixtureId, row);
	}
	const added: ProgrammerValueEntry[] = [];
	for (const [fixtureId, row] of centers)
		for (const [attribute, value] of row)
			if (value && !held.get(fixtureId)?.has(attribute))
				added.push({ fixtureId, attribute, value });
	return added.length ? [...values, ...added] : values;
}
