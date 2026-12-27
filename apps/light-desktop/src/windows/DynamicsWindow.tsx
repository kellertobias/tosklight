import { formatErrorDetails } from "@tosklight/ui";
import { ErrorAlert } from "@tosklight/ui";
import {
	PoolCard,
	PoolGrid,
	type PoolSlotViewModel,
	type PoolCardSizing,
} from "@tosklight/ui/pools";
import { poolCardSizing } from "../state/reducerHelpers";
import { WindowHeader, WindowScrollArea } from "@tosklight/ui/window-kit";
import {
	useCallback,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
} from "react";
import { ApiRequestError } from "../api/ApiRequestError";
import { createLightApi } from "../api/client/api";
import type {
	DynamicRuntimeSnapshotProjection,
	DynamicPhaseOrderingProjection,
	DynamicSpatialMappingOverrideProjection,
	DynamicUpdateIntent,
} from "../api/types";
import { useCommandLineSurface } from "../components/control/commandLine/useCommandLineSurface";
import { monotonicEpochMillis } from "../components/control/soundToLightAnalyzer";
import { useSoundToLight } from "../components/control/useSoundToLight";
import {
	useActiveShowId,
	useAttributeRegistry,
} from "../features/deskSnapshot/DeskSnapshotState";
import { useDynamicObjectEditorRequest } from "../features/dynamics/useDynamicObjectEditorRequest";
import { useDynamicEditorSession } from "../features/dynamics/DynamicEditorSessionContext";
import { DynamicMutationWriter } from "../features/dynamics/DynamicMutationWriter";
import { DynamicLaneSymbol } from "../features/dynamics/DynamicLaneSymbol";
import { dynamicLaneChoices } from "../features/dynamics/laneDomain";
import { useProgrammerCaptureModeView } from "../features/programmerCaptureMode/ProgrammerCaptureModeView";
import { useDynamicsActions } from "../features/dynamics/DynamicsActionsContext";
import { selectedGroupId } from "../features/programmingInteraction/contracts";
import {
	useProgrammingSelectionView,
	useProgrammingCommandLineActions,
	useProgrammingDeleteCommandActive,
} from "../features/programmingInteraction/ProgrammingInteractionView";
import type { ShowObject } from "../features/showObjects/contracts";
import {
	useDynamics,
	usePortableGroups,
	usePresets,
	useShowObjectsStore,
} from "../features/showObjects/ShowObjectsState";
import { useShowObjectView } from "../features/showObjects/ShowObjectsView";
import {
	type SpeedGroupRuntimeView,
	useSpeedGroupRuntimeView,
} from "../features/speedGroupRuntime/SpeedGroupRuntimeView";
import { useApp } from "../state/AppContext";
import { stampRuntimeReceipt } from "./dynamics/SpeedBeatIndicator";
import type { WindowProps } from "./windowTypes";
import "./DynamicsWindow.css";

type DynamicObject = ShowObject<"dynamic">;

function dynamicPoolLabel(dynamic: DynamicObject) {
	return dynamic.body.name.trim() || `Dynamic ${dynamic.body.pool_number}`;
}

function dynamicWarningMessage(
	dynamic: DynamicObject,
	runtimeWarning: string | null | undefined,
) {
	if (dynamic.validationError)
		return `Dynamic ${dynamic.body.pool_number}: ${dynamic.validationError} Open the Dynamic editor to correct it.`;
	if (runtimeWarning)
		return `Dynamic ${dynamic.body.pool_number}: ${runtimeWarning}. Open the Dynamic editor to change its targets or lanes.`;
	return null;
}

