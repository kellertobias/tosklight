import { ErrorAlert } from "@tosklight/ui";
import {
	Button,
	ColorPickerField,
	ModalRegistration,
	ModalTitleBar,
	NumberField,
	Select,
	TextInput,
} from "@tosklight/ui";
import { CHAIN_MODES } from "./sceneryOptions";
import { ModalNumberEditor, splitSpread, splitSpreadError } from "@tosklight/ui/input";
import { changedPatchFixtureCandidate } from "../../state/PatchContext";
import type { PatchedFixture } from "../../wire";
import { parsePatchAddress } from "../fields";
import { fixtureDefinitionKey } from "../fixtureProfileModel";
import { isDmxPatchable } from "../patchUtils";
import { usePatchController } from "./controller";
import { saveEdit, saveSplitEdit } from "./editSave";
import { cancelEdit, requestFixtureEditClose } from "./editSession";
import { FixtureAddressScreen } from "./FixtureAddressScreen";
import {
	fixtureDisplayId,
	parseFixtureNumber,
	parseVirtualFixtureNumber,
} from "./fixtureIds";
import {
	closeMultipatchEdit,
	requestMultipatchEditClose,
	saveMultipatchEdit,
} from "./multipatchActions";
import { definitionSplits, replaceSelectedSplitPatch } from "./patchModel";
import { type SceneryEdit, sceneryMeasurement } from "./scenerySize";
import { modelScaleChange } from "./modelScale";
import {
	isMastersValue,
	MASTERS_VALUES,
	type MastersValue,
	MIB_MAX_SECONDS,
} from "./policyValues";
import { editTargets } from "./selection";

export function MultipatchVectorDialog() {
	const controller = usePatchController();
	const edit = controller.ui.multipatchEdit;
	if (!edit || edit.kind === "address") return null;
	const policy = edit.kind === "invert_pan" || edit.kind === "invert_tilt";
	const close = () => requestMultipatchEditClose(controller);
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer">
				<section className="nested-modal patch-edit-modal">
					<ModalTitleBar
						title={`Set multi-patch ${
							policy
								? edit.kind === "invert_pan"
									? "Invert Pan"
									: "Invert Tilt"
								: vectorEditTitle(
										edit.kind as "location" | "rotation",
										edit.axis,
									)
						}`}
						accept={{
							id: "set",
							label: "Set",
							variant: "primary",
							onPress: () => void saveMultipatchEdit(controller),
						}}
						closeLabel={`Cancel multi-patch ${edit.kind}`}
						onClose={close}
					/>
					<EditError />
					{policy ? (
						<PolicySelect
							label={
								edit.kind === "invert_pan" ? "Pan direction" : "Tilt direction"
							}
							falseLabel="Normal"
							trueLabel="Inverted"
						/>
					) : (
						<VectorInputs
							kind={edit.kind as "location" | "rotation"}
							axis={edit.axis}
						/>
					)}
				</section>
			</div>
		</ModalRegistration>
	);
}

export function MultipatchAddressDialog() {
	const controller = usePatchController();
	const {
		multipatchAddressFixture: fixture,
		multipatchAddressInstance: instance,
	} = controller.data;
	if (controller.ui.multipatchEdit?.kind !== "address" || !fixture || !instance)
		return null;
	const close = () => closeMultipatchEdit(controller);
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer fixture-address-layer">
				<FixtureAddressScreen
					fixture={fixture}
					instance={instance}
					fixtures={controller.data.all}
					initialSplit={null}
					singleValue={controller.ui.editText}
					splitValues={controller.ui.editSplitDrafts}
					error={controller.ui.editError}
					onSingleValue={controller.ui.setEditText}
					onSplitValues={controller.ui.setEditSplitDrafts}
					onCancel={close}
					onConfirm={() => void saveMultipatchEdit(controller)}
				/>
			</div>
		</ModalRegistration>
	);
}

