import { Button, CommandLine, TextField, type CommandStatus } from "@tosklight/ui";
import {
	type Dispatch,
	type SetStateAction,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useCommandHistory } from "../../features/commandHistory/CommandHistoryState";
import {
	mergeCommandHistory,
	useContentErrorHistory,
} from "../../features/commandHistory/useContentErrorHistory";
import { useSetInteraction } from "../../features/controlSurfaceInteraction/SetInteractionProvider";
import {
	useActiveTimecode,
	useFrameRateHz,
	useHardwareConnected,
	useTimecodeClockDetail,
} from "../../features/deskSnapshot/DeskSnapshotState";
import { useHighlightSnapshot } from "../../features/highlight/HighlightState";
import {
	COMMAND_ERROR_EVENT,
	commandErrorFeedback,
	commandErrorSummary,
	type CommandErrorFeedback,
} from "../../features/programmingInteraction/commandError";
import { useOutputRuntimeBlackout } from "../../features/outputRuntime/OutputRuntimeView";
import { useShellStatusActions } from "../../features/shellStatus/ShellStatusActionsProvider";
import {
	useConnectionStatus,
	useServerError,
} from "../../features/shellStatus/ShellStatusState";
import { useApp } from "../../state/AppContext";
import { useControlSurfacePolicy } from "./ControlSurfaceMode";
import { useCommandLineShortcuts } from "./commandLine/useCommandLineShortcuts";
import { useCommandLineSurface } from "./commandLine/useCommandLineSurface";
import {
	useCommandRejectionEdits,
	useOSCCommandRejections,
	useUnexpectedCommandHistory,
} from "./commandLine/useCommandRejectionHistory";
import { useRecordGesture } from "./commandLine/useRecordGesture";
import { useProgrammingInteractionStore } from "../../features/programmingInteraction/ProgrammingInteractionView";
import { useNumericPadController } from "./numericPad/useNumericPadController";
import "./CommandLineHistory.css";
import { usePlaybackSectionSettings } from "./PlaybackSectionSettingsHost";
import { PlaybackSectionSettingsModal } from "../modals/PlaybackSectionSettingsModal";
import { usePlaybackSoloEditor } from "../../features/playbackSolo/PlaybackSoloEditorContext";
import { useCommandLinePlacement } from "./commandLine/programmerAssignment";
import { usePlaybackCommandContext } from "./commandLine/playbackCommandContext";
import { useDeskStateDiagnostics } from "../../features/deskState/DeskStateDiagnosticsState";
import { requestSystemControlsTab } from "../../features/deskState/deskStateDiagnostics";
import { useProgrammerPreloadLifecycleView } from "../../features/programmerPreloadLifecycle/ProgrammerPreloadLifecycleView";
import { useProgrammerPreloadPlaybackQueueView } from "../../features/programmerPreloadPlaybackQueue/ProgrammerPreloadPlaybackQueueView";
import { useProgrammerValuesActivity } from "../../features/programmerValues/useProgrammerValuesActivity";
import { openUpdateTargetMenu } from "./updateWorkflow";

const queuedPlaybackLabels = {
	back: "GO MINUS",
	temporary_on: "TEMP ON",
	temporary_off: "TEMP OFF",
} as const;

function queuedPlaybackLabel(
	action: string,
	address: import("../../api/playbackAddress").PlaybackAddressValue,
) {
	const label =
		queuedPlaybackLabels[action as keyof typeof queuedPlaybackLabels] ??
		action.replaceAll("_", " ").toUpperCase();
	return `${label} ${address.page}.${address.position}`;
}

function pendingCommandSummary(
	pendingValueCount: number,
	actions: readonly {
		action: string;
		address: import("../../api/playbackAddress").PlaybackAddressValue;
	}[],
) {
	return [
		pendingValueCount ? `PROG ${pendingValueCount}` : "",
		...actions.map((pending) =>
			queuedPlaybackLabel(pending.action, pending.address),
		),
	]
		.filter(Boolean)
		.join(" · ");
}

type ExecutingCommandFeedback = {
	command: string;
	reported: boolean;
	store: ReturnType<typeof useProgrammingInteractionStore>;
	scope: number;
};
type ExecutingCommandRef = { current: ExecutingCommandFeedback | undefined };

function currentExecution(
	executing: ExecutingCommandRef,
	store: ReturnType<typeof useProgrammingInteractionStore>,
) {
	const feedback = executing.current;
	return feedback?.store === store && store.isScopeCurrent(feedback.scope)
		? feedback : undefined;
}

