import {
	type MouseEvent,
	type PointerEvent as ReactPointerEvent,
	useLayoutEffect,
	useRef,
} from "react";
import "./fixtureMarquee.css";

type SelectRows = (
	ids: string[],
	additive: boolean,
	physicalRows: (string | null)[],
) => void;

function rectangle(start: PointerEvent, end: PointerEvent, bounds: DOMRect) {
	const left = Math.max(bounds.left, Math.min(start.clientX, end.clientX));
	const top = Math.max(bounds.top, Math.min(start.clientY, end.clientY));
	const right = Math.min(bounds.right, Math.max(start.clientX, end.clientX));
	const bottom = Math.min(bounds.bottom, Math.max(start.clientY, end.clientY));
	return { left, top, right, bottom };
}

/** Read the mounted rows once, in display order. Exclude overscan behind the sticky header. */
function hitRows(viewport: HTMLElement, box: ReturnType<typeof rectangle>) {
	const header = viewport.querySelector("thead th, .ui-data-table-row.header");
	const top = Math.max(
		box.top,
		header?.getBoundingClientRect().bottom ?? box.top,
	);
	const ids = new Set<string>();
	// Keep copy identity for Show Patch. The Programmer and Fixture Sheet
	// still see a single logical owner for all physical copies.
	const physicalRows: (string | null)[] = [];
	const rows = viewport.querySelectorAll<HTMLElement>(
		"[data-fixture-id], [data-multipatch-owner]",
	);
	for (const row of rows) {
		const rect = row.getBoundingClientRect();
		if (
			rect.bottom <= top ||
			rect.top >= box.bottom ||
			rect.right <= box.left ||
			rect.left >= box.right
		)
			continue;
		const id = row.dataset.fixtureId ?? row.dataset.multipatchOwner;
		if (id) {
			ids.add(id);
			physicalRows.push(row.dataset.multipatchId ?? null);
		}
	}
	return { ids: [...ids], physicalRows };
}

function beginMarquee(
	viewport: HTMLElement,
	start: PointerEvent,
	onDragStart: () => void,
	onFinish: () => void,
	commit: SelectRows,
) {
	const listeners = new AbortController();
	const options = { capture: true, signal: listeners.signal };
	const bounds = viewport.getBoundingClientRect();
	const overlay = document.createElement("div");
	overlay.className = "fixture-marquee";
	overlay.setAttribute("aria-hidden", "true");
	const cancel = () => {
		listeners.abort();
		onFinish();
		overlay.remove();
		if (viewport.hasPointerCapture?.(start.pointerId))
			viewport.releasePointerCapture(start.pointerId);
	};

	function move(event: PointerEvent) {
		if (event.pointerId !== start.pointerId) return;
		if (!overlay.isConnected) {
			if (
				Math.hypot(
					event.clientX - start.clientX,
					event.clientY - start.clientY,
				) < 5
			)
				return;
			// Capture only after leaving the click threshold so buttons still get normal taps.
			viewport.setPointerCapture?.(start.pointerId);
			document.body.append(overlay);
			onDragStart();
		}
		const { left, top, right, bottom } = rectangle(start, event, bounds);
		Object.assign(overlay.style, {
			left: left + "px",
			top: top + "px",
			width: Math.max(1, right - left) + "px",
			height: Math.max(1, bottom - top) + "px",
		});
	}

	function release(event: PointerEvent) {
		if (event.pointerId !== start.pointerId) return;
		const dragging = overlay.isConnected;
		cancel();
		if (dragging) {
			const { ids, physicalRows } = hitRows(viewport, rectangle(start, event, bounds));
			commit(ids, start.ctrlKey || start.metaKey, physicalRows);
		}
	}

	function cancelPointer(event: PointerEvent) {
		if (event.pointerId === start.pointerId) cancel();
	}

	function escape(event: KeyboardEvent) {
		if (event.key !== "Escape" || !overlay.isConnected) return;
		event.preventDefault();
		event.stopPropagation();
		cancel();
	}

	window.addEventListener("pointermove", move, options);
	window.addEventListener("pointerup", release, options);
	window.addEventListener("pointercancel", cancelPointer, options);
	window.addEventListener("keydown", escape, options);
	window.addEventListener("blur", cancel, { signal: listeners.signal });
	viewport.addEventListener("scroll", cancel, options);
	// A pen may transfer implicit capture from a child to the viewport.
	viewport.addEventListener(
		"lostpointercapture",
		(event) => {
			if (event.target === viewport) cancelPointer(event);
		},
		options,
	);
	return cancel;
}

/** One gesture shared by Show Patch and the virtualized Fixture Sheet.
 * Keep movement local to the overlay. Only release writes to the desk. */
export function useFixtureMarquee(
	viewportSelector: string,
	select: SelectRows | null,
) {
	const current = useRef(select);
	const cancel = useRef<(() => void) | null>(null);
	const dragged = useRef(false);
	useLayoutEffect(() => {
		current.current = select;
		if (!select) cancel.current?.();
	}, [select]);
	useLayoutEffect(() => () => cancel.current?.(), []);

	return {
		onPointerDown(event: ReactPointerEvent<HTMLElement>) {
			if (event.button !== 0) return;
			cancel.current?.();
			dragged.current = false;
			if (
				!select ||
				event.pointerType === "touch" ||
				!(event.target instanceof Element)
			)
				return;
			const viewport = event.target.closest<HTMLElement>(viewportSelector);
			if (!viewport || !event.currentTarget.contains(viewport)) return;
			if (
				event.target.closest(
					"thead, [role=columnheader], .ui-data-table-row.header, input, textarea, select, [contenteditable=true]",
				)
			)
				return;
			cancel.current = beginMarquee(
				viewport,
				event.nativeEvent,
				() => {
					dragged.current = true;
				},
				() => {
					cancel.current = null;
				},
				(...args) => current.current?.(...args),
			);
		},
		onClickCapture(event: MouseEvent<HTMLElement>) {
			// A browser may synthesize a click after a drag. Keyboard clicks have detail 0.
			if (!dragged.current || !event.detail) return;
			dragged.current = false;
			event.preventDefault();
			event.stopPropagation();
		},
	};
}
