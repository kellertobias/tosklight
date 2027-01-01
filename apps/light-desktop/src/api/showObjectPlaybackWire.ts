import type {
	PlaybackButtonAction,
	PlaybackDefinition,
	PlaybackPage,
} from "./types";
import type { PlaybackTopologyDynamicAssignment } from "./generated/light-wire";
import {
	arrayAt,
	booleanAt,
	enumAt,
	integerAt,
	numberAt,
	recordAt,
	stringAt,
} from "./playbackWirePrimitives";
import { WireValidationError } from "./wireValidation";

const BUTTON_ACTIONS = [
	"on",
	"off",
	"toggle",
	"go",
	"go_minus",
	"fast_forward",
	"fast_rewind",
	"flash",
	"temp",
	"swap",
	"select",
	"select_contents",
	"select_dereferenced",
	"learn",
	"double",
	"half",
	"pause",
	"blackout",
	"pause_dynamics",
	"dynamic_restart",
	"dynamic_double_speed",
	"dynamic_half_speed",
	"dynamic_learn_speed",
	"none",
] as const satisfies readonly PlaybackButtonAction[];

export function decodePlaybackBody(
	value: unknown,
	path: string,
	_objectId?: string,
): PlaybackDefinition {
	const playback = recordAt(value, path);
	if ("number" in playback)
		invalid(`${path}.number`, "no redundant playback number", playback.number);
	const target = decodeTarget(playback.target, `${path}.target`);
	const buttons = arrayAt(
		playback.buttons ?? defaultButtons(target),
		`${path}.buttons`,
	);
	if (buttons.length !== 3)
		invalid(`${path}.buttons`, "three actions", buttons);
	const fader = optionalEnum(
		playback,
		"fader",
		path,
		[
			"master",
			"temp",
			"speed",
			"x_fade",
			"direct_bpm",
			"centered_relative",
			"learned_percentage",
		],
		defaultFader(target),
	);
	if (target.type === "speed_group" && fader === "speed")
		invalid(`${path}.fader`, "canonical Speed Group fader", fader);
	const buttonCount = optionalBoundedInteger(playback, "button_count", path, 3, 3);
	const footprint = decodeFootprint(
		playback.footprint,
		`${path}.footprint`,
		buttonCount,
	);
	return {
		...playback,
		name: plainStringAt(playback.name, `${path}.name`),
		target,
		buttons: buttons.map((button, index) =>
			enumAt(button, `${path}.buttons[${index}]`, BUTTON_ACTIONS),
		) as PlaybackDefinition["buttons"],
		button_count: buttonCount,
		fader,
		has_fader: optionalBoolean(playback, "has_fader", path, true),
		footprint,
		go_activates: optionalBoolean(playback, "go_activates", path, true),
		auto_off: optionalBoolean(playback, "auto_off", path, true),
		xfade_millis: optionalInteger(playback, "xfade_millis", path, 0),
		color: optionalPlainString(playback, "color", path, "#20c997"),
		flash_release: optionalEnum(
			playback,
			"flash_release",
			path,
			["release_all", "release_intensity_only"],
			"release_all",
		),
		protect_from_swap: optionalBoolean(
			playback,
			"protect_from_swap",
			path,
			false,
		),
		ignore_preload_fade: optionalBoolean(playback, "ignore_preload_fade", path, false),
		presentation_icon: optionalNullableString(
			playback,
			"presentation_icon",
			path,
		),
		presentation_image: optionalNullableString(
			playback,
			"presentation_image",
			path,
		),
	} as PlaybackDefinition;
}

function decodeFootprint(
	value: unknown,
	path: string,
	buttonCount: number,
): NonNullable<PlaybackDefinition["footprint"]> {
	if (value == null) return { type: "normal" };
	const footprint = recordAt(value, path);
	const type = enumAt(footprint.type, `${path}.type`, [
		"normal",
		"single_button",
		"pane_normal",
		"taller",
		"pane_taller",
		"wider",
		"pane_wider",
	]);
	if (type === "single_button") {
		if (footprint.button == null) return { type };
		const button = integerAt(footprint.button, `${path}.button`);
		if (button < 1 || button > buttonCount)
			invalid(`${path}.button`, "an available Playback button position", button);
		return { type, button };
	}
	if (type === "normal" || type === "pane_normal")
		return { type };
	if (type === "taller" || type === "pane_taller")
		return {
			type,
			upper_button: enumAt(
				footprint.upper_button,
				`${path}.upper_button`,
				BUTTON_ACTIONS,
			),
		};
	const buttons = arrayAt(footprint.right_buttons, `${path}.right_buttons`);
	if (buttons.length !== 3)
		invalid(`${path}.right_buttons`, "three actions", buttons);
	return {
		type,
		right_buttons: buttons.map((button, index) =>
			enumAt(button, `${path}.right_buttons[${index}]`, BUTTON_ACTIONS),
		) as PlaybackDefinition["buttons"],
		right_fader: enumAt(footprint.right_fader, `${path}.right_fader`, [
			"master",
			"temp",
			"speed",
			"x_fade",
			"direct_bpm",
			"centered_relative",
			"learned_percentage",
		]),
	};
}

