import { formatErrorDetails } from "@tosklight/ui";
import { useMemo, useSyncExternalStore } from "react";
import type { FixtureApiClient } from "../../api/client/fixtures";
import type { FixtureProfile } from "../../api/types";

type Snapshot = {
	fixtureProfiles: FixtureProfile[];
	fixtureProfilesLoading: boolean;
	fixtureProfilesError: string | null;
};

type ProfileReader = Pick<FixtureApiClient, "fixtureProfiles">;

/** One cache per connection. A late reply from an old desk stays in its own cache. */
export function createFixtureProfileCache(client: ProfileReader) {
	const listeners = new Set<() => void>();
	let snapshot: Snapshot = {
		fixtureProfiles: [],
		fixtureProfilesLoading: false,
		fixtureProfilesError: null,
	};
	let request = 0;
	let inFlight: Promise<void> | null = null;
	function publish(change: Partial<Snapshot>) {
		snapshot = { ...snapshot, ...change };
		for (const listener of listeners) listener();
	}

	// A full catalogue can be hundreds of megabytes. Keep one read in flight
	// and fold all invalidations during it into a single follow-up read.
	async function readLatest() {
		for (;;) {
			const current = request;
			let fixtureProfiles: FixtureProfile[];
			try {
				fixtureProfiles = await client.fixtureProfiles();
			} catch (reason) {
				if (current !== request) continue;
				inFlight = null;
				publish({
					fixtureProfilesLoading: false,
					fixtureProfilesError: formatErrorDetails(reason),
				});
				throw reason;
			}
			if (current !== request) continue;
			inFlight = null;
			publish({ fixtureProfiles, fixtureProfilesLoading: false });
			return;
		}
	}
	function reloadFixtureProfiles() {
		request++;
		if (inFlight) return inFlight;
		publish({ fixtureProfilesLoading: true, fixtureProfilesError: null });
		const result = readLatest();
		// A synchronous transport failure already published its retry state.
		if (snapshot.fixtureProfilesLoading) inFlight = result;
		return result;
	}
	return {
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		getSnapshot: () => snapshot,
		actions: {
			// A successful empty catalogue is cached too. The next explicit open can retry a failure.
			ensureFixtureProfiles() {
				if (request === 0 || snapshot.fixtureProfilesError !== null)
					void reloadFixtureProfiles().catch(() => undefined);
			},
			// Library events and general refreshes must not warm an unused catalogue.
			async refreshFixtureProfiles() {
				if (request > 0) await reloadFixtureProfiles().catch(() => undefined);
			},
			reloadFixtureProfiles,
		},
	};
}

export function useFixtureProfiles(client: ProfileReader, connectionGeneration: number) {
	const cache = useMemo(
		() => createFixtureProfileCache(client),
		[client, connectionGeneration],
	);
	const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
	return { ...snapshot, ...cache.actions };
}