function useCommandErrors(
	setCompleted: Dispatch<SetStateAction<boolean>>,
	executing: ExecutingCommandRef,
) {
	const store = useProgrammingInteractionStore();
	const shellStatus = useShellStatusActions();
	const [commandError, setCommandError] = useState<string | null>(null);
	const commandErrorRef = useRef<string | null>(null);
	const [commandErrorKind, setCommandErrorKind] = useState<
		"operator" | "unexpected"
	>("operator");
	const [commandErrorRevision, setCommandErrorRevision] = useState(0);
	const [commandErrorCommand, setCommandErrorCommand] = useState<
		string | undefined
	>();
	const updateCommandError = useCallback(
		(
			error: string | null,
			kind: "operator" | "unexpected" = "operator",
			command?: string,
		) => {
			setCommandErrorKind(kind);
			setCommandErrorRevision((revision) => revision + 1);
			setCommandErrorCommand(command);
			commandErrorRef.current = error;
			setCommandError(error);
		},
		[],
	);
	const [persistentError, setPersistentError] = useState<string | null>(null);
	const [errorOpen, setErrorOpen] = useState(false);
	useEffect(() => {
		const showCommandError = (event: Event) => {
			const detail = (
				event as CustomEvent<string | CommandErrorFeedback | null>
			).detail;
			const active = currentExecution(executing, store);
			if (detail !== null) {
				setCompleted(false);
				if (active) active.reported = true;
			}
			if (detail === null) updateCommandError(null);
			else {
				const feedback = commandErrorFeedback(
					detail || "The command could not be executed.",
				);
				updateCommandError(
					feedback.message, feedback.kind,
					feedback.command ?? active?.command,
				);
			}
		};
		window.addEventListener(COMMAND_ERROR_EVENT, showCommandError);
		return () =>
			window.removeEventListener(COMMAND_ERROR_EVENT, showCommandError);
	}, [setCompleted, updateCommandError, executing, store]);
	const acknowledgeCommand = () => {
		updateCommandError(null);
		shellStatus?.dismissError();
	};
	const acknowledgePersistent = () => {
		setPersistentError(null);
		setErrorOpen(false);
		shellStatus?.dismissError();
	};
	return {
		commandError,
		commandErrorKind,
		commandErrorRevision,
		commandErrorCommand,
		setCommandError: updateCommandError,
		hasCommandError: () => commandErrorRef.current !== null,
		persistentError,
		errorOpen,
		setErrorOpen,
		acknowledgeCommand,
		acknowledgePersistent,
	};
}

function openSystemControlsModal(
	dispatch: ReturnType<typeof useApp>["dispatch"],
	hasDeskDiagnostics: boolean,
) {
	requestSystemControlsTab(hasDeskDiagnostics ? "desk-state" : "running");
	dispatch({ type: "SET_MODAL", modal: "systemControlsOpen", value: true });
}

function useProgrammerHardwareKeys(
	numericPad: ReturnType<typeof useNumericPadController>,
	dispatch: ReturnType<typeof useApp>["dispatch"],
	toggleControlMode: () => void,
	escape: () => void,
) {
	useEffect(() => {
		const toggle = () => toggleControlMode();
		const programmerKey = (event: Event) => {
			const key = (event as CustomEvent<string>).detail;
			const shiftedKey = {
				"shift-cue": "CUE",
				"shift-playback": "PLAYBACK",
				"shift-escape": "ESC",
				"shift-enter": "ENT",
				"shift-preload": "PRE",
				"shift-mov": "MOV",
			} as const;
			if (key in shiftedKey) {
				numericPad.pressShifted(shiftedKey[key as keyof typeof shiftedKey]);
				return;
			}
			if (key === "running-output") {
				dispatch({
					type: "SET_MODAL",
					modal: "systemControlsOpen",
					value: true,
				});
				return;
			}
			if (key === "playback") numericPad.press("PLAYBACK", "hardware");
			if (key === "off") numericPad.press("OFF", "hardware");
			if (key === "diff") numericPad.press("DIFF", "hardware");
			if (key === "cue") numericPad.press("CUE", "hardware");
			if (key === "escape") escape();
			if (key === "enter") numericPad.press("ENT", "hardware");
			if (key === "preload") numericPad.press("PRE", "hardware");
			if (key === "mov") numericPad.press("MOV", "hardware");
		};
		window.addEventListener("light:control-mode-toggle", toggle);
		window.addEventListener("light:programmer-key", programmerKey);
		const stopRecordModals = listenForRecordModals(dispatch);
		return () => {
			stopRecordModals();
			window.removeEventListener("light:control-mode-toggle", toggle);
			window.removeEventListener("light:programmer-key", programmerKey);
		};
	});
}