export function decodePlaybackPageBody(
	value: unknown,
	path: string,
	_objectId?: string,
): PlaybackPage {
	const page = recordAt(value, path);
	const pageNumber = positiveIntegerAt(page.number, `${path}.number`, 99);
	if ("slots" in page || "virtual_playbacks" in page)
		invalid(path, "a unified sparse Playback Page", page);
	const assignments = recordAt(page.assignments, `${path}.assignments`);
	const decodedAssignments = Object.fromEntries(
		Object.entries(assignments).map(([position, definition]) => {
			const decodedPosition = positiveIntegerAt(
				Number(position),
				`${path}.assignments.${position}`,
				1000,
			);
			if (String(decodedPosition) !== position)
				invalid(
					`${path}.assignments.${position}`,
					"a canonical position key",
					position,
				);
			return [
				position,
				decodePlaybackBody(definition, `${path}.assignments.${position}`),
			];
		}),
	);
	return {
		number: pageNumber,
		name: plainStringAt(page.name, `${path}.name`),
		assignments: decodedAssignments,
	};
}

function decodeTarget(value: unknown, path: string) {
	const target = recordAt(value, path);
	const type = enumAt(target.type, `${path}.type`, [
		"cue_list",
		"macro",
		"timecode",
		"group",
		"speed_group",
		"dynamic",
		"programmer_fade",
		"cue_fade",
		"grand_master",
	]);
	if (type === "cue_list")
		return {
			...target,
			type,
			cue_list_id: stringAt(target.cue_list_id, `${path}.cue_list_id`),
		};
	if (type === "macro")
		return {
			...target,
			type,
			macro_id: stringAt(target.macro_id, `${path}.macro_id`),
		};
	if (type === "timecode")
		return {
			...target,
			type,
			timecode_id: stringAt(target.timecode_id, `${path}.timecode_id`),
		};
	if (type === "group")
		return {
			...target,
			type,
			group_id: stringAt(target.group_id, `${path}.group_id`),
			initial_master:
				target.initial_master == null
					? target.initial_master
					: boundedMasterAt(target.initial_master, `${path}.initial_master`),
		};
	if (type === "speed_group")
		return { ...target, type, group: stringAt(target.group, `${path}.group`) };
	if (type === "dynamic")
		return {
			type,
			assignment: decodeDynamicAssignment(
				target.assignment,
				`${path}.assignment`,
			),
		};
	return { ...target, type };
}

function decodeDynamicAssignment(
	value: unknown,
	path: string,
): PlaybackTopologyDynamicAssignment {
	const assignment = recordAt(value, path);
	const dynamic = recordAt(assignment.dynamic, `${path}.dynamic`);
	const fallback = recordAt(
		dynamic.embedded_fallback,
		`${path}.dynamic.embedded_fallback`,
	);
	const definition = recordAt(
		fallback.definition,
		`${path}.dynamic.embedded_fallback.definition`,
	);
	if (assignment.target_scope != null)
		invalid(
			`${path}.target_scope`,
			"no assignment-owned target scope",
			assignment.target_scope,
		);
	const binding = recordAt(
		definition.target_binding,
		`${path}.dynamic.embedded_fallback.definition.target_binding`,
	);
	enumAt(
		binding.type,
		`${path}.dynamic.embedded_fallback.definition.target_binding.type`,
		["live_group", "frozen_targets"],
	);
	const multiplier = recordAt(
		assignment.local_speed_multiplier,
		`${path}.local_speed_multiplier`,
	);
	integerAt(multiplier.numerator, `${path}.local_speed_multiplier.numerator`);
	integerAt(
		multiplier.denominator,
		`${path}.local_speed_multiplier.denominator`,
	);
	return {
		dynamic_id:
			dynamic.dynamic_id == null
				? null
				: stringAt(dynamic.dynamic_id, `${path}.dynamic.dynamic_id`),
		last_known_pool_number: positiveIntegerAt(
			dynamic.last_known_pool_number,
			`${path}.dynamic.last_known_pool_number`,
			9_999,
		),
		embedded_fallback: {
			...definition,
			spatial_mapping:
				definition.spatial_mapping &&
				typeof definition.spatial_mapping === "object"
					? definition.spatial_mapping
					: {
							projection: { type: "inherit" },
							shape: { type: "inherit" },
						},
		},
		revision: positiveIntegerAt(
			assignment.revision,
			`${path}.revision`,
			Number.MAX_SAFE_INTEGER,
		),
		target_scope: null,
		fader_mode: enumAt(assignment.fader_mode, `${path}.fader_mode`, [
			"none",
			"master",
			"size",
			"size_and_master",
		]),
		priority: integerAt(assignment.priority, `${path}.priority`),
		activation_override:
			assignment.activation_override == null
				? null
				: enumAt(
						assignment.activation_override,
						`${path}.activation_override`,
						["start_now", "join_sync_now", "next_boundary"],
					),
		resume_policy: enumAt(assignment.resume_policy, `${path}.resume_policy`, [
			"follow_dynamic",
			"resume_frozen_phase",
			"rejoin_synchronized_position",
			"resume_on_next_boundary",
		]),
		local_speed_multiplier: {
			numerator: multiplier.numerator as number,
			denominator: multiplier.denominator as number,
		},
		learned_duration_millis:
			assignment.learned_duration_millis == null
				? null
				: integerAt(
						assignment.learned_duration_millis,
						`${path}.learned_duration_millis`,
					),
		crossfade_non_intensity: booleanAt(
			assignment.crossfade_non_intensity,
			`${path}.crossfade_non_intensity`,
		),
		auto_off_at_zero: booleanAt(
			assignment.auto_off_at_zero,
			`${path}.auto_off_at_zero`,
		),
		auto_off_flash_release: booleanAt(
			assignment.auto_off_flash_release,
			`${path}.auto_off_flash_release`,
		),
		auto_off_full_control: booleanAt(
			assignment.auto_off_full_control,
			`${path}.auto_off_full_control`,
		),
	} as PlaybackTopologyDynamicAssignment;
}

