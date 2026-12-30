const viewportSelector = ".ui-window-scroller, .patch-table-wrap";
const dedicatedControls = [
	".stage-native-pane", ".playback-fader-bank", ".playback-card", ".vertical-touch-fader-stack",
	".touch-encoder", ".ui-touch-scrollbar", '[role="slider"]',
	"input", "select", "textarea", '[contenteditable="true"]',
].join(",");

interface Contact {
	target: Element;
	x: number;
	y: number;
}

interface Gesture {
	viewport: HTMLElement;
	contacts: Map<number, Contact>;
	scroll: { top: number; left: number } | null;
}

function consume(event: Event) {
	event.preventDefault();
	event.stopPropagation();
}

/** Each window owns its own contacts. Simultaneous taps in different panes
 * and live controls (including multiple faders) remain independent. */
export function installWindowTouchScrolling(doc: Document) {
	const byPointer = new Map<number, Gesture>();
	const suppressClick = new WeakSet<HTMLElement>();
	const listeners = new AbortController();
	const options = { capture: true, signal: listeners.signal };
	let cancelling: PointerEvent | null = null;

	function down(event: PointerEvent) {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const viewport = target.closest<HTMLElement>(viewportSelector);
		if (!viewport) return;
		suppressClick.delete(viewport);
		if (event.pointerType !== "touch" || target.closest(dedicatedControls)) return;

		const gesture: Gesture =
			[...byPointer.values()].find((g) => g.viewport === viewport) ??
			{ viewport, contacts: new Map<number, Contact>(), scroll: null };
		byPointer.set(event.pointerId, gesture);
		gesture.contacts.set(event.pointerId, {
			target, x: event.clientX, y: event.clientY,
		});
		if (gesture.contacts.size === 1) return;

		consume(event);
		suppressClick.add(viewport);
		if (!gesture.scroll) {
			gesture.scroll = { top: viewport.scrollTop, left: viewport.scrollLeft };
			// A pool may be timing a long press, or a fixture marquee may
			// already be visible. Cancel it before accepting a second touch.
			const [id, first] = gesture.contacts.entries().next().value!;
			cancelling = new PointerEvent("pointercancel", {
				pointerType: "touch", pointerId: id, bubbles: true,
				clientX: first.x, clientY: first.y,
			});
			first.target.dispatchEvent(cancelling);
			cancelling = null;
			viewport.setPointerCapture?.(id);
		}
		// Rows may unmount during virtual scrolling. Keep both captures
		// on the stable viewport until the browser releases each contact.
		viewport.setPointerCapture?.(event.pointerId);
	}

	function move(event: PointerEvent) {
		const gesture = byPointer.get(event.pointerId);
		if (!gesture) return;
		const contact = gesture.contacts.get(event.pointerId)!;
		const dx = contact.x - event.clientX;
		const dy = contact.y - event.clientY;
		contact.x = event.clientX;
		contact.y = event.clientY;
		if (!gesture.scroll) return;
		consume(event);
		if (gesture.contacts.size !== 2) return;
		// Each pointer reports separately. Half of each delta gives the
		// midpoint displacement. Keep fractional pixels between moves even
		// if the webview rounds the physical scroll offsets to integers.
		const { scroll, viewport } = gesture;
		scroll.top = Math.max(
			0, Math.min(viewport.scrollHeight - viewport.clientHeight, scroll.top + dy / 2),
		);
		scroll.left = Math.max(
			0, Math.min(viewport.scrollWidth - viewport.clientWidth, scroll.left + dx / 2),
		);
		viewport.scrollTop = scroll.top;
		viewport.scrollLeft = scroll.left;
	}

	function end(event: PointerEvent) {
		if (event === cancelling) return;
		const gesture = byPointer.get(event.pointerId);
		if (!gesture) return;
		byPointer.delete(event.pointerId);
		gesture.contacts.delete(event.pointerId);
		if (gesture.scroll) consume(event);
	}

	function preventActivation(event: MouseEvent) {
		if (event.type === "click" && event.detail === 0) return; // Keyboard
		const viewport = event.target instanceof Element &&
			event.target.closest<HTMLElement>(viewportSelector);
		if (viewport && suppressClick.has(viewport)) consume(event);
	}

	doc.addEventListener("pointerdown", down, options);
	doc.addEventListener("pointermove", move, options);
	doc.addEventListener("pointerup", end, options);
	doc.addEventListener("pointercancel", end, options);
	doc.addEventListener("click", preventActivation, options);
	doc.addEventListener("contextmenu", preventActivation, options);
	doc.defaultView?.addEventListener("blur", () => byPointer.clear(), options);
	return () => listeners.abort();
}
