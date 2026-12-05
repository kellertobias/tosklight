import { describe, expect, it, vi } from "vitest";
import { HttpPatchTransport, toWireFixture } from "../../api/PatchTransport";
import {
	decodePatchEventServerMessage,
	decodePatchFixturesOutcome,
	decodePatchSnapshot,
} from "../../api/patchWire";
import type { FixtureDefinition } from "../../api/types";
import {
	blankFixtureProfile,
	fixtureDefinitionsFromProfiles,
} from "../../components/setup/fixtureProfileModel";
import type {
	PatchChange,
	PatchFixtureProjection,
	PatchFixtureUpdateAction,
	PatchMutation,
	PatchMutationOutcome,
	PatchProfileRevision,
	PatchSnapshot,
} from "./contracts";
import {
	changedPatchFixtureCandidate,
	createPatchDefinitionResolver,
	newPatchFixtureCandidate,
	patchedFixtureCandidate,
	projectionToPatchedFixture,
} from "./model";
import { patchMutation } from "./mutationSupport";
import { patchedFixtureResults } from "./PatchContext";
import { PatchSession } from "./session";
import { PatchStore } from "./store";
import {
	type PatchEventObserver,
	type PatchEventStream,
	type PatchTransport,
	PatchTransportError,
} from "./transport";

const SHOW_ID = "10000000-0000-0000-0000-000000000001";
const PROFILE_ID = "20000000-0000-0000-0000-000000000001";
const MODE_ID = "30000000-0000-0000-0000-000000000001";
const FIXTURE_ID = "40000000-0000-0000-0000-000000000001";
const CORRELATION_ID = "50000000-0000-0000-0000-000000000001";

function definition(): FixtureDefinition {
	const profile = blankFixtureProfile();
	profile.id = PROFILE_ID;
	profile.revision = 3;
	profile.manufacturer = "Acme";
	profile.name = "Atomic Wash";
	profile.short_name = "Atomic Wash";
	profile.fixture_type = "wash";
	profile.modes[0].id = MODE_ID;
	profile.modes[0].name = "16 channel";
	profile.modes[0].splits = [{ number: 1, footprint: 16 }];
	return fixtureDefinitionsFromProfiles([profile])[0];
}

function profileProjection(): PatchProfileRevision {
	return {
		profileId: PROFILE_ID,
		profileRevision: 3,
		contentDigest: "digest",
		manufacturer: "Acme",
		name: "Atomic Wash",
		fixtureType: "wash",
		patchPolicy: "dmx",
		referencedModes: [
			{
				modeId: MODE_ID,
				name: "16 channel",
				splits: [{ split: 1, footprint: 16 }],
			},
		],
		profileSnapshot: null,
	};
}

function fixtureProjection(
	fixtureId = FIXTURE_ID,
	fixtureNumber = 1,
): PatchFixtureProjection {
	return {
		fixtureId,
		fixtureRevision: 1,
		fixtureNumber,
		virtualFixtureNumber: null,
		name: "Atomic Wash " + fixtureNumber,
		profileId: PROFILE_ID,
		profileRevision: 3,
		modeId: MODE_ID,
		splitPatches: [{ split: 1, universe: 1, address: fixtureNumber }],
		layerId: "default",
		directControl: null,
		location: { x: 0, y: 0, z: 0 },
		rotation: { x: 0, y: 0, z: 0 },
		logicalHeads: [
			{
				profileHeadId: "60000000-0000-0000-0000-000000000001",
				headIndex: 0,
				fixtureId: "70000000-0000-0000-0000-000000000001",
			},
		],
		multipatch: [],
		moveInBlackEnabled: true,
		moveInBlackDelayMillis: 0,
		highlightOverrides: [],
	};
}

function snapshot(
	showRevision = 1,
	patchRevision = 1,
	cursor = 10,
	fixtures: PatchFixtureProjection[] = [],
): PatchSnapshot {
	return {
		showId: SHOW_ID,
		showRevision,
		patchRevision,
		cursor,
		fixtures,
		profileRevisions: fixtures.length ? [profileProjection()] : [],
	};
}

function delta(
	showRevision: number,
	patchRevision: number,
	sequence: number,
	fixtures: PatchFixtureProjection[] = [],
): PatchChange {
	return {
		showId: SHOW_ID,
		showRevision,
		patchRevision,
		eventSequence: sequence,
		fixtures,
		removedFixtureIds: [],
		profileRevisions: fixtures.length ? [profileProjection()] : [],
	};
}

function outcome(
	requestId: string,
	showRevision = 2,
	patchRevision = 2,
	fixtures: PatchFixtureProjection[] = [],
): PatchMutationOutcome {
	return {
		requestId,
		replayed: false,
		changed: true,
		...delta(showRevision, patchRevision, 11, fixtures),
	};
}

function wireProfileProjection() {
	const profile = profileProjection();
	return {
		profile_id: profile.profileId,
		profile_revision: profile.profileRevision,
		content_digest: profile.contentDigest,
		manufacturer: profile.manufacturer,
		name: profile.name,
		fixture_type: profile.fixtureType,
		patch_policy: profile.patchPolicy,
		referenced_modes: profile.referencedModes.map((mode) => ({
			mode_id: mode.modeId,
			name: mode.name,
			splits: mode.splits,
		})),
	};
}

function wireFixtureProjection(fixtureId = FIXTURE_ID, fixtureNumber = 1) {
	const fixture = fixtureProjection(fixtureId, fixtureNumber);
	return {
		fixture_id: fixture.fixtureId,
		fixture_revision: fixture.fixtureRevision,
		fixture_number: fixture.fixtureNumber,
		virtual_fixture_number: fixture.virtualFixtureNumber,
		name: fixture.name,
		profile_id: fixture.profileId,
		profile_revision: fixture.profileRevision,
		mode_id: fixture.modeId,
		split_patches: fixture.splitPatches,
		layer_id: fixture.layerId,
		direct_control: null,
		location: fixture.location,
		stage_position_set: fixture.stagePositionSet ?? false,
		rotation: fixture.rotation,
		logical_heads: fixture.logicalHeads.map((head) => ({
			profile_head_id: head.profileHeadId,
			head_index: head.headIndex,
			fixture_id: head.fixtureId,
		})),
		multipatch: [],
		installed_appearance: {
			light_source: { type: "profile_default" },
			color_temperature_kelvin: null,
			gel: { type: "open_white" },
			shaper_angles_degrees: [0, 0, 0, 0] as [number, number, number, number],
		},
		move_in_black_enabled: fixture.moveInBlackEnabled,
		move_in_black_delay_millis: fixture.moveInBlackDelayMillis,
		highlight_overrides: [],
	};
}

