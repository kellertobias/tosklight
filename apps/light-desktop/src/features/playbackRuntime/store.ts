import type {
	PlaybackDesk,
	PlaybackIdentity,
	PlaybackOutcome,
	PlaybackProjection,
	PlaybackSnapshot,
	PlaybackTelemetryDelta,
} from "./contracts";
import { identityKey, projectionKeys } from "./contracts";
import { PlaybackDeskState } from "./deskState";
import { optimisticMaster } from "./optimistic";
import {
	outcomeEventSequence,
	outcomeMatchesScope,
	outcomeShowRevision,
} from "./outcome";
import { projectSnapshot, upsertProjection } from "./projectionCollection";
import { PlaybackRequestTracker } from "./requestTracker";
import type { PlaybackRuntimeState } from "./storeState";

export type { PlaybackRuntimeState } from "./storeState";

export class PlaybackRuntimeStore {
	private readonly listeners = new Set<() => void>();
	private projectionFrame: number | null = null;
	private projectionPending = false;
	private readonly keySequences = new Map<string, number>();
	private readonly authoritativeProjections = new Map<
		string,
		readonly PlaybackProjection[]
	>();
	private readonly deskState = new PlaybackDeskState();
	private readonly requests = new PlaybackRequestTracker();
	private authorityKey = "";
	private scope = 0;
	private state: PlaybackRuntimeState = emptyState();

