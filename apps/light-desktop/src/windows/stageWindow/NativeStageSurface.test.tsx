import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NativeStageSurface } from "./NativeStageSurface";

function mount(plan = false, interactive = true) {
	const send = vi.fn();
	const pane = {
		id: "stage", ref: vi.fn(), active: true, pending: null,
		trouble: null, renderer: "test", send,
	};
	const { container, unmount } = render(
		<NativeStageSurface pane={pane} plan={plan} interactive={interactive} />,
	);
	const surface = container.querySelector<HTMLElement>("[data-native-stage]")!;
	surface.setPointerCapture = vi.fn();
	surface.hasPointerCapture = () => false;
	surface.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
	return { send, surface, unmount };
}

function touch(pointerId: number, clientX: number, clientY = 100) {
	return { pointerType: "touch", pointerId, clientX, clientY, button: 0 };
}

describe("Native Stage touch", () => {
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it.each([true, false])("maps finger separation to native zoom once per frame (plan %s)", (plan) => {
		vi.useFakeTimers();
		const { surface, send } = mount(plan);
		fireEvent.pointerDown(surface, touch(1, 150));
		fireEvent.pointerDown(surface, touch(2, 250));
		fireEvent.pointerMove(surface, touch(1, 100));
		fireEvent.pointerMove(surface, touch(2, 300));
		expect(send).not.toHaveBeenCalled();
		vi.advanceTimersToNextFrame();
		expect(send).toHaveBeenCalledExactlyOnceWith("zoom", 0, expect.any(Number));
		expect(0.9 ** send.mock.calls[0][2]).toBeCloseTo(0.5);
		fireEvent.pointerMove(surface, touch(1, 150));
		fireEvent.pointerMove(surface, touch(2, 250));
		fireEvent.pointerUp(surface, touch(1, 150));
		fireEvent.pointerMove(surface, touch(2, 280));
		fireEvent.pointerUp(surface, touch(2, 280));
		vi.advanceTimersToNextFrame();
		expect(send).toHaveBeenCalledTimes(2);
		expect(0.9 ** send.mock.calls[1][2]).toBeCloseTo(2);
	});

	it("pans parallel touches without zoom or a pick on the remaining finger", () => {
		const { surface, send } = mount();
		fireEvent.pointerDown(surface, touch(1, 10));
		fireEvent.pointerDown(surface, touch(2, 110));
		fireEvent.pointerMove(surface, touch(1, 30, 95));
		fireEvent.pointerMove(surface, touch(2, 130, 95));
		fireEvent.pointerUp(surface, touch(2, 130, 95));
		fireEvent.pointerUp(surface, touch(1, 30, 95));
		expect(send).toHaveBeenCalledExactlyOnceWith("pan", 20, -5);
	});

	it("recovers after a cancelled pinch and keeps normal taps, mouse orbit and wheel", () => {
		const { surface, send } = mount();
		fireEvent.pointerDown(surface, touch(1, 10));
		fireEvent.pointerDown(surface, touch(2, 110));
		fireEvent.pointerCancel(surface, touch(1, 10));
		fireEvent.pointerUp(surface, touch(2, 110));
		fireEvent.pointerDown(surface, touch(3, 100));
		fireEvent.pointerUp(surface, touch(3, 100));
		expect(send).toHaveBeenCalledExactlyOnceWith("pick", 0.25, 0.5);
		fireEvent.pointerDown(surface, { pointerType: "mouse", clientX: 10 });
		fireEvent.pointerMove(surface, { pointerType: "mouse", clientX: 35 });
		expect(send).toHaveBeenLastCalledWith("orbit", 25, 0);
		fireEvent.wheel(surface, { deltaY: 100 });
		expect(send).toHaveBeenLastCalledWith("zoom", 0, -1);
	});

	it("never sends gestures from view-only stages", () => {
		const { surface, send } = mount(true, false);
		fireEvent.pointerDown(surface, touch(1, 10));
		fireEvent.pointerDown(surface, touch(2, 110));
		fireEvent.pointerMove(surface, touch(2, 150));
		fireEvent.pointerUp(surface, touch(1, 10));
		fireEvent.pointerUp(surface, touch(2, 150));
		expect(send).not.toHaveBeenCalled();
	});
});
