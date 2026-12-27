// @vitest-environment jsdom

import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialFeedbackState } from "../controller/types";
import { GridSurface } from "./GridSurface";
import { PlaybackSurface } from "./PlaybackSurface";
import { ProgrammerSurface } from "./ProgrammerSurface";
import { NavigationRail } from "./playback/NavigationRail";
import { SettingsSurface } from "./SettingsSurface";

const send = () => undefined;

afterEach(cleanup);

describe("hardware controller surfaces", () => {
	it("keeps the playback and programmer console labels", () => {
		const playback = renderToStaticMarkup(
			<PlaybackSurface
				page={1}
				topRowVisible
				levels={{}}
				lamps={{}}
				send={send}
			/>,
		);
		const programmer = renderToStaticMarkup(
			<ProgrammerSurface
				updateArmed
				lamps={{}}
				highlight={initialFeedbackState.highlight}
				send={send}
			/>,
		);

		expect(playback).toContain("Encoder 1 up");
		expect(playback).toContain(">21<");
		expect(playback).toContain("FADER");
		expect(programmer).toContain("UPDATE");
		expect(programmer).toContain("PRELOAD GO");
		expect(programmer).toContain("HIGH");
		expect(programmer).toContain("Prog Fade");
		expect(programmer).toContain("Cue Fade");
	});

	it("keeps the expanded grid and speed-group surfaces", () => {
		const markup = renderToStaticMarkup(
			<GridSurface
				page={1}
				levels={{}}
				lamps={{}}
				speedBpms={{}}
				send={send}
			/>,
		);

		expect(markup).toContain(">41<");
		expect(markup).toContain(">90<");
		expect(markup).toContain("Playbacks 91–96");
		expect(markup).toContain("Speed groups");
		expect(markup).toContain("120 BPM");
	});

	it("keeps the OSC settings wording and reconnect action", () => {
		const markup = renderToStaticMarkup(
			<SettingsSurface
				connected
				activeMode="osc"
				settings={{
					host: "light.local",
					port: 9000,
					desk: "wing",
					top: true,
					mode: "osc",
					serverPort: 5000,
					simulatorPort: 49152,
				}}
				updateSettings={() => undefined}
				connect={async () => undefined}
			/>,
		);

		expect(markup).toContain("OSC connection");
		expect(markup).toContain("Save and reconnect");
		expect(markup).toContain("Connected to wing on light.local:9000");
	});

	it("allows PREV NEXT and ALL with a selection while HIGH is off", () => {
		HTMLElement.prototype.setPointerCapture = vi.fn();
		const sendControl = vi.fn();
		const { rerender } = render(
			<ProgrammerSurface
				updateArmed={false}
				lamps={{}}
				highlight={initialFeedbackState.highlight}
				send={sendControl}
			/>,
		);

		expect(
			(screen.getByRole("button", { name: "HIGH" }) as HTMLButtonElement)
				.disabled,
		).toBe(false);
		for (const name of ["PREV", "NEXT", "ALL"]) {
			const button = screen.getByRole("button", { name }) as HTMLButtonElement;
			expect(button.disabled).toBe(true);
			fireEvent.pointerDown(button, { pointerId: 1 });
		}
		expect(sendControl).not.toHaveBeenCalled();

		rerender(
			<ProgrammerSurface
				updateArmed={false}
				lamps={{}}
				highlight={{ active: false, canNext: true, canPrevious: true }}
				send={sendControl}
			/>,
		);
		for (const name of ["NEXT", "PREV", "ALL"]) {
			const key = screen.getByRole("button", { name });
			fireEvent.pointerDown(key, { pointerId: 2 });
			fireEvent.pointerUp(key, { pointerId: 2 });
		}
		expect(sendControl.mock.calls).toEqual([
			["highlight/next", [true]],
			["highlight/next", [false]],
			["highlight/previous", [true]],
			["highlight/previous", [false]],
			["highlight/all", [true]],
			["highlight/all", [false]],
		]);
	});

	it("sends attached ALIGN as one canonical press/release gesture", () => {
		HTMLElement.prototype.setPointerCapture = vi.fn();
		const sendControl = vi.fn();
		const { rerender } = render(<NavigationRail page={1} send={sendControl} />);
		const align = screen.getByRole("button", { name: "ALIGN" });
		expect(align.classList.contains("off")).toBe(true);

		fireEvent.pointerDown(align, { pointerId: 3 });
		fireEvent.pointerUp(align, { pointerId: 3 });

		expect(sendControl).toHaveBeenCalledTimes(2);
		expect(sendControl.mock.calls[0]?.[0]).toBe("programmer/align");
		expect(sendControl.mock.calls[0]?.[1]?.[0]).toBe(true);
		expect(sendControl.mock.calls[1]?.[0]).toBe("programmer/align");
		expect(sendControl.mock.calls[1]?.[1]?.[0]).toBe(false);
		expect(sendControl.mock.calls[1]?.[1]?.[1]).toBe(
			sendControl.mock.calls[0]?.[1]?.[1],
		);
		rerender(<NavigationRail page={1} send={sendControl} alignActive />);
		expect(align.classList.contains("on")).toBe(true);
		expect(sendControl).toHaveBeenCalledTimes(2);
	});

	it("uses paired page key gestures on every transport", () => {
		const sendControl = vi.fn();
		render(<NavigationRail page={3} send={sendControl} />);

		fireEvent.click(screen.getByRole("button", { name: "PAGE UP" }));
		fireEvent.click(screen.getByRole("button", { name: "PAGE DOWN" }));

		expect(
			sendControl.mock.calls.map(([path, [pressed]]) => [path, pressed]),
		).toEqual([
			["programmer/page-up", true],
			["programmer/page-up", false],
			["programmer/page-down", true],
			["programmer/page-down", false],
		]);
	});
});

it("defers OSC Preload, Group and Record and never taps after hold or cancellation", () => {
	vi.useFakeTimers();
	try {
		HTMLElement.prototype.setPointerCapture = vi.fn();
		const send = vi.fn();
		render(
			<ProgrammerSurface
				updateArmed={false}
				lamps={{}}
				highlight={initialFeedbackState.highlight}
				send={send}
			/>,
		);
		for (const [label, path, threshold] of [
			["PRELOAD GO", "programmer/preload", 650],
			["RECORD", "programmer/record", 2500],
			["GRP", "programmer/group", 650],
		] as const) {
			const button = screen.getByRole("button", { name: label });
			const edge = { pointerId: 1 };
			fireEvent.pointerDown(button, edge);
			expect(send).not.toHaveBeenCalled();
			fireEvent.pointerCancel(button, edge);
			act(() => vi.advanceTimersByTime(threshold));
			expect(send).not.toHaveBeenCalled();
			fireEvent.pointerDown(button, edge);
			act(() => vi.advanceTimersByTime(threshold));
			fireEvent.pointerUp(button, edge);
			expect(send.mock.calls).toEqual([
				[path + "/hold", [true, expect.any(String)]],
			]);
			send.mockClear();
			fireEvent.pointerDown(button, edge);
			fireEvent.pointerUp(button, edge);
			expect(send.mock.calls).toEqual([
				[path, [true, expect.any(String)]],
				[path, [false, send.mock.calls[0][1][1]]],
			]);
			send.mockClear();
		}
	} finally {
		vi.useRealTimers();
	}
});
