import { splitSpread, splitSpreadError } from "@tosklight/ui/input";
import { applyStageSelection } from "../../../windows/stageSelection";
import { beginFixtureEdit } from "./editSession";
import { selectPatchFixture } from "./fixtureActions";
import { isVisualOnly } from "../patchUtils";
import type { MultiPatchInstance, SplitPatch } from "../../../api/types";
import { defaultInstalledFixtureAppearance } from "../../../features/patch/model";
import { parsePatchAddress } from "../../input/ConsoleFields";
import {
	type CombinedPolicyChoice,
	combinedPolicyChoice,
	combinedPolicyValues,
} from "./combinedPolicy";
import type {
	MultiPatchEdit,
	PatchController,
	PatchRowMouseEvent,
} from "./controller";
import {
	definitionSplits,
	effectiveSplitPatches,
	fixturePolicyApplicability,
	replaceSelectedSplitPatch,
	splitPatchSetError,
} from "./patchModel";

export async function addMultipatch(controller: PatchController) {
	const selected = controller.data.selected;
	if (!selected || isVisualOnly(selected.definition)) return;
	const installedAppearance = structuredClone(
		selected.installed_appearance ?? defaultInstalledFixtureAppearance(),
	);
	const instance: MultiPatchInstance = {
		id: crypto.randomUUID(),
		name: "multi-patch",
		universe: null,
		address: null,
		split_patches: definitionSplits(selected.definition).map((split) => ({
			split: split.number,
			universe: null,
			address: null,
		})),
		location: { x: 0, y: 0, z: 0 },
		stage_position_set: false,
		rotation: { x: 0, y: 0, z: 0 },
		bracket_angle: selected.bracket_angle ?? 0,
		shaper_angle: selected.shaper_angle ?? null,
		installed_appearance: installedAppearance,
	};
	await controller.patch.updateFixture(selected.fixture_id, {
		multipatch: [...(selected.multipatch ?? []), instance],
	});
}

export const PRIMARY_PHYSICAL_PATCH = "primary";

export function selectPhysicalPatchRow(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	physicalId: string,
	event: PatchRowMouseEvent,
) {
	const { ui } = controller;
	if (controller.appState.patchSetArmed) return;
	const ordered = [
		PRIMARY_PHYSICAL_PATCH,
		...(fixture.multipatch ?? []).map((instance) => instance.id),
	];
	const sameFixture = ui.physicalSelectionFixture === fixture.fixture_id;
	const additive = event.ctrlKey || event.metaKey;
	const ids = applyStageSelection({
		fixtureId: physicalId,
		orderedFixtureIds: ordered,
		selectedFixtureIds: sameFixture
			? ui.physicalSelectionIds.filter((id) => ordered.includes(id))
			: [],
		anchorFixtureId: sameFixture ? ui.physicalSelectionAnchor.current : null,
		additive,
		range: event.shiftKey,
	});
	ui.setPhysicalSelectionIds(ids);
	ui.setPhysicalSelectionFixture(fixture.fixture_id);
	if (!event.shiftKey || !sameFixture) ui.physicalSelectionAnchor.current = physicalId;
	const last = ids.at(-1);
	controller.patch.selectPatchInstance(last ? {
		fixtureId: fixture.fixture_id,
		multipatchInstanceId: last === PRIMARY_PHYSICAL_PATCH ? null : last,
	} : null);
	// Adding another copy or removing one of several must not toggle the
	// logical fixture out of the Programmer while a physical row remains.
	if (sameFixture && additive && ids.length && ui.physicalSelectionIds.length)
		return;
	selectPatchFixture(controller, fixture, event);

}

export function beginMultipatchEdit(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance,
	kind: NonNullable<MultiPatchEdit>["kind"],
	axis?: NonNullable<MultiPatchEdit>["axis"],
) {
	beginMultipatchEditInternal(controller, fixture, instance, kind, axis, false);
}

export function beginMultipatchEditFromContextMenu(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance,
	kind: NonNullable<MultiPatchEdit>["kind"],
	axis?: NonNullable<MultiPatchEdit>["axis"],
) {
	beginMultipatchEditInternal(controller, fixture, instance, kind, axis, true);
}

