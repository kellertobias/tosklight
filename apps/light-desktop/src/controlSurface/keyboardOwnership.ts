/** Keep global desk shortcuts out of other editors and registered dialogs. */
export function deskOwnsKeyboard(
	event: KeyboardEvent,
	modalOwnsKeyboard: () => boolean,
) {
	if (event.defaultPrevented || event.isComposing || modalOwnsKeyboard())
		return false;
	const target = event.target;
	return !(target instanceof HTMLElement &&
		target.closest("input,textarea,select,[contenteditable=true],[role=textbox]") &&
		!target.closest(".command-input"));
}