function wireDelta(
	showRevision: number,
	patchRevision: number,
	sequence: number,
	fixtures: ReturnType<typeof wireFixtureProjection>[] = [],
) {
	return {
		show_id: SHOW_ID,
		show_revision: showRevision,
		patch_revision: patchRevision,
		event_sequence: sequence,
		fixtures,
		removed_fixture_ids: [],
		profile_revisions: fixtures.length ? [wireProfileProjection()] : [],
	};
}

function wireSnapshot(
	showRevision = 1,
	patchRevision = 1,
	cursor = 10,
	fixtures: ReturnType<typeof wireFixtureProjection>[] = [],
) {
	return {
		show_id: SHOW_ID,
		show_revision: showRevision,
		patch_revision: patchRevision,
		cursor: { sequence: cursor },
		fixtures,
		profile_revisions: fixtures.length ? [wireProfileProjection()] : [],
	};
}

function wireOutcome(
	requestId: string,
	showRevision = 2,
	patchRevision = 2,
	fixtures: ReturnType<typeof wireFixtureProjection>[] = [],
) {
	return {
		request_id: requestId,
		replayed: false,
		changed: true,
		...wireDelta(showRevision, patchRevision, 11, fixtures),
	};
}

function candidate(fixtureId = FIXTURE_ID, fixtureNumber = 1) {
	const created = newPatchFixtureCandidate({
		name: "Atomic Wash " + fixtureNumber,
		fixture_number: fixtureNumber,
		definition: definition(),
		universe: 1,
		address: fixtureNumber,
	});
	created.input.fixtureId = fixtureId;
	created.fixture.fixture_id = fixtureId;
	return created;
}

describe("Patch v2 wire boundary", () => {
	it("creates Internal Audio fixtures with regular IDs and portable default bindings", () => {
		const profile = blankFixtureProfile();
		profile.id = PROFILE_ID;
		profile.revision = 3;
		profile.patch_policy = "internal";
		profile.modes[0].id = MODE_ID;
		profile.modes[0].splits = [{ number: 1, footprint: 0 }];
		const created = newPatchFixtureCandidate({
			name: "Audio Player 10",
			fixture_number: 10,
			definition: fixtureDefinitionsFromProfiles([profile])[0],
			universe: null,
			address: null,
		});

		expect(created.fixture).toMatchObject({
			fixture_number: 10,
			virtual_fixture_number: null,
			universe: null,
			address: null,
			internal_bindings: { library: "default", output: "default" },
		});
		expect(created.input.internalBindings).toEqual({
			library: "default",
			output: "default",
		});
	});

	it("derives selection targets from authoritative logical heads", () => {
		expect(patchedFixtureResults([candidate()], [fixtureProjection()])).toEqual(
			[
				{
					fixtureId: FIXTURE_ID,
					selectionFixtureIds: ["70000000-0000-0000-0000-000000000001"],
				},
			],
		);
	});

	it("accepts a complete targeted snapshot and rejects unsafe revisions", () => {
		const value = wireSnapshot(7, 4, 22, [wireFixtureProjection()]);
		expect(decodePatchSnapshot(value)).toMatchObject({
			showId: SHOW_ID,
			showRevision: 7,
			patchRevision: 4,
			cursor: 22,
		});
		expect(() =>
			decodePatchSnapshot({
				...value,
				show_revision: Number.MAX_SAFE_INTEGER + 1,
			}),
		).toThrow("$.show_revision");
	});

	it("maps portable installed appearance and rejects non-canonical gel colors", () => {
		const appearance = {
			light_source: { type: "tungsten" },
			color_temperature_kelvin: 3200,
			gel: {
				type: "built_in",
				catalog_id: "touring-gels",
				entry_id: "deep-red",
				embedded_fallback: {
					number: "R1",
					name: "Deep red",
					display_srgb: "#D92838",
					visualizer_srgb: "#C01020",
				},
			},
			shaper_angles_degrees: [-10, 20, 0, 179],
		};
		const value = wireSnapshot(7, 4, 22, [wireFixtureProjection()]);
		Object.assign(value.fixtures[0], { installed_appearance: appearance });
		const decoded = decodePatchSnapshot(value);
		expect(decoded.fixtures[0].installedAppearance).toEqual({
			lightSource: { type: "tungsten" },
			luminousOutputLumens: null,
			colorTemperatureKelvin: 3200,
			gel: {
				type: "built_in",
				catalogId: "touring-gels",
				entryId: "deep-red",
				embeddedFallback: {
					number: "R1",
					name: "Deep red",
					displaySrgb: "#D92838",
					visualizerSrgb: "#C01020",
				},
			},
			shaperAnglesDegrees: [-10, 20, 0, 179],
		});

		appearance.gel.embedded_fallback.visualizer_srgb = "#c01020";
		expect(() => decodePatchSnapshot(value)).toThrow("visualizer_srgb");
	});

	it("requires a Patch event delta to carry its enclosing sequence", () => {
		const message = {
			type: "event",
			event: {
				sequence: 11,
				occurred_at: "2026-07-19T12:00:00Z",
				desk_id: null,
				class: "projection",
				object: { capability: "show", id: "patch:" + SHOW_ID },
				source: { kind: "action", source: "http" },
				correlation_id: CORRELATION_ID,
				delivery: "lossless",
				payload: {
					type: "show_patch_changed",
					delta: wireDelta(2, 2, 11, [wireFixtureProjection()]),
				},
			},
		};
		expect(decodePatchEventServerMessage(message)).toMatchObject({
			type: "event",
			sequence: 11,
			change: { showId: SHOW_ID, patchRevision: 2 },
		});
		expect(() =>
			decodePatchEventServerMessage({
				...message,
				event: {
					...message.event,
					payload: {
						type: "show_patch_changed",
						delta: wireDelta(2, 2, 12),
					},
				},
			}),
		).toThrow("$.event.payload.delta.event_sequence");
	});

	it("rejects a changed outcome without a semantic event sequence", () => {
		const value = wireOutcome("request-1");
		expect(() =>
			decodePatchFixturesOutcome({ ...value, event_sequence: null }),
		).toThrow("$.event_sequence");
	});
});

