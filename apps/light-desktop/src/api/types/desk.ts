import type { PlaybackSurfacesSnapshot, RuntimeShowVersionHistory } from "../generated/light-wire";
export interface ShowEntry {
    description?: string;
	is_base_show?: boolean;
	id: string;
	name: string;
	path: string;
	revision: number;
	file_revision?: number | null;
	version_history?: RuntimeShowVersionHistory | null;
	updated_at: string;
	created_at?: string | null;
	last_loaded_at?: string | null;
	revision_copy?: RevisionCopySource;
}

export interface RevisionCopySource {
	show_id: string;
	show_name: string;
	revision: number;
	revision_name: string;
	copied_at: string;
}

export interface OutputHealth {
	frames_sent: number;
	packets_sent: number;
	send_errors: number;
	deadline_misses: number;
	maximum_lateness_micros: number;
	frame_hz: number;
	last_tick_micros: number;
	maximum_tick_micros: number;
	scheduler_utilization: number;
	recent_window_seconds: number;
	recent_frame_hz_minimum: number;
	recent_frame_hz_maximum: number;
	recent_frame_hz_average: number;
	recent_frame_rate_bucket_bounds_hz: number[];
	recent_frame_rate_bucket_counts: number[];
	recent_send_errors: number;
	frame_rate_band_bounds_hz: number[];
	frame_rate_band_counts: number[];
	/** TL-659: how long started Cues and Dynamics take to reach the wire. */
	change_lead: RuntimeChangeLeadTime;
}

export interface ProgrammerState {
	session_id: string;
	user_id: string;
	selected: string[];
	command_line: string;
	connected: boolean;
	blind: boolean;
	preload_capture_programmer?: boolean;
	preview: boolean;
	highlight: boolean;
	values: unknown[];
	preload_pending?: Array<{
		fixture_id: string;
		attribute: string;
		value: unknown;
		changed_at: string;
		fade_millis?: number;
		delay_millis?: number;
	}>;
	preload_active?: unknown[];
	preload_group_pending?: Record<
		string,
		Record<
			string,
			{
				value: unknown;
				changed_at: string;
				fade_millis?: number;
				delay_millis?: number;
			}
		>
	>;
	preload_group_active?: Record<string, Record<string, unknown>>;
	preload_playback_pending?: Array<{address: {page: number; position: number}; action: string}>;
	group_values?: Record<
		string,
		Record<
			string,
			{
				value: unknown;
				changed_at: string;
				fade?: boolean;
				fade_millis?: number;
				delay_millis?: number;
			}
		>
	>;
	selection_expression?: {
		type: string;
		group_id?: string;
		source_revision?: number;
		rule?: { type: string; n?: number; offset?: number };
	};
}

export type HighlightAction =
	| "on"
	| "off"
	| "toggle"
	| "next"
	| "previous"
	| "all";

export interface HighlightFixtureSummary {
	fixture_id: string;
	number?: number | null;
	/** Accepted for compatibility with patch-shaped fixture summaries. */
	fixture_number?: number | null;
	name?: string | null;
}

/** Authoritative, transient Highlight state for the current desk and user. */
export interface HighlightState {
	active: boolean;
	mode: "selection" | "step";
	output_enabled: boolean;
	capture_only: boolean;
	remembered: HighlightFixtureSummary[];
	active_index: number | null;
	active_fixture: HighlightFixtureSummary | null;
	can_previous: boolean;
	can_next: boolean;
	message?: string | null;
}

export interface BootstrapSnapshot {
	api_version: string;
	software_version?: string;
	software_build?: string;
	desk_ip?: string | null;
	attribute_registry: AttributeDescriptor[];
	/** The active show's colour programming model; absent from older servers, meaning Direct. */
	color_model?: "direct" | "intent";
	desk: ControlDesk | null;
	clients: ClientSummary[];
	active_show: ShowEntry | null;
	active_programmers: ProgrammerState[];
	frame_rate_hz: number;
	output_health: OutputHealth;
	active_timecode_source: string | null;
	active_timecode: string | null;
	active_show_error: string | null;
	hardware_connected: boolean;
}

