import { PaneTitleSettings, PaneTileSettings } from "./PanePresentationSettings";
import { PlaybackSoloSettings } from "./PlaybackSoloSettings";
import { ErrorAlert } from "@tosklight/ui";
import {
	Button,
	FormLayout,
	MultiValueToggleField,
	NumberField,
	SelectField,
	SwitchField,
	TextField,
	TouchSelect,
} from "@tosklight/ui";
import {
	WindowSettings,
	type WindowSettingsTab,
} from "@tosklight/ui/window-kit";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
	usePlaybackDeskView,
	usePlaybackRuntimeStatus,
} from "../../features/playbackRuntime/PlaybackRuntimeView";
import type { PlaybackSoloRegion } from "../../features/playbackSolo/contracts";
import { useDesktopBridge } from "../../platform/desktop";
import { PRESET_FAMILIES } from "../../presetFamilies";
import { useApp } from "../../state/AppContext";
import {
	type FixtureSheetColumn,
	GRID_COLUMNS,
	GRID_ROWS,
	type PaneModel,
} from "../../types";
import {
	DEFAULT_FIXTURE_SHEET_COLUMNS,
	FIXTURE_SHEET_COLUMN_LABELS,
	FIXTURE_SHEET_COLUMN_ORDER,
} from "../../windows/FixtureSheetSettings";
import {
	type FixtureSheetCuelistOption,
	useFixtureSheetCuelistAuthority,
} from "../../windows/fixtureSheetCuelistAuthority";
import { PlaybackPaneSettings } from "./PlaybackPaneSettings";
import {
	importCsvGroup,
	PATCH_IMPORT_CSV_EVENT,
	PATCH_PANE_ACTION_EVENT,
	PatchColumnSwitches,
	type PatchSettingsAction,
	PatchSettingsActions,
} from "../setup/fixturePatch/ShowPatchSettings";
import { AutoCreatePresetsButton } from "../../windows/presetsWindow/AutoCreatePresets";
import { TrackingSettingsForm } from "../setup/PsnSourceForm";
import { PoolColorSettings } from "../shared/PoolColorSettings";
import { requestPaneRemoval } from "../shell/paneRemovalGuard";
import {
	type CuePaneCuelistPlayback,
	useCuePaneCuelistPlaybacks,
} from "./cuePaneCuelistAuthority";
import { VisualizationPaneSettings } from "./VisualizationPaneSettings";

function CuePaneSettings({
	pane,
	cueLists,
}: {
	pane: PaneModel;
	cueLists: readonly CuePaneCuelistPlayback[];
}) {
	const { dispatch } = useApp();
	const fixedNumber = pane.fixedCueListNumber ?? cueLists[0]?.number;
	return (
		<FormLayout labelPlacement="side">
			<MultiValueToggleField
				label="Displayed Cuelist"
				value={pane.cueListSource ?? "fixed"}
				onChange={(source) =>
					dispatch({ type: "SET_PANE_CUELIST", id: pane.id, source })
				}
				options={[
					{ value: "fixed", label: "Fixed" },
					{ value: "follow-selection", label: "Follow selection" },
				]}
			/>
			<SelectField
				label="Cuelist"
				value={String(fixedNumber ?? "")}
				disabled={
					(pane.cueListSource ?? "fixed") !== "fixed" || cueLists.length === 0
				}
				onChange={(value) =>
					dispatch({
						type: "SET_PANE_CUELIST",
						id: pane.id,
						number: Number(value),
					})
				}
				options={cueLists.map((definition) => ({
					value: String(definition.number),
					label: `${definition.number} · ${definition.name}`,
				}))}
			/>
			<SwitchField
				label="Compact Cue rows"
				offLabel="Standard"
				onLabel="Compact"
				checked={pane.cueListCompactRows ?? false}
				onChange={(event) =>
					dispatch({
						type: "SET_PANE_CUELIST_COMPACT_ROWS",
						id: pane.id,
						value: event.target.checked,
					})
				}
			/>
			<SelectField
				label="Cue information block"
				value={pane.cueInformationBlock ?? "off"}
				onChange={(value) =>
					dispatch({
						type: "SET_PANE_CUE_INFORMATION_BLOCK",
						id: pane.id,
						value,
					})
				}
				options={[
					{ value: "off", label: "Off" },
					{ value: "current", label: "Current Cue" },
					{ value: "next", label: "Next Cue" },
				]}
			/>
		</FormLayout>
	);
}