function defaultButtons(
	target: PlaybackDefinition["target"],
): PlaybackDefinition["buttons"] {
	if (target.type === "cue_list") return ["go_minus", "go", "flash"];
	if (target.type === "macro") return ["go", "none", "none"];
	if (target.type === "timecode") return ["go", "pause", "off"];
	if (target.type === "group")
		return ["select", "select_dereferenced", "flash"];
	if (target.type === "speed_group") return ["double", "half", "learn"];
	if (target.type === "dynamic") return ["off", "toggle", "dynamic_restart"];
	if (target.type === "programmer_fade" || target.type === "cue_fade")
		return ["double", "half", "off"];
	return ["blackout", "pause_dynamics", "flash"];
}

function defaultFader(target: PlaybackDefinition["target"]) {
	return target.type === "speed_group" ? "learned_percentage" : "master";
}

function positiveIntegerAt(value: unknown, path: string, maximum: number) {
	const integer = integerAt(value, path);
	if (integer < 1 || integer > maximum)
		invalid(path, `integer between 1 and ${maximum}`, value);
	return integer;
}

function boundedMasterAt(value: unknown, path: string) {
	const number = numberAt(value, path);
	if (number < 0 || number > 1) invalid(path, "number between 0 and 1", value);
	return number;
}

function plainStringAt(value: unknown, path: string) {
	if (typeof value !== "string") invalid(path, "string", value);
	return value;
}

function optionalPlainString(
	object: Record<string, unknown>,
	key: string,
	path: string,
	fallback: string,
) {
	return object[key] == null
		? fallback
		: plainStringAt(object[key], `${path}.${key}`);
}

function optionalNullableString(
	object: Record<string, unknown>,
	key: string,
	path: string,
) {
	return object[key] == null ? null : stringAt(object[key], `${path}.${key}`);
}

function optionalBoolean(
	object: Record<string, unknown>,
	key: string,
	path: string,
	fallback: boolean,
) {
	return object[key] == null
		? fallback
		: booleanAt(object[key], `${path}.${key}`);
}

function optionalInteger(
	object: Record<string, unknown>,
	key: string,
	path: string,
	fallback: number,
) {
	return object[key] == null
		? fallback
		: integerAt(object[key], `${path}.${key}`);
}

function optionalBoundedInteger(
	object: Record<string, unknown>,
	key: string,
	path: string,
	fallback: number,
	maximum: number,
) {
	const integer = optionalInteger(object, key, path, fallback);
	if (integer > maximum)
		invalid(`${path}.${key}`, `integer <= ${maximum}`, integer);
	return integer;
}

function optionalEnum<const T extends string>(
	object: Record<string, unknown>,
	key: string,
	path: string,
	values: readonly T[],
	fallback: T,
) {
	return object[key] == null
		? fallback
		: enumAt(object[key], `${path}.${key}`, values);
}

function invalid(path: string, expected: string, actual: unknown): never {
	throw new WireValidationError(path, expected, actual);
}
