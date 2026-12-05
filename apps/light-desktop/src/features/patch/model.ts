import { manualOpticsFromWire, manualOpticsToWire } from "../../api/manualOptics";
import type {
	FixtureDefinition,
	FixtureProfile,
	InstalledFixtureAppearance,
	PatchedFixture,
	SplitPatch,
} from "../../api/types";
import {
	fixtureDefinitionFromProfileMode,
	modeGeometry,
} from "../../components/setup/fixtureProfileModel";
import type {
	PatchFixtureProjection,
	PatchFixtureWrite,
	PatchInstalledFixtureAppearance,
	PatchProfileRevision,
} from "./contracts";

export interface PatchFixtureCandidate {
	input: PatchFixtureWrite;
	fixture: PatchedFixture;
}

export interface NewPatchFixture {
	name: string;
	fixture_number: number | null;
	virtual_fixture_number?: number | null;
	definition: FixtureDefinition;
	universe: number | null;
	address: number | null;
	split_patches?: SplitPatch[];
	layer_id?: string;
	/** Installed stage location in millimetres; defaults to the origin. */
	location?: { x: number; y: number; z: number };
	stage_position_set?: boolean;
	/** Installed rotation in degrees; defaults to no rotation. */
	rotation?: { x: number; y: number; z: number };
}

export type PatchDefinitionResolver = (
	profileId: string,
	profileRevision: number,
	modeId: string,
) => FixtureDefinition | null;

export function createPatchDefinitionResolver(
	definitions: readonly FixtureDefinition[],
): PatchDefinitionResolver {
	const byReference = new Map<string, FixtureDefinition>();
	for (const definition of definitions) {
		const reference = definitionReference(definition);
		if (reference) byReference.set(referenceKey(...reference), definition);
	}
	return (profileId, profileRevision, modeId) =>
		byReference.get(referenceKey(profileId, profileRevision, modeId)) ?? null;
}

export function newPatchFixtureCandidate(
	fixture: NewPatchFixture,
): PatchFixtureCandidate {
	const fixtureId = crypto.randomUUID();
	const splitPatches = fixture.split_patches?.length
		? fixture.split_patches
		: [
				{
					split: primarySplit(fixture.definition),
					universe: fixture.universe,
					address: fixture.address,
				},
			];
	const optimistic: PatchedFixture = {
		fixture_id: fixtureId,
		fixture_number: fixture.fixture_number,
		virtual_fixture_number: fixture.virtual_fixture_number ?? null,
		name: fixture.name,
		definition: fixture.definition,
		universe: fixture.universe,
		address: fixture.address,
		split_patches: splitPatches,
		layer_id: fixture.layer_id ?? "default",
		direct_control: null,
		internal_bindings:
			fixture.definition.profile_snapshot?.patch_policy === "internal"
				? { library: "default", output: "default" }
				: {},
		location: { ...(fixture.location ?? { x: 0, y: 0, z: 0 }) },
		stage_position_set: fixture.stage_position_set ?? (fixture.location !== undefined),
		rotation: { ...(fixture.rotation ?? { x: 0, y: 0, z: 0 }) },
		logical_heads: [],
		multipatch: [],
		group_masters_enabled: true,
		grand_master_enabled: true,
		invert_pan: false,
		invert_tilt: false,
		bracket_angle: 0,
		shaper_angle: null,
		installed_appearance: defaultInstalledFixtureAppearance(),
		move_in_black_enabled: true,
		move_in_black_delay_millis: 0,
		highlight_overrides: {},
		freeze_targets: [],
	};
	return patchedFixtureCandidate(optimistic);
}

export function changedPatchFixtureCandidate(
	fixture: PatchedFixture,
	changes: Partial<PatchedFixture>,
): PatchFixtureCandidate {
	return patchedFixtureCandidate({
		...fixture,
		...changes,
		stage_position_set:
			changes.stage_position_set ??
			(changes.location !== undefined || !!changes.position_master
				? true
				: fixture.stage_position_set ?? false),
	});
}

