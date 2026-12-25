import { PoolGrid, type PoolSlotViewModel } from "@tosklight/ui/pools";
import { WindowScrollArea } from "@tosklight/ui/window-kit";
import { type RefObject, useRef } from "react";
import type { CommandLineSurface } from "../../components/control/commandLine/useCommandLineSurface";
import { requestUpdateTarget } from "../../components/control/updateWorkflow";
import {
	type PoolMutationOperation,
	poolMutationTarget,
	poolObjectMutationCommand,
} from "../../features/controlSurfaceInteraction/poolCommandTarget";
import { useSetInteraction } from "../../features/controlSurfaceInteraction/SetInteractionProvider";
import { useActiveShowId } from "../../features/deskSnapshot/DeskSnapshotState";
import type { GroupRecordOperation } from "../../features/groupRecording/contracts";
import {
	groupRecordLabel,
	groupRecordOperation,
} from "../../features/groupRecording/options";
import {
	captureGroupRecordingTarget,
	emptyGroupRecordingTarget,
	type GroupRecordingTarget,
} from "../../features/groupRecording/target";
import {
	groupTileActions,
	type GroupTileActions,
} from "../../features/groupSelection/groupTileActions";
import { useGroupSelectionActions } from "../../features/groupSelection/useGroupSelectionActions";
import {
	poolSurfaceKey,
	usePoolPresentationConfiguration,
} from "../../features/poolPresentation/poolPresentation";
import type { StagedSelectionWrite } from "../../features/programmingInteraction/selectionWriter";
import { useApp } from "../../state/AppContext";
import { poolCardSizing } from "../../state/reducerHelpers";
import { GroupCard } from "./GroupCard";
import { groupFixtureSelection } from "./groupFixtureCount";
import type { FixtureMetadata, Group } from "./model";

interface GroupPoolCardSlotProps
	extends Pick<FixtureMetadata, "capabilities" | "knownFixtureIds"> {
	group: Group | null;
	index: number;
	selected: boolean;
	partiallySelected: boolean;
	fullySelected: boolean;
	selectedFixtureCount: number;
	storeArmed: boolean;
	recordLabel: string;
	updateArmed: boolean;
	setTarget: boolean;
	mutationOperation: PoolMutationOperation | null;
	poolPresentation: ReturnType<typeof usePoolPresentationConfiguration>;
	showId: string;
	surfaceKey: string;
	tiles: GroupTileActions;
	select(): void;
	stageSelect(): StagedSelectionWrite | null;
	hold: RefObject<number | null>;
	held: RefObject<boolean>;
}

function GroupPoolCardSlot({
	group,
	index,
	selected,
	partiallySelected,
	fullySelected,
	selectedFixtureCount,
	storeArmed,
	recordLabel,
	updateArmed,
	setTarget,
	mutationOperation,
	poolPresentation,
	showId,
	surfaceKey,
	tiles,
	select,
	stageSelect,
	knownFixtureIds,
	capabilities,
	hold,
	held,
}: GroupPoolCardSlotProps) {
	const cancelHold = () => {
		if (hold.current) window.clearTimeout(hold.current);
		hold.current = null;
	};
	return (
		<GroupCard
			group={group}
			index={index}
			poolSlotId={String(group?.id ?? index + 1)}
			knownFixtureIds={knownFixtureIds}
			capabilities={capabilities}
			selected={selected}
			partiallySelected={partiallySelected}
			fullySelected={fullySelected}
			selectedFixtureCount={selectedFixtureCount}
			storeArmed={storeArmed}
			recordLabel={recordLabel}
			updateArmed={updateArmed}
			setTarget={setTarget}
			mutationOperation={mutationOperation}
			poolPresentation={poolPresentation}
			showId={showId}
			surfaceKey={surfaceKey}
			beginHold={() => {
				if (group && !updateArmed) {
					held.current = false;
					hold.current = window.setTimeout(() => {
						held.current = true;
						tiles.openSettings(group, "touch");
					}, 600);
				}
			}}
			cancelHold={cancelHold}
			consumeHold={() => {
				const consumed = held.current;
				held.current = false;
				return consumed;
			}}
			openSettings={() => group && tiles.openSettings(group, "context_menu")}
			dereference={() => group && tiles.freeze(group)}
			select={select}
			stageSelect={stageSelect}
		/>
	);
}

function groupPoolSlots(cards: (Group | null)[]): PoolSlotViewModel<string>[] {
	return cards.flatMap((group, index) =>
		group
			? [
					{
						id: group.id,
						position: index,
						card: {
							number: index + 1,
							primary: group.body.name ?? `Group ${index + 1}`,
						},
					},
				]
			: [],
	);
}

function recordTouchedGroup(
	group: Group | null,
	id: string,
	operation: GroupRecordOperation | null,
	onOpenRecord: (target: GroupRecordingTarget) => void,
	recordGroup: (
		target: GroupRecordingTarget,
		mode?: GroupRecordOperation,
	) => Promise<unknown>,
	dispatch: ReturnType<typeof useApp>["dispatch"],
) {
	if (group?.body.fixtures.length && operation === null) {
		onOpenRecord(captureGroupRecordingTarget(group));
		return;
	}
	void recordGroup(
		group ? captureGroupRecordingTarget(group) : emptyGroupRecordingTarget(id),
		!group && operation === "merge" ? "overwrite" : (operation ?? "overwrite"),
	).finally(() => dispatch({ type: "SET_STORE_ARMED", value: false }));
}

