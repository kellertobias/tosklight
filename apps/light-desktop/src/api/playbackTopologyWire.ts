import type {
	PlaybackTopologyAction,
	PlaybackTopologyObject,
	PlaybackTopologyOutcome,
	PlaybackTopologyRequest,
	PlaybackTopologyResolution,
} from "../features/playbackTopology/contracts";
import type { ShowObjectKind } from "../features/showObjects/contracts";
import { validatePlaybackTopologyObjects } from "./playbackTopologyOutcomeValidation";
import {
	arrayAt,
	booleanAt,
	boundedPositiveIntegerAt,
	enumAt,
	exactRecordAt,
	integerAt,
	numberAt,
	printableStringAt,
	recordAt,
	stringAt,
} from "./playbackWirePrimitives";
import { decodeShowObjectBody } from "./showObjectBodyWire";
import type { PlaybackDefinition } from "./types";
import { WireValidationError } from "./wireValidation";

const TOPOLOGY_KINDS = [
	"cue_list",
	"playback_page",
] as const satisfies readonly ShowObjectKind[];
const ERROR_KINDS = [
	"invalid",
	"unauthorized",
	"forbidden",
	"not_found",
	"conflict",
	"unavailable",
	"internal",
] as const;

export type PlaybackTopologyErrorKind = (typeof ERROR_KINDS)[number];

export interface PlaybackTopologyErrorResponse {
	kind: PlaybackTopologyErrorKind;
	error: string;
	currentRevision: number | null;
	currentRelatedRevision: number | null;
	retryable: boolean;
}

export function encodePlaybackTopologyRequest(
	request: PlaybackTopologyRequest,
) {
	printableStringAt(request.requestId, "$.requestId", 128);
	return {
		request_id: request.requestId,
		action: encodeAction(request.action),
	};
}

export function decodePlaybackTopologyOutcome(
	value: unknown,
	request: PlaybackTopologyRequest,
	expectedShowRevision: number,
): PlaybackTopologyOutcome {
	const outcome = recordAt(value, "$");
	const status = enumAt(outcome.status, "$.status", ["changed", "no_change"]);
	exactRecordAt(outcome, "$", outcomeFields(status));
	const requestId = stringAt(outcome.request_id, "$.request_id");
	if (requestId !== request.requestId)
		invalid("$.request_id", `request ${request.requestId}`, requestId);
	const showRevision = integerAt(outcome.show_revision, "$.show_revision");
	const expectedRevision =
		expectedShowRevision + (status === "changed" ? 1 : 0);
	if (showRevision !== expectedRevision)
		invalid("$.show_revision", String(expectedRevision), showRevision);
	const resolution = decodeResolution(outcome.resolution, request.action);
	const objects = decodeObjects(outcome.objects);
	validatePlaybackTopologyObjects(request.action, resolution, objects, status);
	const common = {
		requestId,
		correlationId: uuidAt(outcome.correlation_id, "$.correlation_id"),
		showRevision,
		resolution,
		objects,
		replayed: booleanAt(outcome.replayed, "$.replayed"),
	};
	return status === "changed"
		? {
				...common,
				status,
				eventSequence: integerAt(outcome.event_sequence, "$.event_sequence"),
			}
		: { ...common, status };
}

export function decodePlaybackTopologyErrorResponse(
	value: unknown,
): PlaybackTopologyErrorResponse {
	const error = recordAt(value, "$");
	const fields = ["kind", "error", "retryable"];
	if ("current_revision" in error) fields.push("current_revision");
	if ("current_related_revision" in error)
		fields.push("current_related_revision");
	exactRecordAt(error, "$", fields);
	return {
		kind: enumAt(error.kind, "$.kind", ERROR_KINDS),
		error: stringAt(error.error, "$.error"),
		currentRevision: optionalInteger(
			error.current_revision,
			"$.current_revision",
		),
		currentRelatedRevision: optionalInteger(
			error.current_related_revision,
			"$.current_related_revision",
		),
		retryable: booleanAt(error.retryable, "$.retryable"),
	};
}

