import { splitSpread, splitSpreadError } from "@tosklight/ui/input";
import { selectedPatchFixtures } from "./selection";
import {
	SCENERY_AXES,
	placedSceneryMetres,
	sceneryOf,
} from "./scenerySize";
import { isSceneryOptionEdit, sceneryOptionChange } from "./sceneryOptions";
import { modelScaleChange } from "./modelScale";
import { rootProgrammingCorrespondences, rootProgrammingDecision } from "./replacementProgramming";
import type { SplitPatch } from "../../../api/types";
import type { PatchFixtureUpdateAction } from "../../../features/patch/contracts";
import { parsePatchAddress } from "../../input/ConsoleFields";
import { compatibleHighlightOverrides, isVisualOnly } from "../patchUtils";
import {
	type CombinedPolicyChoice,
	combinedPolicyValues,
} from "./combinedPolicy";
import type { PatchController } from "./controller";
import { applyEdit, completeEdit, finishEdit } from "./editSession";
import { parseFixtureNumber, parseVirtualFixtureNumber } from "./fixtureIds";
import {
	definitionSplits,
	fixturePolicyApplicability,
	reconcileModePatchChanges,
	replaceSelectedSplitPatch,
} from "./patchModel";

export function saveEdit(
	controller: PatchController,
	value = controller.ui.editText,
) {
	const { selected, all, definition } = controller.data;
	const { edit, vector, editAxis } = controller.ui;
	if (!selected) return;
	if (edit === "number") return void saveFixtureNumber(controller, value);
	if (edit === "name")
		void applyEdit(controller, { name: value.trim() || selected.name });
	if (edit === "address") saveSingleAddress(controller, value);
	if (edit === "mib") {
		const result = parseMibInput(value);
		if ("error" in result) controller.ui.setEditError(result.error);
		else
			void applyFixtureIntent(controller, {
				type: "set_move_in_black",
				enabled: result.changes.move_in_black_enabled,
				delayMillis: result.changes.move_in_black_delay_millis,
			});
	}
	if (edit === "masters") {
		const choice = combinedPolicyValues(value as CombinedPolicyChoice);
		const applicable = fixturePolicyApplicability(selected.definition);
		void applyFixtureIntent(controller, {
			type: "set_masters",
			groupMastersEnabled: applicable.groupMasters
				? choice.first
				: (selected.group_masters_enabled ?? true),
			grandMasterEnabled: applicable.grandMaster
				? choice.second
				: (selected.grand_master_enabled ?? true),
		});
	}
	if (edit === "pan_tilt") {
		const choice = combinedPolicyValues(value as CombinedPolicyChoice);
		const applicable = fixturePolicyApplicability(selected.definition);
		void applyFixtureIntent(controller, {
			type: "set_pan_tilt",
			invertPan: applicable.pan ? choice.first : (selected.invert_pan ?? false),
			invertTilt: applicable.tilt
				? choice.second
				: (selected.invert_tilt ?? false),
		});
	}
	if (edit === "bracket_angle") {
		const degrees = Number(value);
		if (Number.isFinite(degrees))
			void applyFixtureIntent(controller, {
				type: "set_bracket_angle",
				degrees,
			});
	}
	// Clearing the field takes the module off the fixture again; any number fits one at that
	// angle. Nothing else can say "there is no shaper here" as plainly.
	if (edit === "shaper_angle") {
		const trimmed = value.trim();
		const degrees = Number(trimmed);
		if (!trimmed)
			void applyFixtureIntent(controller, {
				type: "set_shaper_module_rotation",
				degrees: null,
			});
		else if (Number.isFinite(degrees))
			void applyFixtureIntent(controller, {
				type: "set_shaper_module_rotation",
				degrees,
			});
	}
	if (edit === "internal_bindings") {
		const bindings = parseInternalBindingDraft(value);
		if (!bindings) {
			controller.ui.setEditError("Enter valid logical library and output names.");
		} else {
			void applyEdit(controller, { internal_bindings: bindings });
		}
	}
	const sceneryAxis = SCENERY_AXES.find((entry) => entry.edit === edit);
	if (sceneryAxis) void saveSceneryMeasurement(controller, sceneryAxis, value);
	if (isSceneryOptionEdit(edit)) {
		const result = sceneryOptionChange(selected, edit, value);
		if ("error" in result) controller.ui.setEditError(result.error);
		else void applyEdit(controller, { scenery_options: result.options });
	}
	if (edit === "model_scale") {
		const result = modelScaleChange(value);
		if ("error" in result) controller.ui.setEditError(result.error);
		else void applyEdit(controller, result);
	}
	// None is stored as no reference at all, which is how every fixture placed before points read.
	if (edit === "position_reference")
		void applyEdit(controller, { position_master: value.trim() || null });
	if (edit === "crowd_width" || edit === "crowd_depth")
		void saveCrowdFootprint(controller, edit, value);
	if (edit === "location" && !editAxis)
		void applyEdit(controller, { location: vector, stage_position_set: true });
	if ((edit === "location" || edit === "rotation") && editAxis)
		void applyFixtureIntent(
			controller,
			edit === "location"
				? {
						type: "set_location_axis",
						axis: editAxis,
						millimetres: vector[editAxis],
					}
				: {
						type: "set_rotation_axis",
						axis: editAxis,
						degrees: vector[editAxis],
					},
		);
	if (edit === "mode" && definition && controller.ui.replacingFixture) {
		const revision = controller.ui.replacementRevision;
		const profile = definition.profile_snapshot;
		const headMapping = selected.logical_heads.map(head => ({ fixtureId: head.fixture_id,
			targetProfileHeadId: controller.ui.replacementHeads[head.fixture_id] === "__unmapped"
				? null : controller.ui.replacementHeads[head.fixture_id] }));
		if (!revision || !profile || !definition.mode_id || headMapping.some(head => !head.targetProfileHeadId && head.targetProfileHeadId !== null)) {
			controller.ui.setEditError("Choose a target head or explicitly leave unmatched for every existing logical head.");
			return;
		}
        const rootRows = rootProgrammingCorrespondences(selected.definition, definition);
        const rootDecisions = rootRows.map(row => rootProgrammingDecision(row, controller.ui.replacementHeads[row.key]));
        if (rootDecisions.some(decision => decision === null)) {
            controller.ui.setEditError("Choose replacement owners or explicitly leave unmatched for every existing shared-head programming family.");
            return;
        }
		void applyFixtureIntent(controller, {type: "replace_profile", profileId: profile.id,
			profileRevision: profile.revision, modeId: definition.mode_id, headMapping,
            rootProgrammingMapping: rootDecisions.filter(decision => decision !== null),
			expectedShowRevision: revision.show, expectedPatchRevision: revision.patch });
		return;
	}
	if (edit === "mode" && definition) {
		const highlight_overrides = compatibleHighlightOverrides(
			definition,
			selected.highlight_overrides,
		);
		void applyEdit(controller, {
			...reconcileModePatchChanges(selected, definition),
			highlight_overrides,
		});
	}
	void all;
}

