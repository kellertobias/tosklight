import { formatErrorDetails } from "@tosklight/ui";
import { ErrorAlert } from "@tosklight/ui";
import { useCallback, useEffect, useState } from "react";
import type {
	PsnBinding,
	PsnEdit,
	PsnSnapshot,
	PsnZone,
} from "../../api/client/psn";
import { usePsn } from "../../features/psn/PsnContext";
import { useShowPatchDeleteTarget } from "./fixturePatch/showPatchDelete";
import { PsnBindingList } from "./PsnBindingList";
import { PsnTrackerTable } from "./PsnTrackerTable";
import { PsnZoneEditor } from "./PsnZoneEditor";
import { PointsSetup } from "./points/PointsSetup";
import type { PointManagement } from "./points/usePointManagement";

/** How often the tab asks again while it is open. */
const REFRESH_MILLIS = 500;

/**
 * Tracking, as the Show Patch shows it.
 *
 * Three things in one page, in the order an operator meets them: is anything arriving, what is
 * arriving, and what it drives. Nothing here decides show semantics — which fixtures are 3D
 * Points, whether a position is stale, where a point ends up — all of that is the desk's answer,
 * read from one request.
 */
export function PsnSetup({
	active = true,
	pointManagement,
}: {
	active?: boolean;
	pointManagement: PointManagement;
}) {
	const psn = usePsn();
	const deleteTarget = useShowPatchDeleteTarget(active);
	const [snapshot, setSnapshot] = useState<PsnSnapshot | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const refresh = useCallback(async () => {
		if (!psn) return;
		try {
			setSnapshot(await psn.snapshot());
		} catch (cause) {
			setError(formatErrorDetails(cause));
		}
	}, [psn]);

	useEffect(() => {
		if (!active) return;
		void refresh();
		const timer = window.setInterval(() => void refresh(), REFRESH_MILLIS);
		return () => window.clearInterval(timer);
	}, [active, refresh]);

	const edit = async (change: PsnEdit) => {
		if (!psn) return;
		setBusy(true);
		setError(null);
		try {
			await psn.update(change);
			await refresh();
		} catch (cause) {
			setError(formatErrorDetails(cause));
		} finally {
			setBusy(false);
		}
	};

	const bind = (trackerId: number, pointFixtureId: string) => {
		if (!snapshot) return;
		void edit({
			bindings: [
				...snapshot.configuration.bindings.filter(
					(binding) => binding.trackerId !== trackerId,
				),
				{
					id: crypto.randomUUID(),
					trackerId,
					pointFixtureId,
					enabled: true,
				},
			],
		});
	};
	return (
		<section className="psn-setup">
			<h2>Tracking</h2>
			{(snapshot || !error) && (
				<p className="psn-status" role="status">
					{snapshot
						? describeStatus(snapshot)
						: psn ? "Reading tracking…" : "Live tracking is unavailable."}
				</p>
			)}
			{snapshot?.status.error && (
				<ErrorAlert as="p" className="psn-error" role="alert">{snapshot.status.error}</ErrorAlert>
			)}
			{error && (
				<ErrorAlert as="p" className="psn-error" role="alert">
					{error}
				</ErrorAlert>
			)}

			{snapshot && (
				<>
					<h3>Trackers</h3>
					<PsnTrackerTable
						trackers={snapshot.status.trackers}
						bindings={snapshot.configuration.bindings}
						points={snapshot.points}
						busy={busy}
						onBind={bind}
					/>
					<h3>Bound points</h3>
					<PsnBindingList
						bindings={snapshot.configuration.bindings}
						points={snapshot.points}
						placements={snapshot.status.placements}
						busy={busy}
						onEdit={edit}
						deleteTarget={deleteTarget}
					/>
				</>
			)}
			<PointsSetup
				points={pointManagement}
				bindings={snapshot?.configuration.bindings}
				deleteTarget={deleteTarget}
			/>
			{snapshot && (
				<>
					<h3>Zones</h3>
					<PsnZoneEditor
						zones={snapshot.configuration.zones}
						macros={snapshot.macros}
						occupiedZoneIds={snapshot.status.occupiedZoneIds}
						busy={busy}
						onChange={(zones: PsnZone[]) => edit({ zones })}
						deleteTarget={deleteTarget}
					/>
				</>
			)}
		</section>
	);
}

function describeStatus(snapshot: PsnSnapshot): string {
	const { status } = snapshot;
	if (!status.enabled) return "Not listening. Tracking is switched off.";
	const where = status.listeningOn ?? "the configured group";
	const senders = status.systemNames.length
		? ` from ${status.systemNames.join(", ")}`
		: "";
	switch (status.health?.state) {
		case "receiving":
			return `Receiving on ${where}${senders} — ${status.trackers.length} tracker(s), ${status.frames} frames.`;
		case "stale":
			return `Nothing heard on ${where} for ${Math.round(status.health.silentForMillis / 1000)}s. Bound points are holding their last position.`;
		default:
			return `Listening on ${where}. Nothing has arrived yet — the sender may be off, or on another network.`;
	}
}
