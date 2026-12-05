import { CopyErrorButton, formatErrorDetails } from "@tosklight/ui";
import { isVisualOnly } from "../patchUtils";
import { Button, SelectField, SwitchField } from "@tosklight/ui";
import { PaperworkDialog } from "../paperwork/PaperworkDialog";
import { WindowHeader, WindowSettings } from "@tosklight/ui/window-kit";
import { useState } from "react";
import { TrashIcon } from "../../library/trashIcon";
import type { PatchLayer } from "../../wire";
import {
	NO_LAYER_ID,
	type PatchController,
	usePatchController,
} from "./controller";
import {
	selectLayer,
	setFixtureNumber,
	toggleLayerLock,
	toggleLayerVisibility,
} from "./fixtureActions";
import { addMultipatch } from "./multipatchActions";
import { DeleteLayerConfirm } from "./PatchDialogs";
import {
	activeQuickView,
	PATCH_QUICK_VIEWS,
	PATCH_SHEET_COLUMNS,
	quickViewHiddenColumns,
} from "./patchColumns";

const IMPORTING_VENUE_MODEL = "Importing 3D model…";

/** Bring in a 3D model the fixture library does not have, and select the object it placed. */
async function importVenueModel(
	controller: PatchController,
	setStatus: (status: string) => void,
) {
	const { ui, props } = controller;
	if (!props.onImportVenueModel) return;
	const layerId =
		ui.activeLayer === "all" || ui.activeLayer === NO_LAYER_ID
			? "default"
			: ui.activeLayer;
	setStatus(IMPORTING_VENUE_MODEL);
	try {
		const fixtureId = await props.onImportVenueModel(layerId);
		if (!fixtureId) {
			setStatus("");
			return;
		}
		ui.setSelectedFixture(fixtureId);
		setStatus(
			"3D model placed at the stage origin. Set its location and rotation in the sheet.",
		);
	} catch (reason) {
		setStatus(`Could not import the 3D model: ${formatErrorDetails(reason)}`);
	}
}

export function PatchHeader() {
	const controller = usePatchController();
	const { data, ui, editArmed, props } = controller;
	const selected = data.selected;
	const activeLayer = data.layers.find((layer) => layer.id === ui.activeLayer);
	const [settingsAnchor, setSettingsAnchor] = useState<DOMRect | null>(null);
	// Reading and checking a large model takes a moment, and its refusal says why: neither is silent.
	const [importStatus, setImportStatus] = useState("");
	const [paperworkOpen, setPaperworkOpen] = useState(false);
	return (
		<>
		{paperworkOpen && (
			<PaperworkDialog
				fixtures={controller.patch.fixtures}
				fixtureNotes={controller.library?.fixtureNotes}
				print={props.printPaperwork}
				onClose={() => setPaperworkOpen(false)}
			/>
		)}
		<WindowHeader
			title={props.title}
			settings
			onSettings={(anchor) => setSettingsAnchor((open) => (open ? null : anchor.getBoundingClientRect()))}
			info={patchHeaderInfo(controller)}
			toolbar={controller.patch.error ? <CopyErrorButton text={controller.patch.error} /> : undefined}
			groups={[
				...props.titleGroups,
				{
					id: "stage-preview",
					actions: [
						...(props.onStagePreview
							? [
									{
										id: "preview-stage",
										label: "Preview Stage",
										active: props.stagePreviewOpen,
										onPress: props.onStagePreview,
										onLongPress: props.onOpenStageWindow,
									},
								]
							: []),
					],
				},
				{
					id: "patch-kind",
					actions: [
						...(props.onMedia
							? [
									{
										id: "fixtures",
										label: "Fixtures",
										active: true,
										onPress: () => undefined,
									},
									{
										id: "media",
										label: "Media Servers",
										onPress: props.onMedia,
									},
								]
							: []),
					],
				},
				patchCreateGroup(controller, importStatus, setImportStatus),
				{
					id: "patch-edit",
					actions: [
						...(activeLayer && ui.layerModal !== "select"
							? [
									{
										id: "layer-visible-2d",
										label: (activeLayer.visible2d ?? true)
											? "Hide in 2D"
											: "Show in 2D",
										onPress: () =>
											void toggleLayerVisibility(
												controller,
												activeLayer.id,
												"2d",
											),
									},
									{
										id: "layer-visible-3d",
										label: (activeLayer.visible3d ?? true)
											? "Hide in 3D"
											: "Show in 3D",
										onPress: () =>
											void toggleLayerVisibility(
												controller,
												activeLayer.id,
												"3d",
											),
									},
									{
										id: "layer-lock",
										label: activeLayer.locked
											? "Unlock Layer"
											: "Lock Layer",
										onPress: () =>
											void toggleLayerLock(controller, activeLayer.id),
									},
								]
							: []),
						...(selected && editArmed
							? [
									{
										id: "fixture-number",
										label: "Set fixture ID",
										onPress: () => void setFixtureNumber(controller, selected),
									},
								]
							: []),
						{
							id: "delete",
							label: "Delete",
							active: ui.deleteArmed,
							disabled: data.visible.length === 0,
							onPress: () => ui.setDeleteArmed((armed) => !armed),
						},
					],
				},
				{
					id: "paperwork",
					actions: [
						{
							id: "paperwork",
							label: "Paperwork",
							onPress: () => setPaperworkOpen(true),
						},
					],
				},
				...props.trailingTitleGroups,
			]}
		/>
		{importStatus ? (
			<p className="patch-status" role="status">
				{importStatus}
				{importStatus.startsWith("Could not import") ? <CopyErrorButton text={importStatus} /> : null}
			</p>
		) : null}
		{settingsAnchor ? (
			<PatchColumnSettings anchor={settingsAnchor} onClose={() => setSettingsAnchor(null)} />
		) : null}
		</>
	);
}