function useCommandLineStatus(deskError: string | null): CommandStatus {
	const frequency = useFrameRateHz();
	return {
		connection: useConnectionStatus(),
		frequency: typeof frequency === "number" ? frequency : "—",
		timecode: useActiveTimecode(),
		timecodeDetail: useTimecodeClockDetail(),
		blackout: useOutputRuntimeBlackout() === true,
		highlight: useHighlightSnapshot()?.active === true,
		deskError,
	};
}

function useCompletedCommand(pristine: boolean) {
	const [completed, setCompleted] = useState(false);
	useEffect(() => {
		// Keypad and attached desk edits arrive through the same authority, but
		// do not call this bar's local replace callback.
		if (!pristine) setCompleted(false);
	}, [pristine, completed]);
	return [completed && pristine, setCompleted] as const;
}

function useScopedCommandErrors(setCompleted: Dispatch<SetStateAction<boolean>>) {
	const store = useProgrammingInteractionStore();
	const executing = useRef<ExecutingCommandFeedback | undefined>(undefined);
	if (!currentExecution(executing, store)) executing.current = undefined;
	const errors = useCommandErrors(setCompleted, executing);
	return { store, executing, errors };
}

async function executeWithFeedback(
	store: ReturnType<typeof useProgrammingInteractionStore>,
	command: { text: string; execute(value?: string): Promise<boolean> },
	value: string | undefined,
	executing: ExecutingCommandRef,
) {
	// Reconciliation can restore the entered command after a rejection. A later
	// real edit may dismiss its feedback before this execution promise settles.
	const feedback = currentExecution(executing, store) ?? {
		store, scope: store.captureScope(),
		command: value ?? command.text, reported: false,
	};
	executing.current = feedback;
	try {
		const ok = await command.execute(value);
		return currentExecution(executing, store) === feedback ? { ok, feedback } : null;
	} finally {
		if (executing.current === feedback) executing.current = undefined;
	}
}

