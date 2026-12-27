import { ErrorAlert } from "@tosklight/ui";
import {
	Button,
	ColorPickerField,
	FormLayout,
	IconPickerField,
	TextField,
} from "@tosklight/ui";
import { WindowHeader, WindowSettings } from "@tosklight/ui/window-kit";
import type { ReactNode } from "react";
import type {
	DynamicDefinitionStatusProjection,
	DynamicLaneProjection,
	DynamicRuntimeSnapshotProjection,
	SpeedGroupId,
} from "../../api/types";
import type { ShowObject } from "../../features/showObjects/contracts";
import { CurvesView } from "./CurvesView";
import type { DynamicEditorProps, DynamicEditorView } from "./DynamicsEditor";
import {
	coverageSummary,
	LaneAttributeModal,
	targetSummary,
} from "./DynamicsEditor";
import { PhaseView, SpeedView } from "./PhaseSpeedViews";

type DynamicObject = ShowObject<"dynamic">;

interface DynamicEditorSurfaceProps {
	dynamic: DynamicObject;
	compact: boolean;
	busy: boolean;
	error: string | null;
	attributes: readonly { id: string; label: string; family: string }[];
	runtime: DynamicRuntimeSnapshotProjection | null;
	speedGroupBpms?: Partial<Record<SpeedGroupId, number>>;
	selectionAvailable: boolean;
	view: DynamicEditorView;
	lane: DynamicLaneProjection | undefined;
	selectedLanes: ReadonlySet<string>;
	shiftArmed: boolean;
	primaryKeyframeIndex: number;
	previewing: boolean;
	previewPhase: number;
	settingsAnchor: DOMRect | null;
	addingLane: boolean;
	running: boolean;
	status: DynamicDefinitionStatusProjection | null;
	contentSidebar: ReactNode;
	contentFooter: ReactNode;
	projectionContent: ReactNode;
	onBack(): void;
	onChangeView(view: DynamicEditorView): void;
	onPreviewing(): void;
	livePreview: boolean;
	onPreviewPhase(value: number): void;
	onSettingsAnchor(anchor: DOMRect | null): void;
	onAddingLane(value: boolean): void;
	onAddLane(attribute: string): void;
	onTakeSelection(): void;
	onClearSelection(): void;
	onPrimaryKeyframeIndex(index: number): void;
	onSelectLane(id: string, additive: boolean): void;
	onReplaceLane(lane: DynamicLaneProjection, group?: string): Promise<void>;
	onMutate: DynamicEditorProps["onMutate"];
	onSpeedGroupTap?: DynamicEditorProps["onSpeedGroupTap"];
}

export function DynamicEditorSurface(props: DynamicEditorSurfaceProps) {
	return (
		<section
			className={`dynamics-window dynamics-editor dynamic-full-discussion-editor ${props.compact ? "compact" : ""}`}
			aria-busy={props.busy}
		>
			<DynamicEditorHeader {...props} />
			<DynamicEditorSettings {...props} />
			{props.addingLane && (
				<LaneAttributeModal
					id={`select-lane-attribute-${props.dynamic.id}`}
					title="Select lane attribute"
					details="Choose the attribute controlled by the new lane"
					attributes={props.attributes}
					busy={props.busy}
					onClose={() => props.onAddingLane(false)}
					onChoose={props.onAddLane}
				/>
			)}
			{props.error && (
				<ErrorAlert as="p" className="dynamics-error" role="alert">
					{props.error}
				</ErrorAlert>
			)}
			<DynamicEditorWorkspace {...props} />
		</section>
	);
}

function DynamicEditorHeader({
	dynamic,
	view,
	previewing,
	livePreview,
	onBack,
	onChangeView,
	onPreviewing,
	onPreviewPhase,
	onSettingsAnchor,
	onAddingLane,
}: DynamicEditorSurfaceProps) {
	return (
		<WindowHeader
			title={`Dynamic ${dynamic.body.pool_number}`}
			info={{
				primary: dynamic.body.name,
				secondary: `${dynamic.body.lanes.length} ${dynamic.body.lanes.length === 1 ? "lane" : "lanes"}`,
			}}
			groups={[
				...(view === "curves"
					? [
							{
								id: "add",
								actions: [
									{
										id: "add-lane",
										label: "+ Add Lane",
										onPress: () => onAddingLane(true),
									},
								],
							},
						]
					: []),
				{
					id: "views",
					kind: "tabs",
					activeId: view,
					onActiveChange: (id) => onChangeView(id as DynamicEditorView),
					actions: [
						{
							id: "curves",
							label: "Lanes",
						},
						{
							id: "projection",
							label: "Projection",
						},
						{
							id: "phase",
							label: "Phase",
						},
						{
							id: "speed",
							label: "Speed",
						},
					],
				},
				{
					id: "preview",
					actions: [
						{
							id: "preview",
							label: previewing ? (livePreview ? "■ Stop live" : "■ Stop") : livePreview ? "▶ Preview live" : "▶ Preview",
							active: previewing,
							variant: previewing ? "danger" : "success",
							className: "dynamic-preview-toggle",
							onPress: () => {
								if (previewing) onPreviewPhase(0);
								onPreviewing();
							},
						},
					],
				},
				{
					id: "back",
					actions: [
						{ id: "back", label: "← Dynamics", onPress: () => onBack() },
					],
				},
			]}
			settings
			onSettings={(anchor) => onSettingsAnchor(anchor.getBoundingClientRect())}
		/>
	);
}

