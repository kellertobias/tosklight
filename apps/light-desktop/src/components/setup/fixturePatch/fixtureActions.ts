import type { MultiPatchInstance, PatchedFixture } from "../../../api/types";
import { changedPatchFixtureCandidate } from "../../../features/patch/PatchContext";
import { isVisualOnly } from "../patchUtils";
import type { PatchController, PatchRowMouseEvent } from "./controller";
import { cancelEdit, completeEdit } from "./editSession";
import {
	fixtureDisplayId,
	parseFixtureNumber,
	parseVirtualFixtureNumber,
} from "./fixtureIds";
import { unpatchFixtureChanges } from "./patchModel";
import {
	fixtureSelectionIds,
	orderedFixtureSelectionIds,
	toggledFixtureSelection,
} from "./selection";

export async function createLayer(
	controller: PatchController,
	value = controller.ui.layerName,
) {
	const name = value.trim();
	if (!name) return;
	const id = crypto.randomUUID();
	if (
		await controller.server?.savePatchLayer({
			id,
			name,
			order: controller.data.layers.length,
		})
	) {
		controller.ui.setActiveLayer(id);
		controller.ui.setLayerName("");
		controller.ui.setLayerModal(null);
	}
}

export async function selectLayer(
	controller: PatchController,
	layerId: string,
) {
	const selected = controller.data.selected;
	if (
		selected &&
		(await controller.patch.updateFixture(selected.fixture_id, {
			layer_id: layerId,
		}))
	) {
		controller.ui.setLayerModal(null);
		controller.dispatch({ type: "SET_PATCH_ARMED", value: false });
	}
}

export async function unpatchCurrentFixture(controller: PatchController) {
	const selected = controller.data.selected;
	if (!selected) return;
	if (
		await controller.patch.updateFixture(
			selected.fixture_id,
			unpatchFixtureChanges(selected),
		)
	)
		cancelEdit(controller);
}

export function requestFixtureDelete(
	controller: PatchController,
	fixture: PatchedFixture,
	instance: MultiPatchInstance | null = null,
) {
	if (controller.ui.deleteConfirm || !controller.deleteTarget.consume()) return false;
	controller.ui.setDeleteConfirm({ fixture, instance });
	return true;
}

export async function deleteFixture(controller: PatchController) {
	const target = controller.ui.deleteConfirm;
	if (!target) return false;
	const fixtureId = target.fixture.fixture_id;
	const removed = target.instance
		? await controller.patch.deleteMultipatch(fixtureId, target.instance.id)
		: await controller.patch.deleteFixture(fixtureId);
	if (!removed) return false;
	controller.ui.setDeleteConfirm(null);
	if (!target.instance && controller.ui.selectedFixture === fixtureId)
		controller.ui.setSelectedFixture(null);
	return true;
}

export async function unpatchFixtureFromDeleteConfirm(
	controller: PatchController,
) {
	const target = controller.ui.deleteConfirm;
	const fixture = controller.data.all.find((candidate) => candidate.fixture_id === target?.fixture.fixture_id);
	if (!fixture || target?.instance) return false;
	const unpatched = await controller.patch.updateFixture(
		fixture.fixture_id,
		unpatchFixtureChanges(fixture),
	);
	if (unpatched) controller.ui.setDeleteConfirm(null);
	return unpatched;
}

export async function unpatchConflictsAndApply(controller: PatchController) {
	const { selected } = controller.data;
	const { pending, blockedBy } = controller.ui;
	if (
		!selected ||
		!pending ||
		!window.confirm("Unpatch the conflicting fixtures and apply this change?")
	)
		return;
	const candidates = [
		...blockedBy.map((fixture) =>
			changedPatchFixtureCandidate(
				fixture,
				unpatchFixtureChanges(fixture),
			),
		),
		changedPatchFixtureCandidate(selected, pending),
	];
	if (!(await controller.patch.patchFixtures(candidates))) {
		controller.ui.setEditError(
			"The conflicting fixtures could not be unpatched. No patch changes were applied.",
		);
		return;
	}
	completeEdit(controller);
}

export async function setFixtureNumber(
	controller: PatchController,
	fixture: PatchedFixture,
) {
	const visualOnly = isVisualOnly(fixture.definition);
	const value = window.prompt("Fixture ID", String(fixtureDisplayId(fixture)));
	if (value == null) return;
	if (visualOnly) {
		await setVirtualFixtureNumber(controller, fixture, value);
		return;
	}
	const number = parseFixtureNumber(value);
	if (number == null) {
		window.alert("Fixture IDs must be positive whole numbers.");
		return;
	}
	if (
		controller.data.all.some(
			(candidate) =>
				candidate.fixture_id !== fixture.fixture_id &&
				candidate.fixture_number === number,
		)
	) {
		window.alert(`Fixture ID ${number} is already in use.`);
		return;
	}
	if (
		await controller.patch.updateFixture(fixture.fixture_id, {
			fixture_number: number,
			virtual_fixture_number: null,
		})
	)
		controller.dispatch({ type: "SET_PATCH_ARMED", value: false });
}

async function setVirtualFixtureNumber(
	controller: PatchController,
	fixture: PatchedFixture,
	value: string,
) {
	const number = parseVirtualFixtureNumber(value);
	if (number == null) {
		window.alert("Visual fixture IDs must start at 0.1.");
		return;
	}
	if (
		controller.data.all.some(
			(candidate) =>
				candidate.fixture_id !== fixture.fixture_id &&
				candidate.virtual_fixture_number === number,
		)
	) {
		window.alert(`Fixture ID 0.${number} is already in use.`);
		return;
	}
	if (
		await controller.patch.updateFixture(fixture.fixture_id, {
			fixture_number: null,
			virtual_fixture_number: number,
		})
	)
		controller.dispatch({ type: "SET_PATCH_ARMED", value: false });
}

export function selectPatchFixture(
	controller: PatchController,
	fixture: PatchedFixture,
	event: PatchRowMouseEvent,
) {
	const { ui, appState } = controller;
	ui.setSelectedFixture(fixture.fixture_id);
	if (appState.patchSetArmed) return;
	const ordered = controller.data.visible;
	if (event.shiftKey && ui.selectionAnchor.current) {
		selectFixtureRange(controller, ordered, fixture.fixture_id);
	} else if (event.ctrlKey || event.metaKey) {
		selectFixtureAdditively(controller, fixture);
	} else {
		void controller.selection.actions?.replace({
			resolvedFixtures: fixtureSelectionIds(fixture),
		});
	}
	ui.selectionAnchor.current = fixture.fixture_id;
}

function selectFixtureRange(
	controller: PatchController,
	ordered: readonly PatchedFixture[],
	fixtureId: string,
) {
	const anchor = controller.ui.selectionAnchor.current;
	if (!anchor) return;
	const from = ordered.findIndex((fixture) => fixture.fixture_id === anchor);
	const to = ordered.findIndex((fixture) => fixture.fixture_id === fixtureId);
	if (from >= 0 && to >= 0)
		void controller.selection.actions?.replace({
			resolvedFixtures: orderedFixtureSelectionIds(
				ordered.slice(Math.min(from, to), Math.max(from, to) + 1),
			),
		});
}

function selectFixtureAdditively(
	controller: PatchController,
	fixture: PatchedFixture,
) {
	const current = controller.selection.orderedFixtureIds;
	const actions = controller.selection.actions;
	if (!current || !actions) return;
	void actions.replace({
		resolvedFixtures: toggledFixtureSelection(current, fixture),
	});
}
