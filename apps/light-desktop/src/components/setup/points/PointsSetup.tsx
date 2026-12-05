import { Button, NumberField, TextField } from "@tosklight/ui";
import type { TitleActionGroup } from "@tosklight/ui";
import { useEffect, useState } from "react";
import type { PsnBinding } from "../../../api/client/psn";
import type { PatchedFixture } from "../../../api/types";
import { fixtureDisplayId } from "../fixturePatch/fixtureIds";
import { formatFixturePatch } from "../fixturePatch/patchModel";
import { ShowPatchDeleteDialog } from "../fixturePatch/ShowPatchDeleteDialog";
import { type ShowPatchDeleteTarget, showPatchDeleteTargetProps } from "../fixturePatch/showPatchDelete";
import type { PointAxis } from "./pointManagement";
import type { PointManagement } from "./usePointManagement";

const AXES: readonly PointAxis[] = ["x", "y", "z"];

/** **+ Create Point**, next to the Show Patch view switch on Tracking. */
export function pointsCreateGroup(points: PointManagement): TitleActionGroup {
	return {
		id: "points-actions",
		actions: [
			{
				id: "create-point",
				label: "+ Create Point",
				disabled: !points.canCreate || points.busy,
				onPress: () => void points.create(),
			},
		],
	};
}

/**
 * Lists every 3D Point and edits its name and resting position. Fixtures holds the DMX patch.
 */
export function PointsSetup({
	points,
	bindings,
	deleteTarget,
}: {
	points: PointManagement;
	bindings?: readonly PsnBinding[];
	deleteTarget: ShowPatchDeleteTarget;
}) {
	const bindingByPoint = new Map(
		bindings?.map((binding) => [binding.pointFixtureId, binding]),
	);
	return (
		<section className="points-setup" aria-label="Points">
			<h3>Points</h3>
			{points.message ? (
				<p
					className={points.error ? "points-setup-error" : "points-setup-status"}
					role={points.error ? "alert" : "status"}
				>
					{points.message}
				</p>
			) : null}
			{points.points.length === 0 ? (
				<p className="points-setup-empty">
					No Points yet. <b>+ Create Point</b> adds one at the stage origin.
				</p>
			) : (
				<table className="media-server-table points-table" aria-label="Points">
					<thead>
						<tr>
							<th>ID</th>
							<th>Name</th>
							<th>X</th>
							<th>Y</th>
							<th>Z</th>
							<th>Patch</th>
							<th>Tracking</th>
							<th>
								<span className="visually-hidden">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{points.points.map((point) => (
							<PointRow
								key={point.fixture_id}
								point={point}
								binding={bindingByPoint.get(point.fixture_id)}
								created={points.createdId === point.fixture_id}
								points={points}
								deleteTarget={deleteTarget}
							/>
						))}
					</tbody>
				</table>
			)}
		</section>
	);
}

function PointRow({
	point,
	binding,
	created,
	points,
	deleteTarget,
}: {
	point: PatchedFixture;
	binding: PsnBinding | undefined;
	created: boolean;
	points: PointManagement;
	deleteTarget: ShowPatchDeleteTarget;
}) {
	const id = fixtureDisplayId(point);
	const label = `Point ${id}`;
	const [confirmDelete, setConfirmDelete] = useState(false);
	const deleteProps = showPatchDeleteTargetProps(deleteTarget.armed && !points.busy, () => {
		if (confirmDelete || !deleteTarget.consume()) return false;
		setConfirmDelete(true);
		return true;
	});
	return (
		<tr
			className={created ? "is-created" : undefined}
			aria-label={`${id} · ${point.name}`}
			aria-current={created ? "true" : undefined}
			tabIndex={-1}
			{...deleteProps}
		>
			<td>{id}</td>
			<td>
				<PointNameField
					label={`${label} name`}
					name={point.name ?? ""}
					disabled={points.busy}
					onCommit={(name) => void points.rename(point, name)}
				/>
			</td>
			{AXES.map((axis) => (
				<td key={axis}>
					<PointAxisField
						label={`${label} ${axis.toUpperCase()}`}
						metres={(point.location?.[axis] ?? 0) / 1000}
						disabled={points.busy}
						onCommit={(metres) => void points.move(point, axis, metres)}
					/>
				</td>
			))}
			<td>{formatFixturePatch(point)}</td>
			<td>
				{binding
					? `Tracker ${binding.trackerId}${binding.enabled ? "" : " · held by the show"}`
					: "—"}
			</td>
			<td>
				<div className="media-server-row-actions">
					<Button
						aria-label={`Delete ${label}`}
						disabled={points.busy}
						onClick={() => setConfirmDelete(true)}
					>
						Delete
					</Button>
					{confirmDelete && (
						<ShowPatchDeleteDialog
							title={`Delete ${label}${point.name ? ` · ${point.name}` : ""}?`}
							onConfirm={() => points.remove(point)}
							onClose={() => setConfirmDelete(false)}
						/>
					)}
				</div>
			</td>
		</tr>
	);
}

function PointNameField({
	label,
	name,
	disabled,
	onCommit,
}: {
	label: string;
	name: string;
	disabled: boolean;
	onCommit(name: string): void;
}) {
	const [draft, setDraft] = useState(name);
	useEffect(() => setDraft(name), [name]);
	return (
		<TextField
			aria-label={label}
			keyboardLabel={label}
			value={draft}
			disabled={disabled}
			onValueChange={setDraft}
			onKeyboardCommit={onCommit}
			onBlur={() => onCommit(draft)}
			onKeyDown={(event) => {
				if (event.key === "Enter") event.currentTarget.blur();
			}}
		/>
	);
}

function PointAxisField({
	label,
	metres,
	disabled,
	onCommit,
}: {
	label: string;
	metres: number;
	disabled: boolean;
	onCommit(metres: number): void;
}) {
	const shown = String(Number(metres.toFixed(3)));
	const [draft, setDraft] = useState(shown);
	useEffect(() => setDraft(shown), [shown]);
	const commit = (text: string) => {
		const value = Number(text);
		if (text.trim() !== "" && Number.isFinite(value)) onCommit(value);
		else setDraft(shown);
	};
	return (
		<NumberField
			aria-label={label}
			keyboardLabel={label}
			value={draft}
			step={0.1}
			allowDecimal
			unit="m"
			disabled={disabled}
			onValueChange={setDraft}
			onStepCommit={commit}
			onKeyboardCommit={commit}
			onBlur={(event) => commit(event.currentTarget.value)}
			onKeyDown={(event) => {
				if (event.key === "Enter") event.currentTarget.blur();
			}}
		/>
	);
}