function PaneLayoutSettings({
	pane,
	maximized,
}: {
	pane: PaneModel;
	maximized: boolean;
}) {
	const { dispatch } = useApp();
	return (
		<>
			<PaneTitleSettings pane={pane} />
			<PaneTileSettings pane={pane} />
			<div className="size-grid">
				<TouchSelect
					label="Grid column"
					value={pane.x}
					options={Array.from(
						{ length: GRID_COLUMNS },
						(_, index) => index + 1,
					)}
					onChange={(x) =>
						dispatch({ type: "SET_PANE_RECT", id: pane.id, rect: { x } })
					}
				/>
				<TouchSelect
					label="Grid row"
					value={pane.y}
					options={Array.from({ length: GRID_ROWS }, (_, index) => index + 1)}
					onChange={(y) =>
						dispatch({ type: "SET_PANE_RECT", id: pane.id, rect: { y } })
					}
				/>
				<TouchSelect
					label="Grid width"
					value={pane.width}
					options={Array.from(
						{ length: GRID_COLUMNS },
						(_, index) => index + 1,
					)}
					onChange={(width) =>
						dispatch({
							type: "SET_PANE_RECT",
							id: pane.id,
							rect: { width },
						})
					}
				/>
				<TouchSelect
					label="Grid height"
					value={pane.height}
					options={Array.from({ length: GRID_ROWS }, (_, index) => index + 1)}
					onChange={(height) =>
						dispatch({
							type: "SET_PANE_RECT",
							id: pane.id,
							rect: { height },
						})
					}
				/>
			</div>
			<div className="dialog-grid">
				<Button
					onClick={() => dispatch({ type: "TOGGLE_MAXIMIZE", id: pane.id })}
				>
					{maximized ? "Restore pane" : "Maximize pane"}
				</Button>
				<Button
					className="danger"
					onClick={() => {
						if (requestPaneRemoval(pane.id))
							dispatch({ type: "REMOVE_PANE", id: pane.id });
					}}
				>
					Remove pane
				</Button>
			</div>
		</>
	);
}

export function StagePaneSettings({ pane }: { pane: PaneModel }) {
	const { state, dispatch } = useApp();
	const bridge = useDesktopBridge();
	const view = pane.stageView === "2d" || !pane.stageView ? "2d" : "3d";
	const setOption = (
		option: "stageView" | "followPreload" | "stage2dSide",
		value:
			| boolean
			| NonNullable<PaneModel["stageView"]>
			| NonNullable<PaneModel["stage2dSide"]>,
	) => dispatch({ type: "SET_PANE_STAGE_OPTION", id: pane.id, option, value });
	return (
		<FormLayout labelPlacement="side">
			<MultiValueToggleField
				label="Stage view"
				value={view}
				onChange={(value) => setOption("stageView", value)}
				options={[
					{ value: "2d", label: "2D" },
					{ value: "3d", label: "3D" },
				]}
			/>
			<SwitchField
				label="Preload source"
				offLabel="Manual"
				onLabel="Follow preload"
				checked={Boolean(pane.followPreload)}
				onChange={(event) => setOption("followPreload", event.target.checked)}
			/>
			{/*
			 * A 2D Stage is the renderer's plan of the rig, so the only thing it can be asked is
			 * which side to look from. What is in a beam belongs to the view and to the render
			 * quality, neither of which is a per-pane choice.
			 */}
			{view === "2d" && (
				<SelectField
					label="Viewed from"
					value={pane.stage2dSide ?? "top"}
					onChange={(value) => setOption("stage2dSide", value)}
					options={[
						{ value: "top", label: "Above · plan" },
						{ value: "front", label: "Front · from the house" },
						{ value: "back", label: "Back · from upstage" },
						{ value: "left", label: "House left · stage right" },
						{ value: "right", label: "House right · stage left" },
					]}
				/>
			)}
			{view === "3d" && (
				<>
					<Button
						onClick={() =>
							void bridge.sendStagePaneInput("frame", 0, 0, pane.id)
						}
					>
						Reset view
					</Button>
					<SwitchField
						label="Beam direction guidelines"
						offLabel="Hidden"
						onLabel="Visible"
						checked={state.stageShowBeamGuides}
						onChange={(event) =>
							dispatch({ type: "SET_STAGE_OPTIONS", showBeamGuides: event.target.checked })
						}
					/>
					<SwitchField
						label="Floor grid"
						offLabel="Hidden"
						onLabel="Visible"
						checked={state.stageShowFloorGrid}
						onChange={(event) =>
							dispatch({
								type: "SET_STAGE_OPTIONS",
								showFloorGrid: event.target.checked,
							})
						}
					/>
				</>
			)}
			<SwitchField
				label="Show selection"
				offLabel="Hidden"
				onLabel="Visible"
				checked={state.stageShowSelection}
				onChange={(event) =>
					dispatch({
						type: "SET_STAGE_OPTIONS",
						showSelection: event.target.checked,
					})
				}
			/>
		</FormLayout>
	);
}

