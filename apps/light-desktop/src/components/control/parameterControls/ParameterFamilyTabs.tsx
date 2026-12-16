import { FixtureDefaultsDialog } from "../../../features/fixtureDefaults/FixtureDefaultsDialog";
import { Button } from "@tosklight/ui";
import { EncoderGroupTabs } from "@tosklight/ui/encoders";
import type { ReactNode } from "react";
import type { DynamicDefinitionProjection } from "../../../api/types";
import type { DynamicEditorTask } from "../../../features/dynamics/DynamicEditorSessionContext";
import { useDynamicEditorSession } from "../../../features/dynamics/DynamicEditorSessionContext";
import { dynamicSpatialDraft } from "../../../features/dynamics/dynamicSpatialDraft";
import { useLowerSectionSwitch } from "../../../features/screens/LowerSectionSwitch";
import { useDynamics } from "../../../features/showObjects/ShowObjectsState";
import { projectionKind } from "../../../features/spatialMapping/projectionKinds";
import {
	compactFamilyLabels,
	type ParameterFamily,
	parameterFamilies,
	type SpecialParameterFamily,
} from "./model";
import { hasSpecialDialog } from "../../modals/specialDialogs/registry/specialDialogRegistry";
import type { ParameterController } from "./useParameterController";
import { useVisibleEncoderCount } from "./VisibleEncoderCount";

function FamilyLabel({ full, compact }: { full: string; compact: string }) {
	return (
		<>
			<span className="family-label-full" aria-hidden="true">
				{full}
			</span>
			<span className="family-label-compact" aria-hidden="true">
				{compact}
			</span>
		</>
	);
}

function alignLabel(mode: ParameterController["alignMode"]) {
	return mode ? mode[0].toUpperCase() + mode.slice(1) : "Off";
}

function AlignmentControl({ controller }: { controller: ParameterController }) {
	const label = alignLabel(controller.alignMode);
	const setMode = async (mode: "cycle" | "off") => {
		if (!controller.programmerActions) return;
		try {
			await controller.programmerActions.alignSelection(mode);
		} catch {
			// The server error is already projected by the programming action owner.
		}
	};
	return (
		<Button
			aria-label={
				controller.state.shiftArmed
					? `Align ${label}, Shift: Off`
					: `Align ${label}`
			}
			className={`align-cycle ${controller.alignMode ? "align-active" : "align-off"}`}
			onClick={(event) => {
				if (event.shiftKey || controller.state.shiftArmed) {
					void setMode("off");
					return;
				}
				void setMode("cycle");
			}}
		>
			<span className="align-label-full">
				<span>Align</span>
				<span>{label}</span>
				{controller.state.shiftArmed && (
					<small className="shift-action-label">Off</small>
				)}
			</span>
			<span className="align-label-compact">
				<span>Align</span>
				<span>{label}</span>
				{controller.state.shiftArmed && (
					<small className="shift-action-label">Off</small>
				)}
			</span>
		</Button>
	);
}

function SpecialDialogButton({
	controller,
}: {
	controller: ParameterController;
}) {
	if (
		!hasSpecialDialog(
			controller.family,
			controller.familyEncoders?.semantic ?? false,
		) ||
		(controller.family === "Media" &&
			!controller.selectedFixtures.some((fixture) => {
				const selected = new Set(controller.selectedFixtureIds);
				if (
					selected.has(fixture.fixture_id) &&
					fixture.definition.heads.some((head) =>
						head.parameters.some(
							(parameter) => parameter.attribute === "media.play_mode",
						),
					)
				)
					return true;
				return fixture.logical_heads.some(
					(head) =>
						selected.has(head.fixture_id) &&
						fixture.definition.heads[head.head_index]?.parameters.some(
							(parameter) => parameter.attribute === "media.play_mode",
						),
				);
			}))
	)
		return null;
	return (
		<Button
			className="special-dialogs"
			aria-label="Special Dialog"
			onClick={() =>
				controller.dispatch({
					type: "OPEN_SPECIAL_DIALOG",
					family: controller.family as SpecialParameterFamily,
				})
			}
		>
			<span className="special-dialog-label-full">
				<span>Special</span>
				<span>Dialog</span>
			</span>
			<span className="special-dialog-label-compact">Spcl</span>
		</Button>
	);
}

