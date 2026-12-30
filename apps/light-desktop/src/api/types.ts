import type { ReplacementProgramProjection } from "./types/replacementProjection";
export type {
	ReplacementProgramProjection,
	ReplacementProfileContext,
	ReplacementHeadTarget,
} from "./types/replacementProjection";
import type { PresetFamily } from "../presetFamilies";
import type { GroupSpatialSelectionMapping } from "./generated/light-wire";
import type { ShowEntry } from "./types/desk";

export type {
	CommandPoolTapProjection,
	DynamicActivationPolicyProjection,
	DynamicDefinitionProjection,
	DynamicDefinitionStatusProjection,
	DynamicLaneModeProjection,
	DynamicLaneProjection,
	DynamicPeriodicFunctionProjection,
	DynamicPhaseDistributionProjection,
	DynamicPhaseOrderingProjection,
	DynamicProgrammingLaneConfigurationProjection,
	DynamicRandomGroupProjection,
	DynamicReferenceProjection,
	DynamicRuntimeControllerProjection,
	DynamicRuntimeInstanceProjection,
	DynamicRuntimeSnapshotProjection,
	DynamicScalarSourceProjection,
	DynamicSelectionShapeProjection,
	DynamicSpatialMappingOverrideProjection,
	DynamicSpatialPreviewResponse,
	DynamicSpeedProjection,
	DynamicTargetBindingProjection,
	DynamicUpdateIntent,
	DynamicValueAddressProjection,
	DynamicValueSourceProjection,
	EventPayload as RuntimeCapabilityEvent,
	GroupMappingProvenanceProjection,
	InternalAudioStatus,
	OperatorNotification,
	PlaybackFunction,
	PlaybackInheritance,
	PlaybackTabDefault,
	ProgrammingDynamicSemanticValue,
	ShowObjectActionOutcome,
	SpeedGroupId,
	UpdateWorkflowNotification,
} from "./generated/light-wire";
export type * from "./playbackRuntimeTypes";
export * from "./types/desk";

export type CueUpdateMode =
	| "existing_only"
	| "existing_in_current_cue"
	| "add_to_current_cue"
	| "add_new";
export type ExistingContentMode = "update_existing" | "add_new";

/** Operator-facing subset mapped from the runtime diagnostics wire response. */
export interface RuntimeDiagnostics {
	outputRoutes: unknown;
	outputDeliveryStatus?:
		| readonly import("./generated/light-wire").RuntimeOutputDeliveryStatus[]
		| null;
}
export type UpdateTargetFilter =
	| "eligible_for_update_existing"
	| "show_all_active";

export type UpdateTargetFamily =
	| { type: "cue" }
	| { type: "preset" }
	| { type: "group" };

export type UpdateMode =
	| { target_type: "cue"; mode: CueUpdateMode }
	| { target_type: "existing_content"; mode: ExistingContentMode };

/** Transport target resolved authoritatively by the server before preview or apply. */
export interface UpdateTargetRequest {
	family: UpdateTargetFamily;
	object_id: string;
	playback_address?: {page: number; position: number};
	cue_id?: string;
	cue_number?: string;
	validate_active_context?: boolean;
}

/** How a plain RECORD or UPDATE stores the programmer when the operator names no mode. */
export type RecordUpdateOption = "smart" | "merge" | "add_existing" | "add_cue";

export interface UpdateSettings {
	cue_mode: CueUpdateMode;
	preset_mode: ExistingContentMode;
	group_mode: ExistingContentMode;
	show_update_modal_on_touch: boolean;
	record_default: RecordUpdateOption;
	update_default: RecordUpdateOption;
}

export interface UpdateCueIdentity {
	id: string;
	number: string;
}

export interface UpdateTargetIdentity {
	family: UpdateTargetFamily;
	object_id: string;
	name: string;
	playback_address?: {page: number; position: number};
	cue?: UpdateCueIdentity;
}

export type UpdateAddress =
	| { type: "fixture_attribute"; fixture_id: string; attribute: string }
	| { type: "group_attribute"; group_id: string; attribute: string }
	| {
			type: "dynamic_attribute";
			fixture_id: string;
			attribute: string;
			instance_link?: string | null;
			lane_id?: string | null;
			component?: import("./generated/light-wire").ProgrammingComponent | null;
	  }
	| { type: "group_membership"; fixture_id: string };

export interface UpdateCueSource {
	cue_id: string;
	cue_number: string;
	cue_index: number;
}