async function saveCrowdFootprint(
	controller: PatchController,
	kind: "crowd_width" | "crowd_depth",
	value: string,
) {
	const selected = controller.data.selected;
	const crowd = selected?.definition.profile_snapshot?.crowd;
	const actions = controller.stageActions;
	if (!selected || !crowd || !actions?.canWrite) {
		controller.ui.setEditError("The Crowd Area footprint cannot be edited right now.");
		return;
	}
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed < 1 || parsed > 250) {
		controller.ui.setEditError("Enter a crowd footprint from 1 to 250 metres.");
		return;
	}
	const stored = controller.stagePositions3d[selected.fixture_id];
	const width =
		kind === "crowd_width"
			? parsed
			: (stored?.crowdWidthMetres ?? crowd.default_width_metres);
	const depth =
		kind === "crowd_depth"
			? parsed
			: (stored?.crowdDepthMetres ?? crowd.default_depth_metres);
	try {
		await actions.setCrowdFootprint(selected.fixture_id, width, depth);
		completeEdit(controller);
	} catch (error) {
		controller.ui.setEditError(
			error instanceof Error ? error.message : "The crowd footprint could not be saved.",
		);
	}
}

export function parseInternalBindingDraft(value: string) {
	try {
		const draft = JSON.parse(value) as { library?: unknown; output?: unknown };
		const normalize = (candidate: unknown) => {
			if (typeof candidate !== "string") return undefined;
			const trimmed = candidate.trim();
			return trimmed || undefined;
		};
		const library = normalize(draft.library);
		const output = normalize(draft.output);
		if ((library?.length ?? 0) > 128 || (output?.length ?? 0) > 128)
			return null;
		return { library, output };
	} catch {
		return null;
	}
}

