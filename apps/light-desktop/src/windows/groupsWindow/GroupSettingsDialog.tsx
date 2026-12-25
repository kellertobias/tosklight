import {
	Button,
	ColorPickerField,
	FormLayout,
	MultiValueToggleField,
	IconPickerField,
	TextField,
	NumberField as UiNumberField,
	SelectField as UiSelectField,
} from "@tosklight/ui";
import { WindowSettings } from "@tosklight/ui/window-kit";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import type { GroupMasterMode } from "../../api/types";
import type { GroupManagementOperation } from "../../features/groupManagement/contracts";
import { useGroupManagement } from "../../features/groupManagement/GroupManagementProvider";
import type { ResolvedSpatialMapping } from "../../features/spatialMapping/contracts";
import { PhaseOrderPreview } from "../../features/spatialMapping/PhaseOrderPreview";
import { ProjectionStagePreview } from "../../features/spatialMapping/ProjectionStagePreview";
import type { ProjectionKind } from "../../features/spatialMapping/contracts";
import {
	PROJECTION_KINDS,
	PROJECTION_PRESETS,
	projectionFields,
	projectionKind,
	supportsPreset,
	withProjectionKind,
} from "../../features/spatialMapping/projectionKinds";
import type { Group } from "./model";
import { plainEnter, useGroupSettingsEnter } from "./useGroupSettingsEnter";
import {
	defaultSpatialMapping,
	projectionForPreset,
	resolveMappingPresentation,
	type SpatialSelectionMapping,
	type SpatialSelectionShape,
	storedMapping,
	validateSpatialMapping,
} from "./spatialMapping";

const EMPTY_NAME = "Group name must not be empty.";

export function GroupSettingsDialog({
	group,
	groups,
	onClose,
}: {
	group: Group;
	groups: readonly Group[];
	onClose: () => void;
}) {
	const [name, setName] = useState(group.body.name ?? `Group ${group.id}`);
	const [color, setColor] = useState(group.body.color ?? "#718596");
	const [icon, setIcon] = useState(group.body.icon ?? "◇");
	const {
		groupManagement,
		saving,
		status,
		setStatus,
		mappingPresentation,
		mapping,
		masterMode,
		resolvedSpatial,
		saveSetting,
		changed,
	} = useGroupSettingsAuthority(group, groups);

	const [saved, setSaved] = useState({ name, color, icon });
	const hasChanges = (next: typeof saved) =>
		next.name !== saved.name ||
		next.color !== saved.color ||
		next.icon !== saved.icon;
	const saveProperties = async (next: typeof saved) => {
		const name = next.name.trim();
		if (!name) return setStatus(EMPTY_NAME);
		if (!hasChanges(next)) return;
		if (
			await saveSetting({
				type: "update_properties",
				properties: { ...next, name },
			})
		)
			setSaved(next);
	};
	const statusRef = useGroupSettingsEnter({
		saving,
		status,
		changed,
		dirty: hasChanges({ name, color, icon }),
		onClose,
		save: () => void saveProperties({ name, color, icon }),
	});

	const commitMapping = async (next: SpatialSelectionMapping | null) => {
		const validation = next ? validateSpatialMapping(next) : null;
		if (validation) return setStatus(validation);
		await saveSetting(
			next
				? { type: "set_spatial_mapping", mapping: next }
				: { type: "remove_spatial_mapping" },
		);
	};

	const editingUnavailable = !groupManagement
		? "Spatial mapping editing is unavailable until the revisioned Group mapping action is connected."
		: null;
	const displayedMapping = mapping ?? mappingPresentation.mapping;
	const commonPanelProps = {
		mappingPresentation,
		displayedMapping,
		resolvedSpatial,
		saving,
		hasManagement: Boolean(groupManagement),
		commitMapping,
	};

	return (
		<GroupSettingsWindow
			group={group}
			onClose={onClose}
			name={name}
			color={color}
			icon={icon}
			saving={saving}
			saveStatus={
				<p ref={statusRef} className="group-settings-status" role="status">
					{saving ? "Saving…" : (status ?? "")}
				</p>
			}
			setName={(next) => {
				setName(next);
				if (status === EMPTY_NAME && next.trim()) setStatus(null);
			}}
			setColor={setColor}
			setIcon={setIcon}
			saveProperties={saveProperties}
			commonPanelProps={commonPanelProps}
			editingUnavailable={editingUnavailable}
			masterPanel={
				<GroupMasterSettingsPanel
					mode={masterMode}
					saving={saving}
					editable={Boolean(groupManagement)}
					onChange={(mode) =>
						void saveSetting({ type: "set_master_mode", mode })
					}
				/>
			}
		/>
	);
}

