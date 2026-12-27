import type { MultiPatchInstance, PatchedFixture } from "../../../api/types";
import { changedPatchFixtureCandidate } from "../../../features/patch/PatchContext";
import type { PatchController, PatchRowMouseEvent } from "./controller";
import { cancelEdit, completeEdit } from "./editSession";
import { unpatchFixtureChanges } from "./patchModel";
import {
	fixtureSelectionIds,
	orderedFixtureSelectionIds,
	selectedPatchFixtures,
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
	if (!selected) return;
	const selection = selectedPatchFixtures(
		controller.data.all,
		controller.selection.orderedFixtureIds ?? [],
	);
	const targets = selection.includes(selected) ? selection : [selected];
	const moving = targets.filter((f) => (f.layer_id || "default") !== layerId);
	const changes = { layer_id: layerId };
	if (moving.length === 1) {
		if (!(await controller.patch.updateFixture(moving[0].fixture_id, changes)))
			return false;
	} else if (moving.length > 1) {
		const candidates = moving.map((fixture) =>
			changedPatchFixtureCandidate(fixture, changes),
		);
		if (!(await controller.patch.patchFixtures(candidates))) return false;
	}
	controller.ui.setLayerModal(null);
	controller.dispatch({ type: "SET_PATCH_ARMED", value: false });
	return true;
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