function beginMultipatchEditInternal(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance,
	kind: NonNullable<MultiPatchEdit>["kind"],
	axis: NonNullable<MultiPatchEdit>["axis"] | undefined,
	direct: boolean,
) {
	const { ui } = controller;
	if (kind === "pan_tilt" && !direct && !controller.appState.patchSetArmed) return;
	ui.setEditError("");
	ui.setSelectedFixture(fixture.fixture_id);
	ui.setMultipatchEdit({
		fixtureId: fixture.fixture_id,
		instanceId: instance.id,
		kind,
		axis,
	});
	if (kind === "address") {
		ui.setEditText(
			instance.universe && instance.address
				? `${instance.universe}.${instance.address}`
				: "",
		);
		ui.setEditSplitDrafts(
			Object.fromEntries(
				effectiveSplitPatches(
					fixture.definition,
					instance.split_patches,
					instance.universe,
					instance.address,
				).map((patch) => [
					patch.split,
					patch.universe && patch.address
						? `${patch.universe}.${patch.address}`
						: "",
				]),
			),
		);
	} else if (kind === "pan_tilt")
		ui.setEditText(panTiltChoice(fixture, instance));
	else if (kind === "bracket_angle")
		ui.setEditText(String(instance.bracket_angle ?? 0));
	// An empty field is an instance with no shaper or barn door fitted.
	else if (kind === "shaper_angle")
		ui.setEditText(
			instance.shaper_angle === undefined || instance.shaper_angle === null
				? ""
				: String(instance.shaper_angle),
		);
	else {
		ui.setVector(instance[kind]);
		if (axis)
			ui.setEditText(
				String(
					kind === "location"
						? instance[kind][axis] / 1_000
						: instance[kind][axis],
				),
			);
	}
}

function panTiltChoice(
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance,
) {
	const applicable = fixturePolicyApplicability(fixture.definition);
	return combinedPolicyChoice(
		applicable.pan && (instance.invert_pan ?? false),
		applicable.tilt && (instance.invert_tilt ?? false),
	);
}

export function beginPhysicalVectorEdit(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance | null,
	kind: "location" | "rotation",
	axis: "x" | "y" | "z",
) {
	const { ui } = controller;
	const id = instance?.id ?? PRIMARY_PHYSICAL_PATCH;
	const selected =
		ui.physicalSelectionFixture === fixture.fixture_id &&
		ui.physicalSelectionIds.includes(id)
			? ui.physicalSelectionIds
			: [id];
	if (!instance && selected.length === 1) {
		beginFixtureEdit(controller, fixture, kind, axis);
		return;
	}
	const vector = (instance ?? fixture)[kind] ?? { x: 0, y: 0, z: 0 };
	ui.setEditError("");
	ui.setSelectedFixture(fixture.fixture_id);
	ui.setVector(vector);
	ui.setEditText(String(kind === "location" ? vector[axis] / 1_000 : vector[axis]));
	ui.setMultipatchEdit({
		fixtureId: fixture.fixture_id,
		instanceId: id,
		kind,
		axis,
		physicalTargets: selected,
	});
}

export async function saveMultipatchVectorInput(
	controller: PatchController,
	value: string,
) {
	const edit = controller.ui.multipatchEdit;
	if (
		!edit ||
		(edit.kind !== "location" && edit.kind !== "rotation") ||
		!edit.axis
	)
		return;
	const fixture = controller.data.all.find(
		(candidate) => candidate.fixture_id === edit.fixtureId,
	);
	if (!fixture) return;
	const kind = edit.kind;
	const axis = edit.axis;
	const targets = edit.physicalTargets?.length
		? edit.physicalTargets
		: [edit.instanceId];
	const available = new Set((fixture.multipatch ?? []).map((copy) => copy.id));
	if (targets.some((id) => id !== PRIMARY_PHYSICAL_PATCH && !available.has(id))) {
		controller.ui.setEditError("A selected copy was removed. Select the rows again.");
		return;
	}
	const points = /THRU|\+/i.test(value)
		? splitSpread(value, targets.length)
		: value.trim() && Number.isFinite(Number(value))
			? Array<number>(targets.length).fill(Number(value))
			: null;
	if (!points) {
		controller.ui.setEditError(splitSpreadError);
		return;
	}
	const values = kind === "location"
		? points.map((point) => Math.round(point * 1_000))
		: points;
	if (targets.length === 1) {
		const target = targets[0];
		const changed = await controller.patch.updateFixtureIntent(
			fixture.fixture_id,
			target === PRIMARY_PHYSICAL_PATCH ? null : target,
			kind === "location"
				? {
						type: "set_location_axis",
						axis,
						millimetres: values[0],
					}
				: {
						type: "set_rotation_axis",
						axis,
						degrees: values[0],
					},
		);
		if (changed) closeMultipatchEdit(controller);
		return;
	}
	let primary = fixture[kind] ?? { x: 0, y: 0, z: 0 };
	const byTarget = new Map(
		targets.map((target, index) => [target, values[index]]),
	);
	if (byTarget.has(PRIMARY_PHYSICAL_PATCH))
		primary = { ...primary, [axis]: byTarget.get(PRIMARY_PHYSICAL_PATCH) };
	const multipatch = (fixture.multipatch ?? []).map((instance) =>
		byTarget.has(instance.id)
			? {
					...instance,
					...(kind === "location" ? { stage_position_set: true } : {}),
					[kind]: {
						...instance[kind],
						[axis]: byTarget.get(instance.id),
					},
				}
			: instance,
	);
	const changes = byTarget.has(PRIMARY_PHYSICAL_PATCH)
		? {
				[kind]: primary,
				...(kind === "location" ? { stage_position_set: true } : {}),
				multipatch,
			}
		: { multipatch };
	if (await controller.patch.updateFixture(fixture.fixture_id, changes))
		closeMultipatchEdit(controller);
}