describe("Patch v2 network boundary", () => {
	it("calls the browser fetch implementation with its required global receiver", async () => {
		const originalFetch = globalThis.fetch;
		let receiver: unknown;
		globalThis.fetch = async function (this: unknown) {
			receiver = this;
			return new Response(JSON.stringify(wireSnapshot()), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		} as typeof fetch;

		try {
			const transport = new HttpPatchTransport({
				baseUrl: "http://desk.local",
				sessionToken: "session-token",
			});
			await transport.snapshot(SHOW_ID);
			expect(receiver).toBe(globalThis);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it.each([
		1, 4,
	])("sends one atomic request for a batch of %i fixture(s) and no unrelated reads", async (count) => {
		const fetchMock = vi.fn(
			async (_input: RequestInfo | URL, init?: RequestInit) => {
				const body = JSON.parse(String(init?.body)) as {
					request_id: string;
					fixtures: unknown[];
					placements: unknown[];
				};
				expect(body.placements).toEqual([]);
				return new Response(JSON.stringify(wireOutcome(body.request_id)), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		);
		const transport = new HttpPatchTransport({
			baseUrl: "http://desk.local",
			sessionToken: "session-token",
			fetch: fetchMock as typeof fetch,
		});
		const inputs = Array.from({ length: count }, (_, index) => {
			const item = candidate(
				"40000000-0000-0000-0000-" + String(index + 1).padStart(12, "0"),
				index + 1,
			);
			return item.input;
		});

		await transport.patchFixtures(SHOW_ID, 7, {
			requestId: "request-" + count,
			fixtures: inputs,
			removeFixtureIds: [],
		});

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).toBe("http://desk.local/api/v2/patch/fixtures");
		expect(JSON.parse(String(init?.body)).fixtures).toHaveLength(count);
		expect((init?.headers as Headers).get("if-match")).toBe("7");
		expect((init?.headers as Headers).get("x-tosk-show")).toBe(SHOW_ID);
		expect(String(url)).not.toMatch(
			/\/bootstrap|\/playbacks|\/shows$|\/configuration|\/media-servers|\/fixture-library|\/fixture-profiles/,
		);
	});

	it.each<{
		action: PatchFixtureUpdateAction;
		wireAction: Record<string, unknown>;
	}>([
		{ action: {type: "replace_profile", profileId: PROFILE_ID, profileRevision: 3, modeId: MODE_ID,
			headMapping: [{fixtureId: FIXTURE_ID, targetProfileHeadId: null}], expectedShowRevision: 9, expectedPatchRevision: 7},
			wireAction: {action:"replace_profile",profile_id:PROFILE_ID,profile_revision:3,mode_id:MODE_ID,
				head_mapping:[{fixture_id:FIXTURE_ID,target_profile_head_id:null}],root_programming_mapping:[]} },
		{
			action: {
				type: "set_masters",
				groupMastersEnabled: false,
				grandMasterEnabled: true,
			},
			wireAction: {
				action: "set_masters",
				group_masters_enabled: false,
				grand_master_enabled: true,
			},
		},
		{
			action: { type: "set_position_calibration", calibration: { revision: 3, quality: "estimated", source: null, pan_zero_degrees: -720.5, tilt_zero_degrees: 15 } },
			wireAction: { action: "set_position_calibration", calibration: { revision: 3, quality: "estimated", source: null, pan_zero_degrees: -720.5, tilt_zero_degrees: 15 } },
		},
		{
			action: { type: "set_position_calibration", calibration: null },
			wireAction: { action: "set_position_calibration", calibration: null },
		},
		{
			action: { type: "set_color_calibration", calibration: null },
			wireAction: { action: "set_color_calibration", calibration: null },
		},
		{
			action: { type: "set_pan_tilt", invertPan: true, invertTilt: false },
			wireAction: {
				action: "set_pan_tilt",
				invert_pan: true,
				invert_tilt: false,
			},
		},
		{
			action: {
				type: "set_move_in_black",
				enabled: false,
				delayMillis: 750,
			},
			wireAction: {
				action: "set_move_in_black",
				enabled: false,
				delay_millis: 750,
			},
		},
		{
			action: { type: "set_location_axis", axis: "z", millimetres: 1250 },
			wireAction: {
				action: "set_location_axis",
				axis: "z",
				millimetres: 1250,
			},
		},
		{
			action: { type: "set_rotation_axis", axis: "y", degrees: -45.5 },
			wireAction: {
				action: "set_rotation_axis",
				axis: "y",
				degrees: -45.5,
			},
		},
		{
			action: { type: "set_bracket_angle", degrees: 30 },
			wireAction: { action: "set_bracket_angle", degrees: 30 },
		},
		{
			action: { type: "set_shaper_module_rotation", degrees: null },
			wireAction: {
				action: "set_shaper_module_rotation",
				degrees: null,
			},
		},
		{
			action: { type: "set_static_shaper_angle", element: 3, degrees: 12 },
			wireAction: {
				action: "set_static_shaper_angle",
				element: 3,
				degrees: 12,
			},
		},
		{
			action: {
				type: "set_installed_appearance",
				appearance: {
					lightSource: { type: "tungsten" },
					luminousOutputLumens: null,
					colorTemperatureKelvin: 3200,
					gel: {
						type: "custom",
						name: "Warm tint",
						colorSrgb: "#FFCC99",
						note: null,
					},
					shaperAnglesDegrees: [1, 2, 3, 4],
				},
			},
			wireAction: {
				action: "set_installed_appearance",
				appearance: {
					light_source: { type: "tungsten" },
					luminous_output_lumens: null,
					color_temperature_kelvin: 3200,
					gel: {
						type: "custom",
						name: "Warm tint",
						color_srgb: "#FFCC99",
						note: null,
					},
					shaper_angles_degrees: [1, 2, 3, 4],
				},
			},
		},
	])("maps $action.type to one sparse fixture update body", async ({
		action,
		wireAction,
	}) => {
		let body: Record<string, unknown> | null = null;
		const fetchMock = vi.fn(
			async (_input: RequestInfo | URL, init?: RequestInit) => {
				body = JSON.parse(String(init?.body));
				return new Response(JSON.stringify(wireOutcome("update-1")), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		);
		const transport = new HttpPatchTransport({
			baseUrl: "http://desk.local",
			sessionToken: "session-token",
			fetch: fetchMock as typeof fetch,
		});

		await transport.patchFixtureUpdate(
			SHOW_ID,
			FIXTURE_ID,
			9,
			7,
			12,
			"update-1",
			"copy-2",
			action,
		);

		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).toBe(
			`http://desk.local/api/v2/patch/fixtures/${FIXTURE_ID}/update`,
		);
		expect((init?.headers as Headers).get("if-match")).toBe("7");
		expect(body).toEqual({
			request_id: "update-1",
			expected_fixture_revision: 9,
			expected_patch_revision: 7,
			expected_show_revision: 12,
			multipatch_instance_id: "copy-2",
			...wireAction,
		});
	});

	it("sends placement starts and sparse operator overrides without final assignments", async () => {
		let body: Record<string, unknown> | null = null;
		const fetchMock = vi.fn(
			async (_input: RequestInfo | URL, init?: RequestInit) => {
				body = JSON.parse(String(init?.body));
				return new Response(JSON.stringify(wireOutcome("place-3")), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		);
		const transport = new HttpPatchTransport({
			baseUrl: "http://desk.local",
			sessionToken: "session-token",
			fetch: fetchMock as typeof fetch,
		});
		const candidates = [1, 2, 3].map((number) =>
			candidate(
				`40000000-0000-0000-0000-${String(number).padStart(12, "0")}`,
				number,
			),
		);
		candidates[1].fixture.address = 50;
		candidates[1].fixture.split_patches = [
			{ split: 1, universe: 1, address: 50 },
		];
		candidates[1].input = {
			...candidates[1].input,
			splitPatches: [{ split: 1, universe: 1, address: 50 }],
		};
		const fixtureIds = candidates.map((item) => item.fixture.fixture_id);
		const mutation = patchMutation(
			"place-3",
			candidates,
			[],
			[
				{
					fixtureIds,
					splits: [
						{
							split: 1,
							universe: 1,
							address: 1,
							mode: {
								type: "operator_overrides",
								overrides: [
									{
										fixtureId: fixtureIds[1],
										universe: 1,
										address: 50,
									},
								],
							},
						},
					],
				},
			],
		);

		await transport.patchFixtures(SHOW_ID, 7, mutation);

		expect(body).toMatchObject({
			request_id: "place-3",
			fixtures: fixtureIds.map((fixtureId, index) => ({
				fixture_id: fixtureId,
				fixture_number: index + 1,
				split_patches: [{ split: 1, universe: null, address: null }],
			})),
			placements: [
				{
					fixture_ids: fixtureIds,
					splits: [
						{
							split: 1,
							universe: 1,
							address: 1,
							mode: {
								type: "operator_overrides",
								overrides: [
									{
										fixture_id: fixtureIds[1],
										universe: 1,
										address: 50,
									},
								],
							},
						},
					],
				},
			],
		});
	});

	it("subscribes only to the active show's Patch projection and closes with the view", () => {
		const sockets: FakeWebSocket[] = [];
		class CapturingWebSocket extends FakeWebSocket {
			constructor(url: string | URL, protocols?: string | string[]) {
				super(url, protocols);
				sockets.push(this);
			}
		}
		const transport = new HttpPatchTransport({
			baseUrl: "http://desk.local",
			sessionToken: "session-token",
			webSocket: CapturingWebSocket as unknown as typeof WebSocket,
		});
		const observer: PatchEventObserver = {
			message: vi.fn(),
			error: vi.fn(),
			closed: vi.fn(),
		};

		const stream = transport.subscribe(SHOW_ID, 19, observer);
		sockets[0].emit("open", new Event("open"));

		expect(JSON.parse(sockets[0].sent[0])).toEqual({
			type: "subscribe",
			filter: {
				capabilities: ["show"],
				classes: ["projection"],
				objects: [{ capability: "show", id: "patch:" + SHOW_ID }],
			},
			after_sequence: 19,
			capacity: 128,
			rate_limits: [],
		});
		stream.close();
		expect(sockets[0].close).toHaveBeenCalledOnce();
	});
});

describe("Patch optimistic store", () => {
	const resolve = createPatchDefinitionResolver([definition()]);

	it("shows the complete pending batch immediately, then reconciles authoritatively", () => {
		const store = new PatchStore(SHOW_ID, resolve);
		store.applySnapshot(snapshot());
		const candidates = [
			candidate(FIXTURE_ID, 1),
			candidate("40000000-0000-0000-0000-000000000002", 2),
		];
		store.begin("request-batch", candidates, []);

		expect(store.getSnapshot().fixtures).toHaveLength(2);
		expect(store.getSnapshot().pendingFixtureIds).toEqual(
			new Set(candidates.map((item) => item.fixture.fixture_id)),
		);

		store.applyOutcome(
			"request-batch",
			outcome("request-batch", 2, 2, [
				fixtureProjection(FIXTURE_ID, 1),
				fixtureProjection("40000000-0000-0000-0000-000000000002", 2),
			]),
		);
		expect(store.getSnapshot()).toMatchObject({
			showRevision: 2,
			patchRevision: 2,
			cursor: 11,
		});
		expect(store.getSnapshot().pendingFixtureIds.size).toBe(0);
		expect(store.getSnapshot().fixtures[0].logical_heads[0]).toEqual({
			profile_head_id: "60000000-0000-0000-0000-000000000001",
			head_index: 0,
			fixture_id: "70000000-0000-0000-0000-000000000001",
		});
	});

	it("reconciles each queued write with its own optimistic definition", () => {
		const store = new PatchStore(SHOW_ID, () => null);
		store.applySnapshot(snapshot());
		const first = candidate(FIXTURE_ID, 1);
		first.fixture.definition = {
			...first.fixture.definition,
			name: "First request definition",
		};
		const second = candidate(FIXTURE_ID, 2);
		second.fixture.definition = {
			...second.fixture.definition,
			name: "Second request definition",
		};
		store.begin("request-first", [first], []);
		store.begin("request-second", [second], []);

		store.applyOutcome(
			"request-first",
			outcome("request-first", 2, 2, [fixtureProjection(FIXTURE_ID, 1)]),
		);
		store.rollback("request-second", new Error("second request failed"));

		expect(store.getSnapshot().fixtures[0].definition.name).toBe(
			"First request definition",
		);
	});

	it("rolls back only the failed overlay and preserves a newer external delta", () => {
		const store = new PatchStore(SHOW_ID, resolve);
		store.applySnapshot(snapshot());
		store.begin("request-local", [candidate(FIXTURE_ID, 1)], []);
		expect(
			store.applyDelta(
				delta(2, 2, 11, [
					fixtureProjection("40000000-0000-0000-0000-000000000009", 9),
				]),
			),
		).toBe("applied");

		store.rollback("request-local", new Error("network failed"));

		expect(
			store.getSnapshot().fixtures.map((fixture) => fixture.fixture_id),
		).toEqual(["40000000-0000-0000-0000-000000000009"]);
		expect(store.getSnapshot().error).toBe("network failed");
	});

	it("requests repair when a Patch revision is skipped", () => {
		const store = new PatchStore(SHOW_ID, resolve);
		store.applySnapshot(snapshot());
		expect(store.applyDelta(delta(4, 3, 14))).toBe("repair");
		expect(store.getSnapshot().patchRevision).toBe(1);
	});

	it("requests repair when an advanced Patch revision has an old event cursor", () => {
		const store = new PatchStore(SHOW_ID, resolve);
		store.applySnapshot(snapshot(1, 1, 20));
		expect(store.applyDelta(delta(2, 2, 19))).toBe("repair");
		expect(store.getSnapshot().patchRevision).toBe(1);
	});

	it("leaves the authoritative projection unchanged when reconciliation fails", () => {
		const store = new PatchStore(SHOW_ID, resolve);
		store.applySnapshot(snapshot(1, 1, 20, [fixtureProjection()]));
		const before = store.getSnapshot();
		const malformed = delta(2, 2, 21, [
			{
				...fixtureProjection(),
				profileId: "80000000-0000-0000-0000-000000000001",
			},
		]);

		expect(() => store.applyDelta(malformed)).toThrow(
			"references missing profile",
		);
		expect(store.getSnapshot()).toEqual(before);
	});
});

describe("Patch session repair lifecycle", () => {
	it("does no snapshot or socket work before the first Patch view mounts", async () => {
		const transport = new FakePatchTransport([snapshot()]);
		const session = patchSession(transport);

		expect(transport.snapshot).not.toHaveBeenCalled();
		expect(transport.subscribe).not.toHaveBeenCalled();

		const release = session.activate();
		await vi.waitFor(() => expect(transport.snapshot).toHaveBeenCalledOnce());
		await vi.waitFor(() =>
			expect(session.store.getSnapshot().status).toBe("ready"),
		);
		expect(transport.subscribe).toHaveBeenCalledOnce();
		release();
		await Promise.resolve();
	});

	it("hides retained authority and refuses writes across a view restart", async () => {
		const transport = new FakePatchTransport([
			snapshot(1, 1, 10, [fixtureProjection()]),
			snapshot(2, 1, 12, [fixtureProjection()]),
		]);
		const session = patchSession(transport);
		const releaseFirst = session.activate();
		await vi.waitFor(() =>
			expect(session.store.getSnapshot().status).toBe("ready"),
		);

		releaseFirst();
		await Promise.resolve();
		expect(session.store.getSnapshot()).toMatchObject({
			status: "loading",
			fixtures: [],
		});

		const releaseSecond = session.activate();
		expect(session.store.getSnapshot()).toMatchObject({
			status: "loading",
			fixtures: [],
		});
		await expect(
			session.updateFixture(FIXTURE_ID, { name: "Stale edit" }),
		).rejects.toThrow("Patch authority changed before the mutation completed");
		await vi.waitFor(() =>
			expect(session.store.getSnapshot().status).toBe("ready"),
		);
		expect(transport.snapshot).toHaveBeenCalledTimes(2);
		releaseSecond();
		await Promise.resolve();
	});

	it("drops a late mutation outcome after the final Patch view releases", async () => {
		const transport = new FakePatchTransport([
			snapshot(1, 1, 10, [fixtureProjection()]),
		]);
		let complete!: (outcome: PatchMutationOutcome) => void;
		transport.patchFixtures.mockImplementation(
			() =>
				new Promise((resolve) => {
					complete = resolve;
				}),
		);
		const session = patchSession(transport);
		const release = session.activate();
		await vi.waitFor(() =>
			expect(session.store.getSnapshot().status).toBe("ready"),
		);

		const write = session.updateFixture(FIXTURE_ID, { name: "Late name" });
		await vi.waitFor(() =>
			expect(transport.patchFixtures).toHaveBeenCalledOnce(),
		);
		const request = transport.patchFixtures.mock.calls[0][2];
		release();
		await Promise.resolve();
		complete(outcome(request.requestId, 2, 2, [fixtureProjection()]));

		await expect(write).rejects.toThrow(
			"Patch authority changed before the mutation completed",
		);
		expect(session.store.getSnapshot()).toMatchObject({
			status: "loading",
			fixtures: [],
			pendingFixtureIds: new Set(),
		});
	});

	it("restarts with a fresh snapshot and subscription after cleanup", async () => {
		const transport = new FakePatchTransport([snapshot(), snapshot(2, 1, 12)]);
		const session = new PatchSession({
			showId: SHOW_ID,
			transport,
			resolveDefinition: createPatchDefinitionResolver([definition()]),
		});

		await session.start();
		session.stop();
		await session.start();

		expect(transport.snapshot).toHaveBeenCalledTimes(2);
		expect(transport.subscribe).toHaveBeenCalledTimes(2);
		session.stop();
	});

	it("repairs a reported stream gap with one targeted snapshot GET", async () => {
		const transport = new FakePatchTransport([
			snapshot(1, 1, 10),
			snapshot(3, 2, 24),
		]);
		const session = new PatchSession({
			showId: SHOW_ID,
			transport,
			resolveDefinition: createPatchDefinitionResolver([definition()]),
		});
		await session.start();

		transport.observer?.message({
			type: "gap",
			afterSequence: 10,
			oldestAvailable: 20,
			latestSequence: 24,
		});

		await vi.waitFor(() => expect(transport.snapshot).toHaveBeenCalledTimes(2));
		expect(session.store.getSnapshot()).toMatchObject({
			showRevision: 3,
			patchRevision: 2,
			cursor: 24,
		});
		expect(transport.repair).toHaveBeenCalledWith(24);
		session.stop();
	});

	it("retries an ambiguous response loss with the same request identity", async () => {
		const recovered = {
			...fixtureProjection(),
			name: "Recovered name",
		};
		const transport = new FakePatchTransport([
			snapshot(7, 3, 10, [fixtureProjection()]),
			snapshot(8, 4, 11, [recovered]),
		]);
		transport.patchFixtures.mockImplementation(
			async (_showId, _revision, mutation) => {
				if (transport.patchFixtures.mock.calls.length === 1)
					throw new TypeError("response connection closed");
				return outcome(mutation.requestId, 8, 4, [recovered]);
			},
		);
		const session = patchSession(transport);
		await session.start();

		await session.updateFixture(FIXTURE_ID, { name: "Recovered name" });

		expect(transport.patchFixtures).toHaveBeenCalledTimes(2);
		const attempts = transport.patchFixtures.mock.calls;
		expect(attempts[0][1]).toBe(3);
		expect(attempts[1][1]).toBe(3);
		expect(attempts[0][2]).toEqual(attempts[1][2]);
		expect(session.store.getSnapshot().fixtures[0].name).toBe("Recovered name");
		expect(session.store.getSnapshot().pendingFixtureIds.size).toBe(0);
		session.stop();
	});

	it("removes only the named multi-patch copy from an existing fixture", async () => {
		const placements = [{ split: 1, universe: 1, address: 40 }];
		const keep = {
			id: "copy-keep",
			name: "Keep copy",
			splitPatches: placements,
			location: { x: 400, y: 500, z: 600 },
			rotation: { x: 0, y: 0, z: 0 },
		};
		const remove = { ...keep, id: "copy-remove", name: "Remove copy", splitPatches: [] };
		const root = { ...fixtureProjection(), multipatch: [remove, keep] };
		const transport = new FakePatchTransport([snapshot(4, 6, 10, [root])]);
		transport.patchFixtures.mockImplementation(async (_showId, _revision, request) => {
			expect(request.removeFixtureIds).toEqual([]);
			expect(request.fixtures).toHaveLength(1);
			expect(request.fixtures[0].multipatch?.map((copy) => copy.id)).toEqual([keep.id]);
			return outcome(request.requestId, 5, 7, [{ ...root, fixtureRevision: 2, multipatch: [keep] }]);
		});
		const session = patchSession(transport);
		await session.start();
		try {
			await session.deleteMultipatch(FIXTURE_ID, remove.id);
			expect(session.store.getSnapshot().fixtures[0].multipatch?.map((copy) => copy.id)).toEqual([keep.id]);
			await expect(session.deleteMultipatch(FIXTURE_ID, remove.id)).rejects.toThrow("no longer exists");
			expect(transport.patchFixtures).toHaveBeenCalledOnce();
		} finally {
			session.stop();
		}
	});

	it("optimistically updates only the exact root or multi-patch instance", async () => {
		const withCopies = {
			...fixtureProjection(),
			location: { x: 10, y: 20, z: 30 },
			multipatch: [
				{
					id: "copy-1",
					name: "Copy 1",
					splitPatches: [{ split: 1, universe: 1, address: 20 }],
					location: { x: 100, y: 200, z: 300 },
					rotation: { x: 0, y: 0, z: 0 },
				},
				{
					id: "copy-2",
					name: "Copy 2",
					splitPatches: [{ split: 1, universe: 1, address: 40 }],
					location: { x: 400, y: 500, z: 600 },
					rotation: { x: 0, y: 0, z: 0 },
				},
			],
		};
		const transport = new FakePatchTransport([
			snapshot(4, 6, 10, [withCopies]),
		]);
		let resolveUpdate!: (value: PatchMutationOutcome) => void;
		transport.patchFixtureUpdate.mockImplementation(
			() => new Promise((resolve) => (resolveUpdate = resolve)),
		);
		const session = patchSession(transport);
		await session.start();

		const write = session.updateFixtureIntent(FIXTURE_ID, "copy-1", {
			type: "set_location_axis",
			axis: "x",
			millimetres: 999,
		});
		await vi.waitFor(() =>
			expect(transport.patchFixtureUpdate).toHaveBeenCalledOnce(),
		);
		const visible = session.store.getSnapshot().fixtures[0];
		expect(visible.location).toEqual({ x: 10, y: 20, z: 30 });
		expect(visible.stage_position_set).toBe(false);
		expect(visible.multipatch?.map(copy => copy.stage_position_set)).toEqual([true, false]);
		expect(visible.multipatch?.[0].location).toEqual({
			x: 999,
			y: 200,
			z: 300,
		});
		expect(visible.multipatch?.[1].location).toEqual({
			x: 400,
			y: 500,
			z: 600,
		});

		const accepted = {
			...withCopies,
			fixtureRevision: 2,
			multipatch: withCopies.multipatch.map((copy) =>
				copy.id === "copy-1"
					? { ...copy, stagePositionSet: true, location: { ...copy.location, x: 999 } }
					: copy,
			),
		};
		resolveUpdate(
			outcome(transport.patchFixtureUpdate.mock.calls[0][5], 5, 7, [accepted]),
		);
		await write;

		const rootWrite = session.updateFixtureIntent(FIXTURE_ID, null, {
			type: "set_location_axis",
			axis: "y",
			millimetres: 777,
		});
		await vi.waitFor(() =>
			expect(transport.patchFixtureUpdate).toHaveBeenCalledTimes(2),
		);
		expect(session.store.getSnapshot().fixtures[0].stage_position_set).toBe(true);
		expect(session.store.getSnapshot().fixtures[0].location).toEqual({
			x: 10,
			y: 777,
			z: 30,
		});
		resolveUpdate({
			...outcome(transport.patchFixtureUpdate.mock.calls[1][5], 6, 8, [
				{
					...accepted,
					fixtureRevision: 3,
					location: { x: 10, y: 777, z: 30 },
				},
			]),
			eventSequence: 12,
		});
		await rootWrite;
		session.stop();
	});

	it("replays an ambiguous sparse update with the same identity and revisions", async () => {
		const accepted = {
			...fixtureProjection(),
			fixtureRevision: 4,
			rotation: { x: 0, y: 25, z: 0 },
		};
		const transport = new FakePatchTransport([
			snapshot(7, 3, 10, [{ ...fixtureProjection(), fixtureRevision: 3 }]),
			snapshot(8, 4, 11, [accepted]),
		]);
		transport.patchFixtureUpdate.mockImplementation(async (...args) => {
			if (transport.patchFixtureUpdate.mock.calls.length === 1)
				throw new TypeError("response connection closed");
			return outcome(args[5], 8, 4, [accepted]);
		});
		const session = patchSession(transport);
		await session.start();

		await session.updateFixtureIntent(FIXTURE_ID, null, {
			type: "set_rotation_axis",
			axis: "y",
			degrees: 25,
		});

		expect(transport.patchFixtureUpdate).toHaveBeenCalledTimes(2);
		expect(transport.patchFixtureUpdate.mock.calls[0]).toEqual(
			transport.patchFixtureUpdate.mock.calls[1],
		);
		expect(session.store.getSnapshot().fixtures[0].rotation?.y).toBe(25);
		session.stop();
	});

	it("repairs a sparse update conflict and refreshes all authority revisions", async () => {
		const repaired = {
			...fixtureProjection(),
			fixtureRevision: 8,
			name: "External name",
		};
		const accepted = {
			...repaired,
			fixtureRevision: 9,
			bracketAngle: 35,
		};
		const transport = new FakePatchTransport([
			snapshot(10, 4, 10, [{ ...fixtureProjection(), fixtureRevision: 7 }]),
			snapshot(11, 5, 11, [repaired]),
		]);
		transport.patchFixtureUpdate.mockImplementation(async (...args) => {
			if (transport.patchFixtureUpdate.mock.calls.length === 1)
				throw new PatchTransportError("revision conflict", 409, 5, false);
			return { ...outcome(args[5], 12, 6, [accepted]), eventSequence: 12 };
		});
		const session = patchSession(transport);
		await session.start();

		await session.updateFixtureIntent(FIXTURE_ID, null, {
			type: "set_bracket_angle",
			degrees: 35,
		});

		expect(transport.patchFixtureUpdate).toHaveBeenCalledTimes(2);
		const attempts = transport.patchFixtureUpdate.mock.calls;
		expect(attempts.map((call) => call.slice(2, 5))).toEqual([
			[7, 4, 10],
			[8, 5, 11],
		]);
		expect(attempts[0][5]).toBe(attempts[1][5]);
		expect(session.store.getSnapshot().fixtures[0]).toMatchObject({
			name: "External name",
			bracket_angle: 35,
		});
		session.stop();
	});

	it("settles optimistic state from authoritative no-change and replay outcomes", async () => {
		const transport = new FakePatchTransport([
			snapshot(1, 1, 10, [fixtureProjection()]),
		]);
		transport.patchFixtures.mockImplementation(
			async (_showId, _revision, mutation) => ({
				requestId: mutation.requestId,
				replayed: true,
				changed: false,
				showId: SHOW_ID,
				showRevision: 1,
				patchRevision: 1,
				eventSequence: null,
				fixtures: [fixtureProjection()],
				removedFixtureIds: [],
				profileRevisions: [profileProjection()],
			}),
		);
		const session = patchSession(transport);
		await session.start();

		const result = await session.updateFixture(FIXTURE_ID, {
			name: "No-op optimistic name",
		});

		expect(result).toMatchObject({ replayed: true, changed: false });
		expect(session.store.getSnapshot().fixtures[0].name).toBe("Atomic Wash 1");
		expect(session.store.getSnapshot().pendingFixtureIds.size).toBe(0);
		session.stop();
	});

	it("repairs a revision conflict and rebases one typed Patch action", async () => {
		const repaired = {
			...fixtureProjection(),
			name: "External name",
		};
		const accepted = {
			...repaired,
			location: { x: 10, y: 0, z: 0 },
		};
		const transport = new FakePatchTransport([
			snapshot(1, 1, 10, [fixtureProjection()]),
			snapshot(2, 2, 11, [repaired]),
		]);
		transport.patchFixtures.mockImplementation(
			async (_showId, _revision, mutation) => {
				if (transport.patchFixtures.mock.calls.length === 1)
					throw new PatchTransportError("revision conflict", 409, 2, false);
				return {
					...outcome(mutation.requestId, 3, 3, [accepted]),
					eventSequence: 12,
				};
			},
		);
		const session = patchSession(transport);
		await session.start();

		await session.updateFixture(FIXTURE_ID, {
			location: { x: 10, y: 0, z: 0 },
		});

		expect(transport.patchFixtures).toHaveBeenCalledTimes(2);
		expect(transport.patchFixtures.mock.calls.map((call) => call[1])).toEqual([
			1, 2,
		]);
		expect(transport.patchFixtures.mock.calls[1][2].fixtures[0]).toMatchObject({
			name: "External name",
			location: { x: 10, y: 0, z: 0 },
		});
		expect(session.store.getSnapshot().fixtures[0].name).toBe("External name");
		session.stop();
	});

	it("rebases a later partial write after an earlier write rolls back", async () => {
		const layered = {
			...fixtureProjection(),
			layerId: "layer-2",
		};
		const transport = new FakePatchTransport([
			snapshot(1, 1, 10, [fixtureProjection()]),
		]);
		transport.patchFixtures.mockImplementation(
			async (_showId, _revision, mutation) => {
				if (transport.patchFixtures.mock.calls.length === 1)
					throw new PatchTransportError("rejected", 400, null, false);
				return outcome(mutation.requestId, 2, 2, [layered]);
			},
		);
		const session = patchSession(transport);
		await session.start();

		const rejected = session.updateFixture(FIXTURE_ID, {
			name: "Rejected name",
		});
		const accepted = session.updateFixture(FIXTURE_ID, {
			layer_id: "layer-2",
		});
		await expect(rejected).rejects.toThrow("rejected");
		await accepted;

		const second = transport.patchFixtures.mock.calls[1][2];
		expect(second.fixtures[0]).toMatchObject({
			name: "Atomic Wash 1",
			layerId: "layer-2",
		});
		expect(transport.snapshot).toHaveBeenCalledOnce();
		session.stop();
	});
});

function patchSession(transport: PatchTransport) {
	return new PatchSession({
		showId: SHOW_ID,
		transport,
		resolveDefinition: createPatchDefinitionResolver([definition()]),
	});
}

class FakeWebSocket {
	static readonly OPEN = 1;
	readonly sent: string[] = [];
	readyState = FakeWebSocket.OPEN;
	close = vi.fn();
	private listeners = new Map<string, Array<(event: Event) => void>>();

	constructor(
		readonly url: string | URL,
		readonly protocols?: string | string[],
	) {}

	addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
		const callback =
			typeof listener === "function"
				? listener
				: (event: Event) => listener.handleEvent(event);
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]);
	}

	send(value: string) {
		this.sent.push(value);
	}

	emit(type: string, event: Event) {
		for (const listener of this.listeners.get(type) ?? []) listener(event);
	}
}

class FakePatchTransport implements PatchTransport {
	observer: PatchEventObserver | null = null;
	repair = vi.fn();
	snapshot: ReturnType<typeof vi.fn<() => Promise<PatchSnapshot>>>;

	constructor(snapshots: PatchSnapshot[]) {
		this.snapshot = vi.fn(async () => {
			const next = snapshots.shift();
			if (!next) throw new Error("No fake Patch snapshot remains");
			return next;
		});
	}

	patchFixtures = vi.fn(
		(
			_showId: string,
			_expectedRevision: number,
			_mutation: PatchMutation,
		): Promise<PatchMutationOutcome> => Promise.reject(new Error("Not used")),
	);

	patchFixtureUpdate = vi.fn(
		(
			_showId: string,
			_fixtureId: string,
			_expectedFixtureRevision: number,
			_expectedPatchRevision: number,
			_expectedShowRevision: number,
			_requestId: string,
			_multipatchInstanceId: string | null,
			_action: PatchFixtureUpdateAction,
		): Promise<PatchMutationOutcome> => Promise.reject(new Error("Not used")),
	);

	subscribe = vi.fn(
		(
			_showId: string,
			_afterSequence: number,
			observer: PatchEventObserver,
		): PatchEventStream => {
			this.observer = observer;
			return { repair: this.repair, close: vi.fn() };
		},
	);
}


it("carries authoritative Color identities through a snapshot and replacement delta", () => {
 const profile = definition().profile_snapshot!;
 const mode = profile.modes[0];
 const pathId = crypto.randomUUID();
 mode.color_physical = {version:1,revision:0,paths:[{id:pathId,head_id:mode.heads[0].id,controls:[],source:{type:"unknown"},filters:[],measurements:[]}]};
 const identity = {profile_id:PROFILE_ID,profile_revision:3,profile_digest:"a".repeat(64),mode_id:MODE_ID,head_id:mode.heads[0].id,path_id:pathId,model_revision:0,native_layout_signature:"b".repeat(64)};
 const calibration = {version:1,revision:0,paths:[{source_identity:identity,emitters:[],measurements:[{recipe:[],xyz:{x:0.2,y:0.3,z:0.4},provenance:{quality:"estimated",revision:0}}]}]};
 const fixture = {...wireFixtureProjection(),color_calibration:calibration};
 const wireProfile = {...wireProfileProjection(),profile_snapshot:profile,referenced_modes:[{...wireProfileProjection().referenced_modes[0],native_color_identities:[identity]}]};
 const store = new PatchStore(SHOW_ID, createPatchDefinitionResolver([definition()]));
 store.applySnapshot(decodePatchSnapshot({...wireSnapshot(1,1,10,[fixture]),profile_revisions:[wireProfile]}));
 expect(store.getSnapshot().fixtures[0].color_calibration).toEqual(calibration);
 expect(store.getSnapshot().fixtures[0].definition.color_calibration_context).toEqual({mode,identities:[identity]});
 const replacement = {...identity,profile_revision:4,profile_digest:"c".repeat(64)};
 const changed = {...wireProfile,profile_revision:4,profile_snapshot:{...profile,revision:4},referenced_modes:[{...wireProfile.referenced_modes[0],native_color_identities:[replacement]}]};
 store.applyDelta(decodePatchFixturesOutcome({...wireOutcome("replace",2,2,[{...fixture,fixture_revision:2,profile_revision:4}]),profile_revisions:[changed]}));
 const current = store.getSnapshot().fixtures[0];
 expect(current.definition.color_calibration_context?.identities).toEqual([replacement]);
 expect(current.color_calibration).toEqual(calibration);
 expect(current.color_calibration?.paths[0].source_identity.profile_revision).toBe(3);
});


it("replacement consent retains reviewed revisions and never rebases a stale mapping automatically", async () => {
	const transport = new FakePatchTransport([snapshot(10,4,10,[{...fixtureProjection(),fixtureRevision:7}]), snapshot(10,4,10,[{...fixtureProjection(),fixtureRevision:7}])]);
	transport.patchFixtureUpdate.mockRejectedValue(new PatchTransportError("stale replacement consent",409,5,false));
	const session = patchSession(transport); await session.start();
	const before = session.store.getSnapshot().fixtures[0];
	await expect(session.updateFixtureIntent(FIXTURE_ID,null,{type:"replace_profile",profileId:PROFILE_ID,profileRevision:3,
		modeId:MODE_ID,headMapping:[],expectedShowRevision:9,expectedPatchRevision:3})).rejects.toThrow("stale replacement consent");
	expect(transport.patchFixtureUpdate).toHaveBeenCalledTimes(1);
	expect(transport.patchFixtureUpdate.mock.calls[0].slice(2,5)).toEqual([7,3,9]);
	expect(transport.snapshot).toHaveBeenCalledTimes(2);
	expect(session.store.getSnapshot().fixtures[0]).toEqual(before);
	session.stop();
});

describe("TL738 native HTTP endpoint Patch round trip", () => {
	it.each([
		18080,
		18081,
		null,
		undefined,
	])("preserves explicit and legacy HTTP port %s", (httpPort) => {
		const value = wireSnapshot(1, 1, 10, [wireFixtureProjection()]);
		Object.assign(value.fixtures[0], {
			direct_control: {
				protocol: "citp",
				ip_address: "127.0.0.1",
				port: 14809,
				...(httpPort === undefined ? {} : { http_port: httpPort }),
			},
		});
		const decoded = decodePatchSnapshot(value).fixtures[0];
		expect(decoded.directControl?.httpPort).toBe(httpPort ?? null);
		const fixture = projectionToPatchedFixture(
			decoded,
			profileProjection(),
			() => definition(),
		);
		expect(fixture.direct_control?.http_port).toBe(httpPort ?? null);
		const wire = toWireFixture(patchedFixtureCandidate(fixture).input);
		expect(wire.direct_control?.http_port).toBe(httpPort ?? null);
		expect(wire.direct_control?.port).toBe(14809);
	});
	it.each([0, 65536, 12.5])("rejects malformed authoritative HTTP port %s", (httpPort) => {
		const value = wireSnapshot(1, 1, 10, [wireFixtureProjection()]);
		Object.assign(value.fixtures[0], {
			direct_control: {
				protocol: "citp",
				ip_address: "127.0.0.1",
				port: 14809,
				http_port: httpPort,
			},
		});
		expect(() => decodePatchSnapshot(value)).toThrow("http_port");
	});
});


describe("explicit Stage placement", () => {
	it("keeps new fixtures unplaced until location or a Point is explicitly authored", () => {
		const fresh = newPatchFixtureCandidate({ name: "new", fixture_number: 1,
			definition: definition(), universe: null, address: null });
		expect(fresh.fixture.stage_position_set).toBe(false);
		expect(fresh.input.stagePositionSet).toBe(false);
		expect(changedPatchFixtureCandidate(fresh.fixture, { name: "renamed" }).input.stagePositionSet).toBe(false);
		const origin = changedPatchFixtureCandidate(fresh.fixture, { location: { x: 0, y: 0, z: 0 } });
		expect(origin.input.stagePositionSet).toBe(true);
		expect(changedPatchFixtureCandidate(origin.fixture, { name: "retained" }).input.stagePositionSet).toBe(true);
		expect(changedPatchFixtureCandidate(fresh.fixture, { position_master: FIXTURE_ID }).input.stagePositionSet).toBe(true);
	});
	it("round-trips independent root and multipatch markers and rejects malformed diagnostics state", () => {
		const wire = wireSnapshot(1, 1, 10, [wireFixtureProjection()]);
		const root = wire.fixtures[0];
		Object.assign(root, { stage_position_set: false, multipatch: [{
			id: CORRELATION_ID, name: "copy", split_patches: root.split_patches,
			location: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
			stage_position_set: true, bracket_angle: 0, shaper_angle: null,
			installed_appearance: root.installed_appearance,
		}] });
		const projection = decodePatchSnapshot(wire).fixtures[0];
		const fixture = projectionToPatchedFixture(projection, profileProjection(), () => definition());
		const saved = toWireFixture(patchedFixtureCandidate(fixture).input);
		expect(saved.stage_position_set).toBe(false);
		expect(saved.multipatch[0].stage_position_set).toBe(true);
		Object.assign(root, { stage_position_set: "true" });
		expect(() => decodePatchSnapshot(wire)).toThrow("stage_position_set");
	});
});
