import type { ParameterProjection } from "./useParameterProjection";

export function isPositionAttribute(attribute: string) {
	return attribute === "position" || attribute === "pan" || attribute === "tilt";
}

// A live group of cells does not contain their yokes. A Position edit in
// that case must address the resolved owners, leaving group membership alone.
export function positionGroupId(
	groupId: string | null,
	selection: readonly string[],
	owners: readonly string[],
) {
	if (!groupId || !selection.length) return groupId;
	const selected = new Set(selection);
	return owners.some((id) => !selected.has(id)) ? null : groupId;
}

export function parameterReadIds(projection: ParameterProjection, attribute: string) {
	if (!isPositionAttribute(attribute)) return projection.selectedFixtureIds;
	return projection.supportedFixtureIdsByAttribute?.get(attribute) ?? projection.selectedFixtureIds;
}

export function parameterGroupId(
	projection: ParameterProjection,
	attribute: string,
	owners = parameterReadIds(projection, attribute),
) {
	return isPositionAttribute(attribute)
		? positionGroupId(projection.selectedGroupId, projection.selectedFixtureIds, owners)
		: projection.selectedGroupId;
}