export function DynamicsWindow({
	active = true,
	compact = false,
}: WindowProps) {
	useShowObjectView("dynamic", active);
	const showId = useActiveShowId();
	const registry = useAttributeRegistry() ?? [];
	// The pool is drawn whether or not this pane is the active one, so it stays subscribed. Gating
	// the subscription froze it on whatever it last read, which showed as a pool of empty tiles.
	const dynamics = useDynamics();
	const presets = usePresets(active);
	const isolatedApi = useMemo(() => createLightApi(), []);
	const api = useDynamicsActions() ?? isolatedApi;
	const showObjectsStore = useShowObjectsStore();
	const mutationWriter = useMemo(
		() => new DynamicMutationWriter(showObjectsStore, api.showObjects),
		[api.showObjects, showObjectsStore],
	);
	const command = useCommandLineSurface({ enabled: active });
	const commandActions = useProgrammingCommandLineActions();
	const deleteArmed = useProgrammingDeleteCommandActive(active);
	const speedGroupRuntime = useSpeedGroupRuntimeView(active);
	const soundToLight = useSoundToLight(active);
	const { open: openEditor, close: closeEditor } = useDynamicEditorSession();
	const { state: appState, dispatch } = useApp();
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [chooserSlot, setChooserSlot] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const selected = dynamics.find((item) => item.id === selectedId) ?? null;
	useDynamicObjectEditorRequest(active, dynamics, openEditor, setSelectedId);
	useEffect(
		() => () => {
			if (selectedId) closeEditor(selectedId);
		},
		[closeEditor, selectedId],
	);
	const attributes = useMemo(() => dynamicLaneChoices(registry), [registry]);
	const { runtime, resyncRuntime } = useDynamicsRuntime(
		active,
		showId,
		api,
		setError,
		speedGroupRuntime.projection,
	);
	const run = useBusyOperation(setBusy, setError);
	const { create, mutate } = useDynamicsMutations({
		showId,
		api,
		mutationWriter,
		run,
		openEditor,
		onCreated: (id) => {
			setChooserSlot(null);
			setSelectedId(id);
		},
	});

	if (selected)
		return (
			<ConnectedDynamicEditor
				active={active}
				selected={selected}
				compact={compact}
				busy={busy}
				error={error}
				attributes={attributes}
				presets={presets}
				runtime={runtime}
				speedGroupBpms={manualSpeedGroupBpms(speedGroupRuntime.projection)}
				showId={showId}
				api={api}
				soundToLight={soundToLight}
				onSpeedGroupTapped={resyncRuntime}
				run={run}
				onMutate={mutate}
				onBack={() => {
					setSelectedId(null);
					closeEditor(selected.id);
				}}
				onDeleted={() => {
					closeEditor(selected.id);
					setSelectedId(null);
				}}
				onCopied={setSelectedId}
			/>
		);

	return (
		<DynamicsPool
			dynamics={dynamics}
			runtime={runtime}
			compact={compact}
			busy={busy}
			error={error}
			chooserSlot={chooserSlot}
			attributes={attributes}
			deleteArmed={deleteArmed}
			onChooseSlot={setChooserSlot}
			onError={setError}
			onToggle={(dynamic) => {
				const current = command.read();
				void command.execute(
					dynamicPoolCommand(
						current.text,
						current.pristine,
						dynamic.body.pool_number,
					),
					{ type: "dynamic", pool_number: dynamic.body.pool_number },
				);
			}}
			onCreate={create}
			onOpen={(dynamic) => {
				openEditor(initialEditorSession(dynamic));
				setSelectedId(dynamic.id);
			}}
			onDelete={(dynamic) =>
				run(async () => {
					if (!showId) return;
					await api.showObjects.deleteDynamic(
						showId,
						dynamic.id,
						dynamic.revision,
					);
					await commandActions?.reset();
				})
			}
			onSet={(poolNumber) => {
				void command.replace(`ASSIGN DYNAMIC ${poolNumber}`);
				dispatch({ type: "SET_PLAYBACK_SET_ARMED", value: false });
			}}
			shiftArmed={appState.shiftArmed}
			cardSizing={poolCardSizing(appState)}
			updateArmed={appState.updateArmed}
			storeArmed={appState.storeArmed}
			setArmed={
				appState.playbackSetArmed ||
				/^ASSIGN$/i.test(command.read().text.trim())
			}
			onClearShift={() => dispatch({ type: "SET_SHIFT_ARMED", value: false })}
		/>
	);
}

function initialEditorSession(dynamic: DynamicObject) {
	return {
		dynamicId: dynamic.id,
		task: "curves" as const,
		encoderPage: 1 as const,
		primaryLaneId: dynamic.body.lanes[0]?.id ?? null,
		primaryKeyframeIndex: 0,
	};
}

function manualSpeedGroupBpms(speedGroups: SpeedGroupRuntimeView["projection"]) {
	return Object.fromEntries(
		(speedGroups?.groups ?? []).map((group) => [group.group, group.manualBpm]),
	);
}

