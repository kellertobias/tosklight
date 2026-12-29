import type {
	PlaybackIdentity,
	PlaybackRuntimeEventMessage,
	PlaybackSnapshot,
} from "./contracts";
import { identityKey, projectionKeys } from "./contracts";
import { PlaybackViewScope } from "./scope";
import type { PlaybackRuntimeStore } from "./store";
import {
	type PlaybackEventStream,
	type PlaybackEventTransport,
	PlaybackProtocolError,
} from "./transport";

export interface PlaybackRuntimeSessionOptions {
	showId: string;
	deskId: string;
	authorityKey: string;
	store: PlaybackRuntimeStore;
	transport: PlaybackEventTransport | null;
	loadSnapshot(identities: PlaybackIdentity[]): Promise<PlaybackSnapshot>;
	onError?: (error: Error | null) => void;
	/** Provider ownership resets the store in a layout effect before activation. */
	resetStore?: boolean;
}

type RepairResult = "installed" | "superseded" | Error;

export class PlaybackRuntimeSession {
	private readonly scope = new PlaybackViewScope();
	private readonly showId: string;
	private readonly deskId: string;
	private storeScope: number | null;
	private readonly store: PlaybackRuntimeStore;
	private readonly transport: PlaybackEventTransport | null;
	private readonly loadSnapshot: PlaybackRuntimeSessionOptions["loadSnapshot"];
	private readonly onError?: (error: Error | null) => void;
	private stream: PlaybackEventStream | null = null;
	private refreshScheduled = false;
	private lifecycle = 0;
	private reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null =
		null;
	private repairPromise: Promise<RepairResult> | null = null;
	private readonly hydratedIdentities = new Set<string>();
	private deskHydrated = false;
	private resumeFromSnapshot = false;
	private repairOnRefresh = false;

	constructor(options: PlaybackRuntimeSessionOptions) {
		this.showId = options.showId;
		this.deskId = options.deskId;
		this.store = options.store;
		this.transport = options.transport;
		this.loadSnapshot = options.loadSnapshot;
		this.onError = options.onError;
		if (options.resetStore !== false)
			this.store.reset(this.showId, this.deskId, options.authorityKey);
		this.storeScope =
			options.resetStore === false ? null : this.store.captureScope();
		const state = this.store.getSnapshot();
		if (
			this.store.matchesAuthority(
				this.showId,
				this.deskId,
				options.authorityKey,
			)
		) {
			for (const key of state.projections.keys())
				this.hydratedIdentities.add(key);
			this.deskHydrated = state.desk !== null;
		}
	}

	activate(identity: PlaybackIdentity, telemetry = true) {
		this.captureStoreScope();
		if (this.scope.activate(identity, telemetry)) this.scheduleRefresh();
		let active = true;
		return () => {
			if (!active) return;
			active = false;
			if (this.scope.deactivate(identity, telemetry)) this.scheduleRefresh();
		};
	}

	activateDesk(telemetry = true) {
		this.captureStoreScope();
		if (this.scope.activateDesk(telemetry)) this.scheduleRefresh();
		let active = true;
		return () => {
			if (!active) return;
			active = false;
			if (this.scope.deactivateDesk(telemetry)) this.scheduleRefresh();
		};
	}

	async refreshAuthority() {
		// A subscription change can invalidate an in-flight repair. Only an admitted snapshot
		// for the current generation satisfies the caller's freshness requirement.
		while (this.hasAuthority()) {
			const generation = this.lifecycle;
			const result = await this.repair(generation);
			if (!this.hasAuthority()) break;
			if (result instanceof Error) throw result;
			const state = this.store.getSnapshot();
			if (state.status === "error")
				throw state.error ?? new Error("Playback runtime refresh failed");
			if (result === "installed" && generation === this.lifecycle) return;
		}
		throw new Error("The Playback runtime authority is unavailable");
	}

	private hasAuthority() {
		return (
			this.storeScope !== null &&
			this.store.isScopeCurrent(this.storeScope) &&
			this.scope.hasViews()
		);
	}

	stop() {
		this.scope.clear();
		this.lifecycle++;
		this.clearReconnect();
		this.closeStream();
	}