export function FixtureEditDialog() {
	const controller = usePatchController();
	const { edit } = controller.ui;
	if (
		!edit ||
		controller.ui.editPresentation !== "modal" ||
		!controller.data.selected ||
		edit === "address"
	)
		return null;
	const close = () => requestFixtureEditClose(controller);
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer">
				<section className="nested-modal patch-edit-modal">
					<ModalTitleBar
						title={`Set fixture ${
							edit === "location" || edit === "rotation"
								? vectorEditTitle(edit, controller.ui.editAxis ?? undefined)
								: editTitle(edit)
						}`}
						accept={
							edit === "name"
								? undefined
								: {
										id: "set",
										label: "Set",
										variant: "primary",
										onPress: () => saveEdit(controller),
									}
						}
						closeLabel={`Cancel fixture ${edit}`}
						onClose={close}
					/>
					<EditError />
					<FixtureEditFields />
				</section>
			</div>
		</ModalRegistration>
	);
}

export function DesktopValueEntryDialog() {
	const controller = usePatchController();
	const edit = controller.ui.edit;
	const selected = controller.data.selected;
	if (
		controller.ui.editPresentation !== "value_entry" ||
		!isDesktopNumericEdit(edit) ||
		!selected
	)
		return null;
	const targets = editTargets(controller, selected);
	const label = desktopNumericEditLabel(edit, controller.ui.editAxis);
	return (
		<ModalNumberEditor
			ariaLabel={label}
			title={`${label} · ${targets.length} fixture${targets.length === 1 ? "" : "s"}`}
			beforeTitle={
				controller.ui.editError ? (
					<ErrorAlert as="output" className="patch-status" role="alert">
						{controller.ui.editError}
					</ErrorAlert>
				) : undefined
			}
			value={controller.ui.editText}
			onChange={controller.ui.setEditText}
			onSubmit={(value) =>
				void applyDesktopValueEntry(controller, targets, edit, value ?? "")
			}
			onClose={() => cancelEdit(controller)}
			allowThrough={
				targets.length > 1 &&
				(edit === "location" || edit === "rotation" ? "segments" : true)
			}
			unit={desktopNumericEditUnit(edit)}
		/>
	);
}

