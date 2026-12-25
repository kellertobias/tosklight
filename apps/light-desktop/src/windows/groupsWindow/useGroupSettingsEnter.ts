import { useEffect, useRef, useState } from "react";

function ownsEnter(node: HTMLElement | null) {
	// Icon, text and number editors stack another modal. Color and selection
	// popups instead live alongside the dialog in its own layer.
	const layer = node?.closest('[data-modal-top="true"]');
	return (
		layer && !layer.querySelector('[aria-expanded="true"], [role="listbox"]')
	);
}

export function plainEnter(event: KeyboardEvent) {
	return (
		event.key === "Enter" &&
		!event.defaultPrevented &&
		!event.repeat &&
		!event.isComposing &&
		event.keyCode !== 229 &&
		!event.altKey &&
		!event.ctrlKey &&
		!event.metaKey &&
		!event.shiftKey
	);
}

/** Finish only after any immediate field write, including a preceding blur, has settled. */
export function useGroupSettingsEnter({
	saving,
	status,
	changed,
	dirty,
	save,
	onClose,
}: {
	saving: boolean;
	status: string | null;
	changed: boolean;
	dirty: boolean;
	save(): void;
	onClose(): void;
}) {
	const statusRef = useRef<HTMLParagraphElement>(null);
	const [finish, setFinish] = useState(false);
	useEffect(() => {
		const enter = (event: KeyboardEvent) => {
			if (event.key !== "Enter" || !ownsEnter(statusRef.current)) return;
			// A held Enter from a nested editor must not reactivate its trigger.
			if (event.repeat) event.preventDefault();
			if (!plainEnter(event)) return;
			// Until there is an edit to finish, buttons keep native activation.
			if (
				!changed &&
				!dirty &&
				!saving &&
				!status &&
				event.target instanceof HTMLButtonElement
			)
				return;
			event.preventDefault();
			event.stopPropagation();
			if (!saving && dirty) save();
			setFinish(true);
		};
		window.addEventListener("keydown", enter);
		return () => window.removeEventListener("keydown", enter);
	});
	useEffect(() => {
		if (!finish || saving) return;
		setFinish(false);
		if (!status && !dirty && ownsEnter(statusRef.current)) onClose();
	}, [finish, saving, status, dirty, onClose]);
	return statusRef;
}
