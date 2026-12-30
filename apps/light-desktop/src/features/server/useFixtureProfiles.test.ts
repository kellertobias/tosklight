import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FixtureProfile } from "../../api/types";
import { createFixtureProfileCache, useFixtureProfiles } from "./useFixtureProfiles";

function pendingProfiles() {
	let resolve!: (profiles: FixtureProfile[]) => void;
	const promise = new Promise<FixtureProfile[]>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

describe("on-demand fixture profile catalogue", () => {
	it("stays cold through general refresh, shares first demand and caches even an empty result", async () => {
		const pending = pendingProfiles();
		const fixtureProfiles = vi.fn().mockReturnValue(pending.promise);
		const cache = createFixtureProfileCache({ fixtureProfiles });
		await cache.actions.refreshFixtureProfiles();
		expect(fixtureProfiles).not.toHaveBeenCalled();
		cache.actions.ensureFixtureProfiles();
		cache.actions.ensureFixtureProfiles();
		expect(cache.getSnapshot().fixtureProfilesLoading).toBe(true);
		pending.resolve([]);
		await pending.promise;
		cache.actions.ensureFixtureProfiles();
		expect(cache.getSnapshot().fixtureProfilesLoading).toBe(false);
		expect(fixtureProfiles).toHaveBeenCalledOnce();
	});

	it("folds a burst of library changes into one fresh read and hides stale data", async () => {
		const pending = pendingProfiles();
		const current = [{ id: "new" }];
		const fixtureProfiles = vi.fn()
			.mockReturnValueOnce(pending.promise)
			.mockResolvedValue(current);
		const cache = createFixtureProfileCache({ fixtureProfiles });
		cache.actions.ensureFixtureProfiles();
		const updates = Array.from({ length: 20 }, () =>
			cache.actions.refreshFixtureProfiles(),
		);
		expect(fixtureProfiles).toHaveBeenCalledOnce();
		const seen: FixtureProfile[][] = [];
		cache.subscribe(() => seen.push(cache.getSnapshot().fixtureProfiles));
		pending.resolve([{ id: "stale" } as FixtureProfile]);
		await Promise.all(updates);
		expect(fixtureProfiles).toHaveBeenCalledTimes(2);
		expect(seen).toEqual([current]);
		expect(cache.getSnapshot().fixtureProfiles).toBe(current);
	});

	it("allows retry when the transport throws before starting the request", async () => {
		const fixtureProfiles = vi.fn()
			.mockImplementationOnce(() => { throw new Error("offline"); })
			.mockResolvedValue([]);
		const cache = createFixtureProfileCache({ fixtureProfiles });
		await expect(cache.actions.reloadFixtureProfiles()).rejects.toThrow("offline");
		cache.actions.ensureFixtureProfiles();
		await Promise.resolve();
		expect(fixtureProfiles).toHaveBeenCalledTimes(2);
		expect(cache.getSnapshot().fixtureProfilesError).toBeNull();
	});

	it("keeps existing data on failure, reports the error and accepts retry", async () => {
		const previous = [{ id: "old" }];
		const fixtureProfiles = vi.fn()
			.mockResolvedValueOnce(previous)
			.mockRejectedValueOnce(new Error("unavailable"))
			.mockResolvedValue([]);
		const cache = createFixtureProfileCache({ fixtureProfiles });
		await cache.actions.reloadFixtureProfiles();
		await cache.actions.refreshFixtureProfiles();
		expect(cache.getSnapshot().fixtureProfiles).toBe(previous);
		expect(cache.getSnapshot().fixtureProfilesError).toContain("unavailable");
		cache.actions.ensureFixtureProfiles();
		await Promise.resolve();
		expect(cache.getSnapshot()).toEqual({
			fixtureProfiles: [],
			fixtureProfilesError: null,
			fixtureProfilesLoading: false,
		});
	});

	it("discards a late reply from the previous connection", async () => {
		const pending = pendingProfiles();
		const fixtureProfiles = vi.fn()
			.mockReturnValueOnce(pending.promise)
			.mockResolvedValue([{ id: "new" }]);
		const client = { fixtureProfiles };
		const { result, rerender, unmount } = renderHook(
			(generation) => useFixtureProfiles(client, generation),
			{ initialProps: 1 },
		);
		act(() => result.current.ensureFixtureProfiles());
		rerender(2);
		expect(result.current.fixtureProfilesLoading).toBe(false);
		await act(async () => result.current.ensureFixtureProfiles());
		await act(async () => pending.resolve([]));
		expect(result.current.fixtureProfiles).toEqual([{ id: "new" }]);
		unmount();
	});
});