export type { AttributeDescriptor } from "@tosklight/patch/fixture-profile";
import type { AttributeDescriptor } from "@tosklight/patch/fixture-profile";
import type { RuntimeChangeLeadTime } from "../generated/light-wire";

export interface SessionResponse {
	session_id: string;
	client_id: string;
	token: string;
	desk: ControlDesk;
}

export interface ClientSummary {
	client_id: string;
	name: string;
	connected: boolean;
	last_connected_at: string | null;
	desk: ControlDesk;
	can_remove: boolean;
}

export interface DeskLockState {
	/** Opaque installation revision for conditional lock reads. Older desks omit it. */
	revision?: string;
	locked: boolean;
	message: string;
	wallpaper: string | null;
	unlock_mode: "button" | "pin";
	pin_length?: number;
}

export interface ControlDesk {
	show_compact_encoders?: boolean;
	id: string;
	name: string;
	columns: number;
	rows: number;
	buttons: number;
	surface_id: string;
	hardware_led_brightness?: number;
	hardware_gooseneck_brightness?: number;
	hardware_gooseneck_color?: number;
}

export type HardwareLightingPatch = Partial<Pick<ControlDesk,
	"hardware_led_brightness" | "hardware_gooseneck_brightness" | "hardware_gooseneck_color"
>>;

export type { PlaybackSurfaceRow, PlaybackSurfaceLayout, PlaybackPageSource, PlaybackSurfaceConfiguration } from "@tosklight/ui/playback";

export type FixedScreenFixtureSheetColumn =
	| "id"
	| "icon"
	| "name"
	| "patch"
	| "intensity"
	| "color"
	| "position"
	| "beam"
	| "shapers"
	| "focus"
	| "control"
	| "media";

export type FixedScreenPane =
	| {
			type: "fixture_sheet";
			included_heads: "all" | "no_sub_heads" | "no_master_heads";
			order: "fixture_id" | "active";
			active_only: boolean;
			compact_mode: "off" | "icon_only" | "text_only";
			cue_list_id: string | null;
			columns: FixedScreenFixtureSheetColumn[];
			show_type: boolean;
			show_group_shortcuts: boolean;
	  }
	| {
			type: "stage_2d";
			follow_preload: boolean;
			show_floor_grid: boolean;
	  }
	| {
			type: "stage_3d";
			follow_preload: boolean;
			show_floor_grid: boolean;
			show_beam_guides: boolean;
			render_quality: "lines_only" | "lines_and_beams" | "full";
			environment_brightness: number;
	  }
	| { type: "cues"; cue_list_id: string }
	| {
			type: "text";
			root: string;
			path: string;
			mode: "plain" | "markdown";
		};

export type ScreenContent =
	| { type: "desktop" }
	| { type: "control_surface" }
	| { type: "fixed_pane"; pane: FixedScreenPane }
	| {
			type: "fixed_side_pane";
			pane: FixedScreenPane;
			side: "left" | "right";
			/** Share of the window width, 10–80. */
			width_percent: number;
	  };

export interface ScreenConfiguration {
	id: string;
	name: string;
	layout: { desks: import("../../types").DeskModel[]; activeDeskId: string };
	content: ScreenContent;
	show_dock: boolean;
	show_playbacks: boolean;
	surface_id: string;
	show_page_controls: boolean;
	/** Programmer command line above this screen's encoders. */
	show_programmer: boolean;
	show_compact_encoders?: boolean;
	/**
	 * Whether this screen may change programming. A Not Editable screen presents the desk and
	 * operates playback, macros and timecodes, but cannot record, update or assign.
	 */
	not_editable: boolean;
	desired_open: boolean;
	display_id: string | null;
	bounds: { x: number; y: number; width: number; height: number } | null;
	fullscreen: boolean;
}

export interface ScreenSnapshot {
	screens: ScreenConfiguration[];
	surfaces: PlaybackSurfacesSnapshot;
	programmer_control_surface: ProgrammerControlSurfaceConfiguration;
}

export interface ProgrammerControlSurfaceConfiguration {
	owner_screen_id: string | null;
	visible_encoders: 4 | 5 | 6;
}

export interface ProgrammerControlSurfacePatch {
	owner_screen_id?: string;
	assign_to_main?: boolean;
	visible_encoders?: 4 | 5 | 6;
}
