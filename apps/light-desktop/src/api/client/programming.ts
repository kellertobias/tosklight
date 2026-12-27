import type { FixtureDefaultsPreview } from "../../features/fixtureDefaults/contracts";
import { decodeFixtureDefaultsPreview } from "../fixtureDefaultsWire";
import type {
	FixtureDefaultsPreviewRequest,
	FixtureDefaultsUpdateRequest,
	ShowObjectActionOutcome,
} from "../generated/light-wire";
import { jsonRequest } from "./transport";
import type { CommandPoolTapProjection } from "../types";
import type {
	PresetRecallOutcome,
	PresetRecallRequest,
	PresetRecallScope,
} from "../../features/presetRecall/contracts";
import type {
	ProgrammerPreloadLifecycleOutcome,
	ProgrammerPreloadLifecycleRequest,
} from "../../features/programmerPreloadLifecycle/contracts";
import type {
	ProgrammerPreloadValuesActionOutcome,
	ProgrammerPreloadValuesActionRequest,
} from "../../features/programmerPreloadValues/contracts";
import type {
	ProgrammerPriorityActionOutcome,
	ProgrammerPriorityActionRequest,
} from "../../features/programmerPriority/contracts";
import type {
	ProgrammerValuesActionOutcome,
	ProgrammerValuesActionRequest,
} from "../../features/programmerValues/contracts";
import type {
	CommandLineProjection,
	ProgrammingSnapshot,
	SelectionActionOutcome,
	SelectionActionRequest,
} from "../../features/programmingInteraction/contracts";
import type { AutoPresetFamily, PresetFamily } from "../../presetFamilies";
import type {
	GenerateFixturePresetsOutcome,
	GenerateFixturePresetsRequest,
	LiveAction,
	ProgrammingAlignAction,
} from "../generated/light-wire";
import {
	decodePresetRecallOutcome,
	encodePresetRecallRequest,
} from "../presetRecallWire";
import {
	decodeProgrammerPreloadLifecycleOutcome,
	encodeProgrammerPreloadLifecycleRequest,
} from "../programmerPreloadLifecycleWire";
import {
	decodeProgrammerPreloadValuesActionOutcome,
	encodeProgrammerPreloadValuesActionRequest,
} from "../programmerPreloadValuesWire";
import {
	decodeProgrammerPriorityActionOutcome,
	encodeProgrammerPriorityActionRequest,
} from "../programmerPriorityWire";
import {
	decodeProgrammerValuesActionOutcome,
	encodeProgrammerValuesActionRequest,
} from "../programmerValuesWire";
import {
	decodeSelectionActionOutcome,
	encodeSelectionActionRequest,
} from "../programmingSelectionWire";
import {
	decodeProgrammingCommandLine,
	decodeProgrammingInteractionSnapshot,
} from "../programmingWire";
import type { GeneratedFixturePresetResult } from "../types";
import type { LiveClientTransport } from "./transport";
import { decodeProgrammingAlignment } from "../programmingWireProjection";
import { recordAt, stringAt } from "../playbackWirePrimitives";
import { decodeCommandOperationResponse, WireValidationError } from "../wireValidation";

export class ProgrammingApiClient {
	constructor(private readonly transport: LiveClientTransport) {}

	async previewFixtureDefaults(
		family: string,
		expectedShowId?: string,
	): Promise<FixtureDefaultsPreview> {
		const body: FixtureDefaultsPreviewRequest = { family };
		const request = jsonRequest("POST", body);
		const value = await this.transport.request<unknown>(
			"/api/v2/fixture-defaults/preview",
			{
				...request,
				headers: expectedShowId
					? { ...request.headers, "x-tosk-show": expectedShowId }
					: request.headers,
			},
		);
		return decodeFixtureDefaultsPreview(value, expectedShowId);
	}

	updateFixtureDefaults(
		capture: FixtureDefaultsPreview,
		operation: "overwrite" | "reset",
	): Promise<ShowObjectActionOutcome> {
		const body: FixtureDefaultsUpdateRequest = {
			request_id: `${capture.capture_id}-${operation}`,
			capture_id: capture.capture_id,
			operation,
		};
		const request = jsonRequest("POST", body);
		return this.transport.request("/api/v2/fixture-defaults/update", {
			...request,
			headers: { ...request.headers, "x-tosk-show": capture.show_id },
		});
	}