function useGroupSettingsAuthority(group: Group, groups: readonly Group[]) {
	const groupManagement = useGroupManagement();
	const [status, setStatus] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [changed, setChanged] = useState(false);
	const pending = useRef(false);
	const [expectedRevision, setExpectedRevision] = useState(group.revision);
	const [expectedShowRevision, setExpectedShowRevision] = useState<
		number | null
	>(null);
	const [masterMode, setMasterMode] = useState<GroupMasterMode>(
		group.body.group_master_mode ?? "htp",
	);
	const [mappingPresentation, setMappingPresentation] = useState(() =>
		resolveMappingPresentation(group, groups),
	);
	const [mapping, setMapping] = useState<SpatialSelectionMapping | null>(() =>
		mappingPresentation.type === "local" ? mappingPresentation.mapping : null,
	);
	const [resolvedSpatial, setResolvedSpatial] =
		useState<ResolvedSpatialMapping | null>(null);
	const refreshSettings = useCallback(async () => {
		if (!groupManagement) return null;
		const snapshot = await groupManagement.settings(group.id).catch(() => null);
		if (!snapshot) return null;
		setExpectedRevision(snapshot.group.revision);
		setExpectedShowRevision(snapshot.showRevision);
		setMasterMode(snapshot.group.object.body.group_master_mode ?? "htp");
		setResolvedSpatial(snapshot.resolvedSpatial);
		setMappingPresentation(
			resolvedMappingPresentation(snapshot.resolvedSpatial),
		);
		setMapping(
			snapshot.resolvedSpatial.mapping_provenance.type === "local"
				? storedMapping(snapshot.group.object.body)
				: null,
		);
		return snapshot;
	}, [group.id, groupManagement]);
	useEffect(() => {
		void refreshSettings();
	}, [refreshSettings]);
	const saveSetting = async (operation: GroupManagementOperation) => {
		if (pending.current) return false;
		if (!groupManagement) {
			setStatus("Group settings are unavailable. Reconnect and retry.");
			return false;
		}
		pending.current = true;
		setSaving(true);
		setStatus("Saving Group settings…");
		try {
			const authority =
				expectedShowRevision == null ? await refreshSettings() : null;
			const showRevision = authority?.showRevision ?? expectedShowRevision;
			if (showRevision == null) {
				setStatus("Authoritative Group settings are still loading.");
				return false;
			}
			// Show a projection kind change immediately, then reconcile with authority.
			const spatial =
				operation.type === "set_spatial_mapping" ||
				operation.type === "remove_spatial_mapping";
			if (operation.type === "set_spatial_mapping")
				setMapping(operation.mapping);
			const outcome = await groupManagement
				.manage({
					objectId: group.id,
					expectedObjectRevision: authority?.group.revision ?? expectedRevision,
					expectedShowRevision: showRevision,
					operation,
				})
				.catch(() => null);
			if (!outcome) {
				const current = await refreshSettings();
				setStatus(
					current
						? "Change was not accepted. Group settings were reloaded. Review and retry."
						: "Change was not accepted. Reopen Group settings and retry.",
				);
				return false;
			}
			setExpectedRevision(outcome.group.revision);
			setExpectedShowRevision(outcome.showRevision);
			if (operation.type === "set_master_mode")
				setMasterMode(outcome.group.object.body.group_master_mode ?? "htp");
			if (spatial) await refreshSettings();
			setChanged(true);
			setStatus(outcome.persistenceWarning ?? null);
			return !outcome.persistenceWarning;
		} finally {
			pending.current = false;
			setSaving(false);
		}
	};
	return {
		groupManagement,
		saving,
		status,
		setStatus,
		mappingPresentation,
		mapping,
		masterMode,
		resolvedSpatial,
		saveSetting,
		changed,
	};
}