function patchHeaderInfo({ data, patch, library }: PatchController) {
	const unresolved = library?.unresolvedMvrFixtures.length;
	return {
		primary: `${data.scoped.length} fixtures · ${data.layers.length} layers`,
		secondary:
			patch.error ??
			(unresolved ? `${unresolved} unresolved MVR fixtures excluded from output` : undefined),
	};
}

/** What the sheet adds: layers, fixtures, a Venue model from a file, and multi-patch copies. */
function patchCreateGroup(
	controller: PatchController,
	importStatus: string,
	setImportStatus: (status: string) => void,
) {
	const { data, ui, props } = controller;
	return {
		id: "patch-create",
		actions: [
			{
				id: "layer",
				label: "+ Add layer",
				onPress: () => ui.setLayerModal("add"),
			},
			{
				id: "fixture",
				label: "+ Add fixture",
				onPress: () => ui.setBrowserOpen(true),
			},
			...((props.scope === "venue" ||
				(props.scope === "patch" && ui.showAllLayers)) &&
			props.onImportVenueModel
				? [
						{
							id: "import-venue-model",
							label: "+ Import 3D model",
							disabled: importStatus === IMPORTING_VENUE_MODEL,
							onPress: () => void importVenueModel(controller, setImportStatus),
						},
					]
				: []),
			// A Venue object is placed one object at a time and has no copies, so the Venue screen does
			// not offer them at all.
			...(props.scope === "venue"
				? []
				: [
						{
							id: "multipatch",
							label: "+ Add multi-patch",
							disabled: !data.selected || isVisualOnly(data.selected.definition),
							onPress: () => void addMultipatch(controller),
						},
					]),
		],
	};
}