export type UpdateIgnoreReason =
	| "new_address"
	| "not_in_current_cue"
	| "not_in_active_tracked_state"
	| "new_group_member";

export type UpdateItemOutcome =
	| { outcome: "change_at_source"; source: UpdateCueSource }
	| { outcome: "change_in_current_cue"; cue: UpdateCueSource }
	| { outcome: "add_to_current_cue"; cue: UpdateCueSource }
	| { outcome: "add_new_to_current_cue"; cue: UpdateCueSource }
	| { outcome: "update_existing" }
	| { outcome: "add_new" }
	| { outcome: "unchanged"; source?: UpdateCueSource }
	| { outcome: "ignored"; reason: UpdateIgnoreReason };

export interface UpdatePreviewItem {
	address: UpdateAddress;
	outcome: UpdateItemOutcome;
}

export interface UpdatePreview {
	/** Exact target object revision used to calculate this preview. */
	revision: number;
	/** Exact portable Show revision used to resolve target dependencies. */
	show_revision: number;
	/** Fingerprint of the exact normal-programmer content shown in this preview. */
	programmer_revision: string;
	target: UpdateTargetIdentity;
	mode: UpdateMode;
	items: UpdatePreviewItem[];
}

export interface UpdateMenuEntry {
	/** Exact target object revision shared by the menu previews. */
	revision: number;
	target: UpdateTargetIdentity;
	active_or_referenced: boolean;
	existing_preview: UpdatePreview;
	add_new_preview?: UpdatePreview;
}

export interface UpdateResult {
	target: UpdateTargetIdentity;
	revision_before: number;
	revision_after: number;
	eligible_count: number;
	changed_count: number;
	added_count: number;
	ignored_count: number;
	changed_cues: UpdateCueSource[];
	programmer_values_retained: boolean;
}

export interface ShowRevision {
	show_id: string;
	revision: number;
	name: string;
	created_at: string;
}

/** Operator-facing network show listing, mapped from the show-library transport. */
export interface NetworkShowCatalog {
	browsing: boolean;
	peers: NetworkShowPeer[];
}

export interface NetworkShowRequest {
	request_id: string;
	show: string;
	requester: string;
	address: string;
}

export interface NetworkShowPeer {
	instance: string;
	name: string;
	address: string;
	role: "desk" | "editor";
	shows: NetworkShow[];
	error: string | null;
}

export interface NetworkShow {
	id: string | null;
	name: string;
	updated_at: string | null;
	revisions: ShowRevision[];
}

export interface HelpCatalogEntry {
	id: string | null;
	title: string;
	kind: "folder" | "topic";
	children: HelpCatalogEntry[];
}
export interface HelpCatalog {
	topics: HelpCatalogEntry[];
	errors: string[];
	live: boolean;
}
export interface HelpTopic {
	id: string;
	title: string;
	markdown: string;
	live: boolean;
}
export interface HelpSearchResult {
	id: string;
	title: string;
	heading: string | null;
	line: number;
	column: number;
	snippet: string;
}
export interface HelpSearchResponse {
	results: HelpSearchResult[];
	truncated: boolean;
}
export interface FileRoot {
	network?: boolean;
	id: string;
	label: string;
	icon: string;
	removable: boolean;
	writable: boolean;
	capabilities?: FileSystemCapabilities;
}
export interface FileSystemCapabilities {
	created_time: boolean;
	hidden_attributes: boolean;
	native_notes: boolean;
	trash: boolean;
	range_streaming: boolean;
	thumbnails: boolean;
}
export interface FileEntry {
	name: string;
	path: string;
	kind: "folder" | "file";
	size: number;
	modified_millis: number | null;
	created_millis: number | null;
	hidden: boolean;
	writable: boolean;
	mime?: string;
	note_supported?: boolean;
	trash_supported?: boolean;
}
export interface FileDirectory {
	root_id: string;
	path: string;
	entries: FileEntry[];
}
export interface FileMetadata extends FileEntry {
	root_id: string;
	capabilities: FileSystemCapabilities;
}
export interface FileNativeNote {
	root_id: string;
	path: string;
	supported: boolean;
	note: string | null;
}
export type FileConflictChoice = "replace" | "keep_both" | "skip";
export interface FileOperationInput {
	operation:
		| "create_file"
		| "create_folder"
		| "rename"
		| "copy"
		| "move"
		| "trash"
		| "delete";
	sources?: string[];
	destination?: string;
	destination_root_id?: string;
	name?: string;
	replace?: boolean;
	conflict?: FileConflictChoice;
	apply_to_all?: boolean;
}
export interface FileOperationResult {
	paths: string[];
	complete: boolean;
	items: Array<{
		source_root_id: string;
		source: string;
		destination_root_id: string | null;
		destination: string | null;
		status: "completed" | "skipped" | "failed";
		error: string | null;
	}>;
}
export type FileInputAction =
	| "rename"
	| "copy"
	| "move"
	| "delete"
	| "macro_edit";