function GroupSettingsWindow({
	group,
	onClose,
	name,
	color,
	icon,
	saving,
	saveStatus,
	setName,
	setColor,
	setIcon,
	saveProperties,
	commonPanelProps,
	editingUnavailable,
	masterPanel,
}: {
	group: Group;
	onClose(): void;
	name: string;
	color: string;
	icon: string;
	saving: boolean;
	saveStatus: ReactNode;
	setName(value: string): void;
	setColor(value: string): void;
	setIcon(value: string): void;
	saveProperties(next: {
		name: string;
		color: string;
		icon: string;
	}): Promise<void>;
	commonPanelProps: MappingPanelProps;
	editingUnavailable: string | null;
	masterPanel: ReactNode;
}) {
	return (
		<WindowSettings
			title={`Group ${group.id} settings`}
			onClose={onClose}
			tabs={[
				{
					id: "general",
					label: "General",
					content: (
						<GeneralSettingsPanel
							name={name}
							color={color}
							icon={icon}
							saving={saving}
							setName={setName}
							setColor={setColor}
							setIcon={setIcon}
							save={saveProperties}
						/>
					),
				},
				{
					id: "master",
					label: "Master",
					content: masterPanel,
				},
				{
					id: "projection",
					label: "Projection",
					content: (
						<ProjectionSettingsPanel
							{...commonPanelProps}
							editingUnavailable={editingUnavailable}
						/>
					),
				},
				{
					id: "phase",
					label: "Phase",
					content: <PhaseSettingsPanel {...commonPanelProps} />,
				},
			].map((tab) => ({
				...tab,
				content: (
					<>
						{tab.content}
						{saveStatus}
					</>
				),
			}))}
		/>
	);
}

function GroupMasterSettingsPanel({
	mode,
	saving,
	editable,
	onChange,
}: {
	mode: GroupMasterMode;
	saving: boolean;
	editable: boolean;
	onChange(mode: GroupMasterMode): void;
}) {
	return (
		<section className="group-settings-panel group-settings-general">
			<MultiValueToggleField
				label="Group Master mode"
				value={mode}
				options={[
					{ value: "htp", label: "HTP" },
					{ value: "lotp", label: "LoTP" },
				]}
				onChange={(next) => {
					if (next !== mode) onChange(next);
				}}
				disabled={!editable || saving}
				description="HTP uses the highest HTP master level. LoTP limits the master level on this Group’s fixtures. The lowest LoTP limit wins. Every Playback assigned to the Group shares this setting."
			/>
		</section>
	);
}

function GeneralSettingsPanel({
	name,
	color,
	icon,
	saving,
	setName,
	setColor,
	setIcon,
	save,
}: {
	name: string;
	color: string;
	icon: string;
	saving: boolean;
	setName(value: string): void;
	setColor(value: string): void;
	setIcon(value: string): void;
	save(next: { name: string; color: string; icon: string }): Promise<void>;
}) {
	return (
		<section className="group-settings-panel group-settings-general">
			<fieldset disabled={saving} className="group-general-fields">
				<FormLayout labelPlacement="side">
					<TextField
						label="Group name"
						clearable
						autoFocus
						value={name}
						onChange={(event) => setName(event.target.value)}
						onBlur={() => void save({ name, color, icon })}
					/>
					<ColorPickerField
						label="Color"
						value={color}
						onChange={(next) => {
							setColor(next);
							void save({ name, color: next, icon });
						}}
					/>
					<IconPickerField
						label="Icon"
						value={icon}
						onChange={(next) => {
							setIcon(next);
							void save({ name, color, icon: next });
						}}
					/>
				</FormLayout>
			</fieldset>
		</section>
	);
}

interface MappingPanelProps {
	mappingPresentation: ReturnType<typeof resolveMappingPresentation>;
	displayedMapping: SpatialSelectionMapping | null;
	resolvedSpatial: ResolvedSpatialMapping | null;
	saving: boolean;
	hasManagement: boolean;
	commitMapping(next: SpatialSelectionMapping | null): Promise<void>;
}

/**
 * Two sections side by side: the preview on the left, everything that is set on the right.
 *
 * Mapping ownership is not offered here. Opening a Group's Projection is asking to set this
 * Group's projection, so the first edit takes ownership on its own, and the operator is never
 * asked to press a button before the numbers do anything.
 */
