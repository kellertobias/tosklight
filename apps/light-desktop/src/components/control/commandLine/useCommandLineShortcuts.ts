import { CommandPress } from "@tosklight/ui/command";
import { COMMAND_HOLD_MS, RECORD_HOLD_MS } from "@tosklight/ui/programmer-keypad";
import { useModalKeyboardOwnership } from "@tosklight/ui/modals";
import { type Dispatch, useEffect, useLayoutEffect, useRef } from "react";
import { deskOwnsKeyboard } from "../../../controlSurface/keyboardOwnership";
import { PageKeyChord } from "../../../controlSurface/pageKeyChord";
import type { CommandTargetMode } from "../../../controlSurface/commandTarget";
import { useSetInteraction } from "../../../features/controlSurfaceInteraction/SetInteractionProvider";
import { usePlaybackRuntimeActions } from "../../../features/playbackRuntime/PlaybackRuntimeView";
import { usePlaybackTopologyActions } from "../../../features/playbackTopology/PlaybackTopologyProvider";
import { useApp } from "../../../state/AppContext";
import type { Action } from "../../../state/appReducer";
import type { AppState } from "../../../types";
import {
	editTargetedCommandWithSoftwareKey,
	softwareKeyFromKeyboard,
} from "../softwareKeypad";
import { KeyboardHeldActions } from "./keyboardFlashActions";
import { usePlaybackShortcutAuthority } from "./playbackShortcutAuthority";
import {
	KeyboardPageActions,
	type PlaybackShortcutContext,
	pressPlaybackSlot,
	releasePlaybackSlot,
	stepPlaybackPage,
} from "./playbackShortcutKeys";

interface ShortcutCallbacks {
	completed: boolean;
	commandLine: string;
	commandTargetMode: CommandTargetMode;
	commandLinePristine: boolean;
	replaceCommand: (value: string, pristine?: boolean) => void;
	execute: (command?: string) => Promise<void>;
	armUpdateOrMenu: () => void;
	escape: () => void;
	pressSet: () => void;
	toggleRecord: () => void;
	inspectRecord: (shifted: boolean) => void;
	advancePreload: (shifted: boolean) => void;
	inspectPreload: () => void;
	clear: () => void;
	toggleFixtureFreeze: () => void;
	selectFixtureFreezeFamily: (key: "1" | "2" | "3" | "4") => void;
	undo: () => void;
	pressKey?: (
		key: Parameters<typeof editTargetedCommandWithSoftwareKey>[1],
		shifted: boolean,
	) => void;
}

interface ShortcutContext extends ShortcutCallbacks, PlaybackShortcutContext {
	modalOwnsKeyboard: () => boolean;
	state: AppState;
	dispatch: Dispatch<Action>;
	record: CommandPress;
	preload: CommandPress;
	setInteraction: ReturnType<typeof useSetInteraction>;
	pageChord: PageKeyChord;
	keyboardShiftDown: { current: boolean };
	regularNumberShortcuts: boolean;
}

function handleFunctionKey(context: ShortcutContext, event: KeyboardEvent) {
	if (!/^F(?:[1-9]|1[0-3])$/.test(event.key)) return false;
	event.preventDefault();
	const number = Number(event.key.slice(1));
	if (number <= 8) {
		// A loading Page/desk/topology consumes the key but sends nothing.
		if (context.authority.ready) {
			const identity = context.authority.playbackIdentity(number);
			if (
				identity &&
				context.setInteraction?.state &&
				context.setInteraction.state.phase !== "idle"
			)
				void context.setInteraction.choosePlayback(identity, "keyboard");
			else pressPlaybackSlot(context, event, number);
		}
		return true;
	}
	const group = String.fromCharCode(65 + number - 9) as
		| "A"
		| "B"
		| "C"
		| "D"
		| "E";
	context.dispatch({ type: "SET_SPEED_GROUP", value: group });
	window.dispatchEvent(
		new CustomEvent("light:speed-group-tap", { detail: group }),
	);
	return true;
}