function useCommandLineBarModel() {
	const { state, dispatch } = useApp();
	const hardwareAttached = useHardwareConnected();
	const authoritativeHistory = useCommandHistory();
	const contentErrorHistory = useContentErrorHistory();
	const history = useMemo(
		() => mergeCommandHistory(authoritativeHistory, contentErrorHistory),
		[authoritativeHistory, contentErrorHistory],
	);
	const serverError = useServerError();
	const deskDiagnostics = useDeskStateDiagnostics();
	const command = useCommandLineSurface({ selection: true });
	const programmerActivity = useProgrammerValuesActivity();
	const preloadPlaybackQueue = useProgrammerPreloadPlaybackQueueView();
	const preload = useProgrammerPreloadLifecycleView();
	const numericPad = useNumericPadController();
	const setInteraction = useSetInteraction();
	const hardware = hardwareAttached || Boolean(state.midiProfile);
	const [completed, setCompleted] = useCompletedCommand(command.pristine);
	const editGeneration = useRef(0);
	const { store: commandStore, executing, errors } = useScopedCommandErrors(setCompleted);
	useCommandRejectionEdits(errors);
	useOSCCommandRejections(
		authoritativeHistory,
		errors.setCommandError,
		setCompleted,
	);
	const [historyOpen, setHistoryOpen] = useState(false);
	useUnexpectedCommandHistory(
		errors.commandError,
		errors.commandErrorKind,
		setHistoryOpen,
	);
	const hasRecordableContent =
		command.selected.length > 0 ||
		(programmerActivity.ready && programmerActivity.valueCount > 0) ||
		preload.active;
	const pendingSummary = pendingCommandSummary(
		programmerActivity.pendingValueCount,
		preloadPlaybackQueue?.actions ?? [],
	);
	const replaceCommand = (value: string, pristine = false) => {
		if (!command.ready) return;
		editGeneration.current++;
		setCompleted(false);
		errors.setCommandError(null);
		void command.replace(value, pristine);
	};
	const execute = async (value?: string) => {
		if (!command.ready) return;
		if (
			value == null &&
			setInteraction &&
			(await setInteraction.enter("touch"))
		)
			return;
		const generation = editGeneration.current;
		const result = await executeWithFeedback(commandStore, command, value, executing);
		if (!result) return;
		const { ok, feedback } = result;
		setCompleted(ok && generation === editGeneration.current);
		if (ok && state.storeArmed)
			dispatch({ type: "SET_STORE_ARMED", value: false });
		if (ok && state.updateArmed)
			dispatch({ type: "SET_UPDATE_ARMED", value: false });
		if (!ok && !feedback.reported && !errors.hasCommandError())
			errors.setCommandError(
				serverError ?? "The command could not be executed.",
				"unexpected",
			);
	};
	const toggleRecord = () => armRecordOrChoose(state, dispatch, replaceCommand);
	const armUpdateOrMenu = () => armUpdateOrChoose(state, dispatch, replaceCommand);
	const record = useRecordGesture({ armUpdateOrMenu, toggleRecord });
	const advancePreload = async (shifted = false) => {
		if (!preload.ready || !preload.actions) return;
		if (shifted || state.shiftArmed) {
			await preload.actions.clearPending();
			return;
		}
		if (preload.armed) await preload.actions.go();
		else await preload.actions.enter();
	};
	const inspectPreload = () =>
		dispatch({ type: "SET_MODAL", modal: "preloadStoreOpen", value: true });
	const openSystemControls = () =>
		openSystemControlsModal(dispatch, deskDiagnostics.length > 0);
	const toggleControlMode = () => dispatch({ type: "TOGGLE_CONTROL_MODE" });
	const escape = () => {
		if (historyOpen) {
			setHistoryOpen(false);
			return;
		}
		if (errors.persistentError) {
			errors.acknowledgePersistent();
			return;
		}
		editGeneration.current++;
		setCompleted(false);
		errors.setCommandError(null);
		numericPad.escape();
	};
	useProgrammerHardwareKeys(numericPad, dispatch, toggleControlMode, escape);
	useCommandLineShortcuts(hardware, {
		completed,
		commandLine: command.text,
		commandTargetMode: command.target,
		commandLinePristine: command.pristine,
		replaceCommand,
		execute,
		armUpdateOrMenu,
		escape,
		pressSet: () => numericPad.press("SET", "keyboard"),
		toggleRecord,
		advancePreload: () => void advancePreload(),
		inspectPreload,
		clear: () => numericPad.press("CLR"),
		toggleFixtureFreeze: () => void numericPad.toggleFixtureFreeze(),
		selectFixtureFreezeFamily: (key) =>
			void numericPad.selectFixtureFreezeFamily(key),
		undo: () => numericPad.press("UND"),
		pressKey: (key) => numericPad.press(key, "keyboard"),
	});
	const status = useCommandLineStatus(deskDiagnostics[0]?.title ?? null);
	return {
		state,
		hardware,
		command,
		preload,
		history,
		status,
		completed,
		errors,
		historyOpen,
		setHistoryOpen,
		hasRecordableContent,
		pendingSummary,
		replaceCommand,
		execute,
		record,
		advancePreload,
		inspectPreload,
		openSystemControls,
		toggleControlMode,
		undo: () => numericPad.press("UND", "touch"),
		escape,
	};
}

