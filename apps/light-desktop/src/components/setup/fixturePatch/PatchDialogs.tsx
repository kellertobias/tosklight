import { ErrorAlert } from "@tosklight/ui";
import { Button, ModalRegistration, ModalTitleBar, TextInput } from "@tosklight/ui";
import { useState } from "react";
import { fixtureRange } from "../patchUtils";
import { usePatchController } from "./controller";
import { cancelEdit } from "./editSession";
import {
	createLayer,
	deleteFixture,
	unpatchConflictsAndApply,
	unpatchCurrentFixture,
	unpatchFixtureFromDeleteConfirm,
} from "./fixtureActions";
import { fixtureDisplayId } from "./fixtureIds";
import { closeMultipatchEdit } from "./multipatchActions";
import { closePlacement } from "./placementDraft";

export function PlacementCloseConfirm() {
	const controller = usePatchController();
	if (!controller.ui.placementCloseConfirm) return null;
	const stay = () => controller.ui.setPlacementCloseConfirm(false);
	return (
		<ModalRegistration onClose={stay}>
			<div className="stacked-modal-layer">
			<section
				className="nested-modal patch-small-modal"
				role="dialog"
				aria-modal="true"
				aria-labelledby="close-add-fixture-title"
			>
				<ModalTitleBar
					title="Close Add Fixture?"
					titleId="close-add-fixture-title"
					onClose={stay}
				/>
				<p>
					Your changes in Add Fixture have not been applied. Do you really want
					to close?
				</p>
				<footer>
					<Button className="danger" onClick={() => closePlacement(controller)}>
						Yes, close
					</Button>
					<Button onClick={stay}>
						Stay in Add Fixture
					</Button>
				</footer>
			</section>
			</div>
		</ModalRegistration>
	);
}

export function EditCloseConfirm() {
	const controller = usePatchController();
	const target = controller.ui.editCloseConfirm;
	if (!target) return null;
	const keepEditing = () => controller.ui.setEditCloseConfirm(null);
	return (
		<ModalRegistration onClose={keepEditing}>
			<div className="stacked-modal-layer">
			<section
				className="nested-modal patch-small-modal"
				role="dialog"
				aria-modal="true"
				aria-label="Discard fixture changes?"
			>
				<ModalTitleBar title="Discard changes?" onClose={keepEditing} />
				<p>
					The changed{" "}
					{target === "fixture"
						? controller.ui.edit
						: controller.ui.multipatchEdit?.kind}{" "}
					values have not been saved.
				</p>
				<footer>
					<Button
						className="danger"
						onClick={() => {
							controller.ui.setEditCloseConfirm(null);
							if (target === "fixture") cancelEdit(controller);
							else closeMultipatchEdit(controller);
						}}
					>
						Discard changes
					</Button>
					<Button onClick={keepEditing}>
						Keep editing
					</Button>
				</footer>
			</section>
			</div>
		</ModalRegistration>
	);
}

export function DeleteConfirm() {
	const controller = usePatchController();
	const target = controller.ui.deleteConfirm;
	if (!target) return null;
	return <FixtureDeleteDialog target={target} />;
}