async function applyFixtureIntent(
	controller: PatchController,
	action: PatchFixtureUpdateAction,
) {
	const selected = controller.data.selected;
	if (!selected) return;
	controller.ui.setEditError("");
	let requestError = "";
	const applied =
		action.type === "replace_profile"
			? await controller.patch.updateFixtureIntent(
					selected.fixture_id,
					null,
					action,
					(error) => {
						requestError = error.message;
					},
				)
			: await controller.patch.updateFixtureIntent(
					selected.fixture_id,
					null,
					action,
				);
	if (applied) completeEdit(controller);
	else
		controller.ui.setEditError(
			requestError ||
				controller.patch.error ||
				(action.type === "replace_profile"
					? "The replacement could not be applied. Reopen Product / mode to review the current fixture and its head mapping."
					: "The fixture update could not be applied."),
		);
}

export function vectorTargets(controller: PatchController) {
	const selected = controller.data.selected;
	const targets = selectedPatchFixtures(
		controller.data.all,
		controller.selection.orderedFixtureIds ?? [],
	);
	return selected && targets.includes(selected) ? targets : [];
}

export async function saveVectorSpread(
	controller: PatchController,
	kind: "location" | "rotation",
	axis: "x" | "y" | "z",
	points: number[],
) {
	const fixtureIds = vectorTargets(controller).map((fixture) => fixture.fixture_id);
	if (fixtureIds.length < 2) {
		controller.ui.setEditError(
			"Select at least two fixtures to spread a value.",
		);
		return;
	}
	const scaledPoints =
		kind === "location" ? points.map((point) => point * 1_000) : points;
	if (
		await controller.patch.spreadFixtureVector({
			fixtureIds,
			kind,
			axis,
			points: scaledPoints,
		})
	)
		completeEdit(controller);
	else controller.ui.setEditError("The fixture spread could not be applied.");
}

export async function saveVectorAxisInput(
	controller: PatchController,
	kind: "location" | "rotation",
	axis: "x" | "y" | "z",
	value: string,
) {
	const count = vectorTargets(controller).length;
	if (value.includes("+")) {
		const points = splitSpread(value, count);
		if (!points) return controller.ui.setEditError(splitSpreadError);
		await saveVectorSpread(controller, kind, axis, points);
		return;
	}
	const parts = value.trim().split(/\s*THRU\s*/i);
	const points = parts.map(Number);
	if (parts.some((part) => !part) || !points.every(Number.isFinite)) {
		controller.ui.setEditError("Enter numeric values separated by THRU.");
		return;
	}
	const parsed = points[0];
	if (points.length > 1 || count > 1) {
		await saveVectorSpread(controller, kind, axis, points.length > 1 ? points : [parsed, parsed]);
		return;
	}
	const selected = controller.data.selected;
	if (!selected) return;
	await applyFixtureIntent(
		controller,
		kind === "location"
			? {
					type: "set_location_axis",
					axis,
					millimetres: Math.round(parsed * 1_000),
				}
			: { type: "set_rotation_axis", axis, degrees: parsed },
	);
}

export function parseMibInput(value: string):
	| {
			changes: {
				move_in_black_enabled: boolean;
				move_in_black_delay_millis: number;
			};
	  }
	| { error: string } {
	const trimmed = value.trim();
	if (trimmed.toLowerCase() === "off")
		return {
			changes: {
				move_in_black_enabled: false,
				move_in_black_delay_millis: 0,
			},
		};
	if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed))
		return { error: "Enter Off or a finite non-negative delay in seconds." };
	const seconds = Number(trimmed);
	if (!Number.isFinite(seconds))
		return { error: "Enter Off or a finite non-negative delay in seconds." };
	const milliseconds = Math.round(seconds * 1_000);
	if (!Number.isSafeInteger(milliseconds))
		return { error: "The MIB delay is too large to store safely." };
	return {
		changes: {
			move_in_black_enabled: true,
			move_in_black_delay_millis: milliseconds,
		},
	};
}

