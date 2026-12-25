import { PoolCard } from "@tosklight/ui/pools";
import { ButtonGrid } from "@tosklight/ui/window-kit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PoolPresentationConfiguration } from "../../api/types";
import { groups } from "../../data/mockData";
import {
	canonicalPoolMutationOperation,
	type PoolMutationOperation,
	poolMutationTarget,
	poolObjectMutationCommand,
} from "../../features/controlSurfaceInteraction/poolCommandTarget";
import { useSetInteraction } from "../../features/controlSurfaceInteraction/SetInteractionProvider";
import {
	useActiveShowId,
	useBootstrapReady,
} from "../../features/deskSnapshot/DeskSnapshotState";
import { useGroupRecording } from "../../features/groupRecording/GroupRecordingProvider";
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
	resolveConfiguredPoolPresentation,
	usePoolPresentationConfiguration,
} from "../../features/poolPresentation/poolPresentation";
import type { StagedSelectionWrite } from "../../features/programmingInteraction/selectionWriter";
import { usePortableGroups } from "../../features/showObjects/ShowObjectsState";
import { useShowObjectView } from "../../features/showObjects/ShowObjectsView";
import { useApp } from "../../state/AppContext";
import { useCommandLineSurface } from "../control/commandLine/useCommandLineSurface";
import { requestUpdateTarget } from "../control/updateWorkflow";
import { type RecordMode, RecordModeDialog } from "./RecordModeDialog";

const MIN_SHORTCUT_SIZE = 88;
const SHORTCUT_GAP = 2;

type ShortcutGroup = ReturnType<typeof usePortableGroups>[number];

export function groupShortcutCount(width: number) {
	return Math.max(
		1,
		Math.floor((width + SHORTCUT_GAP) / (MIN_SHORTCUT_SIZE + SHORTCUT_GAP)),
	);
}

function useGroupShortcutCount(active: boolean) {
	const gridRef = useRef<HTMLDivElement>(null);
	const [slotCount, setSlotCount] = useState(10);
	useLayoutEffect(() => {
		if (!active) return;
		const grid = gridRef.current;
		if (!grid) return;
		const measure = () => setSlotCount(groupShortcutCount(grid.clientWidth));
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(grid);
		return () => observer.disconnect();
	}, [active]);
	return { gridRef, slotCount };
}

function shortcutDescription(
	group: ShortcutGroup | null,
	storeArmed: boolean,
	updateArmed: boolean,
) {
	if (updateArmed) return "Touch to check Update eligibility";
	if (group)
		return group.body.fixtures.length
			? `${group.body.fixtures.length} fixtures`
			: "Group is empty";
	return storeArmed ? "Tap to record" : "Press Rec first";
}