	async programmingInteractionSnapshot(
		deskId: string,
	): Promise<ProgrammingSnapshot> {
		const value = await this.transport.request<unknown>(
			"/api/v2/programming-interaction/snapshot",
			{ headers: { "x-tosk-desk": deskId } },
		);
		return decodeProgrammingInteractionSnapshot(value, deskId);
	}

	async replaceProgrammingCommandLine(
		_deskId: string,
		text: string,
		expectedRevision: number,
	): Promise<CommandLineProjection> {
		const requestId = crypto.randomUUID();
		const value = await this.transport.sendAction(
			{
				type: "command_line_replace",
				request: {
					expected_revision: expectedRevision,
					text,
				},
			},
			requestId,
		);
		return decodeProgrammingCommandLine(value);
	}

	async applyProgrammingSelection(
		_deskId: string,
		request: SelectionActionRequest,
	): Promise<SelectionActionOutcome> {
		const wireRequest = encodeSelectionActionRequest(request);
		const value = await this.transport.sendAction(
			{ type: "programming_selection", request: wireRequest },
			wireRequest.request_id,
		);
		return decodeSelectionActionOutcome(value, request.requestId);
	}

	async programmerValuesLiveAction(
		sessionId: string,
		request: ProgrammerValuesActionRequest,
	): Promise<ProgrammerValuesActionOutcome> {
		const wireRequest = encodeProgrammerValuesActionRequest(request);
		const value = await this.transport.sendAction(
			{ type: "programming_values", request: wireRequest },
			wireRequest.request_id,
		);
		return decodeProgrammerValuesActionOutcome(value, request.requestId);
	}

	async programmerPriorityLiveAction(
		sessionId: string,
		request: ProgrammerPriorityActionRequest,
	): Promise<ProgrammerPriorityActionOutcome> {
		const wireRequest = encodeProgrammerPriorityActionRequest(request);
		const value = await this.transport.sendAction(
			{ type: "programmer_priority", request: wireRequest },
			wireRequest.request_id,
		);
		return decodeProgrammerPriorityActionOutcome(value, request);
	}

	async presetRecallLiveAction(
		scope: PresetRecallScope,
		request: PresetRecallRequest,
	): Promise<PresetRecallOutcome> {
		const wireRequest = encodePresetRecallRequest(request);
		const value = await this.transport.sendAction(
			{
				type: "preset_recall",
				request: {
					request_id: request.requestId,
					show_id: scope.showId,
					request: wireRequest,
				},
			},
			request.requestId,
		);
		return decodePresetRecallOutcome(value, request);
	}

	async programmerPreloadLifecycleLiveAction(
		sessionId: string,
		request: ProgrammerPreloadLifecycleRequest,
	): Promise<ProgrammerPreloadLifecycleOutcome> {
		const wireRequest = encodeProgrammerPreloadLifecycleRequest(request);
		const value = await this.transport.sendAction(
			{ type: "programmer_preload_lifecycle", request: wireRequest },
			wireRequest.request_id,
		);
		return decodeProgrammerPreloadLifecycleOutcome(value, request);
	}

	async programmerPreloadValuesLiveAction(
		sessionId: string,
		request: ProgrammerPreloadValuesActionRequest,
	): Promise<ProgrammerPreloadValuesActionOutcome> {
		const wireRequest = encodeProgrammerPreloadValuesActionRequest(request);
		const value = await this.transport.sendAction(
			{ type: "programmer_preload_values", request: wireRequest },
			wireRequest.request_id,
		);
		return decodeProgrammerPreloadValuesActionOutcome(value, request.requestId);
	}

	/**
	 * Requests an Align mode and resolves with the mode the desk actually holds.
	 * The server reports an activation that changed nothing (no selection) as Off.
	 */
	async align(mode: ProgrammingAlignAction) {
		const requestId = crypto.randomUUID();
		const response = await this.transport.sendAction(
			{
				type: "programming_align",
				request: {
					request_id: requestId,
					mode,
				},
			},
			requestId,
		);
		const outcome = recordAt(response, "$");
		if (stringAt(outcome.request_id, "$.request_id") !== requestId)
			throw new WireValidationError(
				"$.request_id",
				requestId,
				outcome.request_id,
			);
		return decodeProgrammingAlignment(outcome.alignment, "$.alignment");
	}