function useDynamicsRuntime(
	active: boolean,
	showId: ReturnType<typeof useActiveShowId>,
	api: NonNullable<ReturnType<typeof useDynamicsActions>>,
	setError: (error: string | null) => void,
	speedGroups: SpeedGroupRuntimeView["projection"],
) {
	const speedGroupRevision = speedGroups
		? `${speedGroups.authorityId}:${speedGroups.revision}`
		: null;
	const [runtime, setRuntime] =
		useState<DynamicRuntimeSnapshotProjection | null>(null);
	const refreshRuntime = useCallback(async () => {
		if (!showId) {
			setRuntime(null);
			return;
		}
		setRuntime(stampRuntimeReceipt(await api.dynamics.runtime(showId)));
	}, [api, showId]);
	useEffect(() => {
		if (!active || !showId) return;
		void refreshRuntime().catch((cause) =>
			setError(formatErrorDetails(cause)),
		);
		const timer = window.setInterval(() => {
			void refreshRuntime().catch(() => undefined);
		}, 750);
		return () => window.clearInterval(timer);
	}, [active, refreshRuntime, setError, showId]);
	const resyncRuntime = useCallback(
		() => void refreshRuntime().catch(() => undefined),
		[refreshRuntime],
	);
	// A Speed Group changed by a tap, another surface, OSC, or a reconnect repair moves the
	// beat at once; resample instead of flashing the old tempo until the next poll.
	useEffect(() => {
		if (active && speedGroupRevision != null) resyncRuntime();
	}, [active, resyncRuntime, speedGroupRevision]);
	return { runtime, resyncRuntime };
}

function useBusyOperation(
	setBusy: (busy: boolean) => void,
	setError: (error: string | null) => void,
) {
	return useCallback(
		async (operation: () => Promise<void>) => {
			setBusy(true);
			setError(null);
			try {
				await operation();
			} catch (cause) {
				setError(formatErrorDetails(cause));
			} finally {
				setBusy(false);
			}
		},
		[setBusy, setError],
	);
}

function useDynamicsMutations({
	showId,
	api,
	mutationWriter,
	run,
	openEditor,
	onCreated,
}: {
	showId: ReturnType<typeof useActiveShowId>;
	api: NonNullable<ReturnType<typeof useDynamicsActions>>;
	mutationWriter: DynamicMutationWriter;
	run(operation: () => Promise<void>): Promise<void>;
	openEditor: ReturnType<typeof useDynamicEditorSession>["open"];
	onCreated(id: string): void;
}) {
	const create = (poolNumber: number, attribute: string) =>
		run(async () => {
			if (!showId) throw new Error("No active show");
			const definition = createDefaultDynamicDefinition(poolNumber, attribute);
			const outcome = await api.showObjects.createDynamic(showId, definition);
			onCreated(outcome.object.id);
			openEditor({
				dynamicId: outcome.object.id,
				task: "curves",
				encoderPage: 1,
				primaryLaneId: definition.lanes[0]?.id ?? null,
				primaryKeyframeIndex: 0,
			});
		});
	const mutate = (
		dynamic: DynamicObject,
		intent: DynamicUpdateIntent,
		mutationGroup?: string,
	) =>
		run(async () => {
			if (!showId) throw new Error("No active show");
			await mutationWriter.update(showId, dynamic.id, intent, mutationGroup);
		});
	return { create, mutate };
}

export function dynamicPoolCommand(
	commandText: string,
	pristine: boolean,
	poolNumber: number,
) {
	const current = commandText.trim();
	if (pristine || /^(?:FIXTURE|GROUP)$/iu.test(current))
		return `DYNAMIC ${poolNumber}`;
	if (/^OFF$/iu.test(current)) return `DYNAMIC ${poolNumber} OFF`;
	if (/\sOFF$/iu.test(current))
		return `${current.replace(/\sOFF$/iu, "")} DYNAMIC ${poolNumber} OFF`;
	return `${current} DYNAMIC ${poolNumber}`;
}

type ConnectedDynamicEditorProps = Omit<
	DynamicEditorProps,
	"dynamic" | "selection" | "selectedGroupId" | "boundGroupFixtures" | "onBack" | "onDelete" | "onMove" | "onCopy" | "onSpeedGroupTap"
> & {
	active: boolean;
	selected: DynamicObject;
	showId: ReturnType<typeof useActiveShowId>;
	api: NonNullable<ReturnType<typeof useDynamicsActions>>;
	soundToLight: ReturnType<typeof useSoundToLight>;
	onSpeedGroupTapped(): void;
	run(operation: () => Promise<void>): Promise<void>;
	onBack(): void;
	onDeleted(): void;
	onCopied(id: string): void;
};

