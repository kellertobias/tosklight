import type { LightApi } from "../../api/client/api";
import type { BootstrapSnapshot, SessionResponse } from "../../api/types";
import { runningShowId } from "../deskSnapshot/selectors";
import type { FrontendWarmupTask } from "../frontendWarmup/coordinator";
import {
	frontendPerformanceDiagnostics,
	measureFrontendSnapshot,
	serializedModelBytes,
} from "../frontendWarmup/diagnostics";
import type { ProgrammingSnapshot } from "../programmingInteraction/contracts";
import { mayCreateSession, type SessionRole } from "../session/ownership";
import { attachedDeskSession } from "../session/screenSession";
import type { LoadShowObjects } from "./stateEventRouting";
import type { ServerState } from "./useServerState";

export const SINGLE_CLIENT_MODE_STORAGE_KEY = "light.single-client-mode";

export function singleClientModeEnabled(storage: Storage = localStorage) {
	return storage.getItem(SINGLE_CLIENT_MODE_STORAGE_KEY) !== "false";
}

export async function removeDisconnectedOtherClients(
	api: LightApi,
	bootstrap: BootstrapSnapshot,
	currentClientId: string,
) {
	if (!singleClientModeEnabled()) return bootstrap;
	const removable = (bootstrap.clients ?? []).filter(
		(client) =>
			client.client_id !== currentClientId &&
			!client.connected &&
			client.can_remove,
	);
	for (const client of removable)
		await api.playback.removeClient(client.desk.id, client.client_id);
	return removable.length ? api.runtime.bootstrap() : bootstrap;
}

async function restoreOrLogin(
	api: LightApi,
	role: SessionRole,
): Promise<SessionResponse> {
	if (!mayCreateSession(role)) {
		const restored = attachedDeskSession(api.runtime.serverUrl);
		api.runtime.restoreSession(restored);
		return restored;
	}
	return api.runtime.login();
}

async function ensureActiveShow(
	state: ServerState,
	bootstrap: BootstrapSnapshot,
	locked: boolean,
	role: SessionRole,
) {
	// Only the desk window owns the show; a screen shows whatever the desk has open.
	if (bootstrap.active_show || locked || !mayCreateSession(role))
		return bootstrap;
	const library = await state.api.shows.shows();
	const show =
		library.find((candidate) => candidate.name === "Default Stage Show") ??
		(await state.api.shows.createShow("Default Stage Show"));
	await state.api.shows.openShow(show.id, "hold_current");
	const next = await state.api.runtime.bootstrap();
	state.setBootstrap(next);
	return next;
}

async function loadForegroundResources(api: LightApi, deskId: string) {
	const [programming, configuration, fixtureLibrary, commandHistory] =
		await Promise.all([
			api.programming.programmingInteractionSnapshot(deskId),
			api.desk.configuration(),
			api.fixtures.fixtureLibrary(),
			api.desk.commandHistory(),
		]);
	return {
		programming,
		configuration,
		fixtureLibrary,
		commandHistory,
	};
}

function installForegroundResources(
	state: ServerState,
	resources: Awaited<ReturnType<typeof loadForegroundResources>>,
) {
	state.setConfiguration(resources.configuration.configuration);
	state.setMatter(resources.configuration.matter);
	state.setFixtureLibrary(resources.fixtureLibrary);
	state.setCommandHistory(resources.commandHistory);
}

export function deferredConnectionWarmupTasks(
	state: ServerState,
): FrontendWarmupTask[] {
	return [
		deferredResourceTask(
			"legacy:shows",
			"near-future",
			() => state.api.shows.shows(),
			state.setShows,
		),
		deferredResourceTask(
			"legacy:screens",
			"near-future",
			() => state.api.playback.screens(),
			state.setScreens,
		),
		deferredResourceTask(
			"legacy:media-servers",
			"idle",
			async () => (await state.api.mediaOutput.mediaServers()).fixtures,
			state.setMediaServers,
		),
		deferredResourceTask(
			"legacy:fixture-profiles",
			"idle",
			() => state.api.fixtures.fixtureProfiles().catch(() => []),
			state.setFixtureProfiles,
		),
		deferredResourceTask(
			"legacy:fixture-profile-warnings",
			"idle",
			() => state.api.fixtures.fixtureProfileWarnings().catch(() => []),
			state.setFixtureProfileWarnings,
		),
	];
}

function deferredResourceTask<T>(
	key: string,
	priority: FrontendWarmupTask["priority"],
	load: () => Promise<T>,
	install: (value: T) => void,
): FrontendWarmupTask {
	return {
		key,
		priority,
		run: async (signal) => {
			if (signal.aborted) throw signal.reason;
			const result = await measureFrontendSnapshot(key, load);
			if (signal.aborted) throw signal.reason;
			install(result);
			return { retainedBytes: serializedModelBytes(result) };
		},
	};
}

function restoreProgrammerState(
	state: ServerState,
	programming: ProgrammingSnapshot,
) {
	const commandLine = programming.projection.commandLine;
	const command = commandLine.text.trim() || commandLine.target;
	const target = commandLine.target;
	state.commandTargetModeRef.current = target;
	state.setCommandTargetMode(target);
	state.setCommandLineState(command);
	state.setCommandLinePristine(commandLine.pristine);
	state.setSelectedFixtures([...programming.projection.selection.selected]);
}

export async function bootstrapConnection(
	state: ServerState,
	loadShowObjects: LoadShowObjects,
	isCancelled: () => boolean,
	role: SessionRole,
) {
	const finishBootstrap = frontendPerformanceDiagnostics.beginPhase(
		"connection-bootstrap",
	);
	const initial = await state.api.runtime.bootstrap();
	if (isCancelled()) {
		finishBootstrap();
		return null;
	}
	state.setBootstrap(initial);
	const session = await restoreOrLogin(state.api, role);
	const refreshed = await state.api.runtime.bootstrap();
	const deskLock = await state.api.desk.deskLock();
	// Cleanup is a write. A locked desk must still reach the unlock screen on startup.
	const connectedBootstrap = mayCreateSession(role) && !deskLock.locked
		? await removeDisconnectedOtherClients(
				state.api,
				refreshed,
				session.client_id,
			)
		: refreshed;
	state.setBootstrap(connectedBootstrap);
	const bootstrap = await ensureActiveShow(
		state,
		connectedBootstrap,
		deskLock.locked,
		role,
	);
	const finishResources =
		frontendPerformanceDiagnostics.beginPhase("initial-resources");
	const resources = await loadForegroundResources(state.api, session.desk.id);
	finishResources();
	if (isCancelled()) {
		finishBootstrap();
		return null;
	}
	state.setSession(session);
	state.setConnectionGeneration((current) => current + 1);
	state.deskLockStore.install(deskLock);
	installForegroundResources(state, resources);
	await loadShowObjects(runningShowId(bootstrap));
	restoreProgrammerState(state, resources.programming);
	finishBootstrap();
	return session;
}