function PatchColumnSettings({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
	return (
		<WindowSettings
			modal={false}
			anchor={anchor}
			title={usePatchController().props.title}
			onClose={onClose}
			tabs={[
				{
					id: "columns",
					label: "Columns",
					content: (
						<section>
							<PatchQuickViewSelect />
							<h3>Visible columns</h3>
							<PatchColumnSwitches />
						</section>
					),
				},
			]}
		/>
	);
}

/**
 * The Architect's column quick views. Choosing one shows exactly its columns; a hand-picked set
 * matches none and reads Custom.
 */
function PatchQuickViewSelect() {
	const { columns, props } = usePatchController();
	if (!props.quickViews) return null;
	const active = activeQuickView(columns.hiddenColumns);
	return (
		<SelectField
			label="View"
			ariaLabel="Column view"
			value={active?.id ?? "custom"}
			onChange={(id) => {
				const view = PATCH_QUICK_VIEWS.find((candidate) => candidate.id === id);
				if (view) columns.setHiddenColumns(quickViewHiddenColumns(view));
			}}
			options={[
				...PATCH_QUICK_VIEWS.map(({ id, label }) => ({ value: id, label })),
				...(active ? [] : [{ value: "custom", label: "Custom" }]),
			]}
		/>
	);
}

/** One switch per column. The last column still shown cannot be switched off. */
function PatchColumnSwitches() {
	const { hiddenColumns, setHiddenColumns } = usePatchController().columns;
	const shown = PATCH_SHEET_COLUMNS.length - hiddenColumns.size;
	return (
		<div className="patch-column-options">
			{PATCH_SHEET_COLUMNS.map(({ id, label }) => {
				const visible = !hiddenColumns.has(id);
				return (
					<SwitchField
						key={id}
						label={label}
						offLabel="Hidden"
						onLabel="Visible"
						checked={visible}
						disabled={visible && shown === 1}
						onChange={(event) =>
							setHiddenColumns(
								event.target.checked
									? [...hiddenColumns].filter((column) => column !== id)
									: [...hiddenColumns, id],
							)
						}
					/>
				);
			})}
		</div>
	);
}

export function PatchLayers() {
	const controller = usePatchController();
	const { data, ui } = controller;
	const [deleting, setDeleting] = useState<PatchLayer | null>(null);
	const canDelete = (layer: PatchLayer) =>
		Boolean(controller.library?.deletePatchLayer) &&
		layer.id !== "default" &&
		ui.layerModal !== "select";
	return (
		<aside className="patch-layers" aria-busy={data.layersPending || undefined}>
			<div className="patch-layers-title">
				<h3>{ui.layerModal === "select" ? "Select layer" : "Layers"}</h3>
				<SwitchField
					label="Show all"
					aria-label="Show all layers"
					offLabel=""
					onLabel=""
					checked={ui.showAllLayers}
					onChange={(event) => ui.setShowAllLayers(event.target.checked)}
				/>
			</div>
			{data.layersPending ? null : (
				<PatchLayerRows canDelete={canDelete} onDelete={setDeleting} />
			)}
			{deleting ? (
				<DeleteLayerConfirm layer={deleting} onClose={() => setDeleting(null)} />
			) : null}
		</aside>
	);
}

/** All fixtures, No Layer Assigned and every listed layer, once the patch they count is known. */
function PatchLayerRows({
	canDelete,
	onDelete,
}: {
	canDelete: (layer: PatchLayer) => boolean;
	onDelete: (layer: PatchLayer) => void;
}) {
	const controller = usePatchController();
	const { data, ui } = controller;
	return (
		<>
			<Button
				className={ui.activeLayer === "all" ? "active" : ""}
				onClick={() =>
					ui.layerModal === "select" ? undefined : ui.setActiveLayer("all")
				}
			>
				<b>All fixtures</b>
				<span>{data.scoped.length}</span>
			</Button>
			{data.showUnassigned ? (
				<Button
					className={`patch-layer-unassigned ${ui.activeLayer === NO_LAYER_ID ? "active" : ""}`.trim()}
					onClick={() =>
						ui.layerModal === "select"
							? void selectLayer(controller, "default")
							: ui.setActiveLayer(NO_LAYER_ID)
					}
				>
					<span className="patch-layer-copy">
						<b>No Layer Assigned</b>
					</span>
					<span>{data.unassigned.length}</span>
				</Button>
			) : null}
			{data.layers.map((layer) => (
				<div
					key={layer.id}
					className={`patch-layer-row${canDelete(layer) ? " has-delete" : ""}`}
				>
					<Button
						className={ui.activeLayer === layer.id ? "active" : ""}
						onClick={() =>
							ui.layerModal === "select"
								? void selectLayer(controller, layer.id)
								: ui.setActiveLayer(layer.id)
						}
					>
						<span className="patch-layer-copy">
							<b>{layer.name}</b>
							{layer.locked ? <small>Layer Locked</small> : null}
						</span>
						<span>
							{
								data.scoped.filter(
									(fixture) => (fixture.layer_id || "default") === layer.id,
								).length
							}
						</span>
					</Button>
					{canDelete(layer) ? (
						<Button
							className="patch-layer-delete"
							aria-label={`Delete layer ${layer.name}`}
							onClick={() => onDelete(layer)}
						>
							<TrashIcon />
						</Button>
					) : null}
				</div>
			))}
		</>
	);
}