async function applyDesktopValueEntry(
	controller: ReturnType<typeof usePatchController>,
	fixtures: ReturnType<typeof usePatchController>["data"]["visible"],
	edit: Exclude<ReturnType<typeof usePatchController>["ui"]["edit"], null>,
	value: string,
) {
	controller.ui.setEditError("");
	if (value.trim() === controller.ui.editBaseline.trim()) {
		cancelEdit(controller);
		return;
	}
	const vector = edit === "location" || edit === "rotation";
	const values =
		vector && value.includes("+")
			? splitSpread(value, fixtures.length)?.map(String) ?? splitSpreadError
			: edit === "number"
			? fixtureIdSpread(value, fixtures.length)
			: spreadInput(value, fixtures.length);
	if (typeof values === "string") {
		controller.ui.setEditError(values);
		return;
	}
	if (!values) {
		controller.ui.setEditError(
			"Enter one value, or two endpoints separated by THRU for a selection.",
		);
		return;
	}
	const updates: FixtureUpdate[] = [];
	for (const [index, fixture] of fixtures.entries()) {
		const raw = values[index];
		let changes: Partial<PatchedFixture> | null = null;
		if (edit === "number") {
			if (isDmxPatchable(fixture.definition)) {
				const fixtureNumber = parseFixtureNumber(raw);
				if (fixtureNumber != null)
					changes = {
						fixture_number: fixtureNumber,
						virtual_fixture_number: null,
					};
			} else {
				const virtualNumber = parseVirtualFixtureNumber(raw);
				if (virtualNumber != null)
					changes = {
						fixture_number: null,
						virtual_fixture_number: virtualNumber,
					};
			}
		} else if (edit === "address") {
			const address = parsePatchAddress(raw);
			if (address)
				changes =
					fixture.definition.schema_version >= 2
						? replaceSelectedSplitPatch(
								fixture.definition,
								fixture.split_patches,
								fixture.universe,
								fixture.address,
								definitionSplits(fixture.definition)[0]?.number ?? 1,
								address,
							)
						: address;
		} else
			changes = numericFixtureChanges(
				fixture,
				edit,
				controller.ui.editAxis,
				raw,
			);
		if (!changes) {
			// A size or scale outside what the Venue object allows says what it does allow.
			const scenery = sceneryMeasurement(fixture, edit as SceneryEdit, raw);
			const scale = edit === "model_scale" ? modelScaleChange(raw) : null;
			controller.ui.setEditError(
				scenery && "error" in scenery
					? scenery.error
					: scale && "error" in scale
						? scale.error
						: `“${raw}” is not a valid ${desktopNumericEditLabel(edit, controller.ui.editAxis).toLowerCase()}.`,
			);
			return;
		}
		updates.push({ fixture, changes });
	}
	const conflict =
		edit === "number" ? fixtureIdConflict(controller.data.all, updates) : null;
	if (conflict) {
		controller.ui.setEditError(conflict);
		return;
	}
	if (updates.length === 1) {
		const [{ fixture, changes }] = updates;
		if (!(await controller.patch.updateFixture(fixture.fixture_id, changes))) {
			controller.ui.setEditError(
				`Could not update ${fixture.name || fixture.fixture_id}.`,
			);
			return;
		}
	} else if (
		// One mutation for the whole spread: the patch is validated as a whole, so reversing or
		// shifting a range over IDs the selection already holds is valid, and a rejected spread
		// leaves every fixture as it was instead of half renumbered.
		!(await controller.patch.patchFixtures(
			updates.map(({ fixture, changes }) =>
				changedPatchFixtureCandidate(fixture, changes),
			),
		))
	) {
		controller.ui.setEditError(
			"The values could not be applied. No fixtures were changed.",
		);
		return;
	}
	cancelEdit(controller);
	// The sheet is sorted by fixture ID, so a new ID can move the row out of sight. Follow the
	// fixture whose cell opened the entry, or the first edited fixture when that one was not edited.
	const primary =
		fixtures.find(
			(fixture) => fixture.fixture_id === controller.ui.selectedFixture,
		) ?? fixtures[0];
	if (primary) controller.ui.setRevealRequest({ fixtureId: primary.fixture_id });
}

interface FixtureUpdate {
	fixture: PatchedFixture;
	changes: Partial<PatchedFixture>;
}

/** Why the fixture IDs after these updates would not be unique, if they would not. */
function fixtureIdConflict(
	all: readonly PatchedFixture[],
	updates: readonly FixtureUpdate[],
): string | null {
	const changed = new Map(
		updates.map(({ fixture, changes }) => [fixture.fixture_id, changes]),
	);
	const owners = new Map<string, PatchedFixture>();
	for (const fixture of all) {
		const next = { ...fixture, ...changed.get(fixture.fixture_id) };
		if (next.fixture_number == null && next.virtual_fixture_number == null)
			continue;
		const id = String(fixtureDisplayId(next));
		const owner = owners.get(id);
		owners.set(id, owner ?? fixture);
		if (!owner) continue;
		const ownerChanged = changed.has(owner.fixture_id);
		const fixtureChanged = changed.has(fixture.fixture_id);
		if (ownerChanged && fixtureChanged)
			return `Fixture ID ${id} would be given to more than one fixture.`;
		if (ownerChanged || fixtureChanged) {
			const holder = ownerChanged ? fixture : owner;
			return `Fixture ID ${id} is already in use by ${holder.name || holder.definition.name}.`;
		}
	}
	return null;
}