function useDynamicSpatialCallbacks({
	selected,
	showId,
	api,
}: Pick<ConnectedDynamicEditorProps, "selected" | "showId" | "api">) {
	const showObjectsStore = useShowObjectsStore();
	const showRevision = useSyncExternalStore(
		showObjectsStore.subscribe,
		() => showObjectsStore.getSnapshot().showRevision,
	);
	const loadSpatialPreview = useCallback(
		async (spatialMapping: DynamicSpatialMappingOverrideProjection, phaseOrdering?: DynamicPhaseOrderingProjection) => {
			if (!showId || showRevision == null)
				throw new Error("No authoritative show revision");
			const request = (dynamicRevision: number, revision: number) =>
				api.showObjects.previewDynamicSpatialMapping(showId, selected.id, {
					expected_dynamic_revision: dynamicRevision,
					expected_show_revision: revision,
					spatial_mapping: spatialMapping,
					...(phaseOrdering ? { phase_ordering: phaseOrdering } : {}),
				});
			try {
				return await request(selected.revision, showRevision);
			} catch (error) {
				// The preview only reads, but it is revision-guarded, so any concurrent edit
				// anywhere in the Show invalidates it. Refetch authority and ask once more
				// rather than reporting a conflict the operator can do nothing about.
				if (!(error instanceof ApiRequestError) || error.status !== 409)
					throw error;
				const snapshot = await api.showObjects.collectionSnapshot<
					DynamicObject["body"]
				>(showId, "dynamic");
				const authoritative = snapshot.objects.find(
					(candidate) => candidate.id === selected.id,
				);
				return request(
					authoritative?.revision ?? selected.revision,
					snapshot.showRevision,
				);
			}
		},
		[api.showObjects, selected.id, selected.revision, showId, showRevision],
	);
	const applySpatialMapping = useCallback(
		async (spatialMapping: DynamicSpatialMappingOverrideProjection) => {
			if (!showId) throw new Error("No active show");
			try {
				const outcome = await api.showObjects.updateDynamic(
					showId,
					selected.id,
					selected.revision,
					{ type: "set_spatial_mapping", spatial_mapping: spatialMapping },
				);
				showObjectsStore.installObjects(
					showId,
					[
						{
							kind: "dynamic",
							objectId: selected.id,
							object: outcome.object as DynamicObject,
						},
					],
					outcome.event_sequence,
					outcome.show_revision,
				);
				return "applied" as const;
			} catch (error) {
				if (!(error instanceof ApiRequestError) || error.status !== 409)
					throw error;
				const snapshot = await api.showObjects.collectionSnapshot<
					DynamicObject["body"]
				>(showId, "dynamic");
				const authoritative = snapshot.objects.find(
					(candidate) => candidate.id === selected.id,
				);
				if (authoritative)
					showObjectsStore.installObjects(
						showId,
						[
							{
								kind: "dynamic",
								objectId: selected.id,
								object: authoritative as DynamicObject,
							},
						],
						null,
						snapshot.showRevision,
					);
				return "conflict" as const;
			}
		},
		[api.showObjects, selected.id, selected.revision, showId, showObjectsStore],
	);
	return { loadSpatialPreview, applySpatialMapping };
}

