import { manualOpticsFromWire } from "./manualOptics";
import type {
	PatchDirectControlEndpoint as FeatureDirectControlEndpoint,
	PatchFixtureProjection as FeatureFixtureProjection,
	PatchInstalledFixtureAppearance as FeatureInstalledFixtureAppearance,
	PatchError as FeaturePatchError,
	PatchSnapshot as FeaturePatchSnapshot,
	PatchProfileRevision as FeatureProfileRevision,
	PatchChange,
	PatchEventMessage,
	PatchMutationOutcome,
} from "../features/patch/contracts";
import type {
	PatchDelta,
	PatchFixtureProjection,
	PatchInstalledFixtureAppearance,
	PatchProfileRevisionProjection,
} from "./generated/light-wire";
import {
	validatePatchErrorResponse,
	validatePatchEventServerMessage,
	validatePatchFixturesOutcome,
	validatePatchSnapshot,
} from "./patchWireValidation";
import type { FixtureProfile } from "./types";
import { WireValidationError } from "./wireValidation";

export function decodePatchSnapshot(value: unknown): FeaturePatchSnapshot {
	const snapshot = validatePatchSnapshot(value);
	return {
		showId: snapshot.show_id,
		showRevision: snapshot.show_revision,
		patchRevision: snapshot.patch_revision,
		cursor: snapshot.cursor.sequence,
		fixtures: snapshot.fixtures.map(mapFixtureProjection),
		profileRevisions: snapshot.profile_revisions.map(mapProfileRevision),
	};
}

export function decodePatchFixturesOutcome(
	value: unknown,
): PatchMutationOutcome {
	const outcome = validatePatchFixturesOutcome(value);
	return {
		requestId: outcome.request_id,
		replayed: outcome.replayed,
		changed: outcome.changed,
		...mapChange(outcome),
	};
}

export function decodePatchErrorResponse(value: unknown): FeaturePatchError {
	const error = validatePatchErrorResponse(value);
	return {
		error: error.error,
		currentRevision: error.current_revision ?? null,
		retryable: error.retryable,
	};
}

export function decodePatchEventServerMessage(
	value: unknown,
): PatchEventMessage {
	const message = validatePatchEventServerMessage(value);
	switch (message.type) {
		case "ready":
		case "repaired":
			return { type: message.type, cursor: message.cursor.sequence };
		case "gap":
			return {
				type: "gap",
				afterSequence: message.gap.after_sequence,
				oldestAvailable: message.gap.oldest_available,
				latestSequence: message.gap.latest_sequence,
			};
		case "event": {
			if (message.event.payload.type !== "show_patch_changed")
				throw new WireValidationError(
					"$.event.payload.type",
					"show_patch_changed",
					message.event.payload.type,
				);
			return {
				type: "event",
				sequence: message.event.sequence,
				change: mapChange(message.event.payload.delta),
			};
		}
		case "error":
			return { type: "error", error: message.error };
	}
}

function mapChange(delta: PatchDelta): PatchChange {
	return {
		showId: delta.show_id,
		showRevision: delta.show_revision,
		patchRevision: delta.patch_revision,
		eventSequence: delta.event_sequence ?? null,
		fixtures: delta.fixtures.map(mapFixtureProjection),
		removedFixtureIds: [...delta.removed_fixture_ids],
		profileRevisions: delta.profile_revisions.map(mapProfileRevision),
	};
}