export async function saveMultipatchEdit(
	controller: PatchController,
	value = controller.ui.editText,
) {
	const edit = controller.ui.multipatchEdit;
	if (!edit) return;
	controller.ui.setEditError("");
	const fixture = controller.data.all.find(
		(item) => item.fixture_id === edit.fixtureId,
	);
	const instance = fixture?.multipatch?.find(
		(item) => item.id === edit.instanceId,
	);
	if (!fixture || !instance) return;
	const changes = multipatchChanges(controller, fixture, instance, value);
	if (!changes) return;
	const multipatch = (fixture.multipatch ?? []).map((item) =>
		item.id === instance.id ? { ...item, ...changes } : item,
	);
	if (edit.kind === "location" && !edit.axis) {
		if (await controller.patch.updateFixture(fixture.fixture_id, { multipatch }))
			controller.ui.setMultipatchEdit(null);
		return;
	}
	if (edit.kind !== "address") {
		const action =
			edit.kind === "pan_tilt"
				? {
						type: "set_pan_tilt" as const,
						invertPan: changes.invert_pan ?? instance.invert_pan ?? false,
						invertTilt: changes.invert_tilt ?? instance.invert_tilt ?? false,
					}
				: edit.kind === "bracket_angle"
					? {
							type: "set_bracket_angle" as const,
							degrees: changes.bracket_angle ?? instance.bracket_angle ?? 0,
						}
					: edit.kind === "shaper_angle"
						? {
								type: "set_shaper_module_rotation" as const,
								degrees: changes.shaper_angle ?? null,
							}
						: edit.kind === "location" && edit.axis
							? {
									type: "set_location_axis" as const,
									axis: edit.axis,
									millimetres:
										changes.location?.[edit.axis] ??
										instance.location?.[edit.axis] ??
										0,
								}
							: edit.kind === "rotation" && edit.axis
								? {
										type: "set_rotation_axis" as const,
										axis: edit.axis,
										degrees:
											changes.rotation?.[edit.axis] ??
											instance.rotation?.[edit.axis] ??
											0,
									}
								: null;
		if (
			action &&
			(await controller.patch.updateFixtureIntent(
				fixture.fixture_id,
				instance.id,
				action,
			))
		) {
			controller.ui.setMultipatchEdit(null);
			if (edit.kind === "pan_tilt")
				controller.dispatch({ type: "SET_PATCH_ARMED", value: false });
		}
		return;
	}
	if (
		await controller.patch.updateFixture(fixture.fixture_id, {
			multipatch,
		})
	)
		controller.ui.setMultipatchEdit(null);
}