function ConnectedDynamicEditor({
	active,
	selected,
	showId,
	api,
	soundToLight,
	onSpeedGroupTapped,
	run,
	onBack,
	onDeleted,
	onCopied,
	onMutate,
	...view
}: ConnectedDynamicEditorProps) {
	const capture = useProgrammerCaptureModeView(active);
	const selection = useProgrammingSelectionView(active);
	const expression = selection?.expression;
	// A filtered Group (DIV, Odd, Even) must keep just the chosen fixtures.
	const wholeGroup = expression?.type === "live_group" && expression.rule.type !== "all"
		? null
		: selectedGroupId(selection);
	const binding = selected.body.target_binding;
	const groupId = binding.type === "live_group" ? binding.group_id : undefined;
	const followGroup = active && groupId !== undefined;
	useShowObjectView("group", followGroup, groupId);
	const groups = usePortableGroups(followGroup);
	const boundGroup = groups.find((group) => group.id === groupId);
	const { loadSpatialPreview, applySpatialMapping } =
		useDynamicSpatialCallbacks({
			selected,
			showId,
			api,
		});
	return (
		<DynamicEditor
			{...view}
			key={JSON.stringify([showId, selected.id])}
			previewOutput={showId ? {
				api: api.dynamics,
				showId,
				enabled: active,
				live: Boolean(capture && !capture.blind && !capture.preview),
			} : undefined}
			dynamic={selected}
			selection={selection?.selected ?? []}
			selectedGroupId={wholeGroup}
			boundGroupFixtures={boundGroup?.body.fixtures}
			onBack={onBack}
			onMutate={onMutate}
			onLoadSpatialPreview={loadSpatialPreview}
			onApplySpatialMapping={applySpatialMapping}
			onSpeedGroupTap={(group) =>
				run(async () => {
					await soundToLight.action(group, {
						action: "learn",
						captured_at_millis: monotonicEpochMillis(),
					});
					onSpeedGroupTapped();
				})
			}
			onDelete={() =>
				run(async () => {
					if (!showId) throw new Error("No active show");
					await api.showObjects.deleteDynamic(
						showId,
						selected.id,
						selected.revision,
					);
					onDeleted();
				})
			}
			onMove={(poolNumber) =>
				run(async () => {
					if (!showId) throw new Error("No active show");
					await api.showObjects.moveDynamic(
						showId,
						selected.id,
						selected.revision,
						poolNumber,
					);
				})
			}
			onCopy={(poolNumber) =>
				run(async () => {
					if (!showId) throw new Error("No active show");
					const outcome = await api.showObjects.copyDynamic(
						showId,
						selected.id,
						selected.revision,
						poolNumber,
					);
					onCopied(outcome.object.id);
				})
			}
		/>
	);
}

interface DynamicsPoolProps {
	cardSizing: PoolCardSizing;
	dynamics: readonly DynamicObject[];
	runtime: DynamicRuntimeSnapshotProjection | null;
	compact: boolean;
	busy: boolean;
	error: string | null;
	chooserSlot: number | null;
	attributes: readonly { id: string; label: string; family: string }[];
	deleteArmed: boolean;
	shiftArmed: boolean;
	updateArmed: boolean;
	storeArmed: boolean;
	setArmed: boolean;
	onChooseSlot(slot: number | null): void;
	onError(error: string): void;
	onToggle(dynamic: DynamicObject): void;
	onCreate(poolNumber: number, attribute: string): void;
	onOpen(dynamic: DynamicObject): void;
	onDelete(dynamic: DynamicObject): void;
	onSet(poolNumber: number): void;
	onClearShift(): void;
}

function DynamicsPool(props: DynamicsPoolProps) {
	const { dynamics, runtime } = props;
	const occupied = new Map(
		dynamics.map((dynamic) => [dynamic.body.pool_number, dynamic]),
	);
	const slotCount = Math.max(
		200,
		...dynamics.map((dynamic) => dynamic.body.pool_number),
	);
	const slots: PoolSlotViewModel<string | number>[] = dynamics.map(
		(dynamic) => ({
			// Storage identity must survive edits, ordering changes and reconnects. The numbered address
			// is the position; using it as the identity made a briefly empty cell and its returning
			// Dynamic the same retained WebKit grid item.
			id: dynamic.id,
			position: dynamic.body.pool_number - 1,
			card: {
				number: dynamic.body.pool_number,
				primary: dynamicPoolLabel(dynamic),
			},
		}),
	);
	return (
		<section className="dynamics-window" aria-busy={props.busy}>
			{!props.compact && (
				<WindowHeader
					title="Dynamics"
					info={{ primary: `${dynamics.length} Dynamics` }}
				/>
			)}
			{props.error && (
				<ErrorAlert as="p" className="dynamics-error" role="alert">
					{props.error}
				</ErrorAlert>
			)}
			<WindowScrollArea>
				<PoolGrid
					cardSizing={props.cardSizing}
					slots={slots}
					slotCount={slotCount}
					emptySlot={(index) => ({
						id: index + 1,
						position: index,
						card: { number: index + 1, primary: "Empty", states: ["empty"] },
					})}
					renderSlot={(slot) => (
						<DynamicPoolTile
							{...props}
							slotId={slot.id}
							slotPosition={slot.position}
							poolNumber={slot.position + 1}
							dynamic={occupied.get(slot.position + 1)}
							runtime={runtime}
						/>
					)}
				/>
			</WindowScrollArea>
			{props.chooserSlot !== null && (
				<LaneAttributeModal
					id={`select-lane-attribute-create-${props.chooserSlot}`}
					title="Select lane attribute"
					details={`Create Dynamic ${props.chooserSlot}`}
					attributes={props.attributes}
					busy={props.busy}
					onClose={() => props.onChooseSlot(null)}
					onChoose={(attribute) =>
						props.onCreate(props.chooserSlot as number, attribute)
					}
				/>
			)}
		</section>
	);
}