function encodeAction(action: PlaybackTopologyAction) {
	if (action.type === "undo_cue_list" || action.type === "redo_cue_list")
		return {
			type: action.type,
			cue_list_id: action.cueListId,
			expected_revision: revisionAt(
				action.expectedRevision,
				"$.action.expectedRevision",
			),
			expected_object_id: printableStringAt(
				action.expectedObjectId,
				"$.action.expectedObjectId",
				128,
			),
		};
	if (action.type === "save_cue_list")
		return {
			type: action.type,
			cue_list_id: action.cueListId,
			expected_revision: revisionAt(
				action.expectedRevision,
				"$.action.expectedRevision",
			),
			expected_object_id: action.expectedObjectId,
			body: action.body,
		};
	const pageAuthority = {
		expected_page_revision: revisionAt(action.expectedPageRevision, "$.action.expectedPageRevision"),
		expected_page_object_id: action.expectedPageObjectId,
	};
	if ((action.expectedPageObjectId === null) !== (action.expectedPageRevision === 0))
		invalid("$.action", "an exact present or absent Page identity", action);
	if ("number" in action) {
		const shared = {type: action.type, number: boundedPositiveIntegerAt(action.number, "$.action.number", 99), ...pageAuthority};
		return "name" in action ? {...shared, name: printableStringAt(action.name, "$.action.name", 80)} : shared;
	}
	const shared = {type: action.type, address: encodeAddress(action.address), ...pageAuthority};
	if (action.type === "assign_group_master")
		return {...shared, group_object_id: printableStringAt(action.groupObjectId, "$.action.groupObjectId", 128), expected_group_revision: revisionAt(action.expectedGroupRevision, "$.action.expectedGroupRevision")};
	return "definition" in action ? {...shared, definition: encodePlayback(action.definition)} : shared;
}

function encodeAddress(address: {page: number; position: number}) {
	return {
		page: boundedPositiveIntegerAt(address.page, "$.action.address.page", 99),
		position: boundedPositiveIntegerAt(address.position, "$.action.address.position", 1000),
	};
}

function encodePlayback(playback: PlaybackDefinition) {
	return {
		name: plainStringAt(playback.name, "$.action.playback.name"),
		...(playback.follow_defaults ? { follow_defaults: playback.follow_defaults } : {}),
		target: encodeTarget(playback.target),
		buttons: playback.buttons,
		button_count: playback.button_count ?? 3,
		fader: playback.fader,
		has_fader: playback.has_fader ?? true,
		footprint: playback.footprint ?? { type: "normal" },
		go_activates: playback.go_activates,
		auto_off: playback.auto_off,
		xfade_millis: revisionAt(
			playback.xfade_millis,
			"$.action.playback.xfade_millis",
		),
		color: playback.color ?? "#20c997",
		flash_release: playback.flash_release ?? "release_all",
		protect_from_swap: playback.protect_from_swap ?? false,
		...(playback.ignore_preload_fade == null ? {} : { ignore_preload_fade: playback.ignore_preload_fade }),
		presentation_icon: playback.presentation_icon ?? null,
		presentation_image: playback.presentation_image ?? null,
	};
}

function encodeTarget(target: PlaybackDefinition["target"]) {
	if (target.type === "cue_list")
		return {
			type: target.type,
			cue_list_id: printableStringAt(
				target.cue_list_id,
				"$.action.playback.target.cue_list_id",
				128,
			),
		};
	if (target.type === "macro")
		return {
			type: target.type,
			macro_id: printableStringAt(
				target.macro_id,
				"$.action.playback.target.macro_id",
				128,
			),
		};
	if (target.type === "timecode")
		return {
			type: target.type,
			timecode_id: printableStringAt(
				target.timecode_id,
				"$.action.playback.target.timecode_id",
				128,
			),
		};
	if (target.type === "group")
		return {
			type: target.type,
			group_id: printableStringAt(
				target.group_id,
				"$.action.playback.target.group_id",
				128,
			),
			...(target.initial_master == null
				? {}
				: {
						initial_master: boundedMasterAt(
							target.initial_master,
							"$.action.playback.target.initial_master",
						),
					}),
		};
	if (target.type === "speed_group")
		return {
			type: target.type,
			group: printableStringAt(
				target.group,
				"$.action.playback.target.group",
				16,
			),
		};
	if (target.type === "dynamic")
		return {
			type: target.type,
			assignment: target.assignment,
		};
	return { type: target.type };
}