function isDesktopNumericEdit(
	edit: ReturnType<typeof usePatchController>["ui"]["edit"],
): edit is
	| "number"
	| "address"
	| "location"
	| "rotation"
	| "bracket_angle"
	| "shaper_angle"
	| "scenery_width"
	| "scenery_height"
	| "scenery_depth"
	| "model_scale" {
	return (
		edit === "number" ||
		edit === "address" ||
		edit === "location" ||
		edit === "rotation" ||
		edit === "bracket_angle" ||
		edit === "shaper_angle" ||
		edit === "scenery_width" ||
		edit === "scenery_height" ||
		edit === "scenery_depth" ||
		edit === "model_scale"
	);
}

function desktopNumericEditLabel(
	edit: Exclude<ReturnType<typeof usePatchController>["ui"]["edit"], null>,
	axis: ReturnType<typeof usePatchController>["ui"]["editAxis"],
) {
	if (edit === "number") return "Fixture ID";
	if (edit === "address") return "Patch";
	if (edit === "bracket_angle") return "Bracket angle";
	if (edit === "shaper_angle") return "Shaper angle";
	if (edit === "scenery_width") return "Width";
	if (edit === "scenery_height") return "Height";
	if (edit === "scenery_depth") return "Depth";
	if (edit === "model_scale") return "Scale";
	if (edit === "location" || edit === "rotation")
		return `${edit === "location" ? "Location" : "Rotation"} ${axis?.toUpperCase() ?? "value"}`;
	return "Value";
}

function desktopNumericEditUnit(
	edit: Exclude<ReturnType<typeof usePatchController>["ui"]["edit"], null>,
) {
	if (
		edit === "location" ||
		edit === "scenery_width" ||
		edit === "scenery_height" ||
		edit === "scenery_depth"
	)
		return "meter";
	if (
		edit === "rotation" ||
		edit === "bracket_angle" ||
		edit === "shaper_angle"
	)
		return "degree";
	return undefined;
}

function numericFixtureChanges(
	fixture: ReturnType<typeof usePatchController>["data"]["visible"][number],
	edit: Exclude<ReturnType<typeof usePatchController>["ui"]["edit"], null>,
	axis: ReturnType<typeof usePatchController>["ui"]["editAxis"],
	raw: string,
) {
	const scenery = sceneryMeasurement(fixture, edit as SceneryEdit, raw);
	if (scenery) return "size" in scenery ? { scenery_size_metres: scenery.size } : null;
	if (edit === "model_scale") {
		const scale = modelScaleChange(raw);
		return "error" in scale ? null : scale;
	}
	const value = Number(raw);
	if (!Number.isFinite(value)) return null;
	if (edit === "bracket_angle") return { bracket_angle: value };
	if (edit === "shaper_angle") return { shaper_angle: value };
	if ((edit === "location" || edit === "rotation") && axis)
		return {
			[edit]: {
				...(fixture[edit] ?? { x: 0, y: 0, z: 0 }),
				[axis]: edit === "location" ? Math.round(value * 1000) : value,
			},
		};
	return null;
}

function thruPoints(value: string) {
	return value
		.trim()
		.split(/\s+THRU\s+/iu)
		.map((point) => point.trim())
		.filter(Boolean);
}

/**
 * Fixture IDs are whole numbers, so a range is counted rather than interpolated: the first
 * selected fixture takes the first ID and each next one the next ID towards the end point, until
 * every fixture has one. `1012 THRU 1004` counts down. A range left open counts from its start,
 * one ID per fixture, the way the command line's open `10 THRU` reaches upwards: `1100 THRU` gives
 * 1100, 1101, 1102 and on, and `1101 THRU -` gives 1101, 1100, 1099 and on. A range with fewer IDs
 * than fixtures is answered with the reason, as a string.
 */