export function patchedFixtureCandidate(
	fixture: PatchedFixture,
): PatchFixtureCandidate {
	const reference = definitionReference(fixture.definition);
	if (!reference)
		throw new Error(
			"Fixture " +
				(fixture.name || fixture.fixture_id) +
				" has no immutable profile and mode reference",
		);
	const [profileId, profileRevision, modeId] = reference;
	const splitPatches = fixture.split_patches?.length
		? fixture.split_patches
		: [
				{
					split: primarySplit(fixture.definition),
					universe: fixture.universe,
					address: fixture.address,
				},
			];
	return {
		fixture,
		input: {
			fixtureId: fixture.fixture_id,
			fixtureNumber: fixture.fixture_number ?? null,
			virtualFixtureNumber: fixture.virtual_fixture_number ?? null,
			name: fixture.name || fixture.definition.name,
			note: fixture.note,
			profileId,
			profileRevision,
			modeId,
			splitPatches,
			layerId: fixture.layer_id || "default",
			directControl: fixture.direct_control
				? {
						protocol: fixture.direct_control.protocol,
						ipAddress: fixture.direct_control.ip_address,
						port: fixture.direct_control.port,
						httpPort: fixture.direct_control.http_port ?? null,
					}
				: null,
			internalBindings: {
				library: fixture.internal_bindings?.library ?? null,
				output: fixture.internal_bindings?.output ?? null,
			},
			location: fixture.location ?? { x: 0, y: 0, z: 0 },
			stagePositionSet: fixture.stage_position_set ?? false,
			rotation: fixture.rotation ?? { x: 0, y: 0, z: 0 },
			multipatch: (fixture.multipatch ?? []).map((instance) => ({
				id: instance.id,
				name: instance.name,
				splitPatches: instance.split_patches?.length
					? instance.split_patches
					: [
							{
								split: primarySplit(fixture.definition),
								universe: instance.universe,
								address: instance.address,
							},
						],
				location: instance.location,
				stagePositionSet: instance.stage_position_set ?? false,
				rotation: instance.rotation,
				invertPan: instance.invert_pan ?? false,
				invertTilt: instance.invert_tilt ?? false,
				positionCalibration: instance.position_calibration ?? null,
				colorCalibration: instance.color_calibration ?? null,
				bracketAngle: instance.bracket_angle ?? 0,
				shaperAngle: instance.shaper_angle ?? null,
				installedAppearance: patchAppearance(instance.installed_appearance),
				scenerySizeMetres: instance.scenery_size_metres ?? null,
			})),
			groupMastersEnabled: fixture.group_masters_enabled ?? true,
			grandMasterEnabled: fixture.grand_master_enabled ?? true,
			invertPan: fixture.invert_pan ?? false,
			invertTilt: fixture.invert_tilt ?? false,
			positionCalibration: fixture.position_calibration ?? null,
			colorCalibration: fixture.color_calibration ?? null,
			bracketAngle: fixture.bracket_angle ?? 0,
			shaperAngle: fixture.shaper_angle ?? null,
			installedAppearance: patchAppearance(fixture.installed_appearance),
			// Every write carries the scale back, so editing anything else never resets it.
			modelScale: fixture.model_scale ?? null,
			// The same for the Position Reference: a rename must not unhook a lamp from its truss.
			positionMaster: fixture.position_master ?? null,
			moveInBlackEnabled: fixture.move_in_black_enabled ?? true,
			moveInBlackDelayMillis: fixture.move_in_black_delay_millis ?? 0,
			highlightOverrides: Object.entries(fixture.highlight_overrides ?? {}).map(
				([channelId, rawValue]) => ({ channelId, rawValue }),
			),
			// Every write carries the size and options back, so editing anything else never resets them.
			scenerySizeMetres: fixture.scenery_size_metres ?? null,
			sceneryOptions: fixture.scenery_options
				? {
						...(fixture.scenery_options.architecture
							? { architecture: fixture.scenery_options.architecture }
							: {}),
						colourSrgb: fixture.scenery_options.colour_srgb ?? null,
						chainTop: fixture.scenery_options.chain_top ?? null,
						chainBottom: fixture.scenery_options.chain_bottom ?? null,
						handrails: fixture.scenery_options.handrails ?? null,
					}
				: null,
		},
	};
}