export function ParameterFamilyTabs({
	controller,
	specialDialog,
}: {
	controller: ParameterController;
	/** Optional presentation slot; normal desks keep the standard Special Dialog action. */
	specialDialog?: ReactNode;
}) {
	const editor = useDynamicEditorSession();
	const sectionSwitch = useLowerSectionSwitch();
	if (editor.session) return <DynamicEditorTaskTabs />;
	return (
		<>
			{controller.fixtureDefaults && (
				<FixtureDefaultsDialog controller={controller.fixtureDefaults} />
			)}
			<EncoderGroupTabs
				className="family-tabs"
				groups={(Object.keys(parameterFamilies) as ParameterFamily[]).map(
					(name) => ({
						id: name,
						label: name,
						compactLabel: compactFamilyLabels[name],
						pageCount:
							controller.familyEncoders?.pageCountFor(name) ??
							controller.encoderGroups.find(
								(group) => group.id === name.toLowerCase(),
							)?.pages.length ??
							1,
					}),
				)}
				activeGroup={controller.family}
				page={controller.encoderPage}
				pageFormat="of"
				onChange={controller.selectEncoderGroup}
				trailing={
					<>
						<AlignmentControl controller={controller} />
						{specialDialog === undefined ? (
							<SpecialDialogButton controller={controller} />
						) : (
							specialDialog
						)}
						<Button
							aria-label="Dynamics"
							className={`dynamics-family ${controller.dynamicsMode ? "active" : ""}`}
							onClick={() =>
								controller.setDynamicsMode(!controller.dynamicsMode)
							}
						>
							<FamilyLabel full="Dynamics" compact="Dyn" />
						</Button>
						{sectionSwitch}
					</>
				}
			/>
		</>
	);
}

export function DynamicEditorTaskTabs({
	task,
	onTask,
	dynamic: controlledDynamic,
	laneId: controlledLaneId,
	onLane,
	page: controlledPage,
	onPage,
	pageCount: configuredPageCount,
}: {
	task?: DynamicEditorTask;
	onTask?(task: DynamicEditorTask): void;
	dynamic?: DynamicDefinitionProjection;
	laneId?: string | null;
	onLane?(id: string): void;
	page?: number;
	onPage?(page: number): void;
	pageCount?: number;
} = {}) {
	const editor = useDynamicEditorSession();
	const visibleEncoderCount = useVisibleEncoderCount();
	const pageCount = configuredPageCount ?? (visibleEncoderCount === 4 ? 2 : 1);
	const activeTask = task ?? editor.session?.task;
	if (!activeTask) return null;
	const page = controlledPage ?? editor.session?.encoderPage ?? 1;
	const changePage = (next: number) =>
		onPage ? onPage(next) : editor.update({ encoderPage: next });
	if (controlledDynamic)
		return (
			<DynamicEditorTaskTabsView
				activeTask={activeTask}
				onTask={(next) =>
					onTask ? onTask(next) : editor.update({ task: next })
				}
				dynamic={controlledDynamic}
				laneId={controlledLaneId}
				onLane={(id) =>
					onLane ? onLane(id) : editor.update({ primaryLaneId: id })
				}
				page={page}
				onPage={changePage}
				pageCount={pageCount}
			/>
		);
	return (
		<ConnectedDynamicEditorTaskTabs
			activeTask={activeTask}
			onTask={(next) => (onTask ? onTask(next) : editor.update({ task: next }))}
			page={page}
			onPage={changePage}
			pageCount={pageCount}
		/>
	);
}

function ConnectedDynamicEditorTaskTabs({
	activeTask,
	onTask,
	page,
	onPage,
	pageCount,
}: {
	activeTask: DynamicEditorTask;
	onTask(task: DynamicEditorTask): void;
	page: number;
	onPage(page: number): void;
	pageCount: number;
}) {
	const editor = useDynamicEditorSession();
	const dynamics = useDynamics();
	const dynamic = dynamics.find(
		(candidate) => candidate.id === editor.session?.dynamicId,
	)?.body;
	return (
		<DynamicEditorTaskTabsView
			activeTask={activeTask}
			onTask={onTask}
			dynamic={dynamic}
			laneId={editor.session?.primaryLaneId}
			onLane={(id) => editor.update({ primaryLaneId: id })}
			page={page}
			onPage={onPage}
			pageCount={pageCount}
		/>
	);
}

function DynamicEditorTaskTabsView({
	activeTask,
	onTask,
	dynamic,
	page,
	onPage,
	pageCount,
}: {
	activeTask: DynamicEditorTask;
	onTask(task: DynamicEditorTask): void;
	dynamic?: DynamicDefinitionProjection;
	laneId?: string | null;
	onLane(id: string): void;
	page: number;
	onPage(page: number): void;
	pageCount: number;
}) {
	return (
		<EncoderGroupTabs
			className="family-tabs dynamics-editor-family-tabs"
			groups={[
				{
					id: "curves",
					label: "Lanes",
					compactLabel: "Lanes",
					pageCount,
				},
				{
					id: "projection",
					label: "Projection",
					compactLabel: "Proj",
					// Planar fits on one page; the angular kinds place on page one and
					// orient on page two, whatever the encoder width.
					pageCount: projectionPageCount(dynamic),
				},
				{
					id: "phase",
					label: "Phase",
					compactLabel: "Phase",
					pageCount,
				},
				{ id: "speed", label: "Speed", pageCount },
			]}
			activeGroup={activeTask}
			page={page}
			onChange={(nextTask, nextPage) => {
				onTask(nextTask);
				onPage(nextPage);
			}}
		/>
	);
}

/** Two pages once a projection has an orientation to configure, one otherwise. */
function projectionPageCount(dynamic?: DynamicDefinitionProjection) {
	const stage = dynamicSpatialDraft(dynamic?.spatial_mapping).projection;
	const kind =
		stage.type === "replace" ? projectionKind(stage.value) : "planar";
	return kind === "planar" ? 1 : 2;
}
