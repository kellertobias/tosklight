import type { AttributeValue } from "../../../api/types/playback";
import type { ParameterProjection } from "./useParameterProjection";

/** A group's future-member template is only the fallback for a head without its own pose. */
export function positionMemberValue(value: AttributeValue, fixtureId: string) {
	return value.kind === "group_family" && value.value.owner === "position"
		? value.value.members?.[fixtureId] ?? value.value.template
		: value;
}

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
