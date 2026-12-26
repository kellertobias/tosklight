import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { DynamicsApiClient } from "../../api/client/dynamics";
import { useEditorPreview } from "./useEditorPreview";

const dynamic = {
	id: "wave",
	revision: 1,
	body: { target_binding: { type: "targetless" } },
} as Parameters<typeof useEditorPreview>[0];

function setup(live = true, selection = ["lamp"]) {
	vi.useFakeTimers();
	const preview = vi.fn(
		async (_show, _dynamic, _id, operation) => operation !== "stop",
	);
	const api = { preview } as unknown as DynamicsApiClient;
	const initialProps: {
		live: boolean;
		selection: string[];
		revision: number;
		client?: DynamicsApiClient;
	} = { live, selection, revision: 1 };
	const hook = renderHook(
		({ live, selection, revision, client = api }) =>
			useEditorPreview({ ...dynamic, revision }, selection, {
				api: client,
				showId: "show",
				enabled: true,
				live,
			}),
		{ initialProps },
	);
	return { ...hook, preview };
}

afterEach(() => vi.useRealTimers());

it("keeps a local preview local when Preload ends or fixtures become selected", async () => {
	for (const [live, selection] of [
		[false, ["lamp"]],
		[true, []],
	] as const) {
		const hook = setup(live, [...selection]);
		await act(async () => hook.result.current.toggle());
		hook.rerender({ live: true, selection: ["lamp"], revision: 2 });
		await act(async () => vi.advanceTimersByTimeAsync(5000));
		expect(hook.preview).not.toHaveBeenCalled();
		expect(hook.result.current.live).toBe(false);
		hook.unmount();
	}
});

it("uses the same preview for edits and cancels immediately on Preload", async () => {
	const { preview, result, rerender, unmount } = setup();
	await act(async () => result.current.toggle());
	const token = preview.mock.calls[0][2];
	expect(preview).toHaveBeenCalledWith("show", "wave", token, "start");
	await act(async () =>
		rerender({ live: true, selection: ["lamp"], revision: 2 }),
	);
	expect(preview).toHaveBeenLastCalledWith("show", "wave", token, "renew");
	rerender({ live: false, selection: ["lamp"], revision: 2 });
	expect(preview).toHaveBeenLastCalledWith("show", "wave", token, "stop");
	expect(result.current.previewing).toBe(false);
	await act(async () => vi.advanceTimersByTimeAsync(5000));
	expect(preview).toHaveBeenCalledTimes(3);
	unmount();
});

it("releases a live preview when the editor closes and stops on a lost lease", async () => {
	const { preview, result, unmount } = setup();
	await act(async () => result.current.toggle());
	preview.mockResolvedValueOnce(false);
	await act(async () => vi.advanceTimersByTimeAsync(1000));
	expect(result.current.previewing).toBe(false);
	await act(async () => result.current.toggle());
	unmount();
	expect(preview.mock.calls.map((call) => call[3])).toEqual([
		"start",
		"renew",
		"stop",
		"start",
		"stop",
	]);
});

it("requires a fresh press after replacing the desk connection", async () => {
	const { preview, result, rerender, unmount } = setup();
	await act(async () => result.current.toggle());
	const replacement = vi.fn();
	rerender({
		live: true,
		selection: ["lamp"],
		revision: 1,
		client: { preview: replacement } as unknown as DynamicsApiClient,
	});
	await act(async () => vi.advanceTimersByTimeAsync(5000));
	expect(result.current.previewing).toBe(false);
	expect(preview.mock.calls.map((call) => call[3])).toEqual(["start", "stop"]);
	expect(replacement).not.toHaveBeenCalled();
	unmount();
});