function handlePageKey(context: ShortcutContext, event: KeyboardEvent) {
	if (event.code !== "PageUp" && event.code !== "PageDown") return false;
	event.preventDefault();
	if (event.repeat) return true;
	// A loading Page/desk/topology consumes the key but creates nothing.
	context.pageChord.down(event.code, () => {
		if (context.authority.ready)
			stepPlaybackPage(context, event.code === "PageUp" ? 1 : -1);
	});
	return true;
}

function applySoftwareEdit(
	context: ShortcutContext,
	key: Parameters<typeof editTargetedCommandWithSoftwareKey>[1],
) {
	const edited = editTargetedCommandWithSoftwareKey(
		context.completed ? context.commandTargetMode : context.commandLine,
		key,
		context.commandTargetMode,
		context.completed || context.commandLinePristine,
	);
	context.replaceCommand(edited.command, edited.pristine);
	if (edited.execute) void context.execute(edited.command);
}

function handleSoftwareKey(context: ShortcutContext, event: KeyboardEvent) {
	if (
		event.key === "Shift" ||
		event.code === "ShiftLeft" ||
		event.code === "ShiftRight"
	) {
		event.preventDefault();
		if (!event.repeat && !context.keyboardShiftDown.current) {
			context.keyboardShiftDown.current = true;
			context.dispatch({ type: "SET_SHIFT_ARMED", value: true });
		}
		return;
	}
	if (
		event.shiftKey &&
		context.regularNumberShortcuts &&
		/^Digit[1-4]$/.test(event.code) &&
		/^\s*(?:FREEZE|UNFREEZE)\b/i.test(context.commandLine)
	) {
		event.preventDefault();
		context.selectFixtureFreezeFamily(
			event.code.slice(-1) as "1" | "2" | "3" | "4",
		);
		return;
	}
	const key = softwareKeyFromKeyboard(event, context.regularNumberShortcuts);
	if (!key) return;
	if (key === "ESC" && event.repeat) {
		event.preventDefault();
		return;
	}
	const shifted = context.state.shiftArmed || context.keyboardShiftDown.current || event.shiftKey;
	if (key === "REC" || key === "PRE") {
		event.preventDefault();
		if (event.repeat) return;
		const record = key === "REC";
		const press = record ? context.record : context.preload;
		press.down(shifted, record ? RECORD_HOLD_MS : COMMAND_HOLD_MS, (shift) => {
			if (context.modalOwnsKeyboard()) return cancelPendingGestures(context);
			if (record) context.inspectRecord(shift);
			else context.inspectPreload();
		});
		return;
	}
	if (key === "CLR" && shifted && !context.pressKey) {
		event.preventDefault();
		context.toggleFixtureFreeze();
		return;
	}
	if (shifted) {
		event.preventDefault();
		if (context.pressKey) context.pressKey(key, shifted);
		else applySoftwareEdit(context, key);
		return;
	}
	if (key === "ESC") {
		event.preventDefault();
		context.escape();
		return;
	}
	event.preventDefault();
	if (key === "SET" && (context.completed || context.commandLinePristine)) {
		context.pressSet();
	} else if (key === "CLR") {
		context.clear();
	} else if (key === "UND") {
		context.undo();
	} else if (key === "ENT") {
		void context.execute();
	} else {
		applySoftwareEdit(context, key);
	}
}

function handleKeyDown(context: ShortcutContext, event: KeyboardEvent) {
	if (!deskOwnsKeyboard(event, context.modalOwnsKeyboard)) return;
	if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "z") {
		event.preventDefault();
		context.undo();
		return;
	}
	if (event.metaKey || event.ctrlKey || event.altKey) return;
	if (handleFunctionKey(context, event)) return;
	if (handlePageKey(context, event)) return;
	handleSoftwareKey(context, event);
}