function multipatchChanges(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance,
	value: string,
): Partial<MultiPatchInstance> | null {
	const edit = controller.ui.multipatchEdit;
	if (!edit) return null;
	if (edit.kind === "pan_tilt") {
		const choice = combinedPolicyValues(value as CombinedPolicyChoice);
		const applicable = fixturePolicyApplicability(fixture.definition);
		return {
			invert_pan: applicable.pan
				? choice.first
				: (instance.invert_pan ?? false),
			invert_tilt: applicable.tilt
				? choice.second
				: (instance.invert_tilt ?? false),
		};
	}
	if (
		edit.kind === "address" &&
		definitionSplits(fixture.definition).length > 1
	)
		return splitAddressChanges(controller, fixture);
	if (edit.kind === "address")
		return singleAddressChanges(controller, fixture, instance, value);
	if (edit.kind === "bracket_angle") {
		const degrees = Number(value);
		return Number.isFinite(degrees) ? { bracket_angle: degrees } : null;
	}
	// Clearing the field takes the module off this instance again.
	if (edit.kind === "shaper_angle") {
		const trimmed = value.trim();
		if (!trimmed) return { shaper_angle: null };
		const degrees = Number(trimmed);
		return Number.isFinite(degrees) ? { shaper_angle: degrees } : null;
	}
	if (edit.kind !== "location" && edit.kind !== "rotation") return null;
	// A single-axis edit recomposes over the instance's current siblings so it can
	// never resubmit a stale value for an axis it did not touch.
	return {
		...(edit.kind === "location" ? { stage_position_set: true } : {}),
		[edit.kind]: edit.axis
			? { ...instance[edit.kind], [edit.axis]: controller.ui.vector[edit.axis] }
			: controller.ui.vector,
	};
}

function splitAddressChanges(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
) {
	const parsed = definitionSplits(fixture.definition).map((split) => {
		const raw = controller.ui.editSplitDrafts[split.number]?.trim() ?? "";
		return {
			split: split.number,
			raw,
			value: raw ? parsePatchAddress(raw) : null,
		};
	});
	if (parsed.some((item) => item.raw && !item.value)) {
		controller.ui.setEditError(
			"Enter split patches as universe.address, for example 1.101.",
		);
		return null;
	}
	const split_patches: SplitPatch[] = parsed.map((item) => ({
		split: item.split,
		universe: item.value?.universe ?? null,
		address: item.value?.address ?? null,
	}));
	const invalid = splitPatchSetError(fixture.definition, split_patches);
	if (invalid) {
		controller.ui.setEditError(invalid);
		return null;
	}
	const primary =
		split_patches.find((patch) => patch.split === 1) ?? split_patches[0];
	return {
		split_patches,
		universe: primary?.universe ?? null,
		address: primary?.address ?? null,
	};
}

function singleAddressChanges(
	controller: PatchController,
	fixture: PatchController["data"]["all"][number],
	instance: MultiPatchInstance,
	value: string,
) {
	const parsed = parsePatchAddress(value);
	if (fixture.definition.schema_version >= 2) {
		const split = definitionSplits(fixture.definition)[0]?.number ?? 1;
		if (parsed || !value.trim() || value.trim() === "0")
			return replaceSelectedSplitPatch(
				fixture.definition,
				instance.split_patches,
				instance.universe,
				instance.address,
				split,
				parsed,
			);
	} else if (parsed) return parsed;
	else if (!value.trim() || value.trim() === "0")
		return { universe: null, address: null };
	controller.ui.setEditError(
		"Enter the patch as universe.address or clear it to unpatch.",
	);
	return null;
}

export function closeMultipatchEdit(controller: PatchController) {
	if (controller.appState?.patchSetArmed)
		controller.dispatch({ type: "SET_PATCH_ARMED", value: false });
	controller.ui.setEditError("");
	controller.ui.setMultipatchEdit(null);
}

export function multipatchVectorIsDirty(controller: PatchController) {
	const edit = controller.ui.multipatchEdit;
	if (!edit || edit.kind === "address" || edit.kind === "pan_tilt")
		return false;
	const fixture = controller.data.all.find(
		(item) => item.fixture_id === edit.fixtureId,
	);
	const instance = fixture?.multipatch?.find(
		(item) => item.id === edit.instanceId,
	);
	if (!instance || (edit.kind !== "location" && edit.kind !== "rotation"))
		return false;
	if (edit.axis)
		return controller.ui.vector[edit.axis] !== instance[edit.kind][edit.axis];
	return (
		JSON.stringify(controller.ui.vector) !== JSON.stringify(instance[edit.kind])
	);
}

export function requestMultipatchEditClose(controller: PatchController) {
	if (multipatchVectorIsDirty(controller))
		controller.ui.setEditCloseConfirm("multipatch");
	else closeMultipatchEdit(controller);
}