function fixtureIdSpread(
	value: string,
	count: number,
): string[] | string | null {
	const open = /^(.+?)\s+THRU(?:\s*(-))?\s*$/iu.exec(value.trim());
	if (open) return openFixtureIdSpread(open[1].trim(), open[2] ? -1 : 1, count);
	const points = thruPoints(value);
	if (points.length === 1)
		return Array.from({ length: count }, () => points[0]);
	if (points.length !== 2 || count < 2) return null;
	const virtual = points.map(parseVirtualFixtureNumber);
	const regular = points.map(parseFixtureNumber);
	const isVirtual = virtual.every((number) => number != null);
	const [first, last] = (isVirtual ? virtual : regular) as number[];
	if (first == null || last == null) return null;
	const available = Math.abs(last - first) + 1;
	if (available < count)
		return `${points[0]} THRU ${points[1]} holds ${available} fixture IDs for ${count} fixtures.`;
	const step = last >= first ? 1 : -1;
	return Array.from(
		{ length: count },
		(_, index) => `${isVirtual ? "0." : ""}${first + step * index}`,
	);
}

/** `start` and each next ID in `step` direction, one per fixture. IDs start at 1. */
function openFixtureIdSpread(
	start: string,
	step: 1 | -1,
	count: number,
): string[] | string | null {
	const virtual = parseVirtualFixtureNumber(start);
	const first = virtual ?? parseFixtureNumber(start);
	if (first == null) return null;
	if (first + step * (count - 1) < 1)
		return `${start} THRU - holds ${first} fixture IDs for ${count} fixtures.`;
	return Array.from(
		{ length: count },
		(_, index) => `${virtual != null ? "0." : ""}${first + step * index}`,
	);
}

function spreadInput(value: string, count: number): string[] | null {
	const points = thruPoints(value);
	if (points.length === 1)
		return Array.from({ length: count }, () => points[0]);
	if (points.length !== 2 || count < 2) return null;
	const addresses = points.map(parsePatchAddress);
	if (addresses.every((address) => address != null)) {
		const [first, last] = addresses as Array<{
			universe: number;
			address: number;
		}>;
		const start = (first.universe - 1) * 512 + first.address - 1;
		const end = (last.universe - 1) * 512 + last.address - 1;
		return Array.from({ length: count }, (_, index) => {
			const slot = Math.round(start + ((end - start) * index) / (count - 1));
			return `${Math.floor(slot / 512) + 1}.${(slot % 512) + 1}`;
		});
	}
	const numeric = points.map(Number);
	if (numeric.every(Number.isFinite))
		return interpolate(numeric, count).map((number) =>
			String(Number(number.toFixed(6))),
		);
	return null;
}

function interpolate([first, last]: number[], count: number) {
	return Array.from(
		{ length: count },
		(_, index) => first + ((last - first) * index) / (count - 1),
	);
}

function FixtureEditFields() {
	const controller = usePatchController();
	const { edit, editText } = controller.ui;
	if (edit === "name" || edit === "note")
		return (
			<TextInput
				clearable
				autoFocus
				aria-label={edit === "note" ? "Fixture note" : "Fixture name"}
				value={editText}
				onChange={(event) => controller.ui.setEditText(event.target.value)}
				onKeyboardCommit={(value) => saveEdit(controller, value)}
			/>
		);
	if (edit === "mib") return <MibFields />;
	if (edit === "bracket_angle")
		return (
			<NumberField
				autoFocus
				label="Bracket angle (°)"
				min={-180}
				max={180}
				step={1}
				allowDecimal
				value={editText}
				onChange={(event) => controller.ui.setEditText(event.target.value)}
			/>
		);
	if (edit === "shaper_angle")
		return (
			<NumberField
				autoFocus
				label="Shaper / barn door angle (°), empty for none"
				min={-180}
				max={180}
				step={1}
				allowDecimal
				value={editText}
				onChange={(event) => controller.ui.setEditText(event.target.value)}
			/>
		);
	if (edit === "scenery_colour") return <SceneryColourFields />;
	if (edit === "chain") return <ChainModeFields />;
	if (edit === "masters") return <MastersFields />;
	if (edit === "invert_pan" || edit === "invert_tilt")
		return (
			<PolicySelect
				label={edit === "invert_pan" ? "Pan direction" : "Tilt direction"}
				falseLabel="Normal"
				trueLabel="Inverted"
			/>
		);
	if (edit === "location" || edit === "rotation")
		return (
			<VectorInputs kind={edit} axis={controller.ui.editAxis ?? undefined} />
		);
	if (edit === "mode") return <ModeField />;
	return null;
}