function DynamicEditorSettings({
	dynamic,
	settingsAnchor,
	busy,
	status,
	running,
	selectionAvailable,
	onSettingsAnchor,
	onTakeSelection,
	onClearSelection,
	onMutate,
}: DynamicEditorSurfaceProps) {
	if (!settingsAnchor) return null;
	return (
		<WindowSettings
			modal={false}
			anchor={settingsAnchor}
			title="Dynamic Settings"
			onClose={() => onSettingsAnchor(null)}
			tabs={[
				{
					id: "general",
					label: "General",
					content: (
						<DynamicGeneralSettings dynamic={dynamic} onMutate={onMutate} />
					),
				},
				{
					id: "targets",
					label: "Targets",
					content: (
						<DynamicTargetSettings
							dynamic={dynamic}
							status={status}
							running={running}
							busy={busy}
							selectionAvailable={selectionAvailable}
							onTakeSelection={onTakeSelection}
							onClearSelection={onClearSelection}
						/>
					),
				},
			]}
		/>
	);
}

function DynamicGeneralSettings({
	dynamic,
	onMutate,
}: Pick<DynamicEditorSurfaceProps, "dynamic" | "onMutate">) {
	return (
		<FormLayout labelPlacement="side">
			<TextField
				key={`name-${dynamic.revision}`}
				label="Name"
				defaultValue={dynamic.body.name}
				maxLength={128}
				onBlur={(event) => {
					const name = event.target.value.trim();
					if (name && name !== dynamic.body.name)
						void onMutate(dynamic, { type: "set_name", name });
				}}
			/>
			<IconPickerField
				label="Icon"
				value={dynamic.body.icon ?? ""}
				onChange={(icon) => void onMutate(dynamic, { type: "set_icon", icon })}
			/>
			<ColorPickerField
				label="Color"
				value={dynamic.body.color ?? "#4edcff"}
				onChange={(color) =>
					void onMutate(dynamic, { type: "set_color", color })
				}
			/>
		</FormLayout>
	);
}

type DynamicTargetActionProps = Pick<
	DynamicEditorSurfaceProps,
	"dynamic" | "busy" | "running" | "selectionAvailable" | "onTakeSelection" | "onClearSelection"
>;

function DynamicTargetSettings({
	status,
	...actions
}: DynamicTargetActionProps & Pick<DynamicEditorSurfaceProps, "status">) {
	return (
		<section className="dynamic-target-settings">
			<strong>{targetSummary(actions.dynamic.body)}</strong>
			{status && <small>{coverageSummary(status)}</small>}
			{status?.warning && (
				<small className="dynamics-warning">{status.warning}</small>
			)}
			<DynamicTargetActions {...actions} />
		</section>
	);
}

export function DynamicTargetActions({
	dynamic,
	busy,
	running,
	selectionAvailable,
	onTakeSelection,
	onClearSelection,
}: DynamicTargetActionProps) {
	const locked = running ? "Turn every running instance Off before changing targets" : undefined;
	return (
		<div className="dynamic-target-actions">
			<Button
				disabled={busy || running || !selectionAvailable}
				title={locked ?? (!selectionAvailable ? "Select a Group or fixtures first" : undefined)}
				onClick={onTakeSelection}
			>
				Take Selection
			</Button>
			<Button
				disabled={busy || running || dynamic.body.target_binding.type === "targetless"}
				title={locked}
				onClick={onClearSelection}
			>
				Clear Selection
			</Button>
		</div>
	);
}

function DynamicEditorWorkspace(props: DynamicEditorSurfaceProps) {
	return (
		<div className="dynamics-editor-body">
			<main className="dynamic-workspace">
				{props.view === "curves" && <CurvesWorkspace {...props} />}
				{props.view === "projection" && props.projectionContent}
				{props.view === "phase" && <PhaseWorkspace {...props} />}
				{props.view === "speed" && <SpeedWorkspace {...props} />}
			</main>
			{props.contentFooter}
		</div>
	);
}

function CurvesWorkspace(props: DynamicEditorSurfaceProps) {
	if (!props.lane)
		return (
			<div className="dynamic-view-with-sidebar">
				<section className="dynamic-empty-lanes">
					<Button onClick={() => props.onAddingLane(true)}>
						Add first lane
					</Button>
				</section>
				{props.contentSidebar}
			</div>
		);
	return (
		<CurvesView
			dynamic={props.dynamic}
			lane={props.lane}
			selectedLanes={props.selectedLanes}
			shiftArmed={props.shiftArmed}
			attributes={props.attributes}
			primaryKeyframeIndex={props.primaryKeyframeIndex}
			previewPhase={props.previewing ? props.previewPhase : null}
			contentSidebar={props.contentSidebar}
			onPrimaryKeyframeIndex={props.onPrimaryKeyframeIndex}
			onSelect={props.onSelectLane}
			onReplace={props.onReplaceLane}
			onMutate={props.onMutate}
		/>
	);
}

function PhaseWorkspace(props: DynamicEditorSurfaceProps) {
	return (
		<div className="dynamic-view-with-sidebar">
			<PhaseView
				dynamic={props.dynamic}
				lane={props.lane}
				running={props.running}
				selectionCount={props.selectionAvailable ? 1 : 0}
				onSelectLane={(id) => props.onSelectLane(id, false)}
				onTakeSelection={props.onTakeSelection}
				onClearSelection={props.onClearSelection}
				onMutate={props.onMutate}
			/>
			{props.contentSidebar}
		</div>
	);
}

function SpeedWorkspace(props: DynamicEditorSurfaceProps) {
	return (
		<div className="dynamic-view-with-sidebar">
			<SpeedView
				dynamic={props.dynamic}
				runtime={props.runtime}
				previewPhase={props.previewing ? props.previewPhase : null}
				speedGroupBpms={props.speedGroupBpms}
				onMutate={props.onMutate}
				onSpeedGroupTap={props.onSpeedGroupTap}
			/>
			{props.contentSidebar}
		</div>
	);
}