function ChannelPaneSettings({ pane }: { pane: PaneModel }) {
	const { dispatch } = useApp();
	return (
		<FormLayout labelPlacement="side">
			<MultiValueToggleField
				label="Displayed channels"
				value={pane.channelDisplayMode ?? "intensity"}
				onChange={(mode) =>
					dispatch({
						type: "SET_PANE_CHANNEL_DISPLAY_MODE",
						id: pane.id,
						mode,
					})
				}
				options={[
					{ value: "intensity", label: "Intensity only" },
					{ value: "all", label: "All channels" },
				]}
			/>
		</FormLayout>
	);
}

export function RunningPaneSettings({ pane }: { pane: PaneModel }) {
	const { dispatch } = useApp();
	return (
		<FormLayout labelPlacement="side">
			<MultiValueToggleField
				label="Running kind"
				value={pane.runningFilter ?? "all"}
				onChange={(filter) =>
					dispatch({
						type: "SET_PANE_RUNNING_FILTER",
						id: pane.id,
						filter,
					})
				}
				options={[
					{ value: "all", label: "All" },
					{ value: "cue_list", label: "Cuelists" },
					{ value: "dynamic", label: "Dynamics" },
					{ value: "timecode", label: "Timecodes" },
					{ value: "macro", label: "Macros" },
				]}
			/>
		</FormLayout>
	);
}

function PresetPoolPaneSettings({ pane }: { pane: PaneModel }) {
	const { state, dispatch } = useApp();
	const family = pane.presetFamily ?? state.presetFamily;
	return (
		<>
			<h3>Preset family</h3>
			<div className="button-group">
				{PRESET_FAMILIES.map((candidate) => (
					<Button
						key={candidate}
						className={family === candidate ? "active" : ""}
						onClick={() =>
							dispatch({
								type: "SET_PANE_PRESET_FAMILY",
								id: pane.id,
								family: candidate,
							})
						}
					>
						{candidate}
					</Button>
				))}
			</div>
			<AutoCreatePresetsButton family={family} />
			<PoolColorSettings
				objectType="preset"
				paneId={pane.id}
				presetFamily={family.toLowerCase() as Lowercase<typeof family>}
				legacyPresetColors={pane.presetPoolColors ?? true}
			/>
		</>
	);
}

function GroupPoolPaneSettings({ pane }: { pane: PaneModel }) {
	return (
		<>
			<PoolColorSettings objectType="group" paneId={pane.id} />
		</>
	);
}

function paneLayoutTab(pane: PaneModel, maximized: boolean): WindowSettingsTab {
	return {
		id: "pane",
		label: "Pane Settings",
		content: <PaneLayoutSettings pane={pane} maximized={maximized} />,
	};
}