/**
 * Builds a complete definition from the exact-revision profile snapshot carried in the patch
 * projection. This is the authoritative fallback when the live fixture library does not hold the
 * revision a fixture was patched at, so programmer-surface readers still see full head parameters,
 * channels, and control actions instead of the parameter-less synthetic definition.
 */
function definitionFromSnapshot(
	profile: PatchProfileRevision,
	modeId: string,
): FixtureDefinition | null {
	const snapshot = profile.profileSnapshot;
	if (!snapshot) return null;
	const mode =
		snapshot.modes.find((candidate) => candidate.id === modeId) ??
		snapshot.modes[0];
	if (!mode) return null;
	try {
		return fixtureDefinitionFromProfileMode(snapshot, mode);
	} catch {
		return null;
	}
}

function withModeCalibration(
	definition: FixtureDefinition,
	profile: PatchProfileRevision,
	modeId: string,
): FixtureDefinition {
	const referencedMode = profile.referencedModes.find((mode) => mode.modeId === modeId);
	const identities = referencedMode?.nativeColorIdentities;
	const identity = referencedMode?.positionCalibrationIdentity;
	const snapshot = profile.profileSnapshot;
	const mode = snapshot?.modes.find((mode) => mode.id === modeId);
	// Never retain an earlier mode's calibration context through a fallback definition.
	const {
		color_calibration_context: _oldContext,
		position_calibration_context: _oldPosition,
		...base
	} = definition;
	const geometry = mode && snapshot ? modeGeometry(snapshot, mode) : null;
	const bindings = mode?.position_physical?.bindings;
	const axes = bindings
		?.filter((binding, index) => bindings.findIndex((other) => other.node_id === binding.node_id) === index)
		.map((binding) => ({
			node_id: binding.node_id,
			role: binding.role,
			name: geometry?.nodes.find((node) => node.id === binding.node_id)?.name ?? "Axis",
		}));
	return {
		...base,
		...(identities?.length && mode
			? { color_calibration_context: { identities, mode } }
			: {}),
		...(identity && axes
			? { position_calibration_context: { identity, axes } }
			: {}),
	};
}

