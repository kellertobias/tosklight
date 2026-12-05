import { useModalKeyboardOwnership } from "@tosklight/ui/modals";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent,
	useEffect,
} from "react";
import {
	useProgrammingCommandLineActions,
	useProgrammingDeleteCommandActive,
	useProgrammingInteractionStore,
} from "../../../features/programmingInteraction/ProgrammingInteractionView";

/** Forward Delete is a desk Delete gesture while Show Patch owns the keyboard. */
export function useShowPatchDeleteKey(active: boolean, compact: boolean) {
	const commandLine = useProgrammingCommandLineActions();
	const store = useProgrammingInteractionStore();
	const modalOwnsKeyboard = useModalKeyboardOwnership();
	useEffect(() => {
		if (!active || !commandLine) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				(event.key !== "Delete" && event.key !== "Escape") ||
				event.defaultPrevented ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey ||
				event.shiftKey ||
				event.isComposing ||
				modalOwnsKeyboard()
			)
				return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])"))
				return;
			// An embedded pane takes this shortcut only when focus is in Show Patch.
			if (compact && !target?.closest(".patch-window")) return;
			if (event.key === "Escape" && store.getSnapshot().commandLine?.text.trim().toUpperCase() !== "DELETE")
				return;
			event.preventDefault();
			if (event.repeat) return;
			if (event.key === "Escape") void commandLine.reset();
			else void commandLine.replace("DELETE");
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [active, commandLine, compact, modalOwnsKeyboard, store]);
}

export interface ShowPatchDeleteTarget {
	armed: boolean;
	consume(): boolean;
}

export function useShowPatchDeleteTarget(active = true): ShowPatchDeleteTarget {
	const armed = useProgrammingDeleteCommandActive(active);
	const commandLine = useProgrammingCommandLineActions();
	const store = useProgrammingInteractionStore();
	return {
		armed,
		consume() {
			const text = store.getSnapshot().commandLine?.text;
			if (!armed || !commandLine || text?.trim().toUpperCase() !== "DELETE") return false;
			void commandLine.reset();
			return true;
		},
	};
}

/** A Delete target takes the whole row before the cell's normal action runs. */
export function showPatchDeleteTargetProps(
	armed: boolean,
	request: () => boolean,
) {
	if (!armed) return undefined;
	return {
		tabIndex: 0,
		"data-show-patch-delete-target": true,
		onClickCapture: (event: MouseEvent<HTMLElement>) => {
			if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
			if (!request()) return;
			event.preventDefault();
			event.stopPropagation();
		},
		onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
			if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " "))
				return;
			if (!request()) return;
			event.preventDefault();
			event.stopPropagation();
		},
	};
}