function DynamicPoolTile({
	slotId,
	slotPosition,
	poolNumber,
	dynamic,
	runtime,
	...actions
}: DynamicsPoolProps & {
	slotId: string | number;
	slotPosition: number;
	poolNumber: number;
	dynamic: DynamicObject | undefined;
}) {
	const count = dynamic ? runningFixtureCount(runtime, dynamic.id) : 0;
	const running = count > 0;
	const status = dynamic ? definitionStatus(runtime, dynamic.id) : null;
	const validationError = dynamic?.validationError ?? null;
	const warningMessage = dynamic
		? dynamicWarningMessage(dynamic, status?.warning)
		: null;
	const open = () => {
		if (dynamic) actions.onOpen(dynamic);
	};
	return (
		<PoolCard
			data-pool-slot-id={String(slotId)}
			data-pool-position={slotPosition}
			className={`dynamic-pool-card ${running ? "running" : ""} ${validationError ? "invalid" : ""}`}
			aria-pressed={running}
			model={{
				number: poolNumber,
				primary: dynamic ? dynamicPoolLabel(dynamic) : "Empty",
				secondary: dynamic ? String(count) : undefined,
				status: warningMessage ? (
					<span
						role="img"
						aria-label={`Warning: ${warningMessage}`}
						title={warningMessage}
					>
						⚠
					</span>
				) : undefined,
				preview: dynamic ? (
					<DynamicLaneSymbol
						lanes={dynamic.body.lanes}
						attributes={actions.attributes}
					/>
				) : undefined,
				iconColor: dynamic?.body.color ?? "#4edcff",
				color: dynamic?.body.color ?? "#4edcff",
				kind: "generic",
				workflow: actions.setArmed ? "Assign" : undefined,
				states: [
					...(!dynamic ? (["empty"] as const) : []),
					...(dynamic && actions.setArmed ? (["set-target"] as const) : []),
					...(dynamic && actions.deleteArmed
						? (["delete-target"] as const)
						: []),
				],
			}}
			onClick={(event) => {
				if (actions.deleteArmed) {
					if (dynamic) actions.onDelete(dynamic);
				} else if (!dynamic) actions.onChooseSlot(poolNumber);
				else if (validationError) {
					actions.onError(warningMessage ?? validationError);
					actions.onClearShift();
				} else if (actions.setArmed && !actions.updateArmed && !actions.storeArmed) {
					actions.onSet(poolNumber);
					if (actions.shiftArmed) actions.onClearShift();
				} else if (event.shiftKey || actions.shiftArmed) {
					open();
					actions.onClearShift();
				} else if (actions.updateArmed || actions.storeArmed)
					actions.onError(
						actions.updateArmed
							? "Finish or cancel Update before operating a Dynamic tile."
							: "Finish or cancel Record/Store before operating a Dynamic tile.",
					);
				else {
					actions.onToggle(dynamic);
					if (warningMessage) actions.onError(warningMessage);
				}
			}}
			onContextMenu={(event) => {
				event.preventDefault();
				open();
			}}
			onPressHold={open}
		/>
	);
}

export {
	createDefaultDynamicDefinition,
	createDefaultDynamicLane,
	DynamicEditor,
	type DynamicEditorProps,
	type DynamicEditorView,
	DynamicEncoderDeck,
} from "./dynamics/DynamicsEditor";

import {
	createDefaultDynamicDefinition,
	DynamicEditor,
	type DynamicEditorProps,
	definitionStatus,
	LaneAttributeModal,
} from "./dynamics/DynamicsEditor";

/** Count fixtures once across active owners; pending Preload instances have not started. */
export function runningFixtureCount(
	runtime: DynamicRuntimeSnapshotProjection | null,
	dynamicId: string,
) {
	return new Set(
		(runtime?.instances ?? [])
			.filter(
				(instance) => instance.dynamic_id === dynamicId && !instance.pending,
			)
			.flatMap((instance) => instance.targets),
	).size;
}