function FileManagerPaneSettings({ pane }: { pane: PaneModel }) {
	const { dispatch } = useApp();
	return (
		<FormLayout labelPlacement="side">
			<SwitchField
				label="Hidden files"
				offLabel="Hidden"
				onLabel="Visible"
				checked={Boolean(pane.fileManagerShowHidden)}
				onChange={(event) =>
					dispatch({
						type: "SET_FILE_MANAGER_SHOW_HIDDEN",
						id: pane.id,
						value: event.target.checked,
					})
				}
			/>
		</FormLayout>
	);
}

function TextEditorPaneSettings({ pane }: { pane: PaneModel }) {
	const { dispatch } = useApp();
	return (
		<FormLayout labelPlacement="side">
			<SwitchField
				label="Editing"
				offLabel="Editable"
				onLabel="Read only"
				checked={Boolean(pane.textEditorReadOnly)}
				onChange={(event) =>
					dispatch({
						type: "SET_TEXT_EDITOR_SETTINGS",
						id: pane.id,
						readOnly: event.target.checked,
					})
				}
			/>
			<MultiValueToggleField
				label="View"
				value={pane.textEditorMode ?? "plain"}
				onChange={(mode) =>
					dispatch({ type: "SET_TEXT_EDITOR_SETTINGS", id: pane.id, mode })
				}
				options={[
					{ value: "plain", label: "Plain Text" },
					{ value: "markdown", label: "Rendered Markdown" },
					{ value: "split", label: "Edit + Markdown" },
				]}
			/>
		</FormLayout>
	);
}

function PaneGroupShortcutsSettings({ pane }: { pane: PaneModel }) {
	const { dispatch } = useApp();
	return (
		<SwitchField
			label="Group shortcuts"
			offLabel="Hidden"
			onLabel="Visible"
			checked={Boolean(pane.showGroupShortcuts)}
			onChange={(event) =>
				dispatch({
					type: "SET_PANE_GROUP_SHORTCUTS",
					id: pane.id,
					value: event.target.checked,
				})
			}
		/>
	);
}

export function FixtureSheetPaneSettings({
	pane,
	cueLists,
	selectedCueListId,
}: {
	pane: PaneModel;
	cueLists: readonly FixtureSheetCuelistOption[];
	selectedCueListId: string;
}) {
	const { dispatch } = useApp();
	const columns = pane.fixtureSheetColumns ?? DEFAULT_FIXTURE_SHEET_COLUMNS;
	const setOptions = (options: {
		includedHeads?: NonNullable<PaneModel["fixtureSheetIncludedHeads"]>;
		order?: NonNullable<PaneModel["fixtureSheetOrder"]>;
		cueListId?: string;
		columns?: FixtureSheetColumn[];
		showType?: boolean;
	}) => dispatch({ type: "SET_PANE_FIXTURE_OPTIONS", id: pane.id, options });
	return (
		<FormLayout labelPlacement="side">
			<SelectField
				label="Compact mode"
				value={pane.fixtureSheetCompactMode ?? "off"}
				onChange={(mode) =>
					dispatch({
						type: "SET_PANE_FIXTURE_COMPACT_MODE",
						id: pane.id,
						mode,
					})
				}
				options={[
					{ value: "off", label: "Off" },
					{ value: "icon-only", label: "Icon only" },
					{ value: "text-only", label: "Text only" },
				]}
			/>
			<SwitchField
				label="Show active fixtures only"
				offLabel="All fixtures"
				onLabel="Programmer only"
				checked={Boolean(pane.fixtureSheetActiveOnly)}
				onChange={(event) =>
					dispatch({
						type: "SET_PANE_FIXTURE_ACTIVE_ONLY",
						id: pane.id,
						value: event.target.checked,
					})
				}
			/>
			<SelectField
				label="Fixture heads"
				value={pane.fixtureSheetIncludedHeads ?? "all"}
				onChange={(includedHeads) => setOptions({ includedHeads })}
				options={[
					{ value: "all", label: "All" },
					{ value: "no-sub-heads", label: "No sub heads" },
					{ value: "no-master-heads", label: "No master heads" },
				]}
			/>
			<SelectField
				label="Ordering"
				value={pane.fixtureSheetOrder ?? "fixture-id"}
				onChange={(order) => setOptions({ order })}
				options={[
					{ value: "fixture-id", label: "Fixture ID" },
					{ value: "active", label: "Active fixtures first" },
				]}
			/>
			<SelectField
				label="Cuelist"
				value={selectedCueListId}
				onChange={(cueListId) => setOptions({ cueListId })}
				options={[
					{ value: "", label: "All fixtures" },
					...cueLists.map((cueList) => ({
						value: cueList.id,
						label: cueList.name,
					})),
				]}
			/>
			<div className="fixture-sheet-column-options">
				{FIXTURE_SHEET_COLUMN_ORDER.map((column) => (
					<SwitchField
						key={column}
						label={FIXTURE_SHEET_COLUMN_LABELS[column]}
						offLabel="Hidden"
						onLabel="Visible"
						checked={columns.includes(column)}
						disabled={columns.length === 1 && columns.includes(column)}
						onChange={(event) =>
							setOptions({
								columns: event.target.checked
									? [...columns, column]
									: columns.filter((candidate) => candidate !== column),
							})
						}
					/>
				))}
			</div>
			<SwitchField
				label="Show fixture type"
				offLabel="Name only"
				onLabel="Show type"
				checked={pane.fixtureSheetShowType ?? true}
				disabled={!columns.includes("name")}
				onChange={(event) => setOptions({ showType: event.target.checked })}
			/>
		</FormLayout>
	);
}