function handleKeyUp(context: ShortcutContext, event: KeyboardEvent) {
	if (
		(event.key === "Shift" ||
			event.code === "ShiftLeft" ||
			event.code === "ShiftRight") &&
		context.keyboardShiftDown.current
	) {
		event.preventDefault();
		context.keyboardShiftDown.current = false;
		context.dispatch({ type: "SET_SHIFT_ARMED", value: false });
		return;
	}
	if (context.modalOwnsKeyboard()) {
		cancelPendingGestures(context);
		releasePlaybackSlot(context, event);
		return;
	}
	if (event.code === "PageUp" || event.code === "PageDown") {
		context.pageChord.up(event.code);
		return;
	}
	if (event.code === "End") {
		context.record.complete((shifted) =>
			shifted ? context.armUpdateOrMenu() : context.toggleRecord(),
		);
		return;
	}
	if (event.code === "Backquote") {
		context.preload.complete(context.advancePreload);
		return;
	}
	releasePlaybackSlot(context, event);
}

function cancelPendingGestures(context: ShortcutContext) {
	context.record.cancel();
	context.preload.cancel();
	context.pageChord.reset();
}

function releaseHeldControls(context: ShortcutContext) {
	cancelPendingGestures(context);
	context.heldActions.releaseAll();
	if (context.keyboardShiftDown.current) {
		context.keyboardShiftDown.current = false;
		context.dispatch({ type: "SET_SHIFT_ARMED", value: false });
	}
}

export function useCommandLineShortcuts(
	suspended: boolean,
	callbacks: ShortcutCallbacks,
) {
	const { state, dispatch } = useApp();
	const modalOwnsKeyboard = useModalKeyboardOwnership();
	const active = !suspended;
	const authority = usePlaybackShortcutAuthority(active);
	const runtimeActions = usePlaybackRuntimeActions();
	const topologyActions = usePlaybackTopologyActions();
	const setInteraction = useSetInteraction();
	const record = useRef(new CommandPress()).current;
	const preload = useRef(new CommandPress()).current;
	const heldActions = useRef(new KeyboardHeldActions()).current;
	const pageActions = useRef(new KeyboardPageActions()).current;
	const pageChord = useRef(new PageKeyChord()).current;
	const keyboardShiftDown = useRef(false);
	const context = useRef<ShortcutContext | null>(null);
	context.current = {
		modalOwnsKeyboard,
		state,
		dispatch,
		authority,
		runtimeActions,
		record,
		preload,
		heldActions,
		pageActions,
		pageChord,
		keyboardShiftDown,
		regularNumberShortcuts: state.regularNumberShortcuts,
		setInteraction,
		...callbacks,
	};
	useLayoutEffect(() => {
		if (!active) return;
		heldActions.syncAuthority(runtimeActions);
		return () => heldActions.releaseAll();
	}, [active, heldActions, runtimeActions]);
	useLayoutEffect(() => {
		if (!active || !authority.ready) return pageActions.invalidate();
		pageActions.syncAuthority(
			topologyActions?.createPage ?? null,
			runtimeActions?.setActivePage ?? null,
		);
		return () => {
			pageActions.invalidate();
			pageChord.reset();
		};
	}, [
		active,
		authority.ready,
		pageChord,
		pageActions,
		runtimeActions?.setActivePage,
		topologyActions?.createPage,
	]);
	useEffect(() => {
		if (!active) return;
		const current = () => context.current as ShortcutContext;
		const keydown = (event: KeyboardEvent) => handleKeyDown(current(), event);
		const keyup = (event: KeyboardEvent) => handleKeyUp(current(), event);
		const pageStep = ((event: CustomEvent<number>) => {
			const shortcut = current();
			if (shortcut.authority.ready)
				stepPlaybackPage(shortcut, event.detail > 0 ? 1 : -1);
		}) as EventListener;
		const blur = () => releaseHeldControls(current());
		window.addEventListener("keydown", keydown);
		window.addEventListener("keyup", keyup);
		window.addEventListener("light:playback-page-step", pageStep);
		window.addEventListener("blur", blur);
		return () => {
			window.removeEventListener("keydown", keydown);
			window.removeEventListener("keyup", keyup);
			window.removeEventListener("light:playback-page-step", pageStep);
			window.removeEventListener("blur", blur);
			releaseHeldControls(current());
		};
	}, [active, heldActions]);
}
