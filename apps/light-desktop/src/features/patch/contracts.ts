import type {
	InstalledColorCalibration,
	InstalledPositionCalibration,
	NativeColorIdentity,
	VenueArchitecture,
} from "@tosklight/patch";
/** Feature-owned Patch models. Serialized wire DTOs are mapped at the API boundary. */
import type { FixtureProfile } from "../../api/types";

export interface PatchSplitAssignment {
	split: number;
	universe: number | null;
	address: number | null;
}

export interface PatchDirectControlEndpoint {
	protocol: "citp";
	ipAddress: string;
	port: number;
	httpPort?: number | null;
}

export interface PatchInternalFixtureBindings {
	library: string | null;
	output: string | null;
}

export interface PatchFixtureLocation {
	x: number;
	y: number;
	z: number;
}

export interface PatchFixtureRotation {
	x: number;
	y: number;
	z: number;
}

export type PatchInstalledLightSource =
	| { type: "profile_default" }
	| { type: "tungsten" }
	| { type: "halogen" }
	| { type: "discharge" }
	| { type: "led" }
	| { type: "fluorescent" }
	| { type: "arc" }
	| { type: "other"; label: string };

export interface PatchGelDefinitionSnapshot {
	number: string;
	name: string;
	displaySrgb: string;
	visualizerSrgb: string;
}

export type PatchGelAssignment =
	| { type: "open_white" }
	| {
			type: "built_in";
			catalogId: string;
			entryId: string;
			embeddedFallback: PatchGelDefinitionSnapshot;
	  }
	| {
			type: "custom";
			name: string;
			colorSrgb: string;
			note: string | null;
	  };

export interface PatchInstalledFixtureAppearance {
	lightSource: PatchInstalledLightSource;
	colorTemperatureKelvin: number | null;
	luminousOutputLumens: number | null;
	gel: PatchGelAssignment;
	shaperAnglesDegrees: [number, number, number, number];
	manualOptics?: { zoomDegrees: number | null; shaperBlades: [number, number, number, number] };
}

export interface PatchMultiPatch {
	id: string;
	name: string;
	splitPatches: readonly PatchSplitAssignment[];
	location: PatchFixtureLocation;
	stagePositionSet?: boolean;
	rotation: PatchFixtureRotation;
	invertPan?: boolean;
	invertTilt?: boolean;
	positionCalibration?: InstalledPositionCalibration | null;
	colorCalibration?: InstalledColorCalibration | null;
	bracketAngle?: number;
	shaperAngle?: number | null;
	installedAppearance?: PatchInstalledFixtureAppearance;
	/** The size this copy of a generated Venue object is placed at, in millimetres; absent keeps its default. */
	scenerySizeMetres?: PatchScenerySize | null;
}

/** A generated Venue object's placed size, in millimetres despite the name, as the wire carries it. */
export interface PatchScenerySize {
	x: number;
	y: number;
	z: number;
}

/** A generated Venue object's colour and a chain's ends; absent choices are the kind's defaults. */
export interface PatchSceneryOptions {
	architecture?: VenueArchitecture | null;
	colourSrgb?: string | null;
	chainTop?: "motor" | "direct" | "steelflex_loop" | null;
	chainBottom?: "direct" | "steelflex_loop" | "motor" | null;
	handrails?: "none" | "left" | "right" | "both" | null;
}

export interface PatchHighlightOverride {
	channelId: string;
	rawValue: number;
}

export interface PatchFixtureWrite {
	fixtureId: string;
	fixtureNumber: number | null;
	virtualFixtureNumber: number | null;
	name: string;
	note?: string | null;
	profileId: string;
	profileRevision: number;
	modeId: string;
	splitPatches: readonly PatchSplitAssignment[];
	layerId: string;
	directControl: PatchDirectControlEndpoint | null;
	internalBindings?: PatchInternalFixtureBindings;
	location: PatchFixtureLocation;
	stagePositionSet?: boolean;
	rotation: PatchFixtureRotation;
	multipatch: readonly PatchMultiPatch[];
	groupMastersEnabled?: boolean;
	grandMasterEnabled?: boolean;
	invertPan?: boolean;
	invertTilt?: boolean;
	positionCalibration?: InstalledPositionCalibration | null;
	colorCalibration?: InstalledColorCalibration | null;
	/** Degrees the mounting bracket is set to, positive nose-down. */
	bracketAngle?: number;
	/** Degrees a fitted shaper or barn-door module is turned to; `null` when none is fitted. */
	shaperAngle?: number | null;
	installedAppearance?: PatchInstalledFixtureAppearance;
	moveInBlackEnabled: boolean;
	moveInBlackDelayMillis: number;
	highlightOverrides: readonly PatchHighlightOverride[];
	/**
	 * The size a generated Venue object is placed at. Absent or `null` while it is at its profile's
	 * default size, and for everything that is not generated. Every write carries it back, so editing
	 * anything else never resets it.
	 */
	scenerySizeMetres?: PatchScenerySize | null;
	/** A generated Venue object's colour and a chain's ends, carried back on every write likewise. */
	sceneryOptions?: PatchSceneryOptions | null;
	/** How many times its built size a placed Venue object is drawn; `null` is its built size. */
	modelScale?: number | null;
	/** The 3D Point this fixture follows, by fixture id; `null` places it against the stage. */
	positionMaster?: string | null;
}

export interface PatchPlacementOverride {
	fixtureId: string;
	universe: number;
	address: number;
}