export function PatchPaneSettings({ pane }: { pane: PaneModel }) {
	const { dispatch } = useApp();
	return (
		<section>
			<h3>Visible columns</h3>
			<PatchColumnSwitches
				hidden={pane.patchHiddenColumns ?? []}
				onChange={(columns) =>
					dispatch({
						type: "SET_PANE_PATCH_HIDDEN_COLUMNS",
						id: pane.id,
						columns,
					})
				}
			/>
		</section>
	);
}

function paneSpecificTabs(
	pane: PaneModel,
	cuePaneCueLists: readonly CuePaneCuelistPlayback[],
	fixturePaneCueLists: readonly FixtureSheetCuelistOption[],
	fixturePaneSelectedCueListId: string,
	close: () => void,
	stageRendererAvailable: boolean,
) {
	const tabs: WindowSettingsTab[] = [];
	if (pane.kind === "cues")
		tabs.push({
			id: "cues",
			label: "Cues",
			content: <CuePaneSettings pane={pane} cueLists={cuePaneCueLists} />,
		});
	const poolType =
		pane.kind === "presets"
			? "preset"
			: pane.kind === "groups"
				? "group"
				: ["cuelists", "cuelist_pool", "qlists", "qlist_pool"].includes(
							pane.kind,
						)
					? "cuelist"
					: pane.kind === "dynamics"
						? "dynamic"
						: null;
	if (poolType)
		tabs.push({
			id: "pool",
			label: "Pool",
			content:
				poolType === "preset" ? (
					<PresetPoolPaneSettings pane={pane} />
				) : poolType === "group" ? (
					<GroupPoolPaneSettings pane={pane} />
				) : (
					<PoolColorSettings objectType={poolType} paneId={pane.id} />
				),
		});
	if (pane.kind === "stage")
		tabs.push({
			id: "stage",
			label: "Stage",
			content: <StagePaneSettings pane={pane} />,
		});
	if (pane.kind === "channels")
		tabs.push({
			id: "channels",
			label: "Channels",
			content: <ChannelPaneSettings pane={pane} />,
		});
	if (pane.kind === "running")
		tabs.push({
			id: "running",
			label: "Running",
			content: <RunningPaneSettings pane={pane} />,
		});
	if (pane.kind === "visualization")
		tabs.push({
			id: "visualization",
			label: "Visualization",
			content: <VisualizationPaneSettings pane={pane} />,
		});
	if (pane.kind === "fixtures")
		tabs.push({
			id: "fixture-sheet",
			label: "Fixture Sheet",
			content: (
				<FixtureSheetPaneSettings
					pane={pane}
					cueLists={fixturePaneCueLists}
					selectedCueListId={fixturePaneSelectedCueListId}
				/>
			),
		});
	if (pane.kind === "patch") {
		const launch = (action: PatchSettingsAction) => {
			close();
			window.dispatchEvent(
				new CustomEvent(PATCH_PANE_ACTION_EVENT, {
					detail: { paneId: pane.id, action },
				}),
			);
		};
		tabs.push(
			{
				id: "patch",
				label: "Show Patch",
				content: <PatchPaneSettings pane={pane} />,
			},
			{
				id: "patch-tracking",
				label: "Tracking",
				content: <TrackingSettingsForm />,
			},
			{
				id: "patch-actions",
				label: "Show Patch Actions",
				content: (
					<PatchSettingsActions
						onOpenPaperwork={() => launch("paperwork")}
						onOpenStageWindow={stageRendererAvailable ? () => launch("stage-renderer") : undefined}
					/>
				),
			},
		);
	}
	if (pane.kind === "playbacks")
		tabs.push(
			{
				id: "virtual",
				label: "Playbacks",
				content: <PlaybackPaneSettings pane={pane} />,
			},
			{
				id: "virtual-exclusion-zones",
				label: "Manage Solo Regions",
				content: <PlaybackSoloSettings surfaceId={pane.surface_id ?? `pane:${pane.id}`} onClose={close} />,
			},
		);
	if (pane.kind === "file_manager")
		tabs.push({
			id: "files",
			label: "File Manager",
			content: <FileManagerPaneSettings pane={pane} />,
		});
	if (pane.kind === "text_editor")
		tabs.push({
			id: "editor",
			label: "Text Editor",
			content: <TextEditorPaneSettings pane={pane} />,
		});
	if (["stage", "fixtures", "presets"].includes(pane.kind))
		tabs.push({
			id: "shortcuts",
			label: "Shortcuts",
			content: <PaneGroupShortcutsSettings pane={pane} />,
		});
	return tabs;
}

