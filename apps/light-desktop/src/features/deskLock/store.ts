import type { DeskLockState } from "../../api/types";

export interface DeskLockSnapshot {
	/** Null until the desk lock has been read for this session. */
	deskLock: DeskLockState | null;
}

const EMPTY: DeskLockSnapshot = { deskLock: null };

/**
 * Authoritative desk lock for scoped readers.
 *
 * The desk lock is polled twice per second, so an unchanged poll must publish nothing: `install`
 * compares the complete lock state and keeps the previous snapshot when it is equivalent. Without
 * that, every poll would allocate a new object and wake every subscriber.
 */
export class DeskLockStore {
	private readonly listeners = new Set<() => void>();
	private value: DeskLockSnapshot = EMPTY;
	private revision?: string;
	private generation = 0;
	private writing = false;

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	getSnapshot = () => this.value;

	/** A local write or session bootstrap takes precedence over an older poll. */
	async poll(read: (revision?: string) => Promise<DeskLockState | null>, signal: AbortSignal) {
		if (this.writing || signal.aborted) return;
		const generation = this.generation;
		const value = await read(this.revision);
		if (value && !signal.aborted && this.generation === generation) this.install(value);
	}

	async applyAction(result: Promise<DeskLockState>) {
		const generation = ++this.generation;
		this.writing = true;
		try {
			const value = await result;
			if (generation === this.generation) this.install(value);
		} finally {
			if (generation === this.generation) this.writing = false;
		}
	}

	install(deskLock: DeskLockState | null): void {
		this.generation++;
		this.writing = false;
		this.revision = deskLock?.revision;
		if (equalDeskLock(this.value.deskLock, deskLock)) return;
		this.value = deskLock === null ? EMPTY : { deskLock };
		for (const listener of this.listeners) listener();
	}
}

export function equalDeskLock(
	left: DeskLockState | null,
	right: DeskLockState | null,
) {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.locked === right.locked &&
		left.message === right.message &&
		left.wallpaper === right.wallpaper &&
		left.unlock_mode === right.unlock_mode &&
		left.pin_length === right.pin_length
	);
}

export const EMPTY_DESK_LOCK_SNAPSHOT = EMPTY;