export type PatchPlacementMode =
	| { type: "consecutive" }
	| {
			type: "operator_overrides";
			overrides: readonly PatchPlacementOverride[];
	  };

export interface PatchPlacementSplit {
	split: number;
	universe: number | null;
	address: number | null;
	mode: PatchPlacementMode;
}

export interface PatchPlacement {
	fixtureIds: readonly string[];
	splits: readonly PatchPlacementSplit[];
}

export interface PatchVectorSpread {
	fixtureIds: readonly string[];
	kind: "location" | "rotation";
	axis: "x" | "y" | "z";
	points: readonly number[];
}

export interface PatchLogicalHead {
	profileHeadId: string | null;
	headIndex: number;
	fixtureId: string;
}

export interface PatchFixtureProjection extends PatchFixtureWrite {
	fixtureRevision: number;
	logicalHeads: readonly PatchLogicalHead[];
	freezeTargets?: readonly PatchFixtureFreezeTarget[];
}

export type PatchFixtureFreezeFamily =
	| "intensity"
	| "color"
	| "position"
	| "beam";

export interface PatchFixtureFreezeTarget {
	fixtureId: string;
	full: boolean;
	families: readonly PatchFixtureFreezeFamily[];
}

export interface PatchModeProjection {
	nativeColorIdentities?: readonly NativeColorIdentity[];
 positionCalibrationIdentity?: import("@tosklight/patch").PositionCalibrationIdentity | null;
	modeId: string;
	name: string;
	splits: readonly { split: number; footprint: number }[];
}

export interface PatchProfileRevision {
	profileId: string;
	profileRevision: number;
	contentDigest: string;
	manufacturer: string;
	name: string;
	fixtureType: string;
	patchPolicy: "dmx" | "visual_only" | "internal";
	referencedModes: readonly PatchModeProjection[];
	/**
	 * Server-resolved parameterized profile snapshot for this exact revision. Programmer-surface
	 * consumers build head parameters, channels, and control actions from it when the live library
	 * lacks the patched revision. Absent (null) on older payloads.
	 */
	profileSnapshot: FixtureProfile | null;
}

export interface PatchChange {
	showId: string;
	showRevision: number;
	patchRevision: number;
	eventSequence: number | null;
	fixtures: readonly PatchFixtureProjection[];
	removedFixtureIds: readonly string[];
	profileRevisions: readonly PatchProfileRevision[];
}

export interface PatchMutationOutcome extends PatchChange {
	requestId: string;
	replayed: boolean;
	changed: boolean;
}

export interface PatchMutation {
	requestId: string;
	fixtures: readonly PatchFixtureWrite[];
	removeFixtureIds: readonly string[];
	placements?: readonly PatchPlacement[];
	vectorSpreads?: readonly PatchVectorSpread[];
}

export type PatchFixturePolicyAction =
	| { type: "group_masters"; controlled: boolean }
	| { type: "grand_master"; controlled: boolean }
	| {
			type: "axis_inversion";
			axis: "pan" | "tilt";
			inverted: boolean;
			multipatchInstanceId: string | null;
	  };

/**
 * One semantic update to one installed physical fixture instance. The session applies the same
 * action optimistically and the server rechecks the supplied show, Patch, and fixture revisions.
 */
export type PatchFixtureUpdateAction =
	| { type: "replace_profile"; profileId: string; profileRevision: number; modeId: string;
		headMapping: Array<{fixtureId: string; targetProfileHeadId: string | null}>;
		rootProgrammingMapping?: Array<{sourceProfileHeadId: string; attribute: string; targetProfileHeadIds: string[]}>;
		/** Consent is bound to the snapshot reviewed in the replacement dialog. */
		expectedShowRevision: number; expectedPatchRevision: number;
	}
	| {
			type: "set_masters";
			groupMastersEnabled: boolean;
			grandMasterEnabled: boolean;
	  }
	| { type: "set_pan_tilt"; invertPan: boolean; invertTilt: boolean }
	| { type: "set_position_calibration"; calibration: InstalledPositionCalibration | null }
	| { type: "set_color_calibration"; calibration: InstalledColorCalibration | null }
	| { type: "set_move_in_black"; enabled: boolean; delayMillis: number }
	| {
			type: "set_location_axis";
			axis: "x" | "y" | "z";
			millimetres: number;
	  }
	| {
			type: "set_rotation_axis";
			axis: "x" | "y" | "z";
			degrees: number;
	  }
	| { type: "set_bracket_angle"; degrees: number }
	| { type: "set_shaper_module_rotation"; degrees: number | null }
	| {
			type: "set_static_shaper_angle";
			element: 1 | 2 | 3 | 4;
			degrees: number;
	  }
	| {
			type: "set_installed_appearance";
			appearance: PatchInstalledFixtureAppearance;
	  };

export interface PatchSnapshot {
	showId: string;
	showRevision: number;
	patchRevision: number;
	cursor: number;
	fixtures: readonly PatchFixtureProjection[];
	profileRevisions: readonly PatchProfileRevision[];
}

export type PatchEventMessage =
	| { type: "ready"; cursor: number }
	| { type: "repaired"; cursor: number }
	| {
			type: "gap";
			afterSequence: number;
			oldestAvailable: number;
			latestSequence: number;
	  }
	| { type: "event"; sequence: number; change: PatchChange }
	| { type: "error"; error: string };

export interface PatchError {
	error: string;
	currentRevision: number | null;
	retryable: boolean;
}