export function CommandLineBar() {
	const model = useCommandLineBarModel();
	const policy = useControlSurfacePolicy();
	const commandContext = usePlaybackCommandContext(model.state.desks);
	const placement = useCommandLinePlacement();
	const editor = usePlaybackSoloEditor(placement.surfaceId ?? "");
	const [settingsOpen, setSettingsOpen] = useState(false);
	const settingsHost = usePlaybackSectionSettings();
	const mode = policy?.mode ?? model.state.controlMode;
	return (
		<>
			<CommandLine
				commandContext={mode === "playbacks" ? commandContext : undefined}
				programmerAssignment={
					mode === "programmer" ? placement.programmerAssignment : undefined
				}
				onModeSettings={
					settingsHost?.open ?? (placement.surfaceId ? () => setSettingsOpen(true) : undefined)
				}
				replacementContent={
					editor?.selecting ? <SoloCommandEditor editor={editor} /> : undefined
				}
				mode={mode}
				hardware={model.hardware}
				ready={model.command.ready}
				completed={model.completed}
				commandError={model.errors.commandError}
				commandErrorKind={model.errors.commandErrorKind}
				commandErrorSummary={
					model.errors.commandError
						? commandErrorSummary(model.errors.commandError)
						: undefined
				}
				commandErrorRevision={model.errors.commandErrorRevision}
				persistentError={model.errors.persistentError}
				persistentErrorOpen={model.errors.errorOpen}
				commandLine={model.errors.commandErrorCommand ?? model.command.text}
				commandTarget={model.command.target}
				preloadArmed={model.preload.armed}
				preloadActive={model.preload.active}
				preloadReady={model.preload.ready}
				preloadLabel={model.preload.armed ? "PRELOAD GO" : "PRELOAD"}
				pendingSummary={model.pendingSummary}
				recordState={
					model.state.updateArmed
						? "update-armed"
						: model.state.storeArmed
							? "record-armed"
							: model.hasRecordableContent
								? "ready"
								: "empty"
				}
				recordShiftArmed={model.state.shiftArmed}
				history={model.history}
				historyOpen={model.historyOpen}
				status={model.status}
				onReplace={model.replaceCommand}
				onExecute={model.execute}
				onToggleMode={
					policy && !policy.canToggle ? undefined : model.toggleControlMode
				}
				onHistoryOpenChange={model.setHistoryOpen}
				onReuseHistory={(command) => {
					model.replaceCommand(command);
					model.setHistoryOpen(false);
				}}
				onOpenStatus={model.openSystemControls}
				onAcknowledgeCommandError={model.errors.acknowledgeCommand}
				onPersistentErrorOpenChange={model.errors.setErrorOpen}
				onAcknowledgePersistentError={model.errors.acknowledgePersistent}
				onRecordStart={model.record.begin}
				onRecordEnd={model.record.end}
				onRecordCancel={model.record.cancel}
				onRecordComplete={model.record.complete}
				onAdvancePreload={model.advancePreload}
				onInspectPreload={model.inspectPreload}
				onEscape={model.undo}
				onClearCommand={model.escape}
			/>
			{settingsOpen && placement.surfaceId && (
				<PlaybackSectionSettingsModal
					surfaceId={placement.surfaceId}
					onClose={() => setSettingsOpen(false)}
				/>
			)}
		</>
	);
}

export function SoloCommandEditor({ editor }: {
	editor: NonNullable<ReturnType<typeof usePlaybackSoloEditor>>;
}) {
	return (
		<div className="command-solo-editor">
			<TextField
				label="Solo Region name"
				value={editor.name}
				disabled={editor.saving}
				onChange={(event) => editor.setName(event.target.value)}
			/>
			<Button
				disabled={!editor.ready || editor.saving || editor.selected.length < 2 || !editor.name.trim()}
				onClick={() => void editor.save()}
			>
				Save Solo Region
			</Button>
			<Button disabled={editor.saving} onClick={editor.cancel}>Cancel</Button>
			{editor.error && <span role="alert">{editor.error}</span>}
		</div>
	);
}

type AppDispatch = ReturnType<typeof useApp>["dispatch"];

/** RECORD arms Record; RECORD RECORD asks how this Record stores the programmer. */
function armRecordOrChoose(
	state: ReturnType<typeof useApp>["state"],
	dispatch: AppDispatch,
	replaceCommand: (text: string) => unknown,
) {
	if (state.storeArmed) {
		dispatch({ type: "SET_MODAL", modal: "recordChoiceOpen", value: true });
		return;
	}
	if (state.cueListSetArmed)
		dispatch({ type: "SET_CUELIST_SET_ARMED", value: false });
	dispatch({ type: "SET_STORE_ARMED", value: true });
	replaceCommand("RECORD ");
}

function armUpdateOrChoose(
	state: ReturnType<typeof useApp>["state"],
	dispatch: AppDispatch,
	replaceCommand: (text: string) => unknown,
) {
	if (state.updateArmed) {
		openUpdateTargetMenu();
		return;
	}
	if (state.cueListSetArmed)
		dispatch({ type: "SET_CUELIST_SET_ARMED", value: false });
	if (state.playbackSetArmed)
		dispatch({ type: "SET_PLAYBACK_SET_ARMED", value: false });
	if (state.presetSetArmed)
		dispatch({ type: "SET_PRESET_SET_ARMED", value: false });
	dispatch({ type: "SET_UPDATE_ARMED", value: true });
	replaceCommand("UPDATE ");
}

/** Attached hardware opens Record Settings (hold) and the Record choice (RECORD RECORD). */
function listenForRecordModals(dispatch: AppDispatch) {
	const open = (modal: "storeSettingsOpen" | "recordChoiceOpen") => () =>
		dispatch({ type: "SET_MODAL", modal, value: true });
	const settings = open("storeSettingsOpen");
	const choice = open("recordChoiceOpen");
	window.addEventListener("light:record-settings", settings);
	window.addEventListener("light:record-choice", choice);
	return () => {
		window.removeEventListener("light:record-settings", settings);
		window.removeEventListener("light:record-choice", choice);
	};
}
