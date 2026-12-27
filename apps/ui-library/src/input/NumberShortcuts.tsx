import { useLayoutEffect, useRef, useState } from "react";
import type { TitleAction } from "../common/TitleChrome";
import { ModalFrame } from "../modals/ModalStack";

interface Shortcut {
	label: string;
	key?: string;
	disabled?: boolean;
}

// Include caller-provided title actions such as Grid and encoder targets.
// Only the rendered controls of this editor contribute to the list.
function editorShortcuts(dialog: HTMLElement, trigger: HTMLElement) {
	const entries: Shortcut[] = [{ label: "0–9", key: "0–9" }];
	for (const button of dialog.querySelectorAll<HTMLButtonElement>(
		".modal-number-input button, .modal-number-cursors button, .ui-modal-titlebar button",
	)) {
		if (
			button === trigger ||
			button.hidden ||
			button.closest('[aria-hidden="true"]')
		)
			continue;
		const name =
			button.getAttribute("aria-label") ?? button.textContent?.trim();
		if (!name || /^\d$/.test(button.dataset.keypadKey ?? "")) continue;
		const close = button.classList.contains("ui-modal-title-close");
		entries.push({
			label: close ? "Close" : name,
			key: close
				? "Escape"
				: (button.getAttribute("aria-keyshortcuts") ?? undefined),
			disabled:
				button.disabled || button.getAttribute("aria-disabled") === "true",
		});
	}
	return entries;
}

export function useNumberShortcuts() {
	const [entries, setEntries] = useState<Shortcut[] | null>(null);

	const action: TitleAction = {
		id: "number-shortcuts",
		className: "ui-number-shortcuts",
		ariaLabel: "Shortcuts",
		icon: (
			<svg
				viewBox="0 0 24 24"
				width="23"
				height="23"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.7"
				strokeLinecap="round"
				aria-hidden="true"
			>
				<title>Keyboard shortcuts</title>
				<rect x="1.5" y="5" width="21" height="14" rx="2.5" />
				<path d="M5 9h.1M8.5 9h.1M12 9h.1M15.5 9h.1M19 9h.1M5 12h.1M8.5 12h.1M12 12h.1M15.5 12h.1M19 12h.1M8 15h8" />
			</svg>
		),
		onPress(trigger) {
			const dialog = trigger.closest<HTMLElement>('[role="dialog"]');
			if (!dialog) return;
			// Let the modal stack restore the numeric field so Enter resumes editing.
			dialog
				.querySelector<HTMLElement>(".modal-number-value [role=textbox]")
				?.focus({ preventScroll: true });
			setEntries(editorShortcuts(dialog, trigger));
		},
	};
	return {
		action,
		help: entries && (
			<NumberShortcutHelp entries={entries} close={() => setEntries(null)} />
		),
	};
}

function NumberShortcutHelp({
	entries,
	close,
}: {
	entries: Shortcut[];
	close(): void;
}) {
	const list = useRef<HTMLDListElement>(null);
	useLayoutEffect(() => {
		const consume = (event: KeyboardEvent) => {
			const layer = list.current?.closest('[data-modal-top="true"]');
			if (!layer) return;
			// Keep keyboard focus between the scrollable list and its Close button.
			event.stopImmediatePropagation();
			if (event.key === "Tab") {
				event.preventDefault();
				const control =
					document.activeElement === list.current
						? layer.querySelector<HTMLButtonElement>(".ui-modal-title-close")
						: list.current;
				control?.focus();
			} else if (event.key === "Escape") {
				event.preventDefault();
				close();
			}
		};
		window.addEventListener("keydown", consume, true);
		return () => window.removeEventListener("keydown", consume, true);
	}, [close]);
	return (
		<ModalFrame
			title="Keyboard shortcuts"
			ariaLabel="Keyboard shortcuts"
			closeLabel="Close keyboard shortcuts"
			onClose={close}
			dialogClassName="ui-number-help"
			bodyClassName="ui-number-help-body"
		>
			<dl ref={list} data-modal-initial-focus tabIndex={0}>
				{entries.map(({ label, key, disabled }, index) => (
					<div key={index}>
						<dt>{label}</dt>
						<dd>
							{disabled ? (
								"Unavailable"
							) : key ? (
								<kbd>{key.split(" ").join(" or ")}</kbd>
							) : (
								"No shortcut"
							)}
						</dd>
					</div>
				))}
			</dl>
		</ModalFrame>
	);
}