function boundedMasterAt(value: unknown, path: string) {
	const number = numberAt(value, path);
	if (number < 0 || number > 1) invalid(path, "number between 0 and 1", value);
	return number;
}

function decodeResolution(value: unknown, action: PlaybackTopologyAction): PlaybackTopologyResolution {
	const resolution = recordAt(value, "$.resolution");
	const kind = enumAt(resolution.kind, "$.resolution.kind", ["cue_list", "page", "playback"]);
	if (kind === "cue_list") {
		exactRecordAt(resolution, "$.resolution", ["kind", "cue_list_id"]);
		const cueListId = stringAt(resolution.cue_list_id, "$.resolution.cue_list_id");
		if (!("cueListId" in action) || action.cueListId !== cueListId)
			invalid("$.resolution", "the requested Cuelist", resolution);
		return {kind, cueListId};
	}
	const page = boundedPositiveIntegerAt(resolution.page, "$.resolution.page", 99);
	if (kind === "page") {
		exactRecordAt(resolution, "$.resolution", ["kind", "page"]);
		if (!("number" in action) || action.number !== page)
			invalid("$.resolution", "the requested Playback Page", resolution);
		return {kind, page};
	}
	exactRecordAt(resolution, "$.resolution", ["kind", "page", "position"]);
	const position = boundedPositiveIntegerAt(resolution.position, "$.resolution.position", 1000);
	if (!("address" in action) || action.address.page !== page || action.address.position !== position)
		invalid("$.resolution", "the requested Playback address", resolution);
	return {kind, page, position};
}

function decodeObjects(value: unknown): PlaybackTopologyObject[] {
	const objects = arrayAt(value, "$.objects").map((item, index) =>
		decodeObject(item, `$.objects[${index}]`),
	);
	const keys = new Set<string>();
	for (const object of objects) {
		const key = `${object.kind}:${object.objectId}`;
		if (keys.has(key)) invalid("$.objects", "unique object identities", key);
		keys.add(key);
	}
	return objects;
}

function decodeObject(value: unknown, path: string): PlaybackTopologyObject {
	const object = recordAt(value, path);
	const state = enumAt(object.state, `${path}.state`, ["present", "deleted"]);
	const fields = ["state", "kind", "object_id", "object_revision"];
	if (state === "present") fields.push("body");
	exactRecordAt(object, path, fields);
	const kind = enumAt(object.kind, `${path}.kind`, TOPOLOGY_KINDS);
	const objectId = stringAt(object.object_id, `${path}.object_id`);
	const objectRevision = integerAt(
		object.object_revision,
		`${path}.object_revision`,
	);
	if (state === "deleted") return { state, kind, objectId, objectRevision };
	return {
		state,
		kind,
		objectId,
		objectRevision,
		body: decodeShowObjectBody(kind, object.body, `${path}.body`, objectId),
	} as PlaybackTopologyObject;
}

function outcomeFields(status: "changed" | "no_change") {
	const fields = [
		"request_id",
		"correlation_id",
		"show_revision",
		"resolution",
		"status",
		"objects",
		"replayed",
	];
	if (status === "changed") fields.push("event_sequence");
	return fields;
}

function optionalInteger(value: unknown, path: string) {
	return value == null ? null : integerAt(value, path);
}

function revisionAt(value: unknown, path: string) {
	return integerAt(value, path);
}

function plainStringAt(value: unknown, path: string) {
	if (typeof value !== "string") invalid(path, "string", value);
	return value;
}

function uuidAt(value: unknown, path: string) {
	const uuid = stringAt(value, path);
	if (
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
			uuid,
		)
	)
		invalid(path, "non-nil hyphenated UUID", value);
	return uuid;
}

function invalid(path: string, expected: string, actual: unknown): never {
	throw new WireValidationError(path, expected, actual);
}
