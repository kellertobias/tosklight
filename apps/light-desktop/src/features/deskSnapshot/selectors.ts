import type { BootstrapSnapshot, ShowEntry } from "../../api/types";
import type { DeskSnapshot } from "./store";

export function selectBootstrap(snapshot: DeskSnapshot) {
	return snapshot.bootstrap;
}

export function selectActiveShowError(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.active_show_error ?? null;
}

export function selectAttributeRegistry(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.attribute_registry ?? null;
}

export function selectColorModel(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.color_model ?? "direct";
}

export function selectBootstrapReady(snapshot: DeskSnapshot) {
	return snapshot.bootstrap !== null;
}

export function selectSession(snapshot: DeskSnapshot) {
	return snapshot.session;
}

export function selectActiveShow(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.active_show ?? null;
}

/**
 * The Show whose objects the desk reads. A Show in recovery stays the named active Show for the
 * recovery dialog, but nothing of it runs, so no surface loads its objects or derives runtime
 * identities (Groups, Playbacks, Pages) from it.
 */
export function runningShowId(
	bootstrap: Pick<BootstrapSnapshot, "active_show" | "active_show_error"> | null,
): string | null {
	if (bootstrap?.active_show_error) return null;
	return bootstrap?.active_show?.id ?? null;
}

export function selectActiveShowId(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.active_show?.id ?? null;
}

export function selectHardwareConnected(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.hardware_connected ?? false;
}

export function selectFrameRateHz(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.frame_rate_hz ?? null;
}

export function selectActiveTimecode(snapshot: DeskSnapshot) {
	return snapshot.clockReady
		? snapshot.clock?.current ?? null
		: snapshot.bootstrap?.active_timecode ?? null;
}

export function selectOutputHealth(snapshot: DeskSnapshot) {
	return snapshot.bootstrap?.output_health ?? null;
}

export function equalActiveShow(
	left: ShowEntry | null,
	right: ShowEntry | null,
) {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.id === right.id &&
		left.name === right.name &&
		left.path === right.path &&
		left.revision === right.revision &&
		left.file_revision === right.file_revision &&
		equalVersionHistory(left.version_history, right.version_history) &&
		left.updated_at === right.updated_at &&
		equalRevisionCopy(left.revision_copy, right.revision_copy)
	);
}

export function equalVersionHistory(
	left: ShowEntry["version_history"],
	right: ShowEntry["version_history"],
) {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.created_with === right.created_with &&
		left.file_version === right.file_version &&
		left.last_saved_with === right.last_saved_with &&
		left.saved_with.length === right.saved_with.length &&
		left.saved_with.every((version, index) => version === right.saved_with[index])
	);
}

function equalRevisionCopy(
	left: ShowEntry["revision_copy"],
	right: ShowEntry["revision_copy"],
) {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.show_id === right.show_id &&
		left.show_name === right.show_name &&
		left.revision === right.revision &&
		left.revision_name === right.revision_name &&
		left.copied_at === right.copied_at
	);
}