function mapFixtureProjection(
	fixture: PatchFixtureProjection,
): FeatureFixtureProjection {
	return {
		fixtureId: fixture.fixture_id,
		fixtureRevision: fixture.fixture_revision,
		fixtureNumber: fixture.fixture_number,
		virtualFixtureNumber: fixture.virtual_fixture_number,
		name: fixture.name,
		profileId: fixture.profile_id,
		profileRevision: fixture.profile_revision,
		modeId: fixture.mode_id,
		splitPatches: fixture.split_patches.map((split) => ({ ...split })),
		layerId: fixture.layer_id,
		directControl: mapDirectControl(fixture.direct_control),
		internalBindings: {
			library: fixture.internal_bindings?.library ?? null,
			output: fixture.internal_bindings?.output ?? null,
		},
		location: { ...fixture.location },
		stagePositionSet: fixture.stage_position_set,
		rotation: { ...fixture.rotation },
		note: fixture.note,
		logicalHeads: fixture.logical_heads.map((head) => ({
			profileHeadId: head.profile_head_id,
			headIndex: head.head_index,
			fixtureId: head.fixture_id,
		})),
		multipatch: fixture.multipatch.map((instance) => ({
			id: instance.id,
			name: instance.name,
			splitPatches: instance.split_patches.map((split) => ({ ...split })),
			location: { ...instance.location },
			stagePositionSet: instance.stage_position_set,
			rotation: { ...instance.rotation },
			invertPan: instance.invert_pan,
			invertTilt: instance.invert_tilt,
			positionCalibration: instance.position_calibration ?? null,
			colorCalibration: instance.color_calibration ?? null,
			bracketAngle: instance.bracket_angle,
			shaperAngle: instance.shaper_angle,
			installedAppearance: mapInstalledAppearance(
				instance.installed_appearance,
			),
			scenerySizeMetres: mapScenerySize(instance.scenery_size_metres),
		})),
		groupMastersEnabled: fixture.group_masters_enabled,
		grandMasterEnabled: fixture.grand_master_enabled,
		invertPan: fixture.invert_pan,
		invertTilt: fixture.invert_tilt,
		positionCalibration: fixture.position_calibration ?? null,
		colorCalibration: fixture.color_calibration ?? null,
		bracketAngle: fixture.bracket_angle,
		shaperAngle: fixture.shaper_angle,
		installedAppearance: mapInstalledAppearance(fixture.installed_appearance),
		modelScale: fixture.model_scale ?? null,
		positionMaster: fixture.position_master ?? null,
		moveInBlackEnabled: fixture.move_in_black_enabled,
		moveInBlackDelayMillis: fixture.move_in_black_delay_millis,
		highlightOverrides: fixture.highlight_overrides.map((override) => ({
			channelId: override.channel_id,
			rawValue: override.raw_value,
		})),
		freezeTargets: (fixture.freeze_targets ?? []).map((target) => ({
			fixtureId: target.fixture_id,
			full: target.full,
			families: [...target.families],
		})),
		scenerySizeMetres: mapScenerySize(fixture.scenery_size_metres),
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
	};
}

/** A generated Venue object's placed size, or `null` while it keeps its profile's default. */
function mapScenerySize(
	size: PatchFixtureProjection["scenery_size_metres"],
): FeatureFixtureProjection["scenerySizeMetres"] {
	return size ? { ...size } : null;
}

function mapInstalledAppearance(
	appearance: PatchInstalledFixtureAppearance,
): FeatureInstalledFixtureAppearance {
	return {
		lightSource: { ...appearance.light_source },
		colorTemperatureKelvin: appearance.color_temperature_kelvin ?? null,
		luminousOutputLumens: appearance.luminous_output_lumens ?? null,
		gel:
			appearance.gel.type === "built_in"
				? {
						type: "built_in",
						catalogId: appearance.gel.catalog_id,
						entryId: appearance.gel.entry_id,
						embeddedFallback: {
							number: appearance.gel.embedded_fallback.number,
							name: appearance.gel.embedded_fallback.name,
							displaySrgb: appearance.gel.embedded_fallback.display_srgb,
							visualizerSrgb: appearance.gel.embedded_fallback.visualizer_srgb,
						},
					}
				: appearance.gel.type === "custom"
					? {
							type: "custom",
							name: appearance.gel.name,
							colorSrgb: appearance.gel.color_srgb,
							note: appearance.gel.note ?? null,
						}
					: { type: "open_white" },
		shaperAnglesDegrees: [...appearance.shaper_angles_degrees],
        ...manualOpticsFromWire(appearance),
	};
}

function mapDirectControl(
	endpoint: PatchFixtureProjection["direct_control"],
): FeatureDirectControlEndpoint | null {
	return endpoint
		? {
				protocol: endpoint.protocol,
				ipAddress: endpoint.ip_address,
				port: endpoint.port,
				httpPort: endpoint.http_port ?? null,
			}
		: null;
}

function mapProfileRevision(
	profile: PatchProfileRevisionProjection,
): FeatureProfileRevision {
	return {
		profileId: profile.profile_id,
		profileRevision: profile.profile_revision,
		contentDigest: profile.content_digest,
		manufacturer: profile.manufacturer,
		name: profile.name,
		fixtureType: profile.fixture_type,
		patchPolicy: profile.patch_policy,
		referencedModes: profile.referenced_modes.map((mode) => ({
			nativeColorIdentities: mode.native_color_identities ?? [],
			positionCalibrationIdentity: mode.position_calibration_identity ?? null,
			modeId: mode.mode_id,
			name: mode.name,
			splits: mode.splits.map((split) => ({ ...split })),
		})),
		profileSnapshot:
			(profile.profile_snapshot as FixtureProfile | undefined) ?? null,
	};
}