	async repairAuthority(error: Error) {
		if (
			this.storeScope === null ||
			!this.store.isScopeCurrent(this.storeScope) ||
			!this.scope.hasViews()
		)
			throw new Error("The Playback runtime authority is unavailable");
		this.store.setError(error);
		this.onError?.(error);
		await this.repair(this.lifecycle);
		if (this.store.getSnapshot().status === "error")
			throw this.store.getSnapshot().error ?? error;
	}

	private scheduleRefresh(delay = 0) {
		if (this.refreshScheduled) return;
		this.refreshScheduled = true;
		const refresh = () => {
			this.refreshScheduled = false;
			void this.refresh();
		};
		if (delay === 0) globalThis.queueMicrotask(refresh);
		else this.reconnectTimer = globalThis.setTimeout(refresh, delay);
	}

	private async refresh() {
		if (this.storeScope == null || !this.store.isScopeCurrent(this.storeScope))
			return;
		const generation = ++this.lifecycle;
		this.clearReconnect();
		this.closeStream();
		if (!this.scope.hasViews()) {
			this.store.setReady();
			return;
		}
		const key = this.scope.key();
		const identities = this.scope.values();
		const requestedScope = this.scope.subscription();
		const missingIdentities = this.repairOnRefresh
			? identities
			: identities.filter(
					(identity) => !this.hydratedIdentities.has(identityKey(identity)),
				);
		const needsDeskHydration =
			requestedScope.desk && (this.repairOnRefresh || !this.deskHydrated);
		const resumeCursor = this.store.getSnapshot().eventSequence;
		if (!missingIdentities.length && !needsDeskHydration) {
			this.store.setReady();
			this.onError?.(null);
			if (this.transport) this.openStream(generation, key, resumeCursor);
			return;
		}
		this.store.setLoading();
		let cursor: number;
		try {
			const snapshots = await this.loadSnapshots(missingIdentities);
			if (!this.isCurrent(generation, key)) return;
			for (const { snapshot, identities: batch } of snapshots) {
				this.assertSnapshotScope(snapshot, batch);
				this.store.installSnapshot(snapshot, batch);
				for (const identity of batch)
					this.hydratedIdentities.add(identityKey(identity));
				this.deskHydrated = true;
			}
			cursor =
				this.resumeFromSnapshot || this.repairOnRefresh || resumeCursor == null
					? Math.min(
							...snapshots.map(({ snapshot }) => snapshot.cursor.sequence),
						)
					: resumeCursor;
			this.resumeFromSnapshot = false;
			this.repairOnRefresh = false;
			this.onError?.(null);
		} catch (reason) {
			if (!this.isCurrent(generation, key)) return;
			this.fail(asError(reason));
			return;
		}
		if (!this.isCurrent(generation, key) || !this.transport) return;
		this.openStream(generation, key, cursor);
	}

	private openStream(generation: number, key: string, cursor: number | null) {
		const scope = this.scope.subscription();
		this.stream =
			this.transport?.subscribe(this.deskId, scope, cursor, {
				message: (message) => {
					if (this.isCurrent(generation, key))
						this.handleMessage(message, generation);
				},
				error: (error) => {
					if (!this.isCurrent(generation, key)) return;
					if (error instanceof PlaybackProtocolError) this.protocolReset(error);
					else this.fail(error);
				},
				closed: () => {
					if (this.isCurrent(generation, key)) {
						this.repairOnRefresh = true;
						this.store.setLoading();
						this.scheduleReconnect();
					}
				},
			}) ?? null;
	}

	private handleMessage(
		message: PlaybackRuntimeEventMessage,
		generation: number,
	) {
		if (message.type === "ready" || message.type === "repaired") {
			this.onError?.(null);
			return;
		}
		if (message.type === "error") {
			this.protocolReset(new Error(message.error));
			return;
		}
		if (message.type === "gap") {
			void this.repair(generation);
			return;
		}
		if (message.payload.type === "telemetry") {
			const tick = message.payload.tick;
			if (tick.scope.show_id === this.showId) this.store.applyTelemetry(tick);
			return;
		}
		if (message.payload.type === "runtime") {
			const projection = message.payload.projection;
			if (
				projection.scope.show_id === this.showId &&
				this.scope.includesProjection(projection)
			)
				this.store.applyProjection(
					projection,
					message.sequence,
					message.payload.replaceable,
				);
			return;
		}
		const projection = message.payload.projection;
		if (
			this.scope.subscription().desk &&
			projection.scope.show_id === this.showId &&
			projection.desk_id === this.deskId
		)
			this.store.applyDesk(projection, message.sequence);
	}

