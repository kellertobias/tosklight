import { paneScrollers } from "./recordedPaneScroll";

const windowSelector =
	'[data-pane-id], [data-light-surface="built-in"], [data-light-surface="fixed-screen-pane"]';
const hidden = '[aria-hidden="true"], [hidden], [inert]';

function activeWindow() {
	const modal =
		document.querySelector<HTMLElement>('[data-modal-top="true"]') ??
		document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
	if (modal) return modal;
	const focused = document.activeElement?.closest<HTMLElement>(windowSelector);
	if (focused && !focused.closest(hidden)) return focused;
	const visible = Array.from(
		document.querySelectorAll<HTMLElement>(windowSelector),
	).filter((node) => !node.closest(hidden) && node.clientHeight > 0);
	return visible.length === 1 ? visible[0] : null;
}

/** Desk actions are mirrored across screens. Only the focused document may move. */
export function scrollActiveWindow(
	direction: 1 | -1,
	axis: "vertical" | "horizontal" = "vertical",
) {
	if (!document.hasFocus()) return;
	const root = activeWindow();
	if (!root || root.closest(hidden)) return;
	const focused = document.activeElement;
	const horizontal = axis === "horizontal";
	const offset = horizontal ? "scrollLeft" : "scrollTop";
	const extent = horizontal ? "scrollWidth" : "scrollHeight";
	const size = horizontal ? "clientWidth" : "clientHeight";
	const overflow = horizontal ? "overflowX" : "overflowY";
	const canScroll = (node: HTMLElement) =>
		!node.closest(hidden) && node[size] > 0 && node[extent] > node[size];
	const candidates = paneScrollers(root).map(({ node }) => node);
	if (root.matches(".ui-window-scroller")) candidates.unshift(root);
	// Some modal forms use a plain scrolling body instead of WindowScrollArea.
	if (!candidates.some(canScroll)) {
		for (const node of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
			if (canScroll(node) && /^(auto|scroll)$/.test(getComputedStyle(node)[overflow]))
				candidates.push(node);
		}
	}
	const scrollable = candidates.filter(canScroll);
	const target =
		[...scrollable].reverse().find((node) => focused && node.contains(focused)) ??
		scrollable[0];
	if (!target) return;
	const limit = target[extent] - target[size];
	target[offset] = Math.max(0, Math.min(limit, target[offset] + 48 * direction));
}