function ProjectionSettingsPanel(
	props: MappingPanelProps & { editingUnavailable: string | null },
) {
	const {
		displayedMapping,
		saving,
		commitMapping,
		editingUnavailable,
		hasManagement,
	} = props;
	// An inherited mapping is edited by making it this Group's own, which is what changing it
	// means. Until there is one to copy, the first edit starts from the default.
	const editable = displayedMapping ?? defaultSpatialMapping();
	return (
		<section className="group-settings-panel group-settings-split">
			<div className="group-settings-visual" aria-label="Projection preview">
				<h3>Projection preview</h3>
				<ProjectionStagePreview projection={editable.projection} />
				<small>Drag to orbit</small>
			</div>
			<div className="group-settings-controls">
				{editingUnavailable && <p role="note">{editingUnavailable}</p>}
				<ProjectionEditor
					mapping={editable}
					disabled={!hasManagement || saving}
					onChange={(next) => void commitMapping(next)}
				/>
			</div>
		</section>
	);
}

function PhaseSettingsPanel({
	displayedMapping,
	resolvedSpatial,
	saving,
	hasManagement,
	commitMapping,
}: MappingPanelProps) {
	return (
		<section className="group-settings-panel group-settings-split">
			<div className="group-settings-visual" aria-label="Phase preview">
				<h3>Phase preview</h3>
				{!displayedMapping ? (
					<p className="phase-order-empty">
						Source order is active. Choose Grid, Radial, or Radar to preview
						spatial ranks.
					</p>
				) : resolvedSpatial ? (
					<PhaseOrderPreview
						positions={resolvedSpatial.projected_positions}
						ranks={resolvedSpatial.ranks}
						rankCount={resolvedSpatial.rank_count}
						unplaced={resolvedSpatial.warnings.length}
					/>
				) : (
					<p className="phase-order-empty">
						Loading authoritative spatial ranks…
					</p>
				)}
			</div>
			<div className="group-settings-controls">
				<PhaseEditor
					mapping={displayedMapping}
					disabled={!hasManagement || saving}
					onChange={(next) => void commitMapping(next)}
				/>
			</div>
		</section>
	);
}

function ProjectionEditor({
	mapping,
	disabled,
	onChange,
}: {
	mapping: SpatialSelectionMapping;
	disabled: boolean;
	onChange: (mapping: SpatialSelectionMapping) => void;
}) {
	// The same editor the Dynamics projection tab uses, so a Group and the Dynamics that
	// inherit from it are configured the same way.
	const projection = mapping.projection;
	const kind = projectionKind(projection);
	const fields = projectionFields(projection);
	const positionFields = fields.filter((field) =>
		field.key.startsWith("position-"),
	);
	const directionFields = fields.filter(
		(field) => !field.key.startsWith("position-"),
	);
	const updateProjection = (next: SpatialSelectionMapping["projection"]) =>
		onChange({ ...mapping, projection: next });
	return (
		<fieldset
			disabled={disabled}
			className="group-mapping-fields group-projection-fields"
		>
			<legend>Projection</legend>
			<MultiValueToggleField
				className="group-projection-kinds"
				label="Projection"
				value={kind}
				options={PROJECTION_KINDS.map(({ value, label }) => ({ value, label }))}
				onChange={(next) =>
					updateProjection(
						withProjectionKind(projection, next as ProjectionKind),
					)
				}
			/>
			<div className="group-vector-fields">
				{supportsPreset(projection) ? (
					<fieldset className="group-vector-column group-preset-fields">
						<legend>Presets</legend>
						<div className="group-projection-presets">
							{PROJECTION_PRESETS.map(({ value, label }) => (
								<Button
									key={value}
									aria-pressed={projection.preset === value}
									onClick={() =>
										updateProjection({
											...projectionForPreset(value),
											anchor: projection.anchor,
										})
									}
								>
									{label}
								</Button>
							))}
						</div>
					</fieldset>
				) : positionFields.length > 0 ? (
					<fieldset className="group-vector-column group-position-fields">
						<legend>Position</legend>
						{positionFields.map((field) => (
							<NumberField
								key={`${kind}-${field.key}`}
								label={field.label}
								unit={field.unit}
								value={field.value}
								showStepButtons={false}
								onCommit={(value) => updateProjection(field.apply(value))}
							/>
						))}
					</fieldset>
				) : null}
				<fieldset className="group-vector-column group-direction-fields">
					<legend>Direction</legend>
					{directionFields.map((field) => (
						<NumberField
							key={`${kind}-${field.key}`}
							label={field.label}
							unit={field.unit}
							value={field.value}
							angle={field.unit === "°"}
							onCommit={(value) => updateProjection(field.apply(value))}
						/>
					))}
				</fieldset>
			</div>
			<p className="group-mapping-help">
				{PROJECTION_KINDS.find((entry) => entry.value === kind)?.detail}
			</p>
		</fieldset>
	);
}

