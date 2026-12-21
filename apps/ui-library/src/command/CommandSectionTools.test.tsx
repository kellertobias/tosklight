import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgrammerKeypadView } from "./CommandSectionTools";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("ProgrammerKeypadView", () => {
	it("drops a Group hold on blur or unmount and lets the next press through", () => {
		vi.useFakeTimers();
		const onPress = vi.fn();
		const onHold = vi.fn();
		const view = render(
			<ProgrammerKeypadView
				programmerFade={null}
				highlightControls={null}
				onPress={onPress}
				onHold={onHold}
				holdKeys={["GRP"]}
			/>,
		);
		const group = screen.getByRole("button", { name: "GRP" });
		fireEvent.pointerDown(group);
		fireEvent.blur(window);
		vi.advanceTimersByTime(700);
		fireEvent.pointerUp(group);
		fireEvent.click(group);
		expect(onPress).not.toHaveBeenCalled();
		fireEvent.pointerDown(group);
		fireEvent.pointerUp(group);
		fireEvent.click(group);
		expect(onPress).toHaveBeenCalledExactlyOnceWith("GRP");
		fireEvent.pointerDown(group);
		view.unmount();
		vi.advanceTimersByTime(700);
		expect(onHold).not.toHaveBeenCalled();
	});

	it("applies desk key colors, Clear states, and disabled navigation inputs", () => {
		const { rerender } = render(
			<ProgrammerKeypadView
				programmerFade={<div>Fade</div>}
				highlightControls={<div>Highlight</div>}
				onPress={vi.fn()}
				clearState="selection"
				disabledKeys={["TRU"]}
			/>,
		);

		for (const key of [
			"DEL",
			"MOV",
			"CPY",
			"SET",
			"GRP",
			"CUE",
			"TIME",
			"DIV",
			"-",
			"+",
			"TRU",
			"AT",
		])
			expect(screen.getByRole("button", { name: key })).toHaveClass("action");
		expect(screen.getByRole("button", { name: "ENT" })).toHaveClass("enter");
		expect(screen.getByRole("button", { name: "TRU" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "CLR" })).toHaveClass(
			"clear-active",
		);

		rerender(
			<ProgrammerKeypadView
				programmerFade={<div>Fade</div>}
				highlightControls={<div>Highlight</div>}
				onPress={vi.fn()}
				clearState="active-values"
			/>,
		);
		expect(screen.getByRole("button", { name: "CLR" })).toHaveClass(
			"clear-warning",
		);
	});
});