/**
 * A generated Venue object's colour. **Default colour** returns it to its kind's own material —
 * black serge for a curtain, raw aluminium for truss — which is what it was drawn in before.
 */
function SceneryColourFields() {
	const controller = usePatchController();
	const colour = controller.ui.editText;
	return (
		<>
			<ColorPickerField
				label="Colour"
				value={colour || "#101010"}
				onChange={(chosen) => controller.ui.setEditText(chosen.toUpperCase())}
			/>
			<Button active={!colour} onClick={() => controller.ui.setEditText("")}>
				Default colour
			</Button>
			<p className="patch-policy-note">
				{colour
					? `Drawn in ${colour.toUpperCase()}.`
					: "Drawn in the object's own material."}
			</p>
		</>
	);
}

/** How a chain is rigged; each choice stores both of its end fittings. */
function ChainModeFields() {
	const controller = usePatchController();
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: Select renders its native control inside this label.
		<label>
			Chain
			<Select
				autoFocus
				aria-label="Chain mode"
				value={controller.ui.editText}
				onChange={(event) => controller.ui.setEditText(event.target.value)}
			>
				{CHAIN_MODES.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</Select>
		</label>
	);
}

/** What stays live when a master is pulled, for every Masters value short of `both`. */
const MASTERS_WARNINGS: Record<Exclude<MastersValue, "both">, string> = {
	none: "Group Masters and the Grand Master are reduced.",
	group: "Grand Master is reduced.",
	grand: "Group Masters are reduced.",
};

function MastersFields() {
	const controller = usePatchController();
	const value = controller.ui.editText;
	return (
		<>
			{/* biome-ignore lint/a11y/noLabelWithoutControl: Select renders its native control inside this label. */}
			<label>
				Masters
				<Select
					autoFocus
					aria-label="Masters value"
					value={value}
					onChange={(event) => controller.ui.setEditText(event.target.value)}
				>
					{MASTERS_VALUES.map((option) => (
						<option key={option} value={option}>
							{option}
						</option>
					))}
				</Select>
			</label>
			{isMastersValue(value) && value !== "both" ? (
				<ErrorAlert as="p" className="patch-policy-warning" role="alert">
					This fixture can remain live while the {MASTERS_WARNINGS[value]}
				</ErrorAlert>
			) : null}
		</>
	);
}

/** Move in Black is Off, or on with a delay from 0 s to 30 s. */
function MibFields() {
	const controller = usePatchController();
	const { editText, editBaseline, setEditText } = controller.ui;
	const off = editText === "off";
	return (
		<>
			{/* biome-ignore lint/a11y/noLabelWithoutControl: Select renders its native control inside this label. */}
			<label>
				Move in Black
				<Select
					autoFocus
					aria-label="Move in Black value"
					value={off ? "off" : "on"}
					onChange={(event) =>
						setEditText(
							event.target.value === "off"
								? "off"
								: editBaseline !== "off"
									? editBaseline
									: "0",
						)
					}
				>
					<option value="off">Off</option>
					<option value="on">On</option>
				</Select>
			</label>
			{off ? null : (
				<NumberField
					label="MIB delay (s)"
					min={0}
					max={MIB_MAX_SECONDS}
					step={0.1}
					allowDecimal
					value={editText}
					onChange={(event) => setEditText(event.target.value)}
				/>
			)}
		</>
	);
}