const PHASE_SHAPE_OPTIONS = [
	{ value: "grid", label: "Grid" },
	{ value: "radial", label: "Radial" },
	{ value: "radar", label: "Radar" },
];

function PhaseEditor({
	mapping,
	disabled,
	onChange,
}: {
	mapping: SpatialSelectionMapping | null;
	disabled: boolean;
	onChange: (mapping: SpatialSelectionMapping) => void;
}) {
	const updateShape = (shape: SpatialSelectionShape) =>
		onChange({ ...(mapping ?? defaultSpatialMapping()), shape });
	// A Group has only these three persisted shapes. No mapping means source order;
	// independent local toggle state would misrepresent both saved and refreshed authority.
	const activeShape = mapping?.shape;
	return (
		<fieldset
			disabled={disabled}
			className="group-mapping-fields group-phase-fields"
		>
			<legend>Phase ordering</legend>
			<MultiValueToggleField
				className="group-shape-choices"
				label="Ordering mode"
				value={activeShape?.type ?? ""}
				options={PHASE_SHAPE_OPTIONS}
				onChange={(type) => {
					if (type === activeShape?.type) return;
					if (type === "grid" || type === "radial" || type === "radar")
						updateShape(defaultShape(type));
				}}
			/>
			{!activeShape ? (
				<div className="group-phase-no-settings">
					<strong>Selection Order</strong>
					<p>
						Uses the Group's source order. No spatial mapping is stored or
						inherited.
					</p>
				</div>
			) : (
				<>
					<p className="group-mapping-help">
						Orders the projected plane for every Dynamic inheriting from this
						Group. Linear and Random order a Dynamic's own targets, so they are
						set per Dynamic rather than here.
					</p>
					<FormLayout labelPlacement="top">
						{activeShape.type === "grid" && (
							<div className="group-phase-row">
								<NumberField
									label="Grid angle"
									labelPlacement="top"
									unit="°"
									value={activeShape.angle_degrees}
									onCommit={(angle_degrees) =>
										updateShape({ ...activeShape, angle_degrees })
									}
								/>
								<SelectField
									label="Rank direction"
									labelPlacement="top"
									value={activeShape.direction}
									options={[
										["ascending", "Ascending"],
										["descending", "Descending"],
									]}
									onChange={(direction) =>
										updateShape({
											...activeShape,
											direction: direction as "ascending" | "descending",
										})
									}
								/>
							</div>
						)}
						{activeShape.type !== "grid" && (
							<div className="group-phase-row">
								<NumberField
									label="Centre U"
									labelPlacement="top"
									value={activeShape.center_u}
									onCommit={(center_u) =>
										updateShape({ ...activeShape, center_u })
									}
								/>
								<NumberField
									label="Centre V"
									labelPlacement="top"
									value={activeShape.center_v}
									onCommit={(center_v) =>
										updateShape({ ...activeShape, center_v })
									}
								/>
							</div>
						)}
						{activeShape.type === "radial" && (
							<div className="group-phase-row group-phase-single">
								<SelectField
									label="Radial direction"
									labelPlacement="top"
									value={activeShape.direction}
									options={[
										["outward", "Outward"],
										["inward", "Inward"],
									]}
									onChange={(direction) =>
										updateShape({
											...activeShape,
											direction: direction as "outward" | "inward",
										})
									}
								/>
							</div>
						)}
						{activeShape.type === "radar" && (
							<div className="group-phase-row">
								<NumberField
									label="Start angle"
									labelPlacement="top"
									unit="°"
									value={activeShape.start_angle_degrees}
									onCommit={(start_angle_degrees) =>
										updateShape({ ...activeShape, start_angle_degrees })
									}
								/>
								<SelectField
									label="Sweep"
									labelPlacement="top"
									value={activeShape.sweep}
									options={[
										["clockwise", "Clockwise"],
										["counter_clockwise", "Counter-clockwise"],
									]}
									onChange={(sweep) =>
										updateShape({
											...activeShape,
											sweep: sweep as "clockwise" | "counter_clockwise",
										})
									}
								/>
							</div>
						)}
					</FormLayout>
				</>
			)}
		</fieldset>
	);
}

