import { Button, SwitchField } from "@tosklight/ui";
import { useState } from "react";
import type {
	PsnBinding,
	PsnEdit,
	PsnPlacement,
	PsnPoint,
} from "../../api/client/psn";
import { ShowPatchDeleteDialog } from "./fixturePatch/ShowPatchDeleteDialog";
import { type ShowPatchDeleteTarget, showPatchDeleteTargetProps } from "./fixturePatch/showPatchDelete";

/**
 * What each tracker is currently holding, and the two ways to take it back.
 *
 * The switch releases the point to the show while keeping the binding; Unbind forgets it
 * altogether. Both are deliberate acts an operator can see, which is the whole reason a bound
 * point ignores cues and encoders in the first place.
 */
export function PsnBindingList({
	bindings,
	points,
	placements,
	busy,
	onEdit,
	deleteTarget,
}: {
	bindings: PsnBinding[];
	points: PsnPoint[];
	placements: PsnPlacement[];
	busy: boolean;
	onEdit: (edit: PsnEdit) => void | Promise<void>;
	deleteTarget: ShowPatchDeleteTarget;
}) {
	const [pendingUnbind, setPendingUnbind] = useState<{ id: string; label: string } | null>(null);
	return (
		<>
			{bindings.length === 0 ? (
				<p>Nothing is bound. A tracker moves a 3D Point only once it has been given one here.</p>
			) : <ul className="psn-bindings">
				{bindings.map((binding) => {
					const point = points.find((candidate) => candidate.fixtureId === binding.pointFixtureId);
					const placement = placements.find((candidate) => candidate.bindingId === binding.id);
					const label = `Tracker ${binding.trackerId} → ${point?.name ?? "a deleted 3D Point"}`;
					const requestUnbind = () => {
						if (pendingUnbind || (deleteTarget.armed && !deleteTarget.consume())) return false;
						setPendingUnbind({ id: binding.id, label });
						return true;
					};
					return (
						<li key={binding.id}>
							<span {...showPatchDeleteTargetProps(deleteTarget.armed && !busy, requestUnbind)}>{label}</span>
							{placement && (
								<span className="psn-placement">
									{formatPoint(placement.positionMetres)}
									{placement.outOfReach && " — out of reach"}
								</span>
							)}
							<SwitchField
								label={`Binding ${binding.trackerId}`}
								offLabel="Held by the show"
								onLabel="Held by the tracker"
								checked={binding.enabled}
								disabled={busy}
								onChange={(event) =>
									void onEdit({
										bindings: bindings.map((candidate) =>
											candidate.id === binding.id
												? { ...candidate, enabled: event.target.checked }
												: candidate,
										),
									})
								}
							/>
							<Button disabled={busy} onClick={requestUnbind} aria-label={`Unbind tracker ${binding.trackerId}`}>
								Unbind
							</Button>
						</li>
					);
				})}
			</ul>}
			{pendingUnbind && (
				<ShowPatchDeleteDialog
					title={`Unbind ${pendingUnbind.label}?`}
					confirmLabel="Unbind tracker"
					onConfirm={() => {
						if (bindings.some((binding) => binding.id === pendingUnbind.id))
							return onEdit({ bindings: bindings.filter((binding) => binding.id !== pendingUnbind.id) });
					}}
					onClose={() => setPendingUnbind(null)}
				/>
			)}
		</>
	);
}

function formatPoint(position: [number, number, number]): string {
	return position.map((axis) => `${axis.toFixed(2)}m`).join(", ");
}