async function saveFixtureNumber(controller: PatchController, value: string) {
	const { selected, all } = controller.data;
	if (!selected || controller.patch.pendingFixtureIds.has(selected.fixture_id)) return;
	const visual = isVisualOnly(selected.definition);
	const number = visual ? parseVirtualFixtureNumber(value) : parseFixtureNumber(value);
	if (number == null) {
		controller.ui.setEditError(visual
			? "Enter a visual fixture ID such as 0.1."
			: "Enter a positive whole number for the fixture ID.");
		return;
	}
	const field = visual ? "virtual_fixture_number" : "fixture_number";
	const owner = all.find((item) => item.fixture_id !== selected.fixture_id && item[field] === number);
	if (owner) {
		controller.ui.setEditError(`Fixture ID ${value} is already in use by ${owner.name || owner.definition.name}.`);
		return;
	}
	if (selected[field] === number) return completeEdit(controller);
	controller.ui.setEditError("");
	const saved = await finishEdit(controller, {
		fixture_number: visual ? null : number,
		virtual_fixture_number: visual ? number : null,
	});
	if (!saved) controller.ui.setEditError("Could not save this ID. Check the current patch and try again.");
}

function saveSingleAddress(controller: PatchController, value: string) {
	const selected = controller.data.selected;
	if (!selected) return;
	const parsed = parsePatchAddress(value);
	if (selected.definition.schema_version >= 2) {
		const split = definitionSplits(selected.definition)[0]?.number ?? 1;
		if (parsed)
			void applyEdit(
				controller,
				replaceSelectedSplitPatch(
					selected.definition,
					selected.split_patches,
					selected.universe,
					selected.address,
					split,
					parsed,
				),
			);
		else if (!value.trim())
			void applyEdit(
				controller,
				replaceSelectedSplitPatch(
					selected.definition,
					selected.split_patches,
					selected.universe,
					selected.address,
					split,
					null,
				),
			);
	} else if (parsed) void applyEdit(controller, parsed);
	else if (!value.trim())
		void applyEdit(controller, { universe: null, address: null });
}

export function saveSplitEdit(controller: PatchController) {
	const selected = controller.data.selected;
	if (!selected) return;
	const parsed = parseSplitDrafts(controller);
	if (!parsed) return;
	const primary = parsed.find((item) => item.split === 1) ?? parsed[0];
	void applyEdit(controller, {
		split_patches: parsed,
		universe: primary?.universe ?? null,
		address: primary?.address ?? null,
	});
}

export function saveSelectedSplitEdit(controller: PatchController) {
	const selected = controller.data.selected;
	const split = controller.ui.editingSplit;
	if (!selected || split == null) return;
	const raw = controller.ui.editSplitDrafts[split]?.trim() ?? "";
	const value = raw ? parsePatchAddress(raw) : null;
	if (raw && !value) {
		controller.ui.setEditError(
			"Enter the split patch as universe.address, for example 1.101.",
		);
		return;
	}
	void applyEdit(
		controller,
		replaceSelectedSplitPatch(
			selected.definition,
			selected.split_patches,
			selected.universe,
			selected.address,
			split,
			value,
		),
	);
}

function parseSplitDrafts(controller: PatchController): SplitPatch[] | null {
	const selected = controller.data.selected;
	if (!selected) return null;
	const parsed = definitionSplits(selected.definition).map((split) => {
		const raw = controller.ui.editSplitDrafts[split.number]?.trim() ?? "";
		return {
			split: split.number,
			raw,
			value: raw ? parsePatchAddress(raw) : null,
		};
	});
	if (parsed.some((item) => item.raw && !item.value)) return null;
	return parsed.map((item) => ({
		split: item.split,
		universe: item.value?.universe ?? null,
		address: item.value?.address ?? null,
	}));
}

/**
 * One measurement of a generated Venue object, held to what the object can be built at.
 *
 * The size travels with the placed object, so it is a patch edit like a location rather than
 * something stored beside the show. It is written in millimetres, as every measurement the patch
 * carries is, and shown in metres because that is how a venue is measured.
 */
async function saveSceneryMeasurement(
	controller: PatchController,
	axis: (typeof SCENERY_AXES)[number],
	value: string,
) {
	const selected = controller.data.selected;
	const scenery = selected ? sceneryOf(selected) : null;
	if (!selected || !scenery) return;
	const parsed = Number(value);
	const low = scenery.minimum_size_metres[axis.key];
	const high = scenery.maximum_size_metres[axis.key];
	if (!Number.isFinite(parsed) || parsed < low || parsed > high) {
		controller.ui.setEditError(
			`Enter a ${axis.label.toLowerCase()} from ${low} to ${high} metres.`,
		);
		return;
	}
	const placed = { ...placedSceneryMetres(selected, scenery), [axis.key]: parsed };
	void applyEdit(controller, {
		scenery_size_metres: {
			x: Math.round(placed.x * 1_000),
			y: Math.round(placed.y * 1_000),
			z: Math.round(placed.z * 1_000),
		},
	});
}