function GroupShortcut({
	group,
	index,
	selected,
	storeArmed,
	updateArmed,
	setTarget,
	mutationOperation,
	onClick,
	stageSelect,
	onDoubleClick,
	onContextMenu,
	poolPresentation,
	showId,
	viewOnly,
}: {
	group: ShortcutGroup | null;
	index: number;
	selected: boolean;
	storeArmed: boolean;
	updateArmed: boolean;
	setTarget: boolean;
	mutationOperation: PoolMutationOperation | null;
	onClick: () => void;
	stageSelect?: () => StagedSelectionWrite | null;
	onDoubleClick: () => void;
	onContextMenu: () => void;
	poolPresentation: PoolPresentationConfiguration;
	showId: string;
	viewOnly: boolean;
}) {
	const clickTimer = useRef<number | null>(null);
	const staged = useRef<StagedSelectionWrite | null>(null);
	useEffect(
		() => () => {
			if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
			staged.current?.cancel();
		},
		[],
	);
	const presentation = resolveConfiguredPoolPresentation(poolPresentation, {
		showId,
		surfaceKey: poolSurfaceKey(showId, "group"),
		objectType: "group",
		itemColorKey: group?.id,
		itemColor: group?.body.color,
		states: [
			...(selected ? (["selected"] as const) : []),
			...(group ? [] : (["empty"] as const)),
			...(storeArmed ? (["record-target"] as const) : []),
			...(storeArmed ? (["store-target"] as const) : []),
			...(updateArmed ? (["update-target"] as const) : []),
			...(setTarget ? (["set-target"] as const) : []),
			...(mutationOperation ? ([`${mutationOperation}-target`] as const) : []),
		],
	});
	const description = shortcutDescription(group, storeArmed, updateArmed);
	const withArtwork = Boolean(group?.body.icon || group?.body.color);
	return (
		<PoolCard
			className={presentation.className}
			model={{
				kind: "group",
				number: index + 1,
				primary: group?.body.name ?? (group ? `Group ${index + 1}` : "Empty"),
				secondary: withArtwork ? group?.body.fixtures.length : description,
				details: withArtwork ? [description] : undefined,
				icon: group?.body.icon,
				iconColor: group?.body.color,
				color: group?.body.color,
				states: presentation.states,
				workflow: storeArmed
					? "Record"
					: mutationOperation
						? canonicalPoolMutationOperation(mutationOperation)
						: undefined,
			}}
			style={presentation.style}
			aria-pressed={selected}
			disabled={viewOnly}
			onClick={
				viewOnly
					? undefined
					: () => {
							if (clickTimer.current !== null)
								window.clearTimeout(clickTimer.current);
							staged.current?.cancel();
							const pending = stageSelect?.() ?? null;
							staged.current = pending;
							clickTimer.current = window.setTimeout(() => {
								clickTimer.current = null;
								staged.current = null;
								if (pending) pending.commit();
								else onClick();
							}, 240);
						}
			}
			onDoubleClick={
				viewOnly
					? undefined
					: () => {
							if (clickTimer.current !== null)
								window.clearTimeout(clickTimer.current);
							clickTimer.current = null;
							staged.current?.cancel();
							staged.current = null;
							onDoubleClick();
						}
			}
			onContextMenu={(event) => {
				event.preventDefault();
				if (clickTimer.current !== null)
					window.clearTimeout(clickTimer.current);
				clickTimer.current = null;
				staged.current?.cancel();
				staged.current = null;
				onContextMenu();
			}}
		/>
	);
}

function GroupShortcutList({
	visible,
	command,
	state,
	tiles,
	activateShortcut,
	stageGroup,
	poolPresentation,
	showId,
	viewOnly,
	mutationTarget,
	setTargetArmed,
}: {
	visible: readonly (ShortcutGroup | null)[];
	command: ReturnType<typeof useCommandLineSurface>;
	state: ReturnType<typeof useApp>["state"];
	tiles: GroupTileActions;
	activateShortcut(group: ShortcutGroup | null, index: number): void;
	stageGroup(group: ShortcutGroup | null): StagedSelectionWrite | null;
	poolPresentation: PoolPresentationConfiguration;
	showId: string;
	viewOnly: boolean;
	mutationTarget: ReturnType<typeof poolMutationTarget>;
	setTargetArmed: boolean;
}) {
	return (
		<>
			{visible.map((group, index) => (
				<GroupShortcut
					key={group?.id ?? `empty-${index + 1}`}
					group={group}
					index={index}
					selected={Boolean(
						group && command.selectedGroupIds.includes(group.id),
					)}
					storeArmed={state.storeArmed}
					updateArmed={state.updateArmed}
					setTarget={Boolean(group && setTargetArmed)}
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
					onClick={() => activateShortcut(group, index)}
					stageSelect={() => stageGroup(group)}
					onDoubleClick={() => {
						if (group && !state.updateArmed) tiles.freeze(group);
					}}
					onContextMenu={() => {
						if (group && !viewOnly) tiles.openSettings(group, "context_menu");
					}}
					poolPresentation={poolPresentation}
					showId={showId}
					viewOnly={viewOnly}
				/>
			))}
		</>
	);
}