	controlFixtureAction(fixtureId: string, actionId: string, active: boolean) {
		const requestId = crypto.randomUUID();
		return this.transport.sendAction(
			{
				type: "fixture_control",
				request: {
					request_id: requestId,
					fixture_id: fixtureId,
					action_id: actionId,
					active,
				},
			},
			requestId,
		);
	}

	controlFixtureActions(
		targets: ReadonlyArray<{
			fixtureId: string;
			actionId: string;
			expectedProfileRevision: number;
		}>,
		expectedSelectionRevision: number,
		active: boolean,
	) {
		const requestId = crypto.randomUUID();
		return this.transport.sendAction(
			{
				type: "fixture_controls",
				request: {
					request_id: requestId,
					expected_selection_revision: expectedSelectionRevision,
					targets: targets.map((target) => ({
						fixture_id: target.fixtureId,
						action_id: target.actionId,
						expected_profile_revision: target.expectedProfileRevision,
					})),
					active,
				},
			},
			requestId,
		);
	}

	generateFixturePresets(
		fixtureIds: string[],
		expectedShowRevision: number,
		autoFamily?: AutoPresetFamily,
	): Promise<GeneratedFixturePresetResult & { showRevision: number }> {
		const requestId = crypto.randomUUID();
		const request = {
			request_id: requestId,
			expected_show_revision: expectedShowRevision,
			fixture_ids: fixtureIds,
			...(autoFamily && { auto_family: autoFamily.toLowerCase() as Lowercase<AutoPresetFamily> }),
		} satisfies GenerateFixturePresetsRequest;
		return this.transport
			.request<GenerateFixturePresetsOutcome>(
				"/api/v2/preset-profile-generation/update",
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(request),
				},
			)
			.then((outcome) => {
				if (outcome.request_id !== requestId)
					throw new Error("Preset generation returned a mismatched request ID");
				return {
					created: outcome.created.map((preset) => ({
						...preset,
						address: {
							...preset.address,
							family: legacyPresetFamily(preset.address.family),
						},
					})),
					showRevision: outcome.show_revision,
				};
			});
	}

	async pressRecordKey() {
		const requestId = crypto.randomUUID();
		const result = decodeCommandOperationResponse(
			await this.transport.sendAction(
				{
					type: "command_key",
					request: { key: "REC", phase: "press", request_id: requestId },
				},
				requestId,
			),
		);
		if (result.request_id !== requestId)
			throw new Error("Record response request ID does not match");
		if (result.outcome === "rejected") throw new Error(result.error);
		return result.outcome === "accepted" &&
			result.command_line.text.trim() === "RECORD";
	}

	setCommandLine(value: string) {
		return this.send({
			type: "command_line_set",
			request: { value },
		});
	}

	setCommandTarget(value: "FIXTURE" | "GROUP") {
		return this.send({
			type: "command_target",
			request: { value },
		});
	}

	executeCommandLine(value: string, poolTap?: CommandPoolTapProjection) {
		return this.send({
			type: "command_line_execute",
			request: { value, ...(poolTap ? { pool_tap: poolTap } : {}) },
		});
	}

	undoProgrammer() {
		return this.send({ type: "programmer_undo" });
	}

	toggleFixtureFreeze(
		families: Array<"intensity" | "color" | "position" | "beam"> = [],
	) {
		return this.send({
			type: "fixture_freeze",
			request: { operation: "toggle", families },
		});
	}

	private async send(action: LiveAction) {
		try {
			return await this.transport.sendAction(action);
		} catch (error) {
			if (
				!(error instanceof Error) ||
				!error.message.includes("the active show is changing")
			)
				throw error;
			// A show-object commit owns the activation boundary only briefly. Keep one
			// operator gesture intact instead of surfacing a transient Busy response.
			await new Promise((resolve) => globalThis.setTimeout(resolve, 15));
			return this.transport.sendAction(action);
		}
	}
}

function legacyPresetFamily(
	family: "mixed" | "intensity" | "color" | "position" | "beam",
): PresetFamily {
	switch (family) {
		case "mixed":
			return "Mixed";
		case "intensity":
			return "Intensity";
		case "color":
			return "Color";
		case "position":
			return "Position";
		case "beam":
			return "Beam";
	}
}