function FixtureDeleteDialog({
	target,
}: {
	target: NonNullable<ReturnType<typeof usePatchController>["ui"]["deleteConfirm"]>;
}) {
	const controller = usePatchController();
	const { fixture, instance } = target;
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const abort = () => {
		if (!busy) controller.ui.setDeleteConfirm(null);
	};
	const apply = async (
		action: (value: typeof controller) => Promise<boolean>,
		failure: string,
	) => {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			if (!(await action(controller))) setError(failure);
		} finally {
			setBusy(false);
		}
	};
	const fixtureName = fixture.name || fixture.definition.name;
	const instanceName = instance?.name || instance?.id;
	const title = instance
		? `Delete multi-patch ${instanceName}?`
		: `Delete or unpatch ${fixtureDisplayId(fixture)}?`;
	return (
		<ModalRegistration onClose={abort}>
			<div className="stacked-modal-layer">
				<section
					className="nested-modal patch-small-modal"
					role="alertdialog"
					aria-modal="true"
					aria-label={instance ? title : `Delete or unpatch ${fixtureName}?`}
				>
					<ModalTitleBar title={title} onClose={abort} />
					{instance ? (
						<p>Remove this physical copy of <b>{fixtureName}</b> from the show?</p>
					) : (
						<p>
							Delete removes <b>{fixtureName}</b> from the show. Unpatch keeps the fixture line
							and clears its DMX addresses, including multi-patch addresses.
						</p>
					)}
					{error && (
						<ErrorAlert as="p" role="alert">{controller.patch.error ?? error}</ErrorAlert>
					)}
					<footer>
						<Button
							className="danger"
							disabled={busy}
							onClick={() => void apply(deleteFixture, "Could not delete the patch item. Check that it is still in the show and try again.")}
						>
							{instance ? "Delete multi-patch" : "Delete fixture"}
						</Button>
						{!instance && (
							<Button
								disabled={busy}
								onClick={() => void apply(unpatchFixtureFromDeleteConfirm, "Could not unpatch the fixture. Check that it is still in the show and try again.")}
							>
								Unpatch fixture
							</Button>
						)}
						<Button autoFocus disabled={busy} onClick={abort}>Abort</Button>
					</footer>
				</section>
			</div>
		</ModalRegistration>
	);
}

export function AddLayerDialog() {
	const controller = usePatchController();
	if (controller.ui.layerModal !== "add") return null;
	const close = () => controller.ui.setLayerModal(null);
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer">
			<section className="nested-modal patch-small-modal">
				<ModalTitleBar title="Add layer" onClose={close} />
				<TextInput
					clearable
					autoFocus
					aria-label="Layer name"
					value={controller.ui.layerName}
					onChange={(event) => controller.ui.setLayerName(event.target.value)}
					onKeyboardCommit={(value) => void createLayer(controller, value)}
				/>
				<footer>
					<Button onClick={close}>
						Cancel
					</Button>
					<Button onClick={() => void createLayer(controller)}>
						Add layer
					</Button>
				</footer>
			</section>
			</div>
		</ModalRegistration>
	);
}

export function PatchConflictDialog() {
	const controller = usePatchController();
	const { pending, blockedBy, editError } = controller.ui;
	if (!pending || !controller.data.selected) return null;
	const keepPatch = () => {
		controller.ui.setPending(null);
		controller.ui.setBlockedBy([]);
	};
	return (
		<ModalRegistration onClose={keepPatch}>
			<div className="stacked-modal-layer">
			<section
				className="nested-modal conflict-modal"
				role="dialog"
				aria-modal="true"
				aria-label="Patch conflict"
			>
				<ModalTitleBar title="Patch conflict" onClose={keepPatch} />
				{editError && (
					<ErrorAlert as="p" className="patch-status" role="alert">
						{editError}
					</ErrorAlert>
				)}
				<p>
					The requested range overlaps {blockedBy.map(conflictLabel).join(", ")}
					.
				</p>
				<footer>
					<Button
						onClick={keepPatch}
					>
						Keep old patch / mode
					</Button>
					<Button onClick={() => void unpatchCurrentFixture(controller)}>
						Unpatch current fixture
					</Button>
					<Button
						className="danger"
						onClick={() => void unpatchConflictsAndApply(controller)}
					>
						Unpatch conflicts and apply
					</Button>
				</footer>
			</section>
			</div>
		</ModalRegistration>
	);
}

function conflictLabel(fixture: PatchControllerFixture) {
	return `${fixture.name || fixture.definition.name} (${fixtureRange(fixture)?.universe}.${fixtureRange(fixture)?.start}–${fixtureRange(fixture)?.end})`;
}

type PatchControllerFixture = ReturnType<
	typeof usePatchController
>["data"]["all"][number];