export function PaneSettingsModal() {
	const { state } = useApp();
	if (!state.paneSettingsId) return null;
	const desk = state.desks.find((item) => item.id === state.activeDeskId)!;
	const pane = desk.panes.find((item) => item.id === state.paneSettingsId);
	if (!pane) return null;
	return <PaneSettingsDialog pane={pane} />;
}

function PaneSettingsDialog({ pane }: { pane: PaneModel }) {
	const { state, dispatch } = useApp();
	const desktop = useDesktopBridge();
	const cuePaneCueLists = useCuePaneCuelistPlaybacks(pane.kind === "cues");
	const fixturePaneCuelists = useFixtureSheetCuelistAuthority({
		enabled: pane.kind === "fixtures",
		savedCueListId: pane.fixtureSheetCueListId ?? "",
	});
	const close = () => dispatch({ type: "SET_PANE_SETTINGS", id: null });
	const maximized = state.maximizedPaneId === pane.id;
	const tabs = [
		paneLayoutTab(pane, maximized),
		...paneSpecificTabs(
			pane,
			cuePaneCueLists,
			fixturePaneCuelists.cueLists,
			fixturePaneCuelists.selectedCueListId,
			close,
			desktop.available,
		),
	];
	// A Show Patch pane has no header ⚙ of its own, so its Import CSV lives here.
	const groups =
		pane.kind === "patch"
			? [
					importCsvGroup(
						() =>
							window.dispatchEvent(
								new CustomEvent(PATCH_IMPORT_CSV_EVENT, {
									detail: { paneId: pane.id },
								}),
							),
						close,
					),
				]
			: [];
	return (
		<WindowSettings
			title="Pane Settings"
			tabs={tabs}
			groups={groups}
			onClose={close}
		/>
	);
}