function PolicySelect({
	label,
	falseLabel,
	trueLabel,
}: {
	label: string;
	falseLabel: string;
	trueLabel: string;
}) {
	const controller = usePatchController();
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: Select renders its native control inside this label.
		<label>
			{label}
			<Select
				autoFocus
				aria-label={`${label} value`}
				value={controller.ui.editText}
				onChange={(event) => controller.ui.setEditText(event.target.value)}
			>
				<option value="true">{trueLabel}</option>
				<option value="false">{falseLabel}</option>
			</Select>
		</label>
	);
}

function VectorInputs({
	kind,
	axis,
}: {
	kind: "location" | "rotation";
	axis?: "x" | "y" | "z";
}) {
	const controller = usePatchController();
	const axes = axis ? ([axis] as const) : (["x", "y", "z"] as const);
	return (
		<div className="vector-inputs">
			{axes.map((entry) => (
				<NumberField
					key={entry}
					autoFocus={Boolean(axis)}
					label={`${entry.toUpperCase()} ${kind === "location" ? "(m)" : "(°)"}`}
					allowDecimal
					value={
						kind === "location"
							? controller.ui.vector[entry] / 1000
							: controller.ui.vector[entry]
					}
					onChange={(event) =>
						controller.ui.setVector({
							...controller.ui.vector,
							[entry]:
								kind === "location"
									? Math.round(Number(event.target.value) * 1000)
									: Number(event.target.value),
						})
					}
				/>
			))}
		</div>
	);
}

function vectorEditTitle(
	kind: "location" | "rotation",
	axis?: "x" | "y" | "z",
) {
	return axis ? `${kind} ${axis.toUpperCase()}` : kind;
}

function ModeField() {
	const controller = usePatchController();
	const family = controller.data.selectedModeFamily;
	if (!family) return null;
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: Select renders its native control inside this label.
		<label>
			Product / mode
			<Select
				aria-label="Product / mode"
				value={controller.ui.definitionKey}
				onChange={(event) => controller.ui.setDefinitionKey(event.target.value)}
			>
				{family.modes.map((mode) => (
					<option
						value={fixtureDefinitionKey(mode)}
						key={fixtureDefinitionKey(mode)}
					>
						{mode.mode} · {mode.footprint}ch
					</option>
				))}
			</Select>
		</label>
	);
}

export function FixtureAddressDialog() {
	const controller = usePatchController();
	const selected = controller.data.selected;
	if (
		controller.ui.edit !== "address" ||
		controller.ui.editPresentation !== "modal" ||
		controller.ui.pending ||
		!selected
	)
		return null;
	const close = () => cancelEdit(controller);
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer fixture-address-layer">
				<FixtureAddressScreen
					fixture={selected}
					fixtures={controller.data.all}
					initialSplit={controller.ui.editingSplit}
					singleValue={controller.ui.editText}
					splitValues={controller.ui.editSplitDrafts}
					error={controller.ui.editError}
					onSingleValue={controller.ui.setEditText}
					onSplitValues={controller.ui.setEditSplitDrafts}
					onCancel={close}
					onConfirm={() =>
						definitionSplits(selected.definition).length > 1
							? saveSplitEdit(controller)
							: saveEdit(controller)
					}
				/>
			</div>
		</ModalRegistration>
	);
}

function EditError() {
	const error = usePatchController().ui.editError;
	return error ? (
		<ErrorAlert as="p" className="patch-status" role="alert">
			{error}
		</ErrorAlert>
	) : null;
}

function editTitle(
	edit: NonNullable<ReturnType<typeof usePatchController>["ui"]["edit"]>,
) {
	if (edit === "mib") return "MIB";
	if (edit === "masters") return "Masters";
	if (edit === "invert_pan") return "Invert Pan";
	if (edit === "invert_tilt") return "Invert Tilt";
	if (edit === "bracket_angle") return "Bracket angle";
	if (edit === "shaper_angle") return "Shaper angle";
	if (edit === "scenery_colour") return "colour";
	if (edit === "chain") return "chain";
	if (edit === "model_scale") return "scale";
	if (edit === "note") return "note";
	return edit;
}