export function projectionToPatchedFixture(
	projection: PatchFixtureProjection,
	profile: PatchProfileRevision,
	resolveDefinition: PatchDefinitionResolver,
	fallback?: PatchedFixture,
): PatchedFixture {
	const definition =
		resolveDefinition(
			projection.profileId,
			projection.profileRevision,
			projection.modeId,
		) ??
		(matchingDefinition(fallback?.definition, projection)
			? fallback?.definition
			: null) ??
		definitionFromSnapshot(profile, projection.modeId) ??
		syntheticDefinition(profile, projection.modeId);
	const primary =
		projection.splitPatches.find((split) => split.split === 1) ??
		projection.splitPatches[0];
	return {
		fixture_id: projection.fixtureId,
		fixture_number: projection.fixtureNumber,
		virtual_fixture_number: projection.virtualFixtureNumber,
		name: projection.name,
		note: projection.note,
		definition: withModeCalibration(definition, profile, projection.modeId),
		universe: primary?.universe ?? null,
		address: primary?.address ?? null,
		split_patches: [...projection.splitPatches],
		layer_id: projection.layerId,
		direct_control: projection.directControl
			? {
					protocol: projection.directControl.protocol,
					ip_address: projection.directControl.ipAddress,
					port: projection.directControl.port,
					http_port: projection.directControl.httpPort ?? null,
				}
			: null,
		internal_bindings: {
			library: projection.internalBindings?.library ?? null,
			output: projection.internalBindings?.output ?? null,
		},
		location: projection.location,
		stage_position_set: projection.stagePositionSet ?? false,
		rotation: projection.rotation,
		logical_heads: projection.logicalHeads.map((head) => ({
			profile_head_id: head.profileHeadId,
			fixture_id: head.fixtureId,
			head_index: head.headIndex,
		})),
		multipatch: projection.multipatch.map((instance) => {
			const instancePrimary =
				instance.splitPatches.find((split) => split.split === 1) ??
				instance.splitPatches[0];
			return {
				id: instance.id,
				name: instance.name,
				universe: instancePrimary?.universe ?? null,
				address: instancePrimary?.address ?? null,
				split_patches: [...instance.splitPatches],
				location: instance.location,
				stage_position_set: instance.stagePositionSet ?? false,
				rotation: instance.rotation,
				invert_pan: instance.invertPan ?? false,
				invert_tilt: instance.invertTilt ?? false,
				position_calibration: instance.positionCalibration ?? null,
				color_calibration: instance.colorCalibration ?? null,
				bracket_angle: instance.bracketAngle ?? 0,
				shaper_angle: instance.shaperAngle ?? null,
				installed_appearance: fixtureAppearance(instance.installedAppearance),
				scenery_size_metres: instance.scenerySizeMetres ?? null,
			};
		}),
		group_masters_enabled: projection.groupMastersEnabled ?? true,
		grand_master_enabled: projection.grandMasterEnabled ?? true,
		invert_pan: projection.invertPan ?? false,
		invert_tilt: projection.invertTilt ?? false,
		position_calibration: projection.positionCalibration ?? null,
		color_calibration: projection.colorCalibration ?? null,
		bracket_angle: projection.bracketAngle ?? 0,
		shaper_angle: projection.shaperAngle ?? null,
		installed_appearance: fixtureAppearance(projection.installedAppearance),
		model_scale: projection.modelScale ?? null,
		position_master: projection.positionMaster ?? null,
		move_in_black_enabled: projection.moveInBlackEnabled,
		move_in_black_delay_millis: projection.moveInBlackDelayMillis,
		highlight_overrides: Object.fromEntries(
			projection.highlightOverrides.map((override) => [
				override.channelId,
				override.rawValue,
			]),
		),
		freeze_targets: (projection.freezeTargets ?? []).map((target) => ({
			fixture_id: target.fixtureId,
			full: target.full,
			families: [...target.families],
		})),
		scenery_size_metres: projection.scenerySizeMetres ?? null,
		scenery_options: projection.sceneryOptions
			? {
					...(projection.sceneryOptions.architecture
						? { architecture: projection.sceneryOptions.architecture }
						: {}),
					colour_srgb: projection.sceneryOptions.colourSrgb ?? null,
					chain_top: projection.sceneryOptions.chainTop ?? null,
					chain_bottom: projection.sceneryOptions.chainBottom ?? null,
					handrails: projection.sceneryOptions.handrails ?? null,
				}
			: null,
	};
}

export function defaultInstalledFixtureAppearance(): InstalledFixtureAppearance {
	return {
		light_source: { type: "profile_default" },
		color_temperature_kelvin: null,
		luminous_output_lumens: null,
		gel: { type: "open_white" },
		shaper_angles_degrees: [0, 0, 0, 0],
	};
}

function patchAppearance(
	appearance: InstalledFixtureAppearance | undefined,
): PatchInstalledFixtureAppearance {
	const resolved = appearance ?? defaultInstalledFixtureAppearance();
	return {
		lightSource: { ...resolved.light_source },
		colorTemperatureKelvin: resolved.color_temperature_kelvin,
		luminousOutputLumens: resolved.luminous_output_lumens,
		gel:
			resolved.gel.type === "built_in"
				? {
						type: "built_in",
						catalogId: resolved.gel.catalog_id,
						entryId: resolved.gel.entry_id,
						embeddedFallback: {
							number: resolved.gel.embedded_fallback.number,
							name: resolved.gel.embedded_fallback.name,
							displaySrgb: resolved.gel.embedded_fallback.display_srgb,
							visualizerSrgb: resolved.gel.embedded_fallback.visualizer_srgb,
						},
					}
				: resolved.gel.type === "custom"
					? {
							type: "custom",
							name: resolved.gel.name,
							colorSrgb: resolved.gel.color_srgb,
							note: resolved.gel.note,
						}
					: { type: "open_white" },
		shaperAnglesDegrees: [...resolved.shaper_angles_degrees],
        ...manualOpticsFromWire(resolved),
	};
}