export function GroupStrip({
	active = true,
	viewOnly = false,
}: {
	active?: boolean;
	viewOnly?: boolean;
}) {
	const interactionActive = active && !viewOnly;
	useShowObjectView("group", active);
	const bootstrapReady = useBootstrapReady();
	const groupRecording = useGroupRecording();
	const commandLine = useCommandLineSurface({
		selection: true,
		enabled: interactionActive,
		observeCommand: true,
	});
	const storedGroups = usePortableGroups(active);
	const groupSelection = useGroupSelectionActions(interactionActive);
	const setInteraction = useSetInteraction();
	const { state, dispatch } = useApp();
	const { gridRef, slotCount } = useGroupShortcutCount(active);
	const poolPresentation = usePoolPresentationConfiguration();
	const showId = useActiveShowId() ?? "unresolved";
	const mutationTarget = poolMutationTarget(commandLine.text);
	const tiles = groupTileActions({
		state,
		dispatch,
		command: commandLine,
		interaction: setInteraction,
		selection: groupSelection,
	});
	const { setTargetArmed } = tiles;
	const [recordTarget, setRecordTarget] = useState<GroupRecordingTarget | null>(
		null,
	);
	const stored: readonly ShortcutGroup[] = fallbackGroups(
		bootstrapReady,
		storedGroups,
	);
	const visible = visibleGroups(stored, slotCount);
	const disarmRecord = () => {
		setRecordTarget(null);
		dispatch({ type: "SET_STORE_ARMED", value: false });
	};
	const recordGroup = async (
		target: GroupRecordingTarget,
		mode: RecordMode = "overwrite",
	) => {
		if (!groupRecording) return null;
		const outcome = await groupRecording.record({
			objectId: target.objectId,
			operation: mode,
			expectedObjectRevision: target.expectedObjectRevision,
		});
		if (outcome) await commandLine.reset();
		return outcome;
	};
	const stageGroup = (group: ShortcutGroup | null) => {
		if (
			!group ||
			state.storeArmed ||
			state.updateArmed ||
			poolObjectMutationCommand(mutationTarget, "GROUP", group.id, true)
		)
			return null;
		return tiles.stage(group);
	};

	const activateShortcut = (group: ShortcutGroup | null, index: number) => {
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
			if (mutation.kind === "execute")
				void commandLine.execute(mutation.command);
			else void commandLine.replace(mutation.command, false);
			return;
		}
		if (group && !state.storeArmed) {
			tiles.select(group);
			return;
		}
		if (!state.storeArmed) return;
		if (group?.body.fixtures.length) {
			setRecordTarget(captureGroupRecordingTarget(group));
			return;
		}
		void recordGroup(
			group
				? captureGroupRecordingTarget(group)
				: emptyGroupRecordingTarget(id),
		);
		disarmRecord();
	};
	const recordExistingGroup = (mode: RecordMode) => {
		if (recordTarget) void recordGroup(recordTarget, mode);
		disarmRecord();
	};

	return (
		<section className="group-strip">
			<header>
				<b>Group shortcuts</b>
				<small>slots 1–{slotCount}</small>
			</header>
			<ButtonGrid
				ref={gridRef}
				square={false}
				className="card-pool group-shortcut-grid"
				style={{ "--group-shortcut-columns": slotCount } as React.CSSProperties}
			>
				<GroupShortcutList
					visible={visible}
					command={commandLine}
					state={state}
					tiles={tiles}
					activateShortcut={activateShortcut}
					stageGroup={stageGroup}
					poolPresentation={poolPresentation}
					showId={showId}
					viewOnly={viewOnly}
					mutationTarget={mutationTarget}
					setTargetArmed={setTargetArmed}
				/>
			</ButtonGrid>
			{recordTarget && (
				<RecordModeDialog
					target={recordTarget.label}
					onChoose={recordExistingGroup}
					onCancel={disarmRecord}
				/>
			)}
		</section>
	);
}

function visibleGroups(stored: readonly ShortcutGroup[], slotCount: number) {
	return Array.from(
		{ length: slotCount },
		(_, index) =>
			stored.find((group) => group.id === String(index + 1)) ?? null,
	);
}

function fallbackGroups(
	bootstrapReady: boolean,
	stored: readonly ShortcutGroup[],
) {
	if (bootstrapReady) return stored;
	return groups.map((group) => ({
		id: String(group.id),
		revision: 1,
		kind: "group" as const,
		updated_at: "",
		body: {
			name: group.name,
			fixtures: Array.from({ length: group.fixtures }, (_, index) =>
				String(index),
			),
		},
	}));
}