function NumberField({
	label,
	value,
	unit,
	angle = false,
	showStepButtons = angle,
	labelPlacement = "side",
	onCommit,
}: {
	label: string;
	value: number;
	unit?: string;
	angle?: boolean;
	showStepButtons?: boolean;
	labelPlacement?: "side" | "top";
	onCommit: (value: number) => void;
}) {
	// A rejected Enter keeps the typed number available for correction. Ordinary
	// blur and pad edits continue to reconcile from the authoritative mapping.
	const [draft, setDraft] = useState<string | null>(null);
	const [error, setError] = useState<string>();
	const commit = (text: string, keepDraft = false) => {
		setDraft(keepDraft ? text : null);
		const number = text === "" ? Number.NaN : Number(text);
		if (number !== value) onCommit(number);
	};
	return (
		<UiNumberField
			key={`${label}-${value}`}
			className="group-number-input"
			label={label}
			labelPlacement={labelPlacement}
			unit={unit}
			defaultValue={draft ?? value}
			error={error}
			onChange={() => setError(undefined)}
			allowDecimal
			showStepButtons={showStepButtons}
			step={angle ? 45 : undefined}
			stepBehavior={angle ? "snap" : undefined}
			wrapStepAtBounds={angle}
			min={angle ? -180 : undefined}
			max={angle ? 180 : undefined}
			onStepCommit={commit}
			onKeyboardCommit={commit}
			onBlur={(event) => commit(event.currentTarget.value)}
			onKeyDown={(event) => {
				if (
					!plainEnter(event.nativeEvent) ||
					event.currentTarget.closest("[inert]")
				)
					return;
				const text = event.currentTarget.value;
				if (
					!text ||
					!Number.isFinite(Number(text)) ||
					(angle && Math.abs(Number(text)) > 180)
				) {
					event.preventDefault();
					setError(
						angle
							? "Enter an angle from -180° to 180°."
							: "Enter a finite number.",
					);
					return;
				}
				commit(text, true);
			}}
		/>
	);
}

function SelectField({
	label,
	value,
	options,
	labelPlacement = "side",
	onChange,
}: {
	label: string;
	value: string;
	options: Array<[string, string]>;
	labelPlacement?: "side" | "top";
	onChange: (value: string) => void;
}) {
	return (
		<UiSelectField
			className="group-select-field"
			label={label}
			labelPlacement={labelPlacement}
			ariaLabel={label}
			value={value}
			options={options.map(([option, title]) => ({
				value: option,
				label: title,
			}))}
			onChange={onChange}
		/>
	);
}

function resolvedMappingPresentation(
	resolved: ResolvedSpatialMapping,
): ReturnType<typeof resolveMappingPresentation> {
	const mapping = resolved.effective_mapping ?? null;
	switch (resolved.mapping_provenance.type) {
		case "local":
			return mapping
				? { type: "local", label: "Local override", mapping }
				: { type: "none", label: "Mapping: None", mapping: null };
		case "inherited":
			return mapping
				? {
						type: "inherited",
						label: `Inherited from ${resolved.mapping_provenance.source_group_ids
							.map((id) => `Group ${id}`)
							.join(" · ")}`,
						mapping,
						sourceGroupIds: resolved.mapping_provenance.source_group_ids,
					}
				: { type: "none", label: "Mapping: None", mapping: null };
		case "mixed_source_mappings":
			return {
				type: "mixed",
				label: "Mixed source mappings — source order",
				mapping: null,
			};
		case "none":
			return { type: "none", label: "Mapping: None", mapping: null };
	}
}

function defaultShape(
	type: SpatialSelectionShape["type"],
): SpatialSelectionShape {
	if (type === "radial")
		return { type, center_u: 0, center_v: 0, direction: "outward" };
	if (type === "radar")
		return {
			type,
			center_u: 0,
			center_v: 0,
			start_angle_degrees: 0,
			sweep: "clockwise",
		};
	return { type, angle_degrees: 0, direction: "ascending" };
}
