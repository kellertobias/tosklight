import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeskManagementApiClient } from "../../api/client/deskManagement";
import type { LiveClientTransport } from "../../api/client/transport";
import type { DeskLockState } from "../../api/types";
import { DeskLockStore } from "../deskLock/store";
import { useServerPolling } from "./useServerPolling";
import type { ServerState } from "./useServerState";

function lock(revision?: string, locked = false): DeskLockState {
	return { revision, locked, message: "", wallpaper: "artwork", unlock_mode: "button" };
}

function pendingRead() {
	let resolve!: (value: DeskLockState | null) => void;
	const promise = new Promise<DeskLockState | null>(done => { resolve = done; });
	return { promise, resolve };
}

describe("conditional desk lock reads", () => {
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it("keeps one read in flight, ignores pre-action responses, and cancels retired sessions", async () => {
		vi.useFakeTimers();
		const store = new DeskLockStore();
		store.install(lock("a"));
		const beforeAction = pendingRead();
		const beforeSessionChange = pendingRead();
		const request = vi.fn()
			.mockReturnValueOnce(beforeAction.promise)
			.mockResolvedValueOnce(null)
			.mockReturnValueOnce(beforeSessionChange.promise)
			.mockResolvedValue(null);
		const desk = new DeskManagementApiClient({
			request,
			currentDeskId: () => "main",
		} as unknown as LiveClientTransport);
		const state = {
			deskLockStore: store,
			api: {desk, mediaOutput: {highlight: vi.fn().mockResolvedValue(null)}},
			mediaPreviewUrlsRef: {current: {}},
			setMediaPreviewUrls: vi.fn(),
			highlightEpoch: {current: 0},
			highlightWrite: {current: Promise.resolve()},
			highlightErrorSticky: {current: false},
			setHighlight: vi.fn(),
			setHighlightError: vi.fn(),
		};
		const hook = renderHook(
			(session: string) => useServerPolling({...state, session} as unknown as ServerState),
			{ initialProps: "old" },
		);
		await vi.advanceTimersByTimeAsync(1500);
		expect(request).toHaveBeenCalledOnce();
		expect(request.mock.calls[0][0]).toBe("/api/v2/desk-lock?known_revision=a");
		await store.applyAction(Promise.resolve(lock("b", true)));
		beforeAction.resolve(lock("stale"));
		await vi.advanceTimersByTimeAsync(500);
		expect(request.mock.calls[1][0]).toBe("/api/v2/desk-lock?known_revision=b");
		expect(store.getSnapshot().deskLock?.locked).toBe(true);
		await vi.advanceTimersByTimeAsync(500);
		const oldSignal = request.mock.calls[2][1].signal;
		store.install(lock("c", true));
		hook.rerender("new");
		expect(oldSignal.aborted).toBe(true);
		expect(request.mock.calls[3][0]).toBe("/api/v2/desk-lock?known_revision=c");
		beforeSessionChange.resolve(lock("stale"));
		await vi.advanceTimersByTimeAsync(500);
		expect(store.getSnapshot().deskLock?.locked).toBe(true);
	});

	it("falls back to normal reads on legacy servers and resumes after a rejected unlock", async () => {
		const store = new DeskLockStore();
		store.install(lock(undefined, true));
		const signal = new AbortController().signal;
		const request = vi.fn().mockResolvedValue(lock("updated"));
		const desk = new DeskManagementApiClient({
			request,
			currentDeskId: () => "main",
		} as unknown as LiveClientTransport);
		const poll = () => store.poll(revision => desk.deskLockIfChanged(revision, signal), signal);
		const action = store.applyAction(Promise.reject(new Error("incorrect PIN")));
		await poll();
		expect(request).not.toHaveBeenCalled();
		await expect(action).rejects.toThrow("incorrect PIN");
		expect(store.getSnapshot().deskLock?.locked).toBe(true);
		await poll();
		expect(request.mock.calls[0][0]).toBe("/api/v2/desk-lock");
		expect(store.getSnapshot().deskLock?.locked).toBe(false);
	});
});
