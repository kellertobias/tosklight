import { cleanup, fireEvent, render } from "@testing-library/react";
import { WindowScrollArea } from "@tosklight/ui/window-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWindowTouchScrolling } from "./windowTouchScrolling";

function touch(pointerId: number, clientX = 100, clientY = 100) {
	return { pointerType: "touch", pointerId, clientX, clientY, button: 0 };
}

function viewport() {
	const hold = vi.fn();
	const cancel = vi.fn();
	const activate = vi.fn();
	const { container } = render(
		<WindowScrollArea>
			<button type="button" onPointerDown={hold} onPointerCancel={cancel} onClick={activate}>Group</button>
			<div className="vertical-touch-fader-stack" onPointerDown={hold} />
		</WindowScrollArea>,
	);
	const button = container.querySelector("button")!;
	const fader = container.querySelector<HTMLElement>(".vertical-touch-fader-stack")!;
	const node = container.querySelector<HTMLElement>(".ui-window-scroller")!;
	Object.defineProperties(node, {
		clientWidth: { value: 200 }, scrollWidth: { value: 500 },
		clientHeight: { value: 200 }, scrollHeight: { value: 500 },
	});
	return { node, button, fader, hold, cancel, activate };
}

describe("window touch scrolling", () => {
	beforeEach(() => installWindowTouchScrolling(document));
	afterEach(cleanup);

	it("cancels the first hold, scrolls both axes and blocks a residual click", () => {
		const { button, node, hold, cancel, activate } = viewport();
		fireEvent.pointerDown(button, touch(1));
		fireEvent.pointerDown(button, touch(2, 150));
		expect(hold).toHaveBeenCalledOnce();
		expect(cancel).toHaveBeenCalledOnce();
		fireEvent.pointerMove(node, touch(1, 60, 50));
		fireEvent.pointerMove(node, touch(2, 110, 50));
		fireEvent.pointerUp(node, touch(1));
		fireEvent.pointerMove(node, touch(2, 80, 10));
		fireEvent.pointerUp(node, touch(2));
		fireEvent.click(button, { detail: 1 });
		expect(node.scrollTop).toBe(50);
		expect(node.scrollLeft).toBe(40);
		expect(activate).not.toHaveBeenCalled();
		fireEvent.pointerDown(button, touch(3));
		fireEvent.pointerUp(button, touch(3));
		fireEvent.click(button, { detail: 1 });
		expect(activate).toHaveBeenCalledOnce();
	});

	it("leaves simultaneous touches in other panes and on faders independent", () => {
		const a = viewport();
		const b = viewport();
		fireEvent.pointerDown(a.button, touch(1));
		fireEvent.pointerDown(b.button, touch(2));
		fireEvent.pointerDown(a.fader, touch(3));
		fireEvent.pointerMove(a.button, touch(1, 50, 20));
		expect(a.hold).toHaveBeenCalledTimes(2);
		expect(b.hold).toHaveBeenCalledOnce();
		expect(a.cancel).not.toHaveBeenCalled();
		expect(b.cancel).not.toHaveBeenCalled();
		expect(a.node.scrollTop).toBe(0);
	});
});
