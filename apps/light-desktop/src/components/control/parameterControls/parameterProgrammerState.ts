import { parameterGroupId, parameterReadIds } from "./positionTargets";
import { type AttributeDomain, PERCENT_DOMAIN } from "./attributeDomain";
import {
	discreteProgrammerTarget,
	formatDiscreteValues,
	formatNormalizedRange,
	formatNormalizedValue,
	normalizedProgrammerTarget,
} from "./model";
import { indexedFunctionLabel } from "./indexedPresetChoices";
import { formatPositionAxis, formatPositionMovement } from "./positionMovement";
import type { ParameterProjection } from "./useParameterProjection";

function fixtureEntry(
	projection: ParameterProjection,
	fixtureId: string,
	attribute: string,
) {
	return projection.programmerValues.find(
		(candidate) =>
			candidate.fixtureId === fixtureId && candidate.attribute === attribute,
	);
}

function groupEntry(projection: ParameterProjection, attribute: string) {
	return projection.groupProgrammerValues.find(
		(candidate) => candidate.attribute === attribute,
	);
}

export function parameterSemanticDisplay(
	projection: ParameterProjection,
	attribute: string,
) {
	const values = projection.dynamicProgrammerValues.filter(
		(candidate) => candidate.attribute === attribute,
	);
	if (values.some((candidate) => candidate.value.type === "release" || candidate.value.type === "programming_release"))
		return "Release";
	if (
		values.some(
			(candidate) =>
				candidate.value.type === "fix_at" || candidate.value.type === "static" || candidate.value.type === "programming_fix_at",
		)
	)
		return "FixAT";
}

export function normalizedParameterTarget(
	projection: ParameterProjection,
	attribute: string,
) {
	if (parameterGroupId(projection, attribute))
		return normalizedProgrammerTarget(groupEntry(projection, attribute)?.value);
	for (const fixtureId of parameterReadIds(projection, attribute)) {
		const target = normalizedProgrammerTarget(
			fixtureEntry(projection, fixtureId, attribute)?.value,
		);
		if (target != null) return target;
	}
}

export function discreteParameterTarget(
	projection: ParameterProjection,
	attribute: string,
) {
	if (parameterGroupId(projection, attribute))
		return discreteProgrammerTarget(groupEntry(projection, attribute)?.value);
	for (const fixtureId of parameterReadIds(projection, attribute)) {
		const target = discreteProgrammerTarget(
			fixtureEntry(projection, fixtureId, attribute)?.value,
		);
		if (target != null) return target;
	}
}

export function normalizedParameterDisplay(
	projection: ParameterProjection,
	attribute: string,
	/// The scale the attribute reads in. Percent unless the caller knows better.
	domain: AttributeDomain = PERCENT_DOMAIN,
) {
	const mediaAddressLabel =
		attribute === "media.file" ||
		attribute === "media.mask.file" ||
		attribute === "audio.file"
			? "File"
			: attribute === "media.folder" ||
					attribute === "media.mask.folder" ||
					attribute === "audio.folder"
				? "Folder"
				: null;
	const formatMediaAddresses = (values: number[]) => {
		if (!mediaAddressLabel || !values.length) return undefined;
		const addresses = values.map((value) =>
			Math.max(0, Math.min(255, Math.round(value * 255))),
		);
		const minimum = Math.min(...addresses);
		const maximum = Math.max(...addresses);
		if (minimum === maximum) {
			if (mediaAddressLabel === "File" && minimum === 0) return "No file";
			return `${mediaAddressLabel} ${minimum}`;
		}
		return `${mediaAddressLabel} ${minimum}…${maximum}`;
	};
	const format = (value: string) => {
		if (attribute === "position.movement")
			return formatPositionMovement(value, projection.movementRepresentation);
		if (attribute === "pan")
			return formatPositionAxis(value, projection.panRepresentation);
		if (attribute === "tilt")
			return formatPositionAxis(value, projection.tiltRepresentation);
		return value;
	};
	/// The value a fixture currently shows for this attribute: its Programmer target when it has
	/// one, otherwise the live resolved value.
	const valueFor = (fixtureId: string) =>
		normalizedProgrammerTarget(
			fixtureEntry(projection, fixtureId, attribute)?.value,
		) ?? projection.normalizedByFixture.get(fixtureId)?.get(attribute);
	if (parameterGroupId(projection, attribute)) {
		const target = normalizedParameterTarget(projection, attribute);
		if (target == null) return undefined;
		return (
			formatMediaAddresses([target]) ??
			indexedFunctionLabel(
				projection.selectedFixtures,
				parameterReadIds(projection, attribute),
				attribute,
				() => target,
			) ??
			format(formatNormalizedValue(target, domain))
		);
	}
	const values = parameterReadIds(projection, attribute).flatMap((fixtureId) => {
		const value = valueFor(fixtureId);
		return value == null ? [] : [value];
	});
	const range =
		formatMediaAddresses(values) ??
		indexedFunctionLabel(
			projection.selectedFixtures,
			parameterReadIds(projection, attribute),
			attribute,
			valueFor,
		) ??
		formatNormalizedRange(values, domain);
	return range == null ? undefined : format(range);
}

export function discreteParameterDisplay(
	projection: ParameterProjection,
	attribute: string,
) {
	if (parameterGroupId(projection, attribute))
		return discreteParameterTarget(projection, attribute);
	return formatDiscreteValues(
		parameterReadIds(projection, attribute).flatMap((fixtureId) => {
			const entry = fixtureEntry(projection, fixtureId, attribute);
			const value = entry
				? discreteProgrammerTarget(entry.value)
				: projection.discreteByFixture.get(fixtureId)?.get(attribute);
			return value == null ? [] : [value];
		}),
	);
}

export function hasParameterValue(
	projection: ParameterProjection,
	attribute: string,
) {
	return parameterGroupId(projection, attribute)
		? projection.groupProgrammerValues.some(
				(entry) => entry.attribute === attribute,
			)
		: projection.programmerValues.some(
				(entry) => entry.attribute === attribute,
			);
}