export interface FileInputContext {
	instance_id: string;
	action: FileInputAction;
	session_id: string;
	desk_id: string;
	expires_in_millis: number;
}
export interface TextDocument {
	root_id: string;
	path: string;
	text: string;
	revision: string;
	read_only: boolean;
}

export interface MvrImportPreview {
	address_conflict_fixture_ids?: string[];
	profile_conflicts?: Array<{
		profile_id: string;
		revision: number;
		name: string;
		fixtures: string[];
	}>;
	token: string;
	fixtures: Array<{
		uuid: string;
		name: string;
		gdtf_spec: string;
		gdtf_mode: string;
		universe: number | null;
		address: number | null;
		matched: boolean;
	}>;
	scenery: number;
	missing_profiles: string[];
	warnings: string[];
	address_conflicts: string[];
}
export interface MvrApplyResult {
	show: ShowEntry;
	imported_fixtures: number;
	unresolved_fixtures: number;
	imported_scenery: number;
	opened: boolean;
	warnings: string[];
}

export * from "./types/fixtures";

export * from "./types/playback";

/** The diagnostics view consumes the relevant slice of the generated output contract. */
export type DmxSnapshot = Pick<
	import("./generated/light-wire").OutputDmxSnapshot,
	"revision" | "universes" | "overrides"
>;

export interface VersionedObject<T = Record<string, unknown>> {
	kind: string;
	id: string;
	body: T;
	revision: number;
	updated_at: string;
}

export * from "./types/configuration";

export type GroupMasterMode = import("./generated/light-wire").GroupMasterMode;

export interface StoredGroup {
	name?: string;
	color?: string;
	icon?: string;
	group_master_mode?: GroupMasterMode;
	/**
	 * Compatibility cache for legacy readers. Canonical live membership is owned by `source` when
	 * it is present; show-object decoding still supplies this array for source-only bodies.
	 */
	fixtures: string[];
	source?: GroupFixtureSource;
	mapping?: GroupSpatialSelectionMapping;
	programming?: Record<string, unknown>;
	replacement_projections?: Record<
		string,
		Record<string, ReplacementProgramProjection>
	>;
	derived_from?: {
		source_group_id: string;
		rule: { type: string; n?: number; offset?: number };
	} | null;
	frozen_from?: {
		source_group_id: string;
		source_revision: number;
		captured_at: string;
	} | null;
}

export type GroupSelectionRule =
	| { type: "all" }
	| { type: "odd" }
	| { type: "even" }
	| { type: "every_nth"; n: number; offset: number };

export interface GroupReference {
	group_id: string;
	rule: GroupSelectionRule;
}

export type GroupFixtureSource =
	| { type: "explicit"; fixture_ids: string[] }
	| { type: "references"; references: GroupReference[] };

export interface StoredPreset {
	fixture_replacement_projections?: Record<
		string,
		Record<string, ReplacementProgramProjection>
	>;
	group_replacement_projections?: Record<
		string,
		Record<string, Record<string, ReplacementProgramProjection>>
	>;
	/** Legacy derived Aim source; semantic recording stores Position directly. */
	aim_at_fixture_number?: number | null;
	instance_id?: string | null;
	name: string;
	number: number;
	values: Record<string, Record<string, unknown>>;
	group_values?: Record<string, Record<string, unknown>>;
	/** One shared Color Intent colour that recall applies to every selected fixture. */
	universal_values?: Record<string, unknown>;
	family?: PresetFamily | "All";
	color?: string;
	icon?: string;
}

export interface GeneratedFixturePresetResult {
	created: Array<{
		address: { family: PresetFamily; number: number };
		number: number;
		name: string;
		family: string;
	}>;
}

export interface CommandHistoryEntry {
	id: string;
	desk_id: string;
	session_id: string;
	command: string;
	status: "accepted" | "rejected";
	feedback: string;
	source: "software" | "osc";
	at: string;
}

export type ConnectionStatus = "connecting" | "connected" | "offline" | "error";
