import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Cue } from "../../../api/types";
import { HardwareCueRows } from "./HardwareCueRows";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

it("stops scheduling playback row updates when a fade ends", () => {
	vi.useFakeTimers();
	const cues = [{ number: "1", name: "Opening", fade_millis: 125 } as Cue];
	const row = (activatedAt: string) => (
		<HardwareCueRows cues={cues} cueIndex={0} activatedAt={activatedAt} compact />
	);
	const view = render(row(new Date().toISOString()));
	expect(vi.getTimerCount()).toBe(1);
	act(() => vi.advanceTimersByTime(125));
	expect(vi.getTimerCount()).toBe(0);
	view.rerender(row(new Date(Date.now() - 5000).toISOString()));
	expect(vi.getTimerCount()).toBe(0);
	view.rerender(row(new Date().toISOString()));
	expect(vi.getTimerCount()).toBe(1);
	view.unmount();
	expect(vi.getTimerCount()).toBe(0);
});