	readonly subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
			if (this.listeners.size === 0) this.cancelProjectionFrame();
		};
	};

	readonly getSnapshot = () => this.state;

	reset(showId: string | null, deskId: string | null, authorityKey = "") {
		if (
			showId === this.state.showId &&
			deskId === this.state.deskId &&
			authorityKey === this.authorityKey
		)
			return;
		this.scope++;
		this.authorityKey = authorityKey;
		this.keySequences.clear();
		this.authoritativeProjections.clear();
		this.requests.reset();
		this.deskState.reset();
		this.state = {
			...emptyState(),
			showId,
			deskId,
			status: showId && deskId ? "loading" : "idle",
		};
		this.emit();
	}

	captureScope() {
		return this.scope;
	}

	isScopeCurrent(scope: number) {
		return scope === this.scope;
	}

	matchesAuthority(showId: string, deskId: string, authorityKey: string) {
		return (
			this.state.showId === showId &&
			this.state.deskId === deskId &&
			this.authorityKey === authorityKey
		);
	}

	setLoading() {
		if (this.state.status !== "loading") this.publish({ status: "loading" });
	}

	setReady() {
		this.publish({ status: "ready", error: null });
	}

	setError(error: Error) {
		this.publish({ status: "error", error });
	}

	installSnapshot(
		snapshot: PlaybackSnapshot,
		identities: readonly PlaybackIdentity[],
	) {
		if (!this.matches(snapshot.desk.scope.show_id, snapshot.desk.desk_id))
			return;
		const sequence = snapshot.cursor.sequence;
		const incoming = projectSnapshot(snapshot.projections, identities);
		const requested = new Set(identities.map(identityKey));
		const projections = new Map(this.state.projections);
		for (const [key, values] of incoming) {
			if ((this.keySequences.get(key) ?? 0) > sequence) continue;
			const authoritative = requested.has(key)
				? values
				: values.reduce(
						(current, projection) => upsertProjection(current, projection),
						this.authoritativeProjections.get(key) ?? [],
					);
			this.authoritativeProjections.set(key, authoritative);
			this.keySequences.set(key, sequence);
			projections.set(key, this.renderProjectionKey(key));
		}
		const desk = this.deskState.hydrate(snapshot.desk, sequence);
		this.publish({
			projections,
			desk: desk ?? this.state.desk,
			showRevision: snapshot.desk.scope.show_revision,
			eventSequence: Math.max(this.state.eventSequence ?? 0, sequence),
			status: "ready",
			error: null,
		});
	}

	/// Applies a sampled telemetry delta tick to the desk-lifetime telemetry map.
	applyTelemetry(tick: PlaybackTelemetryDelta) {
		if (this.state.showId !== tick.scope.show_id) return false;
		if (tick.samples.length === 0 && tick.released.length === 0) return false;
		const telemetry = new Map(this.state.telemetry);
		for (const sample of tick.samples)
			telemetry.set(identityKey({ kind: "playback", ...sample.address }), sample);
		for (const address of tick.released) telemetry.delete(identityKey({ kind: "playback", ...address }));
		this.publish({ telemetry });
		return true;
	}

	applyProjection(projection: PlaybackProjection, sequence: number, replaceable = false) {
		const projections = new Map(this.state.projections);
		if (!this.mergeProjection(projection, sequence, undefined, projections))
			return false;
		this.publish({
			projections,
			showRevision: Math.max(
				this.state.showRevision ?? 0,
				projection.scope.show_revision,
			),
			eventSequence: Math.max(this.state.eventSequence ?? 0, sequence),
			status: "ready",
			error: null,
		}, replaceable);
		return true;
	}

	applyDesk(projection: PlaybackDesk, sequence: number) {
		if (!this.matches(projection.scope.show_id, projection.desk_id))
			return false;
		const desk = this.deskState.apply(projection, sequence);
		if (!desk) return false;
		this.publish({
			desk,
			showRevision: Math.max(
				this.state.showRevision ?? 0,
				projection.scope.show_revision,
			),
			eventSequence: Math.max(this.state.eventSequence ?? 0, sequence),
			status: "ready",
			error: null,
		});
		return true;
	}

	installOutcome(outcome: PlaybackOutcome, token?: string | null) {
		const pending = this.requests.peek(token);
		if (token && !pending) return false;
		if (pending) this.assertOutcomeMatchesRequest(outcome, pending.key);
		const operation = this.requests.take(token);
		if (
			!operation &&
			!outcomeMatchesScope(outcome, this.state.showId, this.state.deskId)
		)
			return false;
		const projections = new Map(this.state.projections);
		for (const related of outcome.related)
			this.mergeProjection(
				related.projection,
				related.event_sequence,
				operation?.baseSequences,
				projections,
			);
		const sequence = outcome.event_sequence ?? null;
		this.mergeProjection(
			outcome.projection,
			sequence,
			operation?.baseSequences,
			projections,
		);
		if (operation)
			projections.set(operation.key, this.renderProjectionKey(operation.key));
		this.publish({
			projections,
			desk: this.outcomeDesk(outcome, sequence, operation?.deskBaseSequence),
			showRevision: outcomeShowRevision(
				outcome,
				this.state.showId,
				this.state.showRevision,
			),
			eventSequence: outcomeEventSequence(
				outcome,
				this.state.showId,
				this.state.deskId,
				this.state.eventSequence,
			),
			pendingKeys: this.pendingKeys(),
			error: this.actionError(null),
		});
		return true;
	}

	beginOptimisticMaster(target: PlaybackIdentity, value: number) {
		const key = identityKey(target);
		const current = this.state.projections.get(key) ?? [];
		const projection = current.find(candidate => identityKey(candidate.identity) === key);
		if (!projection) return null;
		const optimistic = optimisticMaster(projection, value);
		if (!optimistic) return null;
		const token = this.beginTrackedRequest(key, optimistic);
		const projections = new Map(this.state.projections);
		projections.set(key, this.renderProjectionKey(key));
		this.publish({
			projections,
			pendingKeys: this.pendingKeys(),
			error: this.actionError(null),
		});
		return token;
	}

	beginRequest(identity: PlaybackIdentity) {
		return this.beginTrackedRequest(identityKey(identity));
	}

	rollbackProjection(token: string | null, error: Error) {
		const operation = this.requests.take(token);
		if (!operation) return false;
		if (!operation.optimistic) {
			this.publish({
				pendingKeys: this.pendingKeys(),
				error: this.actionError(error),
			});
			return true;
		}
		const projections = new Map(this.state.projections);
		projections.set(operation.key, this.renderProjectionKey(operation.key));
		this.publish({
			projections,
			pendingKeys: this.pendingKeys(),
			error: this.actionError(error),
		});
		return true;
	}

	reportActionError(error: Error) {
		const nextError = this.actionError(error);
		if (nextError !== this.state.error) this.publish({ error: nextError });
	}

	beginOptimisticPage(page: number, surfaceId?: string) {
		const operation = this.deskState.begin(page, surfaceId);
		if (!operation) return null;
		this.publish({ desk: operation.desk, error: this.actionError(null) });
		return operation.token;
	}

	commitPage(token: string | null, _page: number, sequence: number | null) {
		const desk = this.deskState.commit(token, sequence);
		if (!desk) return false;
		this.publish({ desk, error: this.actionError(null) });
		return true;
	}

	rollbackPage(token: string | null, error: Error) {
		const desk = this.deskState.rollback(token);
		if (!desk) return false;
		// The desk remains authoritative after an action rollback. Keep the
		// session status ready so the operator can retry without waiting for an
		// unrelated snapshot or event; session failures still use setError().
		this.publish({ desk, error: this.actionError(error) });
		return true;
	}

	private mergeProjection(
		projection: PlaybackProjection,
		sequence: number | null,
		baseSequences: ReadonlyMap<string, number> | undefined,
		projections: Map<string, readonly PlaybackProjection[]>,
	) {
		if (!this.matches(projection.scope.show_id)) return false;
		let changed = false;
		for (const key of projectionKeys(projection)) {
			const current = this.keySequences.get(key) ?? 0;
			const baseline = baseSequences?.get(key) ?? 0;
			if (sequence == null ? current > baseline : current >= sequence) continue;
			this.authoritativeProjections.set(
				key,
				upsertProjection(
					this.authoritativeProjections.get(key) ?? [],
					projection,
				),
			);
			if (sequence != null) this.keySequences.set(key, sequence);
			projections.set(key, this.renderProjectionKey(key));
			changed = true;
		}
		return changed;
	}

	private outcomeDesk(
		outcome: PlaybackOutcome,
		sequence: number | null,
		deskBaseSequence: number | undefined,
	) {
		if (
			!outcome.desk ||
			!this.matches(outcome.desk.scope.show_id, outcome.desk.desk_id)
		)
			return this.state.desk;
		const deskSequence = outcome.desk_event_sequence ?? sequence;
		if (deskSequence != null)
			return (
				this.deskState.apply(outcome.desk, deskSequence) ?? this.state.desk
			);
		return deskBaseSequence == null
			? this.state.desk
			: this.deskState.installUnsequenced(outcome.desk, deskBaseSequence);
	}

	private beginTrackedRequest(
		key: string,
		optimistic: PlaybackProjection | null = null,
	) {
		const keys = new Set([key]);
		for (const projection of this.authoritativeProjections.get(key) ?? [])
			for (const projectionKey of projectionKeys(projection))
				keys.add(projectionKey);
		const baselines = new Map(
			[...keys].map((projectionKey) => [
				projectionKey,
				this.keySequences.get(projectionKey) ?? 0,
			]),
		);
		return this.requests.begin(
			key,
			baselines,
			this.deskState.captureSequence(),
			optimistic,
		);
	}

	private renderProjectionKey(key: string) {
		const authoritative = this.authoritativeProjections.get(key) ?? [];
		return this.requests.render(key, authoritative);
	}

	private pendingKeys() {
		return this.requests.pendingKeys();
	}

	private assertOutcomeMatchesRequest(
		outcome: PlaybackOutcome,
		requestKey: string,
	) {
		if (
			!this.matches(outcome.projection.scope.show_id) ||
			!projectionKeys(outcome.projection).includes(requestKey)
		)
			throw new Error(
				"Playback outcome does not match the active request scope",
			);
	}

	private matches(showId: string, deskId = this.state.deskId) {
		return showId === this.state.showId && deskId === this.state.deskId;
	}

	private actionError(error: Error | null) {
		return this.state.status === "error" ? this.state.error : error;
	}

	private publish(update: Partial<PlaybackRuntimeState>, replaceable = false) {
		this.state = { ...this.state, ...update };
		// Merge every sequence immediately. Show the first change without waiting,
		// then let React read the latest levels together at the next paint.
		if (replaceable && this.listeners.size && typeof requestAnimationFrame === "function") {
			if (this.projectionFrame !== null) {
				this.projectionPending = true;
				return;
			}
			this.projectionFrame = requestAnimationFrame(this.flushProjection);
			this.notify();
			return;
		}
		this.emit();
	}

	private readonly flushProjection = () => {
		this.projectionFrame = null;
		if (!this.projectionPending) return;
		this.projectionPending = false;
		this.projectionFrame = requestAnimationFrame(this.flushProjection);
		this.notify();
	};

	private cancelProjectionFrame() {
		if (this.projectionFrame !== null) cancelAnimationFrame(this.projectionFrame);
		this.projectionFrame = null;
		this.projectionPending = false;
	}

	private emit() {
		this.cancelProjectionFrame();
		this.notify();
	}

	private notify() {
		for (const listener of this.listeners) listener();
	}
}

function emptyState(): PlaybackRuntimeState {
	return {
		showId: null,
		deskId: null,
		showRevision: null,
		eventSequence: null,
		desk: null,
		projections: new Map(),
		telemetry: new Map(),
		pendingKeys: new Set(),
		status: "idle",
		error: null,
	};
}