function fixtureAppearance(
	appearance: PatchInstalledFixtureAppearance | undefined,
): InstalledFixtureAppearance {
	const resolved = appearance ?? patchAppearance(undefined);
	return {
		light_source: { ...resolved.lightSource },
		color_temperature_kelvin: resolved.colorTemperatureKelvin,
		luminous_output_lumens: resolved.luminousOutputLumens,
		gel:
			resolved.gel.type === "built_in"
				? {
						type: "built_in",
						catalog_id: resolved.gel.catalogId,
						entry_id: resolved.gel.entryId,
						embedded_fallback: {
							number: resolved.gel.embeddedFallback.number,
							name: resolved.gel.embeddedFallback.name,
							display_srgb: resolved.gel.embeddedFallback.displaySrgb,
							visualizer_srgb: resolved.gel.embeddedFallback.visualizerSrgb,
						},
					}
				: resolved.gel.type === "custom"
					? {
							type: "custom",
							name: resolved.gel.name,
							color_srgb: resolved.gel.colorSrgb,
							note: resolved.gel.note,
						}
					: { type: "open_white" },
		shaper_angles_degrees: [...resolved.shaperAnglesDegrees],
        ...manualOpticsToWire(resolved),
	};
}

function definitionReference(
	definition: FixtureDefinition,
): [string, number, string] | null {
	const profileId = definition.profile_id ?? definition.profile_snapshot?.id;
	const profileRevision =
		definition.profile_snapshot?.revision ?? definition.revision;
	const modeId =
		definition.mode_id ??
		definition.profile_snapshot?.modes.find(
			(mode) => mode.name === definition.mode,
		)?.id;
	return profileId && modeId ? [profileId, profileRevision, modeId] : null;
}

function referenceKey(
	profileId: string,
	profileRevision: number,
	modeId: string,
) {
	return profileId + ":" + profileRevision + ":" + modeId;
}

function matchingDefinition(
	definition: FixtureDefinition | undefined,
	projection: PatchFixtureProjection,
) {
	const reference = definition && definitionReference(definition);
	return Boolean(
		reference &&
			reference[0] === projection.profileId &&
			reference[1] === projection.profileRevision &&
			reference[2] === projection.modeId,
	);
}

function primarySplit(definition: FixtureDefinition): number {
	return (
		definition.profile_snapshot?.modes.find(
			(mode) => mode.id === definition.mode_id,
		)?.splits[0]?.number ?? 1
	);
}

function syntheticDefinition(
	profile: PatchProfileRevision,
	modeId: string,
): FixtureDefinition {
	const mode =
		profile.referencedModes.find((candidate) => candidate.modeId === modeId) ??
		profile.referencedModes[0];
	if (!mode)
		throw new Error(
			"Patch snapshot profile " + profile.profileId + " has no referenced mode",
		);
	const fixtureProfile: FixtureProfile = {
		schema_version: 2,
		id: profile.profileId,
		revision: profile.profileRevision,
		manufacturer: profile.manufacturer,
		name: profile.name,
		short_name: profile.name,
		fixture_type: profile.fixtureType,
		patch_policy: profile.patchPolicy,
		notes: "",
		photograph_asset: null,
		stage_icon_asset: null,
		model_asset: null,
		physical: {
			width_millimetres: null,
			height_millimetres: null,
			depth_millimetres: null,
			weight_kilograms: null,
			power_watts: null,
		},
		modes: [
			{
				id: mode.modeId,
				name: mode.name,
				notes: "",
				splits: mode.splits.map((split) => ({
					number: split.split,
					footprint: split.footprint,
				})),
				heads: [],
				channels: [],
				color_systems: [],
				control_actions: [],
				geometry: { nodes: [], emitters: [] },
			},
		],
		hazardous: false,
		direct_control_protocols: [],
		signal_loss_policy: { type: "hold_last" },
		reserved_source: null,
	};
	return {
		schema_version: 2,
		id: profile.profileId,
		revision: profile.profileRevision,
		manufacturer: profile.manufacturer,
		device_type: profile.fixtureType,
		name: profile.name,
		model: profile.name,
		mode: mode.name,
		footprint: mode.splits[0]?.footprint ?? 0,
		heads: [],
		color_calibration: null,
		physical: {},
		model_asset: null,
		icon_asset: null,
		hazardous: false,
		direct_control_protocols: [],
		signal_loss_policy: { type: "hold_last" },
		safe_values: {},
		profile_id: profile.profileId,
		mode_id: mode.modeId,
		profile_snapshot: fixtureProfile,
	};
}
