import { Button } from "@tosklight/ui";
import { WindowHeader } from "@tosklight/ui/window-kit";
import { useState } from "react";
import { isVisualOnly } from "../patchUtils";
import { usePatchController } from "./controller";
import { beginFixtureEdit } from "./editSession";
import { selectLayer } from "./fixtureActions";
import { addMultipatch } from "./multipatchActions";
import { ShowPatchSettings } from "./ShowPatchSettings";
import { SHOW_PATCH_VIEWS, showPatchViewGroup } from "./showPatchHeader";

export function PatchHeader() {
	const controller = usePatchController();
	const { data, ui, server, appState, props } = controller;
	const selected = data.selected;
	const [settingsAnchor, setSettingsAnchor] = useState<DOMRect | null>(null);
	return (
		<>
			<WindowHeader
				title="Show Patch"
				settings={!props.compact}
				onSettings={(anchor) =>
					setSettingsAnchor(anchor.getBoundingClientRect())
				}
				info={{
					primary: `${data.all.length} fixtures · ${data.layers.length} layers`,
					secondary:
						controller.patch.error ??
						(server?.unresolvedMvrFixtures.length
							? `${server.unresolvedMvrFixtures.length} unresolved MVR fixtures excluded from output`
							: undefined),
				}}
				groups={[
					{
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
							{
								id: "multipatch",
								label: "+ Add multi-patch",
								// A Venue object is placed one object at a time; it has no copies.
								disabled: !selected || isVisualOnly(selected.definition),
								onPress: () => void addMultipatch(controller),
							},
						],
					},
					{
						id: "patch-edit",
						actions: [
							...(selected && appState.patchSetArmed
								? [
										{
											id: "fixture-number",
											label: "Set fixture ID",
											onPress: () =>
												beginFixtureEdit(controller, selected, "number"),
										},
									]
								: []),
						],
					},
					...(props.onView
						? [
								showPatchViewGroup("fixtures", SHOW_PATCH_VIEWS, (view) => {
									if (view !== "fixtures") props.onView?.(view);
								}),
							]
						: []),
				]}
			/>
			{settingsAnchor ? (
				<ShowPatchSettings
					anchor={settingsAnchor}
					onClose={() => setSettingsAnchor(null)}
					onImportCsv={() => ui.setCsvImportOpen(true)}
					onOpenPaperwork={props.onOpenPaperwork}
					onOpenStageWindow={props.onOpenStageWindow}
				/>
			) : null}
		</>
	);
}

export function PatchLayers() {
	const controller = usePatchController();
	const { data, ui } = controller;
	return (
		<aside className="patch-layers">
			<h3>{ui.layerModal === "select" ? "Select layer" : "Layers"}</h3>
			<Button
				className={ui.activeLayer === "all" ? "active" : ""}
				onClick={() =>
					ui.layerModal === "select" ? undefined : ui.setActiveLayer("all")
				}
			>
				<b>All fixtures</b>
				<span>{data.all.length}</span>
			</Button>
			{data.layers.map((layer) => (
				<Button
					key={layer.id}
					className={ui.activeLayer === layer.id ? "active" : ""}
					onClick={() =>
						ui.layerModal === "select"
							? void selectLayer(controller, layer.id)
							: ui.setActiveLayer(layer.id)
					}
				>
					<b>{layer.name}</b>
					<span>
						{
							data.all.filter(
								(fixture) => (fixture.layer_id || "default") === layer.id,
							).length
						}
					</span>
				</Button>
			))}
		</aside>
	);
}