	private repair(generation: number) {
		if (this.repairPromise) return this.repairPromise;
		const repair = this.performRepair(generation).finally(() => {
			if (this.repairPromise === repair) this.repairPromise = null;
		});
		this.repairPromise = repair;
		return repair;
	}

	private async performRepair(generation: number): Promise<RepairResult> {
		const identities = this.scope.values();
		try {
			const snapshots = await this.loadSnapshots(identities);
			if (
				generation !== this.lifecycle ||
				this.storeScope == null ||
				!this.store.isScopeCurrent(this.storeScope)
			)
				return "superseded";
			for (const { snapshot, identities: batch } of snapshots) {
				this.assertSnapshotScope(snapshot, batch);
				this.store.installSnapshot(snapshot, batch);
				for (const identity of batch)
					this.hydratedIdentities.add(identityKey(identity));
				this.deskHydrated = true;
			}
			this.stream?.repair(
				Math.min(...snapshots.map(({ snapshot }) => snapshot.cursor.sequence)),
			);
			this.onError?.(null);
			return "installed";
		} catch (reason) {
			if (generation !== this.lifecycle || !this.hasAuthority())
				return "superseded";
			const error = asError(reason);
			this.protocolReset(error);
			return error;
		}
	}

	private async loadSnapshots(identities: PlaybackIdentity[]) {
		const batches = identities.length ? chunk(identities, 256) : [[]];
		const snapshots = [];
		for (const batch of batches)
			snapshots.push({
				identities: batch,
				snapshot: await this.loadSnapshot(batch),
			});
		return snapshots;
	}

	private assertSnapshotScope(
		snapshot: PlaybackSnapshot,
		identities: readonly PlaybackIdentity[],
	) {
		if (
			snapshot.desk.scope.show_id !== this.showId ||
			snapshot.desk.desk_id !== this.deskId
		)
			throw new PlaybackProtocolError(
				"Playback snapshot does not match the active show and desk",
			);
		const requested = new Set(identities.map(identityKey));
		for (const projection of snapshot.projections) {
			if (projection.scope.show_id !== this.showId)
				throw new PlaybackProtocolError(
					"Playback snapshot contains a projection from another show",
				);
			if (!projectionKeys(projection).some((key) => requested.has(key)))
				throw new PlaybackProtocolError(
					"Playback snapshot contains an unrequested projection",
				);
		}
	}

	private protocolReset(error: Error) {
		this.hydratedIdentities.clear();
		this.deskHydrated = false;
		this.resumeFromSnapshot = true;
		this.store.setError(error);
		this.onError?.(error);
		this.closeStream();
		this.scheduleRefresh(0);
	}

	private fail(error: Error) {
		this.repairOnRefresh = true;
		this.store.setError(error);
		this.onError?.(error);
		this.closeStream();
		this.scheduleReconnect();
	}

	private scheduleReconnect() {
		this.clearReconnect();
		this.scheduleRefresh(750);
	}

	private isCurrent(generation: number, key: string) {
		return (
			generation === this.lifecycle &&
			key === this.scope.key() &&
			this.storeScope != null &&
			this.store.isScopeCurrent(this.storeScope)
		);
	}

	private captureStoreScope() {
		this.storeScope ??= this.store.captureScope();
	}

	private closeStream() {
		this.stream?.close();
		this.stream = null;
	}

	private clearReconnect() {
		if (this.reconnectTimer != null)
			globalThis.clearTimeout(this.reconnectTimer);
		this.reconnectTimer = null;
	}
}

function asError(reason: unknown) {
	return reason instanceof Error ? reason : new Error(String(reason));
}

function chunk<T>(values: T[], size: number) {
	const result: T[][] = [];
	for (let index = 0; index < values.length; index += size)
		result.push(values.slice(index, index + size));
	return result;
}