export function GroupPoolGrid({
	active = true,
	cards,
	capabilities,
	knownFixtureIds,
	command,
	onOpenSettings,
	onOpenRecord,
	recordGroup,
	paneId,
	columns,
}: Pick<FixtureMetadata, "capabilities" | "knownFixtureIds"> & {
	active?: boolean;
	cards: (Group | null)[];
	command: CommandLineSurface;
	onOpenSettings: (id: string) => void;
	onOpenRecord: (target: GroupRecordingTarget) => void;
	recordGroup: (
		target: GroupRecordingTarget,
		mode?: GroupRecordOperation,
	) => Promise<unknown>;
	paneId?: string;
	columns?: number;
}) {
	const groupSelection = useGroupSelectionActions(active);
	const setInteraction = useSetInteraction();
	const { state, dispatch } = useApp();
	const poolPresentation = usePoolPresentationConfiguration();
	const showId = useActiveShowId() ?? "unresolved";
	const surfaceKey = poolSurfaceKey(showId, "group", paneId);
	const tiles = groupTileActions({
		state,
		dispatch,
		command,
		interaction: setInteraction,
		selection: groupSelection,
		onOpenSettings,
	});
	const hold = useRef<number | null>(null);
	const held = useRef(false);
	const mutationTarget = poolMutationTarget(command.text);
	const { selectCard, stageSelection } = groupCardActions({
		state,
		dispatch,
		command,
		tiles,
		mutationTarget,
		onOpenRecord,
		recordGroup,
	});
	const selectionFor = groupSelectionResolver(command);
	return (
		<WindowScrollArea scrollKey="groups">
			<PoolGrid
				columns={columns}
				cardSizing={poolCardSizing(state)}
				slots={groupPoolSlots(cards)}
				slotCount={cards.length}
				emptySlot={(index) => ({
					id: String(index + 1),
					position: index,
					card: { number: index + 1, primary: "Empty", states: ["empty"] },
				})}
				renderSlot={(_, index) => {
					const group = cards[index] ?? null;
					return (
						<GroupPoolCardSlot
							group={group}
							index={index}
							{...selectionFor(group)}
							storeArmed={state.storeArmed}
							recordLabel={groupRecordLabel(
								Boolean(group?.body.fixtures.length),
								command.text,
							)}
							updateArmed={state.updateArmed}
							setTarget={Boolean(group && tiles.setTargetArmed)}
							mutationOperation={
								poolObjectMutationCommand(
									mutationTarget,
									"GROUP",
									group?.id ?? index + 1,
									group !== null,
								)
									? (mutationTarget?.operation ?? null)
									: null
							}
							poolPresentation={poolPresentation}
							showId={showId}
							surfaceKey={surfaceKey}
							tiles={tiles}
							select={() => selectCard(group, index)}
							stageSelect={() => stageSelection(group)}
							knownFixtureIds={knownFixtureIds}
							capabilities={capabilities}
							hold={hold}
							held={held}
						/>
					);
				}}
			/>
		</WindowScrollArea>
	);
}

function groupSelectionResolver(command: CommandLineSurface) {
	const fixtures = new Set(command.selected);
	const groups = new Set(command.selectedGroupIds);
	return (group: Group | null) =>
		groupFixtureSelection(group, fixtures, groups);
}

interface GroupCardActionContext {
	state: ReturnType<typeof useApp>["state"];
	dispatch: ReturnType<typeof useApp>["dispatch"];
	command: CommandLineSurface;
	tiles: GroupTileActions;
	mutationTarget: ReturnType<typeof poolMutationTarget>;
	onOpenRecord(target: GroupRecordingTarget): void;
	recordGroup(
		target: GroupRecordingTarget,
		mode?: GroupRecordOperation,
	): Promise<unknown>;
}
function groupCardActions({
	state,
	dispatch,
	command,
	tiles,
	mutationTarget,
	onOpenRecord,
	recordGroup,
}: GroupCardActionContext) {
	const selectCard = (group: Group | null, index: number) => {
		const id = group?.id ?? String(index + 1);
		if (state.updateArmed) {
			requestUpdateTarget({ family: { type: "group" }, object_id: id });
			return;
		}
		const mutation = poolObjectMutationCommand(
			mutationTarget,
			"GROUP",
			id,
			group !== null,
		);
		if (mutation) {
			if (mutation.kind === "execute") void command.execute(mutation.command);
			else void command.replace(mutation.command, false);
			return;
		}
		if (group && !state.storeArmed) {
			tiles.select(group);
			return;
		}
		if (!state.storeArmed) return;
		recordTouchedGroup(
			group,
			id,
			groupRecordOperation(command.read().text),
			onOpenRecord,
			recordGroup,
			dispatch,
		);
	};
	const stageSelection = (group: Group | null) => {
		if (
			!group ||
			state.storeArmed ||
			state.updateArmed ||
			poolObjectMutationCommand(mutationTarget, "GROUP", group.id, true)
		)
			return null;
		return tiles.stage(group);
	};

	return { selectCard, stageSelection };
}
