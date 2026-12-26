import type {
	DynamicControllerActionOutcome,
	DynamicPreviewOperation,
	DynamicControllerValueActionRequest,
	DynamicFixAtActionRequest,
	DynamicInstanceActionOutcome,
	DynamicInstanceOverridesProjection,
	DynamicOffActionRequest,
	DynamicRuntimeSnapshotProjection,
	DynamicRuntimeStopOwner,
	DynamicStartActionRequest,
	DynamicValueTimingProjection,
} from "../generated/light-wire";
import {
	decodeDynamicRuntimeStopMetadata,
	dynamicRuntimeStopRequest,
	type DynamicRuntimeStopIdentity,
} from "../dynamicRuntimeStopWire";
import { decodePlaybackOutcome } from "../playbackWire";
import { WireValidationError } from "../wireValidation";
import { jsonRequest, type LiveClientTransport } from "./transport";

const NO_TIMING: DynamicValueTimingProjection = {};
const DEFAULT_OVERRIDES: DynamicInstanceOverridesProjection = {
	size: 1,
	speed_multiplier: { numerator: 1, denominator: 1 },
	phase_offset_degrees: 0,
};

export class DynamicsApiClient {
	constructor(private readonly transport: LiveClientTransport) {}

	async preview(
		showId: string,
		dynamicId: string,
		previewId: string,
		operation: DynamicPreviewOperation,
	): Promise<boolean> {
		const result = await this.transport.sendAction({
			type: "dynamic_preview",
			request: { show_id: showId, dynamic_id: dynamicId, preview_id: previewId, operation },
		});
		if (typeof result !== "boolean")
			throw new WireValidationError("$", "a Dynamic preview status", result);
		return result;
	}

	runtime(showId: string): Promise<DynamicRuntimeSnapshotProjection> {
		return this.transport
			.request<unknown>("/api/v2/dynamics/runtime", {
				headers: { "x-tosk-show": showId },
			})
			.then(decodeDynamicRuntimeStopMetadata);
	}

	async stopRuntimeLive(
		owner: DynamicRuntimeStopOwner,
		identity: DynamicRuntimeStopIdentity,
	) {
		const request = dynamicRuntimeStopRequest(
			owner,
			identity,
		);
		const value = await this.transport.sendAction({type: "playback", request});
		const outcome = decodePlaybackOutcome(value);
		if (outcome.requested.kind !== "playback" || request.address.kind !== "playback" || outcome.requested.page !== request.address.page || outcome.requested.position !== request.address.position)
			throw new WireValidationError(
				"$.requested",
				"the exact requested Dynamic stop owner",
				outcome.requested,
			);
	}

	start(
		showId: string,
		dynamicId: string,
		targets: string[] = [],
		overrides: DynamicInstanceOverridesProjection = DEFAULT_OVERRIDES,
		timing: DynamicValueTimingProjection = NO_TIMING,
		undoGroup?: string,
	): Promise<DynamicInstanceActionOutcome> {
		const request: Omit<DynamicStartActionRequest, "request_id"> = {
			targets,
			overrides,
			timing,
			undo_group: undoGroup,
		};
		return this.post(
			`/api/v2/dynamics/${encodeURIComponent(dynamicId)}/start`,
			showId,
			request,
		);
	}

	toggle(
		dynamicId: string,
		targets: string[] = [],
		overrides: DynamicInstanceOverridesProjection = DEFAULT_OVERRIDES,
		timing: DynamicValueTimingProjection = NO_TIMING,
		undoGroup?: string,
	): Promise<DynamicInstanceActionOutcome> {
		const requestId = crypto.randomUUID();
		const request: DynamicStartActionRequest = {
			request_id: requestId,
			targets,
			overrides,
			timing,
			undo_group: undoGroup,
		};
		return this.transport.sendAction(
			{
				type: "dynamic_toggle",
				request: { dynamic_id: dynamicId, request },
			},
			requestId,
		) as Promise<DynamicInstanceActionOutcome>;
	}

	off(
		showId: string,
		controllerId: string,
		timing: DynamicValueTimingProjection = NO_TIMING,
	): Promise<DynamicInstanceActionOutcome> {
		const request: Omit<DynamicOffActionRequest, "request_id"> = {
			timing,
		};
		return this.post(
			`/api/v2/dynamic-instances/${encodeURIComponent(controllerId)}/off`,
			showId,
			request,
		);
	}

	offLive(
		controllerId: string,
		timing: DynamicValueTimingProjection = NO_TIMING,
		suppliedRequestId?: string,
	): Promise<DynamicInstanceActionOutcome> {
		const requestId = suppliedRequestId ?? crypto.randomUUID();
		const request: DynamicOffActionRequest = {
			request_id: requestId,
			timing,
		};
		return this.transport.sendAction(
			{
				type: "dynamic_off",
				request: { controller_id: controllerId, request },
			},
			requestId,
		) as Promise<DynamicInstanceActionOutcome>;
	}

	setControllerValue(
		showId: string,
		controllerId: string,
		field: "size" | "speed" | "phase",
		value: number,
		undoGroup?: string,
	): Promise<DynamicControllerActionOutcome> {
		const request: Omit<DynamicControllerValueActionRequest, "request_id"> = {
			value,
			undo_group: undoGroup ?? null,
		};
		return this.post(
			`/api/v2/dynamic-instances/${encodeURIComponent(controllerId)}/${field}`,
			showId,
			request,
		);
	}

	setControllerValueLive(
		controllerId: string,
		field: "size" | "speed" | "phase",
		value: number,
		undoGroup?: string,
		suppliedRequestId?: string,
	): Promise<DynamicControllerActionOutcome> {
		const requestId = suppliedRequestId ?? crypto.randomUUID();
		const request: DynamicControllerValueActionRequest = {
			request_id: requestId,
			value,
			undo_group: undoGroup ?? null,
		};
		return this.transport.sendAction(
			{
				type: `dynamic_${field}`,
				request: { controller_id: controllerId, request },
			},
			requestId,
		) as Promise<DynamicControllerActionOutcome>;
	}

	fixAt(
		showId: string,
		request: Omit<DynamicFixAtActionRequest, "request_id">,
	): Promise<DynamicControllerActionOutcome> {
		return this.post("/api/v2/programmer/values/fix-at", showId, request);
	}

	fixAtLive(
		request: Omit<DynamicFixAtActionRequest, "request_id">,
	): Promise<DynamicControllerActionOutcome> {
		const requestId = crypto.randomUUID();
		return this.transport.sendAction(
			{
				type: "dynamic_fix_at",
				request: { ...request, request_id: requestId },
			},
			requestId,
		) as Promise<DynamicControllerActionOutcome>;
	}

	private post<T>(path: string, showId: string, body: unknown): Promise<T> {
		const request = jsonRequest("POST", body);
		return this.transport.request<T>(path, {
			...request,
			headers: {
				...request.headers,
				"x-tosk-show": showId,
			},
		});
	}
}
