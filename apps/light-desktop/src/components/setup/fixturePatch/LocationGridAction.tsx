import { Button, ErrorAlert, ModalFrame, NumberField } from "@tosklight/ui";
import { ModalNumberEditor } from "@tosklight/ui/input";
import { useState } from "react";
import { changedPatchFixtureCandidate } from "../../../features/patch/PatchContext";
import { usePatchController, type VectorAxis } from "./controller";
import { completeEdit } from "./editSession";
import {
	gridRange,
	locationGrid,
	planes,
	type GridRanges,
	type Plane,
} from "./locationGrid";
import { selectedPatchFixtures } from "./selection";
import "./locationGrid.css";

function initialRanges(
	fixtures: ReturnType<typeof selectedPatchFixtures>,
	editAxis: VectorAxis | null,
	editText: string,
) {
	function range(axis: VectorAxis) {
		if (axis === editAxis && gridRange(editText)) return editText;
		const start = fixtures[0].location?.[axis] ?? 0;
		const end = fixtures[fixtures.length - 1].location?.[axis] ?? 0;
		return `${start / 1000} THRU ${end / 1000}`;
	}
	return { x: range("x"), y: range("y"), z: range("z") };
}

export function LocationGridAction() {
	const controller = usePatchController();
	const { editAxis, editText } = controller.ui;
	const fixtures = selectedPatchFixtures(
		controller.data.all,
		controller.selection.orderedFixtureIds ?? [],
	);
	const [targets, setTargets] = useState<string[] | null>(null);
	const [plane, setPlane] = useState<Plane>("XY");
	const [ranges, setRanges] = useState<GridRanges>({ x: "", y: "", z: "" });
	const [columns, setColumns] = useState("");
	const [editing, setEditing] = useState<VectorAxis | null>(null);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	if (
		!targets &&
		(fixtures.length < 2 ||
			!controller.data.selected ||
			!fixtures.includes(controller.data.selected))
	)
		return null;

	function open() {
		setRanges(initialRanges(fixtures, editAxis, editText));
		setPlane(editAxis === "z" ? "XZ" : "XY");
		setColumns(String(Math.ceil(Math.sqrt(fixtures.length))));
		setTargets(fixtures.map((f) => f.fixture_id));
		setEditing(null);
		setError("");
	}

	const count = targets?.length ?? 0;
	const cols = Number(columns);
	const validColumns = Number.isSafeInteger(cols) && cols > 0;
	const changed =
		targets &&
		(fixtures.length !== count ||
			fixtures.some((f, i) => f.fixture_id !== targets[i]));
	async function apply() {
		if (saving || changed || !targets) return;
		const grid = locationGrid(count, plane, ranges, cols);
		if (!grid) {
			setError(
				"For split ranges, allow at least two columns per horizontal range and two rows per vertical range.",
			);
			return;
		}
		setSaving(true);
		try {
			const result = await controller.patch.patchFixtures(
				fixtures.map((fixture, i) =>
					changedPatchFixtureCandidate(fixture, {
						location: {
							...(fixture.location ?? { x: 0, y: 0, z: 0 }),
							...grid[i],
						},
						stage_position_set: true,
					}),
				),
			);
			if (result) completeEdit(controller);
			else
				setError("Grid could not be applied. Check the patch and try again.");
		} catch (reason) {
			setError(
				reason instanceof Error
					? reason.message
					: "Grid could not be applied. Check the patch and try again.",
			);
		} finally {
			setSaving(false);
		}
	}

	return (
		<>
			<Button onClick={open}>Grid</Button>
			{targets && (
				<ModalFrame
					id="fixture-location-grid"
					ariaLabel="Location grid"
					title="Location grid"
					bodyClassName="fixture-location-grid"
					onClose={() => {
						if (!saving) setTargets(null);
					}}
					closeLabel="Cancel location grid"
					closeDisabled={saving}
					accept={{
						id: "apply",
						label: saving ? "Applying…" : "Apply grid",
						variant: "primary",
						disabled:
							saving ||
							!!changed ||
							!validColumns ||
							fixtures.some((f) =>
								controller.patch.pendingFixtureIds.has(f.fixture_id),
							),
						onPress: () => void apply(),
					}}
				>
					<GridAxes
						plane={plane}
						ranges={ranges}
						disabled={saving}
						onPlane={setPlane}
						onEdit={setEditing}
					/>
					<NumberField
						label="Columns"
						allowDecimal
						value={columns}
						onValueChange={setColumns}
						disabled={saving}
						error={!validColumns ? "Enter a positive whole number." : undefined}
					/>
					<span role="status">
						{count} fixtures in selection order
						{validColumns &&
							` · ${Math.ceil(count / cols)} ${cols >= count ? "row" : "rows"}`}
					</span>
					{(changed || error) && (
						<ErrorAlert>
							{changed
								? "Selection changed. Reopen Grid to use the current selection."
								: error}
						</ErrorAlert>
					)}
					{editing && (
						<GridRangeEditor
							axis={editing}
							initial={ranges[editing]}
							onClose={() => setEditing(null)}
							onCommit={(value) => {
								setRanges({ ...ranges, [editing]: value });
								setEditing(null);
							}}
						/>
					)}
				</ModalFrame>
			)}
		</>
	);
}

function GridAxes({
	plane,
	ranges,
	disabled,
	onPlane,
	onEdit,
}: {
	plane: Plane;
	ranges: GridRanges;
	disabled: boolean;
	onPlane(plane: Plane): void;
	onEdit(axis: VectorAxis): void;
}) {
	return (
		<>
			<div role="group" aria-label="Grid plane">
				{(Object.keys(planes) as Plane[]).map((p) => (
					<Button
						key={p}
						active={plane === p}
						aria-pressed={plane === p}
						disabled={disabled}
						onClick={() => onPlane(p)}
					>
						{p}
					</Button>
				))}
			</div>
			{planes[plane].map((axis) => (
				<Button
					key={axis}
					disabled={disabled}
					aria-label={`${axis.toUpperCase()} range (m)`}
					onClick={() => onEdit(axis)}
				>
					<span>{axis.toUpperCase()} (m)</span> <strong>{ranges[axis]}</strong>
				</Button>
			))}
		</>
	);
}

function GridRangeEditor({
	axis,
	initial,
	onClose,
	onCommit,
}: {
	axis: VectorAxis;
	initial: string;
	onClose(): void;
	onCommit(value: string): void;
}) {
	const [draft, setDraft] = useState(initial);
	const [invalid, setInvalid] = useState(false);
	const title = `${axis.toUpperCase()} range (m)`;
	return (
		<ModalNumberEditor
			title={title}
			ariaLabel={title}
			value={draft}
			onChange={(value) => {
				setInvalid(false);
				setDraft(value);
			}}
			allowThrough="segments"
			unit="meter"
			error={invalid ? "Use two endpoints per range, e.g. −4 THRU −2 + 2 THRU 4." : undefined}
			onClose={onClose}
			onSubmit={(value = draft) => {
				if (!gridRange(value)) setInvalid(true);
				else onCommit(value);
			}}
		/>
	);
}
