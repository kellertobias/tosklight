import { useRef, type KeyboardEvent } from "react";

/** One placement action for the title button and the physical keyboard in both hosts. */
export function usePlacementSubmit(disabled: boolean, add: () => Promise<void>) {
	const pending = useRef(false);

	async function submit() {
		if (disabled || pending.current) return;
		pending.current = true;
		try {
			await add();
		} finally {
			pending.current = false;
		}
	}

	function onKeyDown(event: KeyboardEvent<HTMLElement>) {
		// Native buttons, menus and nested keyboard portals handle their own Enter.
		if (
			event.key !== "Enter" ||
			!(event.target instanceof HTMLInputElement) ||
			!event.currentTarget.contains(event.target) ||
			event.defaultPrevented
		) return;
		event.stopPropagation();
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;
		event.preventDefault();
		if (!event.repeat && !event.target.closest("[inert]")) void submit();
	}

	return { disabled, submit, onKeyDown };
}
