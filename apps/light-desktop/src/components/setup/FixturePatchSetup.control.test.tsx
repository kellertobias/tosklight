import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MultiPatchInstance, PatchedFixture } from "../../api/types";
import { ProgrammingInteractionViewProvider } from "../../features/programmingInteraction/ProgrammingInteractionView";
import { ProgrammingInteractionStore } from "../../features/programmingInteraction/store";
import { commandLine, DESK_ID, programmingSnapshot, SHOW_ID } from "../../features/programmingInteraction/testFixtures";
import {
	FixturePatchSetup,
	fixtureDisplayId,
	parseVirtualFixtureNumber,
	UniverseMap,
} from "./FixturePatchSetup";
import { dmxGridColumnCount } from "./fixturePatch/UniverseMap";
import { useShowPatchDeleteKey } from "./fixturePatch/showPatchDelete";
import {
	blankFixtureProfile,
	fixtureDefinitionFromProfileMode,
} from "./fixtureProfileModel";

const state = { patchSetArmed: false };
const dispatch = vi.fn();
const programming = vi.hoisted(() => ({
	ready: true,
	selection: {
		selected: [] as string[],
		expression: null,
		revision: 1,
		gestureOpen: false,
	},
	actions: {
		replace: vi.fn(),
		gesture: vi.fn(),
		selectGroup: vi.fn(),
		applyRule: vi.fn(),
	},
}));
const server = {
	patch: { fixtures: [] as PatchedFixture[] },
	patchLayers: [] as Array<{
		body: { id: string; name: string; order: number };
	}>,
	fixtureProfiles: [] as ReturnType<typeof blankFixtureProfile>[],
	fixtureLibrary: [],
	unresolvedMvrFixtures: [],
	selectedFixtures: [] as string[],
	setSelection: vi.fn(),
	refresh: vi.fn(),
	savePatchLayer: vi.fn(),
	gelCatalogs: vi.fn().mockResolvedValue([]),
	previewGelCatalogCsvImport: vi.fn(),
	confirmGelCatalogCsvImport: vi.fn(),
};
const patchFeature = {
	selectedPatchInstance: null as null | {
		fixtureId: string;
		multipatchInstanceId: string | null;
	},
	selectPatchInstance: vi.fn(),
	patchFixtures: vi.fn(),
	spreadFixtureVector: vi.fn().mockResolvedValue(true),
	updateFixture: vi.fn().mockResolvedValue(true),
	updatePolicy: vi.fn().mockResolvedValue(true),
	updateFixtureIntent: vi.fn().mockResolvedValue(true),
	deleteFixture: vi.fn().mockResolvedValue(true),
	deleteMultipatch: vi.fn().mockResolvedValue(true),
};
const stage = vi.hoisted(() => ({
	positions3d: {} as Record<
		string,
		{
			x: number;
			y: number;
			z: number;
			rotationX: number;
			rotationY: number;
			rotationZ: number;
			crowdWidthMetres?: number;
			crowdDepthMetres?: number;
		}
	>,
	setCrowdFootprint: vi.fn(),
}));

vi.mock("../../api/ServerContext", () => ({ useServer: () => server }));
vi.mock(
	"../../features/fixtureLibrary/FixtureLibraryContext",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		useFixtureLibrary: () => server,
	}),
);
vi.mock("../../features/patch/PatchFeatureBoundary", () => ({
	PatchFeatureBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
	"../../features/programmingInteraction/ProgrammingInteractionView",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		useProgrammingSelectionView: (active = true) =>
			active && programming.ready ? programming.selection : null,
		useProgrammingSelectionActions: (active = true) =>
			active && programming.ready ? programming.actions : null,
	}),
);
vi.mock("../../features/patch/PatchContext", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("../../features/patch/PatchContext")>();
	return {
		...actual,
		PatchViewProvider: ({ children }: { children: ReactNode }) => children,
        useReplacementReviewAuthority: () => async () => ({status: "ready", showId:"show", showRevision:1, patchRevision:1, cursor:1, fixtures:server.patch.fixtures, pendingFixtureIds:new Set<string>(),error:null}),
		usePatch: () => ({
			status: "ready",
			showId: "show",
			showRevision: 1,
			patchRevision: 1,
			cursor: 1,
			fixtures: server.patch.fixtures,
			selectedPatchInstance: patchFeature.selectedPatchInstance,
			selectPatchInstance: patchFeature.selectPatchInstance,
			pendingFixtureIds: new Set<string>(),
			error: null,
			patchFixtures: patchFeature.patchFixtures,
			spreadFixtureVector: patchFeature.spreadFixtureVector,
			updateFixture: patchFeature.updateFixture,
			updatePolicy: patchFeature.updatePolicy,
			updateFixtureIntent: patchFeature.updateFixtureIntent,
			deleteFixture: patchFeature.deleteFixture,
			deleteMultipatch: patchFeature.deleteMultipatch,
		}),
	};
});
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ state, dispatch }),
}));
vi.mock("../../features/stageLayout/StageLayoutState", () => ({
	useStagePositions3d: () => stage.positions3d,
}));
vi.mock("../../features/stageLayout/StageLayoutActions", () => ({
	useStageLayoutActions: () => ({
		canWrite: true,
		regenerate2d: vi.fn(),
		setCrowdFootprint: stage.setCrowdFootprint,
	}),
}));

function splitFixture(): PatchedFixture {
	const profile = blankFixtureProfile();
	profile.id = "profile-split";
	profile.revision = 1;
	profile.manufacturer = "Acme";
	profile.name = "Split Wash";
	profile.short_name = "Split";
	profile.modes[0].id = "mode-split";
	profile.modes[0].splits = [
		{ number: 1, footprint: 4 },
		{ number: 3, footprint: 12 },
	];
	return {
		fixture_id: "fixture-split",
		fixture_number: 17,
		name: "Split Wash 17",
		definition: {
			schema_version: 2,
			id: profile.id,
			revision: 1,
			manufacturer: profile.manufacturer,
			device_type: "wash",
			name: profile.name,
			model: profile.short_name,
			mode: "Default",
			footprint: 4,
			heads: [],
			color_calibration: null,
			physical: {},
			model_asset: null,
			icon_asset: null,
			hazardous: false,
			direct_control_protocols: [],
			signal_loss_policy: { type: "hold_last" },
			safe_values: {},
			profile_id: profile.id,
			mode_id: profile.modes[0].id,
			profile_snapshot: profile,
		},
		universe: 1,
		address: 101,
		split_patches: [
			{ split: 1, universe: 1, address: 101 },
			{ split: 3, universe: 2, address: 201 },
		],
		layer_id: "default",
		direct_control: null,
		location: { x: 0, y: 0, z: 0 },
		rotation: { x: 0, y: 0, z: 0 },
		logical_heads: [],
		multipatch: [],
		move_in_black_enabled: true,
		move_in_black_delay_millis: 0,
		highlight_overrides: {},
	};
}

function policyFixture(): PatchedFixture {
	const fixture = splitFixture();
	const mode = fixture.definition.profile_snapshot?.modes[0];
	if (!mode) throw new Error("policy fixture mode is missing");
	const base = mode.channels[0];
	mode.channels = [
		{
			...base,
			id: "intensity-channel",
			fixture_attribute: "intensity",
			attribute: "intensity",
		},
		{
			...base,
			id: "pan-channel",
			fixture_attribute: "pan",
			attribute: "pan",
		},
		{
			...base,
			id: "tilt-channel",
			fixture_attribute: "tilt",
			attribute: "tilt",
		},
	];
	fixture.group_masters_enabled = true;
	fixture.grand_master_enabled = true;
	fixture.invert_pan = false;
	fixture.invert_tilt = false;
	fixture.multipatch = [
		{
			id: "physical-copy",
			name: "Opposite hang",
			universe: 3,
			address: 1,
			split_patches: [
				{ split: 1, universe: 3, address: 1 },
				{ split: 3, universe: 4, address: 1 },
			],
			location: { x: 0, y: 0, z: 0 },
			rotation: { x: 0, y: 0, z: 0 },
			invert_pan: false,
			invert_tilt: true,
		},
	];
	return fixture;
}

function appearanceFixture(): PatchedFixture {
	const fixture = policyFixture();
	const profile = fixture.definition.profile_snapshot;
	if (!profile) throw new Error("appearance fixture profile is missing");
	profile.physical.light_source = "LED engine";
	(profile.optics ??= {}).color_temperature_kelvin = 3_200;
	fixture.installed_appearance = {
		light_source: { type: "profile_default" },
		luminous_output_lumens: null,
		color_temperature_kelvin: null,
		gel: { type: "open_white" },
		shaper_angles_degrees: [1, 2, 3, 4],
	};
	const copy = fixture.multipatch?.[0];
	if (!copy) throw new Error("appearance fixture copy is missing");
	copy.installed_appearance = {
		light_source: { type: "led" },
		luminous_output_lumens: null,
		color_temperature_kelvin: 5_600,
		gel: {
			type: "custom",
			name: "Steel Blue",
			color_srgb: "#6699CC",
			note: "Front truss",
		},
		shaper_angles_degrees: [10, 20, 30, 40],
	};
	return fixture;
}

function openDimmerPlacement() {
	const profile = blankFixtureProfile();
	profile.manufacturer = "Generic";
	profile.name = "Dimmer";
	profile.short_name = "Dimmer";
	server.fixtureProfiles = [profile];
	render(<FixturePatchSetup />);
	fireEvent.click(screen.getByRole("button", { name: "+ Add fixture" }));
	fireEvent.click(screen.getByRole("button", { name: /^Add fixture$/ }));
	return screen
		.getByRole("heading", { name: "Patch Dimmer" })
		.closest("section") as HTMLElement;
}

function fixturesWithConflict() {
	const current = splitFixture();
	current.multipatch = [
		{
			id: "current-mp",
			name: "Current duplicate",
			universe: 6,
			address: 101,
			split_patches: [
				{ split: 1, universe: 6, address: 101 },
				{ split: 3, universe: 7, address: 201 },
			],
			location: { x: 0, y: 0, z: 0 },
			rotation: { x: 0, y: 0, z: 0 },
		},
	];
	const blocked = splitFixture();
	blocked.fixture_id = "fixture-blocked";
	blocked.fixture_number = 18;
	blocked.name = "Blocked Wash 18";
	blocked.universe = 4;
	blocked.address = 401;
	blocked.split_patches = [
		{ split: 1, universe: 4, address: 401 },
		{ split: 3, universe: 5, address: 201 },
	];
	blocked.multipatch = [
		{
			id: "blocked-mp",
			name: "Blocked duplicate",
			universe: 8,
			address: 301,
			split_patches: [
				{ split: 1, universe: 8, address: 301 },
				{ split: 3, universe: 9, address: 401 },
			],
			location: { x: 0, y: 0, z: 0 },
			rotation: { x: 0, y: 0, z: 0 },
		},
	];
	return { current, blocked };
}

async function requestConflictingSplitPatch() {
	fireEvent.click(screen.getByRole("button", { name: "Split 3 patch 2.201" }));
	const addressScreen = await screen.findByRole("dialog", {
		name: "Fixture Address",
	});
	fireEvent.click(
		within(addressScreen).getByRole("button", {
			name: "Clear address · Unpatch",
		}),
	);
	for (const key of ["4", "Universe separator", "4", "0", "1"])
		fireEvent.click(
			within(addressScreen).getByRole("button", {
				name: key === "Universe separator" ? key : `Address ${key}`,
			}),
		);
	fireEvent.click(
		within(addressScreen).getByRole("button", { name: "Set Address" }),
	);
	expect(
		await screen.findByRole("heading", { name: "Patch conflict" }),
	).toBeInTheDocument();
}

beforeEach(() => {
	patchFeature.selectedPatchInstance = null;
	patchFeature.selectPatchInstance.mockReset();
	state.patchSetArmed = false;
	server.patch.fixtures = [splitFixture()];
	server.fixtureProfiles = [];
	server.selectedFixtures = [];
	stage.positions3d = {};
	programming.ready = true;
	programming.selection.selected = [];
	vi.clearAllMocks();
	programming.actions.replace.mockResolvedValue(null);
	programming.actions.gesture.mockResolvedValue(null);
	patchFeature.updateFixture.mockResolvedValue(true);
	patchFeature.updateFixtureIntent.mockResolvedValue(true);
	patchFeature.spreadFixtureVector.mockResolvedValue(true);
	patchFeature.updatePolicy.mockResolvedValue(true);
	patchFeature.deleteFixture.mockResolvedValue(true);
	stage.setCrowdFootprint.mockResolvedValue({
		request_id: "crowd-footprint",
		revision: 2,
		moved_fixture_ids: ["fixture-split"],
		replayed: false,
		changed: true,
	});
	patchFeature.patchFixtures.mockImplementation(
		async (candidates: Array<{ fixture: PatchedFixture }>) =>
			candidates.map((candidate) => ({
				fixtureId: candidate.fixture.fixture_id,
				selectionFixtureIds: [candidate.fixture.fixture_id],
			})),
	);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function expectContextEditWithoutSetArm(options?: {
	allowPatchSelection?: boolean;
}) {
	expect(state.patchSetArmed).toBe(false);
	expect(dispatch).not.toHaveBeenCalledWith({
		type: "SET_PATCH_ARMED",
		value: true,
	});
	expect(programming.actions.replace).not.toHaveBeenCalled();
	if (!options?.allowPatchSelection)
		expect(patchFeature.selectPatchInstance).not.toHaveBeenCalled();
}

async function readyModeReview() {
 await waitFor(() => expect(screen.queryByText("Loading the current fixture and replacement review…")).not.toBeInTheDocument());
}

function rightClick(target: HTMLElement) {
	expect(fireEvent.contextMenu(target)).toBe(false);
}

describe("Patch right-click SET parity", () => {
	it.each([
		{ label: "name", cell: 2, heading: "Set fixture name" },
		{ label: "fixture and mode", cell: 3, heading: "Set fixture mode" },
		{ label: "masters", cell: 5, heading: "Set fixture Masters" },
		{ label: "pan and tilt", cell: 6, heading: "Set fixture Pan / Tilt" },
		{ label: "MIB", cell: 7, heading: "Set fixture MIB" },
	])("opens the $label editor directly without arming SET", ({
		cell,
		heading,
	}) => {
		server.patch.fixtures = [policyFixture()];
		render(<FixturePatchSetup />);
		const row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;

		rightClick(within(row.cells[cell]).getByRole("button"));

		expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
		expectContextEditWithoutSetArm();
	});

	it("opens primary and split addresses directly without selecting the row", () => {
		const single = splitFixture();
		const mode = single.definition.profile_snapshot?.modes[0];
		if (!mode) throw new Error("single-patch fixture mode is missing");
		mode.splits = [];
		single.split_patches = [];
		server.patch.fixtures = [single];
		render(<FixturePatchSetup />);
		let row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;

		rightClick(within(row.cells[4]).getByRole("button"));
		expect(
			screen.getByRole("dialog", { name: "Fixture Address" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();

		cleanup();
		dispatch.mockClear();
		programming.actions.replace.mockClear();
		patchFeature.selectPatchInstance.mockClear();
		server.patch.fixtures = [splitFixture()];
		render(<FixturePatchSetup />);
		row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		rightClick(
			within(row.cells[4]).getByRole("button", {
				name: "Split 3 patch 2.201",
			}),
		);
		expect(
			screen.getByRole("dialog", { name: "Fixture Address" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();
	});

	it("opens layer selection and keeps the fixture row action untouched", () => {
		server.patch.fixtures = [policyFixture()];
		render(<FixturePatchSetup />);
		const row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;

		rightClick(within(row.cells[21]).getByRole("button"));

		expect(
			screen.getByRole("heading", { name: "Select layer" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();
	});

	it("opens primary and multi-patch light-source editors without arming SET", () => {
		server.patch.fixtures = [appearanceFixture()];
		render(<FixturePatchSetup />);
		rightClick(screen.getByRole("button", { name: /Light source 17:/ }));
		expect(
			screen.getByRole("dialog", { name: "Set light source 17" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm({ allowPatchSelection: true });
		expect(patchFeature.selectPatchInstance).toHaveBeenCalledWith({
			fixtureId: "fixture-split",
			multipatchInstanceId: null,
		});

		cleanup();
		dispatch.mockClear();
		programming.actions.replace.mockClear();
		patchFeature.selectPatchInstance.mockClear();
		render(<FixturePatchSetup />);
		rightClick(
			screen.getByRole("button", { name: /Light source Opposite hang:/ }),
		);
		expect(
			screen.getByRole("dialog", {
				name: "Set light source Opposite hang",
			}),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm({ allowPatchSelection: true });
		expect(patchFeature.selectPatchInstance).toHaveBeenCalledWith({
			fixtureId: "fixture-split",
			multipatchInstanceId: "physical-copy",
		});
	});

	it("opens multi-patch address and Pan/Tilt editors without arming SET", () => {
		server.patch.fixtures = [policyFixture()];
		render(<FixturePatchSetup />);
		let row = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		rightClick(within(row.cells[4]).getByRole("button"));
		expect(
			screen.getByRole("dialog", { name: "Multi-patch Address" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();

		cleanup();
		dispatch.mockClear();
		programming.actions.replace.mockClear();
		patchFeature.selectPatchInstance.mockClear();
		render(<FixturePatchSetup />);
		row = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		rightClick(within(row.cells[6]).getByRole("button"));
		expect(
			screen.getByRole("heading", { name: "Set multi-patch Pan / Tilt" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();
	});

	it("opens primary and multi-patch vector pads without arming SET", () => {
		server.patch.fixtures = [policyFixture()];
		render(<FixturePatchSetup />);
		let row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		rightClick(within(row.cells[9]).getByRole("button"));
		expect(
			screen.getByRole("dialog", { name: "Location X (meter)" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();

		cleanup();
		dispatch.mockClear();
		programming.actions.replace.mockClear();
		patchFeature.selectPatchInstance.mockClear();
		render(<FixturePatchSetup />);
		row = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		rightClick(within(row.cells[13]).getByRole("button"));
		expect(
			screen.getByRole("dialog", { name: "Rotation Y (degree)" }),
		).toBeInTheDocument();
		expectContextEditWithoutSetArm();
	});
});

describe("fixture output policy cells", () => {
	it("outlines each eligible nested SET target without outlining the whole fixture row", () => {
		server.patch.fixtures = [policyFixture()];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		const table = screen.getByRole("table");
		expect(table.closest(".patch-table-wrap")).toHaveClass("patch-set-targets");
		expect(screen.getByRole("button", { name: "Masters 17" })).toHaveClass(
			"patch-value",
		);
		expect(
			screen.getByRole("row", { name: /17 Split Wash 17/ }),
		).not.toHaveClass("set-target");
	});

	it("does not expose per-fixture raw Highlight Look editing", () => {
		server.patch.fixtures = [policyFixture()];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		expect(
			screen.queryByRole("columnheader", { name: "Highlight Look" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Highlight Look 17" }),
		).not.toBeInTheDocument();
	});

	it("shows independent effective values and atomically edits both masters through armed SET", async () => {
		server.patch.fixtures = [policyFixture()];
		render(<FixturePatchSetup />);

		expect(
			screen.getByRole("button", { name: "Masters 17" }),
		).toHaveTextContent("Both");
		expect(
			screen.getByRole("button", { name: "Pan and Tilt 17" }),
		).toHaveTextContent("none");

		fireEvent.click(screen.getByRole("button", { name: "Masters 17" }));
		expect(
			screen.queryByRole("heading", { name: "Set fixture Masters" }),
		).not.toBeInTheDocument();
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();

		state.patchSetArmed = true;
		fireEvent.click(screen.getByRole("button", { name: "Masters 17" }));
		const dialog = (
			await screen.findByRole("heading", {
				name: "Set fixture Masters",
			})
		).closest("section") as HTMLElement;
		fireEvent.click(within(dialog).getByRole("button", { name: "Both" }));
		fireEvent.click(screen.getByRole("option", { name: "Grand Master" }));
		expect(
			within(dialog).getByText(
				"This fixture may remain live while an applicable master is reduced.",
			),
		).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole("button", { name: "Set" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_masters",
					groupMastersEnabled: false,
					grandMasterEnabled: true,
				},
			),
		);
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PATCH_ARMED",
			value: false,
		});
	});

	it("atomically edits both axes on one physical multi-patch without changing shared policy", async () => {
		server.patch.fixtures = [policyFixture()];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		const multiPatchRow = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		expect(multiPatchRow.cells[5]).toHaveTextContent(/^—$/);
		expect(
			screen.getByRole("button", {
				name: "Pan and Tilt Opposite hang",
			}),
		).toHaveTextContent("Invert Tilt");

		fireEvent.click(
			screen.getByRole("button", { name: "Pan and Tilt Opposite hang" }),
		);
		const dialog = (
			await screen.findByRole("heading", {
				name: "Set multi-patch Pan / Tilt",
			})
		).closest("section") as HTMLElement;
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Invert Tilt" }),
		);
		fireEvent.click(screen.getByRole("option", { name: "Invert Both" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Set" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				"physical-copy",
				{
					type: "set_pan_tilt",
					invertPan: true,
					invertTilt: true,
				},
			),
		);
	});

	it("keeps MIB Off distinct from an enabled zero-second delay", async () => {
		const fixture = policyFixture();
		fixture.move_in_black_enabled = false;
		fixture.move_in_black_delay_millis = 750;
		server.patch.fixtures = [fixture];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: "MIB 17: Off" }));
		const dialog = (
			await screen.findByRole("heading", { name: "Set fixture MIB" })
		).closest("section") as HTMLElement;
		const input = within(dialog).getByRole("textbox", {
			name: "MIB value: Off or non-negative seconds",
		});
		expect(input).toHaveValue("Off");
		fireEvent.change(input, { target: { value: "0" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Set" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_move_in_black",
					enabled: true,
					delayMillis: 0,
				},
			),
		);
	});
});

describe("installed light-source appearance", () => {
	it("keeps an unavailable catalog gel's complete embedded fallback during unrelated edits", async () => {
		const fixture = appearanceFixture();
		fixture.installed_appearance = {
			light_source: { type: "profile_default" },
			luminous_output_lumens: null,
			color_temperature_kelvin: null,
			gel: {
				type: "built_in",
				catalog_id: "missing-catalog",
				entry_id: "missing-entry",
				embedded_fallback: {
					number: "G12",
					name: "Deep Violet",
					display_srgb: "#552288",
					visualizer_srgb: "#32105F",
				},
			},
			shaper_angles_degrees: [1, 2, 3, 4],
		};
		server.patch.fixtures = [fixture];
		server.gelCatalogs.mockResolvedValue([
			{
				id: "lookalike-catalog",
				revision: 1,
				name: "Lookalike filters",
				entries: [
					{
						id: "lookalike-entry",
						number: "G12",
						name: "Deep Violet",
						display_srgb: "#552288",
						visualizer_srgb: "#32105F",
					},
				],
			},
		]);
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		const dialog = screen.getByRole("dialog", { name: "Set light source 17" });
		fireEvent.click(
			within(dialog).getByRole("button", { name: /Selected gel/ }),
		);
		const gelDialog = screen.getByRole("dialog", { name: "Select gel" });
		expect(await within(gelDialog).findByRole("alert")).toHaveTextContent(
			"Catalog unavailable",
		);
		expect(
			within(gelDialog).getByLabelText("Unavailable gel"),
		).toHaveTextContent("Stored reference: missing-catalog / missing-entry");
		expect(
			within(gelDialog).getByLabelText("Unavailable gel"),
		).toHaveTextContent(
			"Fallback: G12 · Deep Violet · display #552288 · visualizer #32105F",
		);
		expect(
			within(gelDialog).getByLabelText("Unavailable gel"),
		).toHaveTextContent(
			"Selecting a result explicitly reconciles this fixture",
		);
		expect(
			within(gelDialog).getByText("Import gel catalog CSV"),
		).toBeInTheDocument();
		fireEvent.click(
			within(gelDialog).getByRole("button", { name: "Close gel selection" }),
		);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Profile default" }),
		);
		fireEvent.click(screen.getByRole("option", { name: "Halogen" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_installed_appearance",
					appearance: {
						lightSource: { type: "halogen" },
						luminousOutputLumens: null,
						colorTemperatureKelvin: null,
						gel: {
							type: "built_in",
							catalogId: "missing-catalog",
							entryId: "missing-entry",
							embeddedFallback: {
								number: "G12",
								name: "Deep Violet",
								displaySrgb: "#552288",
								visualizerSrgb: "#32105F",
							},
						},
						shaperAnglesDegrees: [1, 2, 3, 4],
					},
				},
			),
		);
	});

	it("identifies a missing entry and reconciles it only after explicit selection", async () => {
		const fixture = appearanceFixture();
		fixture.installed_appearance = {
			light_source: { type: "profile_default" },
			luminous_output_lumens: null,
			color_temperature_kelvin: null,
			gel: {
				type: "built_in",
				catalog_id: "catalog-blue",
				entry_id: "retired-entry",
				embedded_fallback: {
					number: "B1",
					name: "Retired Blue",
					display_srgb: "#1122AA",
					visualizer_srgb: "#0F1F99",
				},
			},
			shaper_angles_degrees: [1, 2, 3, 4],
		};
		server.patch.fixtures = [fixture];
		server.gelCatalogs.mockResolvedValue([
			{
				id: "catalog-blue",
				revision: 4,
				name: "Touring filters",
				entries: [
					{
						id: "replacement-entry",
						number: "B2",
						name: "Current Blue",
						display_srgb: "#2233BB",
						visualizer_srgb: "#1020A0",
					},
				],
			},
		]);
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		const dialog = screen.getByRole("dialog", { name: "Set light source 17" });
		fireEvent.click(
			within(dialog).getByRole("button", { name: /Selected gel/ }),
		);
		const gelDialog = screen.getByRole("dialog", { name: "Select gel" });
		expect(await within(gelDialog).findByRole("alert")).toHaveTextContent(
			"Catalog entry unavailable",
		);
		expect(
			within(gelDialog).getByLabelText("Unavailable gel"),
		).toHaveTextContent("retired-entry in Touring filters");
		expect(
			within(dialog).getByRole("button", { name: "Apply" }),
		).toBeDisabled();

		fireEvent.click(
			within(gelDialog).getByRole("button", {
				name: /Select Touring filters B2 Current Blue/,
			}),
		);
		expect(
			screen.queryByRole("dialog", { name: "Select gel" }),
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("dialog", { name: "Set light source 17" }),
		).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				expect.objectContaining({
					type: "set_installed_appearance",
					appearance: expect.objectContaining({
						gel: {
							type: "built_in",
							catalogId: "catalog-blue",
							entryId: "replacement-entry",
							embeddedFallback: {
								number: "B2",
								name: "Current Blue",
								displaySrgb: "#2233BB",
								visualizerSrgb: "#1020A0",
							},
						},
					}),
				}),
			),
		);
	});

	it("searches installed catalogs and stores a portable embedded fallback", async () => {
		server.patch.fixtures = [appearanceFixture()];
		server.gelCatalogs.mockResolvedValue([
			{
				id: "catalog-blue",
				revision: 3,
				name: "Touring filters",
				entries: [
					{
						id: "entry-r80",
						number: "R80",
						name: "Primary Blue",
						display_srgb: "#1122AA",
						visualizer_srgb: "#0F1F99",
					},
				],
			},
		]);
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		const dialog = screen.getByRole("dialog", { name: "Set light source 17" });
		fireEvent.change(within(dialog).getByLabelText("Luminous output (lm)"), {
			target: { value: "18000" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Open white" }));
		fireEvent.click(screen.getByRole("option", { name: "Catalog gel" }));
		const gelDialog = screen.getByRole("dialog", { name: "Select gel" });
		fireEvent.change(
			within(gelDialog).getByLabelText("Search catalog, number, or name"),
			{ target: { value: "primary" } },
		);
		await waitFor(() =>
			expect(server.gelCatalogs).toHaveBeenLastCalledWith("primary"),
		);
		fireEvent.click(
			await within(gelDialog).findByRole("button", {
				name: /Select Touring filters R80 Primary Blue/,
			}),
		);
		expect(
			screen.queryByRole("dialog", { name: "Select gel" }),
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("dialog", { name: "Set light source 17" }),
		).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_installed_appearance",
					appearance: {
						lightSource: { type: "profile_default" },
						luminousOutputLumens: 18_000,
						colorTemperatureKelvin: null,
						gel: {
							type: "built_in",
							catalogId: "catalog-blue",
							entryId: "entry-r80",
							embeddedFallback: {
								number: "R80",
								name: "Primary Blue",
								displaySrgb: "#1122AA",
								visualizerSrgb: "#0F1F99",
							},
						},
						shaperAnglesDegrees: [1, 2, 3, 4],
					},
				},
			),
		);
	});

	it("shows strict CSV preview problems and requires explicit confirmation", async () => {
		server.patch.fixtures = [appearanceFixture()];
		server.gelCatalogs.mockResolvedValue([]);
		server.previewGelCatalogCsvImport.mockResolvedValue({
			catalog_id: "catalog-new",
			catalog_name: "Imported filters",
			catalog_name_changed: true,
			additions: [
				{
					entry: {
						id: "entry",
						number: "1",
						name: "Blue",
						display_srgb: "#0000FF",
						visualizer_srgb: "#0000EE",
					},
				},
			],
			replacements: [],
			unchanged: [],
			conflicts: [],
			invalid_rows: [],
			confirmable: true,
		});
		server.confirmGelCatalogCsvImport.mockResolvedValue({
			id: "catalog-new",
			revision: 1,
			name: "Imported filters",
			entries: [],
		});
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		const dialog = screen.getByRole("dialog", { name: "Set light source 17" });
		fireEvent.click(within(dialog).getByRole("button", { name: "Open white" }));
		fireEvent.click(screen.getByRole("option", { name: "Catalog gel" }));
		const gelDialog = screen.getByRole("dialog", { name: "Select gel" });
		fireEvent.click(within(gelDialog).getByText("Import gel catalog CSV"));
		fireEvent.change(within(gelDialog).getByLabelText("Catalog name"), {
			target: { value: "Imported filters" },
		});
		const file = new File(
			["number,name,display_rgb,visualizer_rgb\n1,Blue,#0000FF,#0000EE\n"],
			"filters.csv",
			{ type: "text/csv" },
		);
		Object.defineProperty(file, "arrayBuffer", {
			value: async () =>
				new TextEncoder().encode(
					"number,name,display_rgb,visualizer_rgb\n1,Blue,#0000FF,#0000EE\n",
				).buffer,
		});
		fireEvent.change(within(gelDialog).getByLabelText("Catalog CSV"), {
			target: { files: [file] },
		});
		await waitFor(() =>
			expect(
				within(gelDialog).getByRole("button", { name: "Preview import" }),
			).toBeEnabled(),
		);
		fireEvent.click(
			within(gelDialog).getByRole("button", { name: "Preview import" }),
		);
		expect(
			await within(gelDialog).findByText(
				"1 additions · 0 replacements · 0 unchanged",
			),
		).toBeInTheDocument();
		expect(server.confirmGelCatalogCsvImport).not.toHaveBeenCalled();
		fireEvent.click(
			within(gelDialog).getByRole("button", { name: "Confirm import" }),
		);
		await waitFor(() =>
			expect(server.confirmGelCatalogCsvImport).toHaveBeenCalledOnce(),
		);
		expect(await within(gelDialog).findByRole("status")).toHaveTextContent(
			"Imported Imported filters revision 1.",
		);
	});

	it("shows the exact root and multi-patch source, effective CCT, and gel", () => {
		server.patch.fixtures = [appearanceFixture()];
		render(<FixturePatchSetup />);

		const root = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		const copy = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		expect(root.cells[8]).toHaveTextContent(
			"Profile default · 3,200 KOpen white",
		);
		expect(copy.cells[8]).toHaveTextContent("LED · 5,600 KSteel Blue");
	});

	it("retains independent installed appearances when changing to a newly embedded profile mode", async () => {
		const fixture = appearanceFixture();
		const sourceProfile = fixture.definition.profile_snapshot;
		if (!sourceProfile) throw new Error("source profile is missing");
		// This appearance-only fixture has no channels; the policy helper's partial channels are not portable profile records.
		sourceProfile.modes[0].channels = [];
		fixture.definition = fixtureDefinitionFromProfileMode(
			sourceProfile,
			sourceProfile.modes[0],
		);
		fixture.installed_appearance = {
			light_source: { type: "profile_default" },
			luminous_output_lumens: null,
			color_temperature_kelvin: null,
			gel: {
				type: "built_in",
				catalog_id: "catalog-tour",
				entry_id: "entry-r80",
				embedded_fallback: {
					number: "R80",
					name: "Primary Blue",
					display_srgb: "#1122AA",
					visualizer_srgb: "#0F1F99",
				},
			},
			shaper_angles_degrees: [1, 2, 3, 4],
		};
		const originalRootAppearance = structuredClone(
			fixture.installed_appearance,
		);
		const originalCopyAppearance = structuredClone(
			fixture.multipatch?.[0]?.installed_appearance,
		);
		const nextProfile = structuredClone(fixture.definition.profile_snapshot);
		if (!nextProfile) throw new Error("appearance fixture profile is missing");
		nextProfile.revision = 2;
		(nextProfile.optics ??= {}).color_temperature_kelvin = 6_500;
		nextProfile.modes[0].id = "mode-touring";
		nextProfile.modes[0].name = "Touring";
		nextProfile.modes[0].channels = [];
		server.fixtureProfiles = [nextProfile];
		server.patch.fixtures = [fixture];
		patchFeature.updateFixture.mockImplementation(
			async (fixtureId: string, changes: Partial<PatchedFixture>) => {
				const index = server.patch.fixtures.findIndex(
					(candidate) => candidate.fixture_id === fixtureId,
				);
				if (index < 0) return false;
				server.patch.fixtures[index] = {
					...server.patch.fixtures[index],
					...structuredClone(changes),
				};
				return true;
			},
		);
		state.patchSetArmed = true;
		const rendered = render(<FixturePatchSetup />);

		fireEvent.click(
			screen.getByRole("button", { name: /Fixture and mode 17:/ }),
		);
        await readyModeReview();
		const dialog = screen
			.getByRole("heading", { name: "Set fixture mode" })
			.closest("section") as HTMLElement;
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: `${fixture.definition.mode} · 4ch`,
			}),
		);
		fireEvent.click(screen.getByRole("option", { name: "Touring · 4ch" }));
		expect(
			within(dialog).getByRole("button", { name: "Touring · 4ch" }),
		).toBeInTheDocument();
		fireEvent.click(
			within(dialog.querySelector("header")!).getByRole("button", { name: "Set" }),
		);

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledOnce(),
		);
		const changes = patchFeature.updateFixture.mock.calls[0]?.[1];
		expect(changes?.definition).toMatchObject({
			revision: 2,
			mode: "Touring",
			mode_id: "mode-touring",
			profile_snapshot: {
				revision: 2,
				optics: { color_temperature_kelvin: 6_500 },
			},
		});
		expect(changes).not.toHaveProperty("installed_appearance");
		expect(changes?.multipatch?.[0]?.installed_appearance).toEqual(
			originalCopyAppearance,
		);
		expect(server.patch.fixtures[0].installed_appearance).toEqual(
			originalRootAppearance,
		);
		expect(
			server.patch.fixtures[0].multipatch?.[0]?.installed_appearance,
		).toEqual(originalCopyAppearance);

		rendered.rerender(<FixturePatchSetup />);
		const root = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		const copy = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		expect(root.cells[8]).toHaveTextContent(
			"Profile default · 6,500 KR80 · Primary Blue",
		);
		expect(copy.cells[8]).toHaveTextContent("LED · 5,600 KSteel Blue");
	});

	it("copies the primary installed appearance into a new independent physical copy", async () => {
		const fixture = appearanceFixture();
		fixture.bracket_angle = 35;
		fixture.shaper_angle = -15;
		server.patch.fixtures = [fixture];
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("row", { name: /17 Split Wash 17/ }));
		const add = screen.getByRole("button", { name: "+ Add multi-patch" });
		await waitFor(() => expect(add).toBeEnabled());
		fireEvent.click(add);

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith(
				"fixture-split",
				expect.objectContaining({
					multipatch: expect.arrayContaining([
						expect.objectContaining({
							name: "multi-patch",
							bracket_angle: 35,
							shaper_angle: -15,
							installed_appearance: fixture.installed_appearance,
						}),
					]),
				}),
			),
		);
		const update = patchFeature.updateFixture.mock.calls.at(-1)?.[1];
		const created = update?.multipatch?.at(-1);
		expect(created?.installed_appearance).not.toBe(
			fixture.installed_appearance,
		);
	});

	it("updates only the addressed multi-patch and preserves its selected gel", async () => {
		server.patch.fixtures = [appearanceFixture()];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(
			screen.getByRole("button", {
				name: /Light source Opposite hang:/,
			}),
		);
		const dialog = screen.getByRole("dialog", {
			name: "Set light source Opposite hang",
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "LED" }));
		fireEvent.click(screen.getByRole("option", { name: "Tungsten" }));
		fireEvent.change(within(dialog).getByLabelText("Color temperature (K)"), {
			target: { value: "3200" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				"physical-copy",
				{
					type: "set_installed_appearance",
					appearance: {
						lightSource: { type: "tungsten" },
						luminousOutputLumens: null,
						colorTemperatureKelvin: 3_200,
						gel: {
							type: "custom",
							name: "Steel Blue",
							colorSrgb: "#6699CC",
							note: "Front truss",
						},
						shaperAnglesDegrees: [10, 20, 30, 40],
					},
				},
			),
		);
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PATCH_ARMED",
			value: false,
		});
	});

	it("requires whole in-range kelvin and addresses the primary physical instance", async () => {
		const fixture = appearanceFixture();
		const profile = fixture.definition.profile_snapshot;
		if (!profile) throw new Error("appearance fixture profile is missing");
		(profile.optics ??= {}).color_temperature_kelvin = null;
		server.patch.fixtures = [fixture];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		const dialog = screen.getByRole("dialog", {
			name: "Set light source 17",
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Profile default" }),
		);
		fireEvent.click(screen.getByRole("option", { name: "Discharge" }));
		expect(
			within(dialog).getByRole("button", { name: "Apply" }),
		).toBeDisabled();
		expect(within(dialog).getByRole("alert")).toHaveTextContent(
			"requires a color temperature",
		);

		fireEvent.change(within(dialog).getByLabelText("Color temperature (K)"), {
			target: { value: "3200.5" },
		});
		expect(within(dialog).getByRole("alert")).toHaveTextContent("whole number");
		fireEvent.change(within(dialog).getByLabelText("Color temperature (K)"), {
			target: { value: "999" },
		});
		expect(within(dialog).getByRole("alert")).toHaveTextContent(
			"1,000 K to 25,000 K",
		);
		fireEvent.change(within(dialog).getByLabelText("Color temperature (K)"), {
			target: { value: "4200" },
		});
		expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();
		fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_installed_appearance",
					appearance: {
						lightSource: { type: "discharge" },
						luminousOutputLumens: null,
						colorTemperatureKelvin: 4_200,
						gel: { type: "open_white" },
						shaperAnglesDegrees: [1, 2, 3, 4],
					},
				},
			),
		);
	});

	it("keeps Apply disabled for a no-op, discards Close changes, and labels emitterless fixtures", () => {
		const fixture = appearanceFixture();
		server.patch.fixtures = [fixture];
		state.patchSetArmed = true;
		const { rerender } = render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		let dialog = screen.getByRole("dialog", { name: "Set light source 17" });
		expect(
			within(dialog).getByRole("button", { name: "Apply" }),
		).toBeDisabled();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Profile default" }),
		);
		fireEvent.click(screen.getByRole("option", { name: "Halogen" }));
		expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Close light source editor",
			}),
		);
		expect(
			screen.queryByRole("dialog", { name: "Set light source 17" }),
		).not.toBeInTheDocument();
		expect(patchFeature.updateFixtureIntent).not.toHaveBeenCalled();

		state.patchSetArmed = true;
		fireEvent.click(screen.getByRole("button", { name: /Light source 17:/ }));
		dialog = screen.getByRole("dialog", { name: "Set light source 17" });
		expect(
			within(dialog).getByRole("button", { name: "Profile default" }),
		).toBeInTheDocument();
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Close light source editor",
			}),
		);

		const profile = fixture.definition.profile_snapshot;
		if (!profile) throw new Error("appearance fixture profile is missing");
		profile.geometry = { nodes: [], emitters: [] };
		profile.modes[0].emitter_heads = [];
		rerender(<FixturePatchSetup />);
		const row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		expect(row.cells[8]).toHaveTextContent("No emitter");
		expect(row.cells[8]).not.toHaveTextContent("Unavailable");
		expect(row.cells[8]).not.toHaveTextContent("No geometry emitter");
		expect(within(row.cells[8]).getByText("No emitter")).toHaveClass(
			"patch-secondary",
		);
		expect(within(row.cells[8]).queryByRole("button")).not.toBeInTheDocument();
	});

	it("prefers the explicit fixture icon and falls back to its type icon", () => {
		const fixture = splitFixture();
		fixture.definition.icon_asset =
			"data:image/svg+xml,show-patch-explicit-icon";
		server.patch.fixtures = [fixture];
		const { rerender } = render(<FixturePatchSetup />);

		let row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		let icon = within(row.cells[0]).getByRole("img", {
			name: "Fixture icon: Split Wash",
		});
		expect(icon.querySelector("img")).toHaveAttribute(
			"src",
			"data:image/svg+xml,show-patch-explicit-icon",
		);
		expect(
			within(row.cells[0]).queryByRole("img", { name: "Type: wash" }),
		).toBeNull();

		fixture.definition.icon_asset = null;
		rerender(<FixturePatchSetup />);
		row = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		icon = within(row.cells[0]).getByRole("img", { name: "Type: wash" });
		expect(
			decodeURIComponent(icon.querySelector("img")?.getAttribute("src") ?? ""),
		).toContain("fixture type led wash moving light lenses");
	});
});

describe("selected split selection and SET editing", () => {
	it("keeps setup actions in Settings and supports additive and range selection", () => {
		const second = splitFixture();
		second.fixture_id = "fixture-18";
		second.fixture_number = 18;
		second.name = "Split Wash 18";
		const third = splitFixture();
		third.fixture_id = "fixture-19";
		third.fixture_number = 19;
		third.name = "Split Wash 19";
		server.patch.fixtures = [splitFixture(), second, third];
		const onOpenStageWindow = vi.fn();
		const onOpenPaperwork = vi.fn();
		const options = { onView: vi.fn(), onOpenStageWindow, onOpenPaperwork };
		const rendered = render(<FixturePatchSetup {...options} />);

		const header = screen.getByText("Show Patch").closest("header") as HTMLElement;
		expect(within(header).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
			"Fixtures", "Media Servers", "Tracking",
		]);
		for (const name of ["Delete", "Open Stage Renderer", "Paperwork"])
			expect(within(header).queryByRole("button", { name })).toBeNull();
		for (const [label, launch] of [["Open Stage Renderer", onOpenStageWindow], ["Paperwork", onOpenPaperwork]] as const) {
			fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
			const settings = within(screen.getByRole("dialog", { name: "Show Patch" }));
			fireEvent.click(settings.getByRole("tab", { name: "Actions" }));
			fireEvent.click(settings.getByRole("button", { name: label }));
			expect(launch).toHaveBeenCalledOnce();
		}

		fireEvent.click(screen.getByRole("row", { name: /17 Split Wash 17/ }));
		expect(programming.actions.replace).toHaveBeenLastCalledWith({
			resolvedFixtures: ["fixture-split"],
		});
		programming.selection.selected = ["fixture-split"];
		rendered.rerender(
			<FixturePatchSetup
				onView={vi.fn()}
				onOpenStageWindow={onOpenStageWindow}
			/>,
		);
		fireEvent.click(screen.getByRole("row", { name: /18 Split Wash 18/ }), {
			metaKey: true,
		});
		expect(programming.actions.replace).toHaveBeenLastCalledWith({
			resolvedFixtures: ["fixture-split", "fixture-18"],
		});
		fireEvent.click(screen.getByRole("row", { name: /19 Split Wash 19/ }), {
			shiftKey: true,
		});
		expect(programming.actions.replace).toHaveBeenLastCalledWith({
			resolvedFixtures: ["fixture-18", "fixture-19"],
		});
	});

	it("uses the selected split for an armed touch, keyboard, or attached-hardware SET action", async () => {
		const { rerender } = render(<FixturePatchSetup />);
		fireEvent.click(
			screen.getByRole("button", { name: "Split 3 patch 2.201" }),
		);
		expect(programming.actions.replace).toHaveBeenCalledWith({
			resolvedFixtures: ["fixture-split"],
		});

		state.patchSetArmed = true;
		rerender(<FixturePatchSetup />);

		const addressScreen = await screen.findByRole("dialog", {
			name: "Fixture Address",
		});
		expect(
			within(addressScreen).getByText("Complete footprint").parentElement,
		).toHaveTextContent("16 slots");
		expect(
			within(addressScreen).getByRole("button", { name: /Split 3/ }),
		).toHaveClass("active");
		expect(within(addressScreen).getAllByRole("gridcell")).toHaveLength(512);
		fireEvent.click(
			within(addressScreen).getByRole("button", {
				name: "Clear address · Unpatch",
			}),
		);
		for (const key of ["4", "Universe separator", "4", "0", "1"])
			fireEvent.click(
				within(addressScreen).getByRole("button", {
					name: key === "Universe separator" ? key : `Address ${key}`,
				}),
			);
		expect(within(addressScreen).getAllByText("4.401")).not.toHaveLength(0);
		fireEvent.click(
			within(addressScreen).getByRole("button", { name: "Set Address" }),
		);

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith("fixture-split", {
				split_patches: [
					{ split: 1, universe: 1, address: 101 },
					{ split: 3, universe: 4, address: 401 },
				],
				universe: 1,
				address: 101,
			}),
		);
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PATCH_ARMED",
			value: false,
		});
	});

	it("toggles every logical head through one typed replacement", () => {
		const fixture = splitFixture();
		fixture.logical_heads = [
			{ fixture_id: "head-left", head_index: 1 },
			{ fixture_id: "head-right", head_index: 2 },
		];
		server.patch.fixtures = [fixture];
		programming.selection.selected = ["head-left", "head-right"];
		render(<FixturePatchSetup />);
		const row = screen.getByRole("row", { name: /17 Split Wash 17/ });
		fireEvent.click(row);
		expect(programming.actions.replace).toHaveBeenLastCalledWith({
			resolvedFixtures: ["head-left", "head-right"],
		});
		programming.actions.replace.mockClear();

		fireEvent.click(row, { metaKey: true });

		expect(programming.actions.replace).toHaveBeenCalledWith({
			resolvedFixtures: [],
		});
	});

	it("does not treat legacy selection as scoped authority while loading", () => {
		server.selectedFixtures = ["fixture-split"];
		programming.ready = false;
		render(<FixturePatchSetup />);
		const row = screen.getByRole("row", { name: /17 Split Wash 17/ });

		expect(row).not.toHaveClass("selected");
		fireEvent.click(row, { metaKey: true });
		expect(programming.actions.gesture).not.toHaveBeenCalled();
		expect(programming.actions.replace).not.toHaveBeenCalled();
		expect(server.setSelection).not.toHaveBeenCalled();
	});
});

describe("selected split conflict validation", () => {
	it("excludes the fixture's own slots, rejects another fixture's full range, and cancels on Escape", async () => {
		const occupied = splitFixture();
		occupied.fixture_id = "fixture-other";
		occupied.fixture_number = 18;
		occupied.name = "Split Wash 18";
		occupied.universe = 4;
		occupied.address = 401;
		occupied.split_patches = [
			{ split: 1, universe: 4, address: 401 },
			{ split: 3, universe: 5, address: 201 },
		];
		server.patch.fixtures = [splitFixture(), occupied];

		const { rerender } = render(<FixturePatchSetup />);
		fireEvent.click(
			screen.getByRole("button", { name: "Split 3 patch 2.201" }),
		);
		state.patchSetArmed = true;
		rerender(<FixturePatchSetup />);

		const addressScreen = await screen.findByRole("dialog", {
			name: "Fixture Address",
		});
		const current = within(addressScreen).getByRole("gridcell", {
			name: /DMX address 201/,
		});
		expect(current).toHaveClass("proposed");
		expect(current).not.toHaveClass("used");

		fireEvent.click(
			within(addressScreen).getByRole("button", {
				name: "Clear address · Unpatch",
			}),
		);
		for (const key of ["4", "Universe separator", "4", "0", "1"])
			fireEvent.click(
				within(addressScreen).getByRole("button", {
					name: key === "Universe separator" ? key : `Address ${key}`,
				}),
			);
		expect(within(addressScreen).getByRole("alert")).toHaveTextContent(
			"complete Split 3 footprint is unavailable",
		);
		expect(
			within(addressScreen).getByRole("button", { name: "Set Address" }),
		).toBeEnabled();

		fireEvent.keyDown(window, { key: "Escape" });
		expect(
			screen.queryByRole("dialog", { name: "Fixture Address" }),
		).not.toBeInTheDocument();
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
	});
});

describe("fixture batch IDs and title actions", () => {
	it("shows a regular start-ID number field and skips occupied IDs for the complete batch", async () => {
		const occupied = splitFixture();
		occupied.fixture_id = "fixture-101";
		occupied.fixture_number = 101;
		occupied.universe = 2;
		occupied.address = 1;
		occupied.split_patches = [
			{ split: 1, universe: 2, address: 1 },
			{ split: 3, universe: 3, address: 1 },
		];
		server.patch.fixtures = [occupied];

		openDimmerPlacement();

		const startId = screen.getByRole("textbox", { name: "Start fixture ID" });
		expect(startId).toHaveAttribute("inputmode", "numeric");
		fireEvent.change(startId, { target: { value: "100" } });
		fireEvent.change(screen.getByRole("textbox", { name: "Count" }), {
			target: { value: "4" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Add 4 fixtures" }));

		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		expect(
			patchFeature.patchFixtures.mock.calls[0][0].map(
				(candidate: { fixture: PatchedFixture }) =>
					candidate.fixture.fixture_number,
			),
		).toEqual([100, 102, 103, 104]);
		expect(server.refresh).not.toHaveBeenCalled();
	});

	it("keeps Cancel and Add in the title bar and confirms closing changed placement data", () => {
		const placement = openDimmerPlacement();
		const header = placement.querySelector(":scope > header") as HTMLElement;
		expect(
			within(header)
				.getAllByRole("button")
				.map(
					(button) => button.getAttribute("aria-label") ?? button.textContent,
				),
		).toEqual(["Cancel", "Add 1 fixtures", "Close Add Fixture"]);

		fireEvent.change(
			within(placement).getByRole("textbox", { name: "Fixture name" }),
			{ target: { value: "Changed Dimmer" } },
		);
		fireEvent.click(
			within(header).getByRole("button", { name: "Close Add Fixture" }),
		);
		const confirmation = screen.getByRole("dialog", {
			name: "Close Add Fixture?",
		});
		expect(
			within(confirmation).getByRole("button", { name: "Yes, close" }),
		).toBeInTheDocument();
		fireEvent.click(
			within(confirmation).getByRole("button", { name: "Stay in Add Fixture" }),
		);
		expect(
			within(placement).getByRole("textbox", { name: "Fixture name" }),
		).toHaveValue("Changed Dimmer");

		fireEvent.click(within(header).getByRole("button", { name: "Cancel" }));
		fireEvent.click(
			within(
				screen.getByRole("dialog", { name: "Close Add Fixture?" }),
			).getByRole("button", { name: "Yes, close" }),
		);
		expect(
			screen.queryByRole("heading", { name: "Patch Dimmer" }),
		).not.toBeInTheDocument();
	});
});

describe("fixture batch DMX placement", () => {
	it.each([
		["Fixture name", "Wash 7", { name: "Wash 7" }],
		["Start fixture ID", "121", { fixture_number: 121 }],
		["Count", "3", { fixture_number: 1 }],
		["Address (universe.address)", "4.21", { universe: 4, address: 21 }],
	] as const)("adds once on Enter from %s with its latest text", async (name, value, expected) => {
		const placement = openDimmerPlacement();
		const input = within(placement).getByRole("textbox", { name });
		input.focus();
		fireEvent.change(input, { target: { value } });
		const deskKey = vi.fn();
		window.addEventListener("keydown", deskKey);
		try {
			expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
			fireEvent.keyDown(input, { key: "Enter", repeat: true });
			fireEvent.keyDown(input, { key: "Enter" });
			expect(deskKey).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener("keydown", deskKey);
		}
		await waitFor(() => expect(placement).not.toBeInTheDocument());
		expect(patchFeature.patchFixtures).toHaveBeenCalledOnce();
		const candidates = patchFeature.patchFixtures.mock.calls[0][0];
		expect(candidates).toHaveLength(name === "Count" ? 3 : 1);
		expect(candidates[0].fixture).toMatchObject(expected);
	});

	it("rejects incomplete placement on Enter and ignores repeats and IME confirmation", () => {
		const placement = openDimmerPlacement();
		const input = within(placement).getByRole("textbox", { name: "Address (universe.address)" });
		fireEvent.keyDown(input, { key: "Enter", isComposing: true });
		fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
		fireEvent.keyDown(input, { key: "Enter", repeat: true });
		const add = within(placement).getByRole("button", { name: "Add 1 fixtures" });
		expect(add).toBeEnabled();
		fireEvent.change(input, { target: { value: "1." } });
		expect(add).toBeDisabled();
		fireEvent.keyDown(input, { key: "Enter" });
		fireEvent.change(input, { target: { value: "1.1" } });
		const count = within(placement).getByRole("textbox", { name: "Count" });
		for (const value of ["", "0", "10001"]) {
			fireEvent.change(count, { target: { value } });
			expect(add).toBeDisabled();
			fireEvent.keyDown(count, { key: "Enter" });
		}
		expect(patchFeature.patchFixtures).not.toHaveBeenCalled();
		expect(placement).toBeInTheDocument();
	});

	it("keeps Enter inside a nested keyboard and lets the placement field submit separately", async () => {
		const placement = openDimmerPlacement();
		const name = within(placement).getByRole("textbox", { name: "Fixture name" });
		fireEvent.click(within(name.parentElement!).getByRole("button", { name: "Open keyboard" }));
		const confirm = screen.getByRole("button", { name: "Enter · Confirm" });
		fireEvent.keyDown(confirm, { key: "Enter" });
		expect(confirm).not.toBeInTheDocument();
		expect(patchFeature.patchFixtures).not.toHaveBeenCalled();
		fireEvent.keyDown(name, { key: "Enter" });
		await waitFor(() => expect(placement).not.toBeInTheDocument());
		expect(patchFeature.patchFixtures).toHaveBeenCalledOnce();
	});

	it.each([
		{ value: "5.10", split: 1 },
		{ value: "", split: 1 },
		{ value: "5.10", split: 3 },
	])("submits from split $split with primary address '$value' on Enter", async ({ value, split }) => {
		server.fixtureProfiles = [splitFixture().definition.profile_snapshot!];
		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: "+ Add fixture" }));
		fireEvent.click(screen.getByRole("button", { name: /^Add fixture$/ }));
		const first = screen.getByRole("textbox", { name: "Split 1 address" });
		const second = screen.getByRole("textbox", { name: "Split 3 address" });
		fireEvent.change(first, { target: { value } });
		fireEvent.change(second, { target: { value: "6.17" } });
		fireEvent.keyDown(split === 1 ? first : second, { key: "Enter", code: "NumpadEnter" });
		await waitFor(() => expect(first).not.toBeInTheDocument());
		expect(patchFeature.patchFixtures).toHaveBeenCalledOnce();
		const [candidates, placements] = patchFeature.patchFixtures.mock.calls[0];
		const splits = [
			{ split: 1, universe: value ? 5 : null, address: value ? 10 : null },
			{ split: 3, universe: 6, address: 17 },
		];
		expect(candidates[0].fixture.split_patches).toMatchObject(splits);
		expect(placements[0].splits).toMatchObject(splits);
	});

	it("opens the Universe menu above the placement modal and switches universes", () => {
		const placement = openDimmerPlacement();
		const modal = placement.closest(
			'.stacked-modal-layer[data-modal-top="true"]',
		);
		fireEvent.click(
			within(placement).getByRole("button", { name: "Universe" }),
		);
		const listbox = screen.getByRole("listbox");
		expect(listbox.closest("[data-modal-id]")).toBe(modal);
		fireEvent.click(within(listbox).getByRole("option", { name: "2" }));
		expect(
			within(placement).getByRole("grid", { name: "DMX universe 2" }),
		).toBeInTheDocument();
	});

	it("releases concrete preview reservations for Empty and reacquires them for Address", () => {
		const placement = openDimmerPlacement();
		const choice = within(placement).getByRole("group", {
			name: "Fixture placement address",
		});
		expect(within(choice).getByRole("button", { name: "Address" })).toHaveClass(
			"is-active",
		);
		expect(
			within(placement).getByRole("grid", { name: "DMX universe 1" }),
		).toBeInTheDocument();
		fireEvent.change(
			within(placement).getByRole("textbox", {
				name: "Address (universe.address)",
			}),
			{ target: { value: "2.100" } },
		);

		fireEvent.click(within(choice).getByRole("button", { name: "Empty" }));

		expect(within(placement).getByText("Placement: Empty")).toBeInTheDocument();
		expect(within(placement).queryByRole("grid")).not.toBeInTheDocument();
		expect(
			within(placement).queryByRole("textbox", {
				name: "Address (universe.address)",
			}),
		).not.toBeInTheDocument();

		fireEvent.click(within(choice).getByRole("button", { name: "Address" }));

		expect(
			within(placement).getByRole("textbox", {
				name: "Address (universe.address)",
			}),
		).toHaveValue("2.100");
		expect(
			within(placement)
				.getByRole("grid", { name: "DMX universe 2" })
				.querySelector('[data-dmx-address="100"]'),
		).toHaveClass("proposed");
	});

	it("adds every requested fixture unpatched without address progression", async () => {
		const placement = openDimmerPlacement();
		fireEvent.change(
			within(placement).getByRole("textbox", { name: "Count" }),
			{
				target: { value: "3" },
			},
		);
		fireEvent.click(within(placement).getByRole("button", { name: "Empty" }));
		fireEvent.click(
			within(placement).getByRole("button", { name: "Add 3 fixtures" }),
		);

		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		const [candidates, placements] = patchFeature.patchFixtures.mock.calls[0];
		expect(placements).toEqual([]);
		expect(
			candidates.map(
				(candidate: { fixture: PatchedFixture }) =>
					candidate.fixture.fixture_number,
			),
		).toEqual([1, 2, 3]);
		expect(
			candidates.map((candidate: { fixture: PatchedFixture }) => ({
				universe: candidate.fixture.universe,
				address: candidate.fixture.address,
				split_patches: candidate.fixture.split_patches,
			})),
		).toEqual([
			{
				universe: null,
				address: null,
				split_patches: [{ split: 1, universe: null, address: null }],
			},
			{
				universe: null,
				address: null,
				split_patches: [{ split: 1, universe: null, address: null }],
			},
			{
				universe: null,
				address: null,
				split_patches: [{ split: 1, universe: null, address: null }],
			},
		]);
	});

	it("adds one deliberately Empty fixture with its normal identity and profile", async () => {
		const placement = openDimmerPlacement();
		fireEvent.click(within(placement).getByRole("button", { name: "Empty" }));
		fireEvent.click(
			within(placement).getByRole("button", { name: "Add 1 fixtures" }),
		);

		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		const candidate = patchFeature.patchFixtures.mock.calls[0][0][0].fixture;
		expect(candidate).toMatchObject({
			fixture_number: 1,
			name: "Fixture 1",
			universe: null,
			address: null,
			split_patches: [{ split: 1, universe: null, address: null }],
			layer_id: "default",
		});
		expect(candidate.fixture_id).toEqual(expect.any(String));
		expect(candidate.definition.name).toBe("Dimmer");
	});

	it("renders 512 hittable DMX squares and marks used, proposed, and conflicting ranges", () => {
		const placement = openDimmerPlacement();
		const grid = within(placement).getByRole("grid", {
			name: "DMX universe 1",
		});
		expect(within(grid).getAllByRole("gridcell")).toHaveLength(512);
		expect(grid.querySelector('[data-dmx-address="1"]')).toHaveClass(
			"proposed",
		);
		const occupied = grid.querySelector(
			'[data-dmx-address="101"]',
		) as HTMLElement;
		expect(occupied).toHaveClass("used");
		expect(occupied).toHaveAccessibleName(/used by Fixture 17 Split Wash 17/);

		fireEvent.click(occupied);
		expect(
			within(placement).getByRole("textbox", {
				name: "Address (universe.address)",
			}),
		).toHaveValue("1.101");
		expect(grid.querySelector('[data-dmx-address="101"]')).toHaveClass(
			"proposed",
			"conflict",
		);
	});

	it("patches dragged batch addresses and selects authoritative targets", async () => {
		const placement = openDimmerPlacement();
		fireEvent.change(
			within(placement).getByRole("textbox", { name: "Count" }),
			{ target: { value: "3" } },
		);
		const grid = within(placement).getByRole("grid", {
			name: "DMX universe 1",
		});
		expect(grid.querySelector('[data-dmx-address="1"]')).toHaveAccessibleName(
			/Fixture 1/,
		);
		expect(grid.querySelector('[data-dmx-address="2"]')).toHaveAccessibleName(
			/Fixture 2/,
		);
		expect(grid.querySelector('[data-dmx-address="3"]')).toHaveAccessibleName(
			/Fixture 3/,
		);

		const second = grid.querySelector('[data-dmx-address="2"]') as HTMLElement;
		const destination = grid.querySelector(
			'[data-dmx-address="50"]',
		) as HTMLElement;
		const originalElementFromPoint = document.elementFromPoint;
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			value: vi.fn(() => destination),
		});
		try {
			fireEvent.pointerDown(second, { pointerId: 9, clientX: 10, clientY: 10 });
			fireEvent.pointerMove(grid, { pointerId: 9, clientX: 100, clientY: 100 });
			fireEvent.pointerUp(grid, { pointerId: 9 });
		} finally {
			Object.defineProperty(document, "elementFromPoint", {
				configurable: true,
				value: originalElementFromPoint,
			});
		}
		expect(grid.querySelector('[data-dmx-address="50"]')).toHaveAccessibleName(
			/Fixture 2/,
		);
		const count = within(placement).getByRole("textbox", { name: "Count" });
		fireEvent.change(count, { target: { value: "1" } });
		fireEvent.change(count, { target: { value: "3" } });
		expect(grid.querySelector('[data-dmx-address="2"]')).toHaveAccessibleName(
			/Fixture 2/,
		);
		expect(
			grid.querySelector('[data-dmx-address="50"]'),
		).not.toHaveAccessibleName(/Fixture 2/);

		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			value: vi.fn(() => destination),
		});
		try {
			fireEvent.pointerDown(
				grid.querySelector('[data-dmx-address="2"]') as HTMLElement,
				{ pointerId: 10, clientX: 10, clientY: 10 },
			);
			fireEvent.pointerMove(grid, {
				pointerId: 10,
				clientX: 100,
				clientY: 100,
			});
			fireEvent.pointerUp(grid, { pointerId: 10 });
		} finally {
			Object.defineProperty(document, "elementFromPoint", {
				configurable: true,
				value: originalElementFromPoint,
			});
		}
		patchFeature.patchFixtures.mockImplementationOnce(
			async (candidates: Array<{ fixture: PatchedFixture }>) =>
				candidates.map((candidate, index) => ({
					fixtureId: candidate.fixture.fixture_id,
					selectionFixtureIds:
						index === candidates.length - 1
							? ["last-head-left", "last-head-right"]
							: [candidate.fixture.fixture_id],
				})),
		);

		fireEvent.click(
			within(placement).getByRole("button", { name: "Add 3 fixtures" }),
		);
		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		expect(
			patchFeature.patchFixtures.mock.calls[0][0].map(
				(candidate: { fixture: PatchedFixture }) => candidate.fixture.address,
			),
		).toEqual([1, 50, 3]);
		const candidates = patchFeature.patchFixtures.mock.calls[0][0] as Array<{
			fixture: PatchedFixture;
		}>;
		expect(patchFeature.patchFixtures.mock.calls[0][1]).toEqual([
			{
				fixtureIds: candidates.map((candidate) => candidate.fixture.fixture_id),
				splits: [
					{
						split: 1,
						universe: 1,
						address: 1,
						mode: {
							type: "operator_overrides",
							overrides: [
								{
									fixtureId: candidates[1].fixture.fixture_id,
									universe: 1,
									address: 50,
								},
							],
						},
					},
				],
			},
		]);
		expect(programming.actions.replace).toHaveBeenCalledWith({
			resolvedFixtures: ["last-head-left", "last-head-right"],
		});
	});
});

describe("fixture browser filtering", () => {
	it("shows the most used fixture first, but prioritizes an exact model search", () => {
		const profile = (name: string, short: string) => ({
			...blankFixtureProfile(),
			id: short,
			manufacturer: "Acme",
			name,
			short_name: short,
		});
		const common = profile("Tour Wash Plus", "TW-100 Plus");
		const exact = profile("Tour Wash", "TW-100");
		const other = profile("Beam", "B-50");
		server.fixtureProfiles = [other, exact, common];
		server.patch.fixtures = [common, other, common].map((item, index) => ({
			...splitFixture(),
			fixture_id: String(index),
			fixture_number: index + 1,
			definition: fixtureDefinitionFromProfileMode(item, item.modes[0]),
		}));

		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: "+ Add fixture" }));
		const list = screen.getByRole("heading", { name: "Fixture" }).parentElement!;
		const names = () =>
			Array.from(
				list.querySelectorAll("button > span"),
				(item) => item.textContent,
			);
		expect(names()).toEqual(["Tour Wash Plus", "Beam", "Tour Wash"]);
		list.scrollTop = 200;
		fireEvent.change(screen.getByRole("textbox", { name: "Search" }), {
			target: { value: "acme tw100" },
		});
		expect(list.scrollTop).toBe(0);
		expect(names()).toEqual(["Tour Wash", "Tour Wash Plus"]);
		expect(
			screen.getByRole("heading", { name: "Acme Tour Wash" }),
		).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
		expect(names()).toEqual(["Tour Wash Plus", "Beam", "Tour Wash"]);
	});

	it("filters the Add Fixture browser while typing and clears the active search", () => {
		const dimmer = blankFixtureProfile();
		dimmer.manufacturer = "Generic";
		dimmer.name = "Dimmer";
		dimmer.short_name = "Dimmer";
		const orbit = blankFixtureProfile();
		orbit.id = "orbit-profile";
		orbit.manufacturer = "Acme";
		orbit.name = "Orbit Wash";
		orbit.short_name = "Orbit";
		server.fixtureProfiles = [dimmer, orbit];

		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: "+ Add fixture" }));
		fireEvent.change(screen.getByRole("textbox", { name: "Search" }), {
			target: { value: "orbit" },
		});

		expect(
			screen.getByRole("button", { name: /Orbit Wash/ }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /^Dimmer/ }),
		).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
		expect(screen.getByRole("button", { name: /^Dimmer/ })).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Clear search" }),
		).not.toBeInTheDocument();
	});
});

describe("visual-only Venue placement", () => {
	it("adds an addressless object and never offers a DMX patch control", async () => {
		const venue = blankFixtureProfile();
		venue.manufacturer = "Venue";
		venue.name = "Four-Point Truss";
		venue.short_name = "Four-Point Truss";
		venue.fixture_type = "venue";
		venue.patch_policy = "visual_only";
		venue.model_units = "metres";
		venue.modes[0].name = "2 m";
		venue.modes[0].splits[0].footprint = 0;
		server.fixtureProfiles = [venue];
		server.patch.fixtures = [];

		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: "+ Add fixture" }));
		const noDmx = screen.getByText("No DMX");
		expect(noDmx.tagName).toBe("SMALL");
		expect(noDmx).toHaveClass("fixture-mode-no-dmx");
		fireEvent.click(screen.getByRole("button", { name: /^Add fixture$/ }));

		const placement = screen
			.getByRole("heading", { name: "Add Four-Point Truss" })
			.closest("section") as HTMLElement;
		expect(
			within(placement).getByText(
				"This Venue element is visual only and has no DMX patch.",
			),
		).toBeInTheDocument();
		expect(
			within(placement).getByRole("textbox", { name: "Start fixture ID" }),
		).toHaveValue("0.1");
		expect(
			within(placement).queryByRole("textbox", {
				name: "Address (universe.address)",
			}),
		).not.toBeInTheDocument();
		expect(within(placement).queryByRole("grid")).not.toBeInTheDocument();
		fireEvent.click(
			within(placement).getByRole("button", { name: "Add 1 fixtures" }),
		);

		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		expect(patchFeature.patchFixtures.mock.calls[0][0][0].fixture).toEqual(
			expect.objectContaining({
				fixture_number: null,
				virtual_fixture_number: 1,
				universe: null,
				address: null,
				split_patches: [{ split: 1, universe: null, address: null }],
			}),
		);
		expect(server.setSelection).not.toHaveBeenCalled();
	});

	it("parses and displays IDs in the reserved 0.x namespace", () => {
		expect(parseVirtualFixtureNumber("0.1")).toBe(1);
		expect(parseVirtualFixtureNumber("0.24")).toBe(24);
		expect(parseVirtualFixtureNumber("0.0")).toBeNull();
		expect(parseVirtualFixtureNumber("1")).toBeNull();
		expect(
			fixtureDisplayId({ fixture_number: null, virtual_fixture_number: 7 }),
		).toBe("0.7");
	});
});

describe("Crowd Area footprint editing", () => {
	it("shows persisted metre dimensions and saves one axis with the other unchanged", async () => {
		const fixture = splitFixture();
		const profile = fixture.definition.profile_snapshot;
		if (!profile) throw new Error("crowd fixture profile is missing");
		profile.patch_policy = "visual_only";
		profile.crowd = {
			default_width_metres: 5,
			default_depth_metres: 3,
			modes: [
				{
					mode_id: profile.modes[0].id,
					posture: "standing_still",
					density: "medium",
				},
			],
		};
		stage.positions3d[fixture.fixture_id] = {
			x: 0,
			y: 0,
			z: 0,
			rotationX: 0,
			rotationY: 0,
			rotationZ: 0,
			crowdWidthMetres: 9,
			crowdDepthMetres: 4.5,
		};
		server.patch.fixtures = [fixture];
		render(<FixturePatchSetup />);

		expect(
			screen.getByRole("button", { name: "Crowd width 17" }),
		).toHaveTextContent("9.00 m");
		expect(
			screen.getByRole("button", { name: "Crowd depth 17" }),
		).toHaveTextContent("4.50 m");
		fireEvent.contextMenu(
			screen.getByRole("button", { name: "Crowd width 17" }),
		);
		const modal = screen.getByRole("dialog", { name: "Crowd width (metre)" });
		for (const key of ["1", "2", ".", "5"])
			fireEvent.click(within(modal).getByRole("button", { name: key }));
		fireEvent.click(within(modal).getByRole("button", { name: "ENTER" }));

		await waitFor(() =>
			expect(stage.setCrowdFootprint).toHaveBeenCalledWith(
				"fixture-split",
				12.5,
				4.5,
			),
		);
	});
	it("offers a size only on a generated item's adjustable axes and saves it in millimetres", async () => {
		const fixture = splitFixture();
		const profile = fixture.definition.profile_snapshot;
		if (!profile) throw new Error("scenery fixture profile is missing");
		profile.patch_policy = "visual_only";
		profile.scenery = {
			kind: "curtain",
			chords: 0,
			default_size_metres: { x: 4, y: 6, z: 0.1 },
			adjustable: { width: true, height: true, depth: false },
			minimum_size_metres: { x: 0.5, y: 0.5, z: 0.1 },
			maximum_size_metres: { x: 30, y: 20, z: 0.1 },
		};
		fixture.scenery_size_metres = { x: 8000, y: 0, z: 0 };
		const plain = splitFixture();
		plain.fixture_id = "fixture-plain";
		plain.fixture_number = 18;
		server.patch.fixtures = [fixture, plain];
		render(<FixturePatchSetup />);

		expect(screen.getByRole("button", { name: "Width 17" })).toHaveTextContent(
			"8.00 m",
		);
		expect(screen.getByRole("button", { name: "Height 17" })).toHaveTextContent(
			"6.00 m",
		);
		expect(screen.queryByRole("button", { name: "Depth 17" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Width 18" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Height 18" })).toBeNull();

		const enterWidth = (keys: string[]) => {
			fireEvent.contextMenu(screen.getByRole("button", { name: "Width 17" }));
			const modal = screen.getByRole("dialog", { name: "Width (metre)" });
			for (const key of keys)
				fireEvent.click(within(modal).getByRole("button", { name: key }));
			fireEvent.click(within(modal).getByRole("button", { name: "ENTER" }));
		};
		enterWidth(["4", "0"]);
		expect(
			await screen.findByText("Enter a width from 0.5 to 30 metres."),
		).toBeInTheDocument();
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();

		cleanup();
		render(<FixturePatchSetup />);
		enterWidth(["1", "2", ".", "5"]);
		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith(
				"fixture-split",
				expect.objectContaining({
					scenery_size_metres: { x: 12500, y: 6000, z: 100 },
				}),
			),
		);
	});
	it("scales a Venue object from the Scale column and refuses a scale outside 0.01 to 100", async () => {
		const fixture = splitFixture();
		const profile = fixture.definition.profile_snapshot;
		if (!profile) throw new Error("venue fixture profile is missing");
		profile.patch_policy = "visual_only";
		fixture.model_scale = 2.5;
		const plain = splitFixture();
		plain.fixture_id = "fixture-plain";
		plain.fixture_number = 18;
		server.patch.fixtures = [fixture, plain];
		render(<FixturePatchSetup />);

		expect(screen.getByRole("button", { name: "Scale 17" })).toHaveTextContent(
			"2.5×",
		);
		expect(screen.queryByRole("button", { name: "Scale 18" })).toBeNull();

		const enterScale = (keys: string[]) => {
			fireEvent.contextMenu(screen.getByRole("button", { name: "Scale 17" }));
			const modal = screen.getByRole("dialog", { name: "Scale" });
			for (const key of keys)
				fireEvent.click(within(modal).getByRole("button", { name: key }));
			fireEvent.click(within(modal).getByRole("button", { name: "ENTER" }));
		};
		enterScale(["2", "0", "0"]);
		expect(
			await screen.findByText(
				"Enter a scale from 0.01 to 100; 1 is the size it was built at.",
			),
		).toBeInTheDocument();
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();

		cleanup();
		render(<FixturePatchSetup />);
		enterScale(["0", ".", "5"]);
		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith(
				"fixture-split",
				expect.objectContaining({ model_scale: 0.5 }),
			),
		);
	});
});

describe("Venue multi-patch", () => {
	it("offers no multi-patch copy for a selected Venue object", () => {
		const venue = splitFixture();
		const profile = venue.definition.profile_snapshot;
		if (!profile) throw new Error("venue fixture profile is missing");
		profile.patch_policy = "visual_only";
		server.patch.fixtures = [venue];
		render(<FixturePatchSetup />);

		const add = screen.getByRole("button", { name: "+ Add multi-patch" });
		expect(add).toBeDisabled();
		const row = document.querySelector<HTMLTableRowElement>(
			'tr[data-fixture-id="fixture-split"]',
		);
		if (!row) throw new Error("venue row is missing");
		fireEvent.click(row);
		expect(
			screen.getByRole("button", { name: "+ Add multi-patch" }),
		).toBeDisabled();
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
	});
});

describe("Show Patch visible columns", () => {
	afterEach(() => {
		Object.assign(state, { patchHiddenColumns: [] });
	});

	const rowCells = () =>
		document.querySelector<HTMLTableRowElement>(
			'tr[data-fixture-id="fixture-split"]',
		)?.cells.length;

	it("leaves hidden columns out of the header and every row", () => {
		Object.assign(state, { patchHiddenColumns: ["masters", "footprint_depth"] });
		server.patch.fixtures = [splitFixture()];
		render(<FixturePatchSetup />);

		const headers = screen
			.getAllByRole("columnheader")
			.map((header) => header.getAttribute("aria-label") ?? header.textContent);
		expect(headers).not.toContain("Masters");
		expect(headers).not.toContain("Footprint depth");
		expect(headers).toContain("Footprint height");
		expect(headers).toHaveLength(20);
		expect(rowCells()).toBe(20);
	});

	it("hides a column from the header settings", () => {
		server.patch.fixtures = [splitFixture()];
		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		fireEvent.click(screen.getByRole("switch", { name: /Layer/ }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PATCH_HIDDEN_COLUMNS",
			columns: ["layer"],
		});
	});

	it("uses a pane's own choice and leaves its settings to the pane", () => {
		Object.assign(state, { patchHiddenColumns: ["name"] });
		server.patch.fixtures = [splitFixture()];
		render(<FixturePatchSetup compact hiddenColumns={["layer"]} />);

		expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
		expect(screen.getByRole("columnheader", { name: "Name" })).toBeVisible();
		expect(screen.queryByRole("columnheader", { name: "Layer" })).toBeNull();
		expect(rowCells()).toBe(21);
	});
});

describe("Position Reference column", () => {
	afterEach(() => {
		state.patchSetArmed = false;
	});

	/** A 3D Point: the profile's mode carries the point position attribute. */
	function pointFixture(): PatchedFixture {
		const point = splitFixture();
		point.fixture_id = "fixture-point";
		point.fixture_number = 901;
		point.name = "Truss point";
		point.definition = {
			...point.definition,
			id: "profile-point",
			name: "3D Point",
			model: "3D Point",
			device_type: "position_point",
			profile_id: "profile-point",
			mode_id: "mode-point",
		};
		const profile = point.definition.profile_snapshot;
		if (!profile) throw new Error("point profile is missing");
		profile.id = "profile-point";
		profile.name = "3D Point";
		profile.fixture_type = "position_point";
		profile.modes[0].id = "mode-point";
		profile.modes[0].splits = [{ number: 1, footprint: 6 }];
		profile.modes[0].channels = ["x", "y", "z"].map((axis, index) => ({
			id: `point-${axis}`,
			head_id: profile.modes[0].heads[0]?.id ?? "head",
			split: 1,
			fixture_attribute: `point.position.${axis}`,
			attribute: `point.position.${axis}`,
			canonical_transform: "identity",
			resolution: "u16",
			secondary_slots: [index * 2 + 2],
			default_raw: 32768,
			highlight_raw: 32768,
			physical_min: -100,
			physical_max: 100,
			unit: "m",
			invert: false,
			snap: false,
			reacts_to_virtual_intensity: false,
			behavior: "controlled",
			functions: [],
		}));
		point.universe = null;
		point.address = null;
		point.split_patches = [{ split: 1, universe: null, address: null }];
		return point;
	}

	it("is left out of the table until the show holds a 3D Point", () => {
		server.patch.fixtures = [splitFixture()];
		render(<FixturePatchSetup />);
		expect(
			screen.queryByRole("columnheader", { name: "Position Reference" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Position Reference 17" }),
		).not.toBeInTheDocument();
	});

	it("appears with a point, reads None for a loose fixture and a dash for the point itself", () => {
		server.patch.fixtures = [splitFixture(), pointFixture()];
		render(<FixturePatchSetup />);

		const headers = screen
			.getAllByRole("columnheader")
			.map((header) => header.getAttribute("aria-label") ?? header.textContent);
		expect(headers.indexOf("Position Reference")).toBe(headers.indexOf("Scale") + 1);
		expect(headers.indexOf("Layer")).toBe(headers.indexOf("Position Reference") + 1);
		expect(
			screen.getByRole("button", { name: "Position Reference 17" }),
		).toHaveTextContent("None");
		expect(
			screen.queryByRole("button", { name: "Position Reference 901" }),
		).not.toBeInTheDocument();
		const pointRow = document.querySelector<HTMLTableRowElement>(
			'tr[data-fixture-id="fixture-point"]',
		);
		expect(pointRow?.cells[headers.indexOf("Position Reference")]).toHaveTextContent(
			/^—$/,
		);
	});

	it("names the point a fixture follows by its ID and name", () => {
		const slave = splitFixture();
		slave.position_master = "fixture-point";
		server.patch.fixtures = [slave, pointFixture()];
		render(<FixturePatchSetup />);
		expect(
			screen.getByRole("button", { name: "Position Reference 17" }),
		).toHaveTextContent("901 · Truss point");
	});

	it("assigns a point through armed SET and offers the point but never the fixture itself", async () => {
		server.patch.fixtures = [splitFixture(), pointFixture()];
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: "Position Reference 17" }));
		expect(
			screen.queryByRole("heading", { name: "Set fixture Position Reference" }),
		).not.toBeInTheDocument();

		state.patchSetArmed = true;
		fireEvent.click(screen.getByRole("button", { name: "Position Reference 17" }));
		const dialog = (
			await screen.findByRole("heading", {
				name: "Set fixture Position Reference",
			})
		).closest("section") as HTMLElement;
		// The Select's trigger is named by the value it shows, as every other Select in the desk.
		const select = within(dialog).getByRole("button", { name: "None" });
		fireEvent.click(select);
		expect(
			screen.getAllByRole("option").map((option) => option.textContent),
		).toEqual(["None", "901 · Truss point"]);
		fireEvent.click(screen.getByRole("option", { name: "901 · Truss point" }));
		expect(select).toHaveTextContent("901 · Truss point");
		fireEvent.click(within(dialog).getByRole("button", { name: "Set" }));

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith("fixture-split", {
				position_master: "fixture-point",
			}),
		);
	});

	it("clears a reference with None", async () => {
		const slave = splitFixture();
		slave.position_master = "fixture-point";
		server.patch.fixtures = [slave, pointFixture()];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);

		fireEvent.click(screen.getByRole("button", { name: "Position Reference 17" }));
		const dialog = (
			await screen.findByRole("heading", {
				name: "Set fixture Position Reference",
			})
		).closest("section") as HTMLElement;
		const select = within(dialog).getByRole("button", {
			name: "901 · Truss point",
		});
		fireEvent.click(select);
		fireEvent.click(screen.getByRole("option", { name: "None" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Set" }));

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith("fixture-split", {
				position_master: null,
			}),
		);
	});
});

describe("DMX address grid dragging", () => {
	it("fits whole touch cells into the available width", () => {
		expect(dmxGridColumnCount(360)).toBe(7);
		expect(dmxGridColumnCount(826)).toBe(16);
		expect(dmxGridColumnCount(1200)).toBe(24);
	});

	it("switches universes from the visible universe control", () => {
		const onUniverse = vi.fn();
		render(
			<UniverseMap
				fixtures={[]}
				universe={1}
				proposed={10}
				footprint={4}
				proposedLabel="Fixture 10 · Test"
				onAddress={vi.fn()}
				onUniverse={onUniverse}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Universe" }));
		fireEvent.click(screen.getByRole("option", { name: "2" }));
		expect(onUniverse).toHaveBeenCalledWith(2);
	});

	it("moves the proposed footprint with mouse or touch pointer events while preserving the grabbed offset", () => {
		const onAddress = vi.fn();
		function ControlledMap() {
			const [proposed, setProposed] = useState(10);
			return (
				<UniverseMap
					fixtures={[]}
					universe={1}
					proposed={proposed}
					footprint={4}
					proposedLabel="Fixture 10 · Test"
					onAddress={(address) => {
						onAddress(address);
						setProposed(address);
					}}
					onUniverse={vi.fn()}
				/>
			);
		}
		render(<ControlledMap />);
		const grid = screen.getByRole("grid", { name: "DMX universe 1" });
		const grabbed = grid.querySelector(
			'[data-dmx-address="10"]',
		) as HTMLElement;
		const destination = grid.querySelector(
			'[data-dmx-address="50"]',
		) as HTMLElement;
		const originalElementFromPoint = document.elementFromPoint;
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			value: vi.fn(() => destination),
		});
		try {
			fireEvent.pointerDown(grabbed, {
				pointerId: 7,
				clientX: 10,
				clientY: 10,
			});
			fireEvent.pointerMove(grid, { pointerId: 7, clientX: 100, clientY: 100 });
			expect(onAddress).toHaveBeenLastCalledWith(50);
			fireEvent.pointerUp(grid, { pointerId: 7 });
			fireEvent.click(grabbed);
			expect(onAddress).toHaveBeenCalledOnce();
			expect(
				grid.querySelector('[data-dmx-address="50"]'),
			).toHaveAccessibleName(/proposed patch for Fixture 10/);
		} finally {
			Object.defineProperty(document, "elementFromPoint", {
				configurable: true,
				value: originalElementFromPoint,
			});
		}
	});

	it("identifies which proposed fixture moved in a multi-fixture batch", () => {
		const onProposalAddress = vi.fn();
		render(
			<UniverseMap
				fixtures={[]}
				universe={1}
				proposed={10}
				footprint={4}
				proposedLabel="Fixture 10"
				proposals={[
					{ key: "first", start: 10, footprint: 4, label: "Fixture 10" },
					{ key: "second", start: 20, footprint: 4, label: "Fixture 11" },
				]}
				onAddress={vi.fn()}
				onProposalAddress={onProposalAddress}
				onUniverse={vi.fn()}
			/>,
		);
		const grid = screen.getByRole("grid", { name: "DMX universe 1" });
		const grabbed = grid.querySelector(
			'[data-dmx-address="21"]',
		) as HTMLElement;
		const destination = grid.querySelector(
			'[data-dmx-address="60"]',
		) as HTMLElement;
		const originalElementFromPoint = document.elementFromPoint;
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			value: vi.fn(() => destination),
		});
		try {
			fireEvent.pointerDown(grabbed, {
				pointerId: 8,
				clientX: 10,
				clientY: 10,
			});
			fireEvent.pointerMove(grid, { pointerId: 8, clientX: 100, clientY: 100 });
			expect(onProposalAddress).toHaveBeenLastCalledWith("second", 59);
		} finally {
			Object.defineProperty(document, "elementFromPoint", {
				configurable: true,
				value: originalElementFromPoint,
			});
		}
	});
});

describe("schema-v2 location and multi-patch editing", () => {
	it("spreads a right-clicked location axis across the ordered selection", async () => {
		const first = splitFixture();
		const second = splitFixture();
		second.fixture_id = "fixture-second";
		second.fixture_number = 18;
		second.name = "Split Wash 18";
		second.address = 105;
		second.split_patches = [
			{ split: 1, universe: 1, address: 105 },
			{ split: 3, universe: 2, address: 205 },
		];
		server.patch.fixtures = [first, second];
		programming.selection.selected = ["fixture-second", "fixture-split"];
		render(<FixturePatchSetup />);
		const fixtureRow = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		fireEvent.contextMenu(within(fixtureRow.cells[9]).getByRole("button"));

		const modal = screen.getByRole("dialog", {
			name: "Location X (meter)",
		});
		for (const key of ["−", "4", "THRU", "−", "3"])
			fireEvent.click(within(modal).getByRole("button", { name: key }));
		fireEvent.click(within(modal).getByRole("button", { name: "ENTER" }));

		await waitFor(() =>
			expect(patchFeature.spreadFixtureVector).toHaveBeenCalledWith({
				fixtureIds: ["fixture-second", "fixture-split"],
				kind: "location",
				axis: "x",
				points: [-4000, -3000],
			}),
		);
	});

	it("applies one location value to every fixture in the ordered selection", async () => {
		const first = splitFixture();
		const second = splitFixture();
		second.fixture_id = "fixture-second";
		second.fixture_number = 18;
		second.name = "Split Wash 18";
		server.patch.fixtures = [first, second];
		programming.selection.selected = ["fixture-second", "fixture-split"];
		render(<FixturePatchSetup />);
		const fixtureRow = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		fireEvent.contextMenu(within(fixtureRow.cells[10]).getByRole("button"));

		const modal = screen.getByRole("dialog", {
			name: "Location Y (meter)",
		});
		for (const key of ["3", "ENTER"])
			fireEvent.click(within(modal).getByRole("button", { name: key }));

		await waitFor(() =>
			expect(patchFeature.spreadFixtureVector).toHaveBeenCalledWith({
				fixtureIds: ["fixture-second", "fixture-split"],
				kind: "location",
				axis: "y",
				points: [3000, 3000],
			}),
		);
	});

	it("opens the location value pad directly and confirms unsaved input", async () => {
		const { current } = fixturesWithConflict();
		server.patch.fixtures = [current];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		const fixtureRow = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		fireEvent.click(within(fixtureRow.cells[9]).getByRole("button"));

		const modal = screen.getByRole("dialog", {
			name: "Location X (meter)",
		});
		fireEvent.click(within(modal).getByRole("button", { name: "1" }));
		fireEvent.click(
			within(modal).getByRole("button", { name: "Close Location X (meter)" }),
		);
		const confirmation = screen.getByRole("dialog", {
			name: "Unsaved Location X (meter) changes",
		});
		fireEvent.click(
			within(
				confirmation.querySelector(".ui-input-unsaved-actions") as HTMLElement,
			).getByRole("button", { name: "Stay in modal" }),
		);
		fireEvent.click(within(modal).getByRole("button", { name: "ENTER" }));
		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_location_axis",
					axis: "x",
					millimetres: 1000,
				},
			),
		);
	});

	it("edits exactly one axis and never resubmits the sibling axes", async () => {
		const { current } = fixturesWithConflict();
		current.location = { x: 111, y: 222, z: 333 };
		current.rotation = { x: 10, y: 20, z: 30 };
		server.patch.fixtures = [current];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		const fixtureRow = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		fireEvent.click(within(fixtureRow.cells[13]).getByRole("button"));

		const modal = screen.getByRole("dialog", {
			name: "Rotation Y (degree)",
		});
		expect(
			within(modal).queryByRole("dialog", { name: "Rotation X (degree)" }),
		).toBeNull();
		for (const key of ["4", "5", "ENTER"])
			fireEvent.click(within(modal).getByRole("button", { name: key }));
		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				null,
				{
					type: "set_rotation_axis",
					axis: "y",
					degrees: 45,
				},
			),
		);
	});

	it("uses the exact nineteen-column grid for primary and multi-patch rows", () => {
		server.patch.fixtures = [policyFixture()];
		render(<FixturePatchSetup />);
		expect(
			screen.getAllByRole("columnheader").map((header) => header.textContent),
		).toEqual([
			"Type",
			"Fixture ID",
			"Name",
			"Fixture / mode",
			"Patch",
			"Masters",
			"Pan / Tilt",
			"MIB",
			"Light source",
			"Location X",
			"Location Y",
			"Location Z",
			"Rotation X",
			"Rotation Y",
			"Rotation Z",
			"Footprint width",
			"Footprint height",
			"Footprint depth",
			"Colour",
			"Chain",
			"Scale",
			"Layer",
		]);
		const primary = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		const multi = screen.getByRole("row", {
			name: "Multi-patch Opposite hang",
		}) as HTMLTableRowElement;
		expect(primary.cells).toHaveLength(22);
		expect(multi.cells).toHaveLength(22);
		expect(multi.cells[1]).toHaveTextContent(/^—$/);
		expect(multi.cells[2]).toHaveTextContent(/^—$/);
		expect(multi.cells[4]).toHaveTextContent("S1 3.1 · S3 4.1");
		fireEvent.click(primary);
		expect(patchFeature.selectPatchInstance).toHaveBeenLastCalledWith({
			fixtureId: "fixture-split",
			multipatchInstanceId: null,
		});
		fireEvent.click(multi);
		expect(patchFeature.selectPatchInstance).toHaveBeenLastCalledWith({
			fixtureId: "fixture-split",
			multipatchInstanceId: "physical-copy",
		});
		for (const retired of [
			"Manufacturer",
			"Product / mode",
			"Group Masters",
			"Grand Master",
			"Invert Pan",
			"Invert Tilt",
			"MIB Delay",
			"Bracket",
			"Shaper",
		])
			expect(
				screen.queryByRole("columnheader", { name: retired }),
			).not.toBeInTheDocument();
	});

	it("edits exactly one multi-patch instance axis without touching its siblings", async () => {
		const { current } = fixturesWithConflict();
		current.multipatch = [
			{
				...(current.multipatch?.[0] as MultiPatchInstance),
				location: { x: 111, y: 222, z: 333 },
				rotation: { x: 10, y: 20, z: 30 },
			},
		];
		server.patch.fixtures = [current];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		const instanceRow = document.querySelector(
			"tr.multipatch-row",
		) as HTMLTableRowElement;
		fireEvent.click(within(instanceRow.cells[13]).getByRole("button"));

		const modal = screen.getByRole("dialog", {
			name: "Rotation Y (degree)",
		});
		for (const key of ["4", "5", "ENTER"])
			fireEvent.click(within(modal).getByRole("button", { name: key }));
		await waitFor(() =>
			expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith(
				"fixture-split",
				"current-mp",
				{
					type: "set_rotation_axis",
					axis: "y",
					degrees: 45,
				},
			),
		);
	});

	it("spreads a physical transform from the primary patch through selected multi-patches", async () => {
		const { current } = fixturesWithConflict();
		const first = current.multipatch?.[0] as MultiPatchInstance;
		current.rotation = { x: 10, y: 20, z: 30 };
		current.multipatch = [
			{ ...first, rotation: { x: 1, y: 2, z: 3 } },
			{
				...first,
				id: "second-mp",
				name: "Second duplicate",
				rotation: { x: 4, y: 5, z: 6 },
			},
		];
		server.patch.fixtures = [current];
		render(<FixturePatchSetup />);
		const fixtureRow = screen.getByRole("row", {
			name: /17 Split Wash 17/,
		}) as HTMLTableRowElement;
		const instances = [...document.querySelectorAll("tr.multipatch-row")];
		fireEvent.click(fixtureRow);
		fireEvent.click(instances[1], { shiftKey: true });
		fireEvent.contextMenu(
			within((instances[1] as HTMLTableRowElement).cells[13]).getByRole(
				"button",
			),
		);

		const modal = screen.getByRole("dialog", {
			name: "Rotation Y (degree)",
		});
		for (const key of ["−", "1", "8", "THRU", "1", "8", "ENTER"])
			fireEvent.click(within(modal).getByRole("button", { name: key }));

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith("fixture-split", {
				rotation: { x: 10, y: -18, z: 30 },
				multipatch: [
					expect.objectContaining({
						id: "current-mp",
						rotation: { x: 1, y: 0, z: 3 },
					}),
					expect.objectContaining({
						id: "second-mp",
						rotation: { x: 4, y: 18, z: 6 },
					}),
				],
			}),
		);
	});

	it("edits a multi-patch address through the shared universe grid", async () => {
		const { current } = fixturesWithConflict();
		server.patch.fixtures = [current];
		render(<FixturePatchSetup />);
		const multipatchRow = document.querySelector(
			".multipatch-row",
		) as HTMLElement;
		fireEvent.click(
			within(multipatchRow).getByRole("button", { name: /S1 6\.101/ }),
		);

		const addressScreen = screen.getByRole("dialog", {
			name: "Multi-patch Address",
		});
		expect(within(addressScreen).getAllByRole("gridcell")).toHaveLength(512);
		expect(
			within(addressScreen).getByRole("button", { name: "Set Address" }),
		).toBeInTheDocument();
		expect(
			within(addressScreen).getByRole("button", {
				name: "Cancel Multi-patch Address",
			}),
		).toBeInTheDocument();
		fireEvent.click(
			within(addressScreen).getByRole("gridcell", { name: /^DMX address 301/ }),
		);
		fireEvent.click(
			within(addressScreen).getByRole("button", { name: "Set Address" }),
		);

		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith(
				"fixture-split",
				expect.objectContaining({
					multipatch: [
						expect.objectContaining({
							id: "current-mp",
							universe: 6,
							address: 301,
							split_patches: [
								{ split: 1, universe: 6, address: 301 },
								{ split: 3, universe: 7, address: 201 },
							],
						}),
					],
				}),
			),
		);
	});
});

describe("schema-v2 delete and unpatch controls", () => {
	it("uses a shared desk Delete plus a fixture line to choose delete, unpatch, or abort", async () => {
		const { current } = fixturesWithConflict();
		server.patch.fixtures = [current];
		renderWithPatchCommand("DELETE");

		expect(
			screen.queryByRole("button", { name: "Remove multi-patch" }),
		).not.toBeInTheDocument();

		expect(screen.queryByRole("button", { name: /^Delete$/ })).not.toBeInTheDocument();
		const row = screen.getByRole("row", { name: /17 Split Wash 17/ });
		await waitFor(() => expect(row).toHaveAttribute("data-show-patch-delete-target", "true"));
		fireEvent.click(within(row).getByText("Split Wash 17"));

		const dialog = await screen.findByRole("alertdialog", {
			name: "Delete or unpatch Split Wash 17?",
		});
		expect(
			within(dialog)
				.getAllByRole("button")
				.map((button) => button.textContent),
		).toEqual(["×", "Delete fixture", "Unpatch fixture", "Abort"]);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Unpatch fixture" }),
		);
		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith(
				"fixture-split",
				expect.objectContaining({
					universe: null,
					address: null,
					multipatch: [
						expect.objectContaining({
							id: "current-mp",
							universe: null,
							address: null,
							split_patches: [
								{ split: 1, universe: null, address: null },
								{ split: 3, universe: null, address: null },
							],
						}),
					],
				}),
			),
		);
		expect(patchFeature.deleteFixture).not.toHaveBeenCalled();
	});

	it("arms keyboard Delete without changing the existing selection, then confirms the touched fixture", async () => {
		server.patch.fixtures = [splitFixture()];
		const { store } = renderWithPatchCommand("");
		await waitFor(() => expect(store.getSnapshot().commandLine).not.toBeNull());
		const row = screen.getByRole("row", { name: /17 Split Wash 17/ });
		fireEvent.click(row);
		const editor = screen.getByRole("textbox", { name: "Fixture note editor" });
		fireEvent.keyDown(editor, { key: "Delete" });
		fireEvent.keyDown(window, { key: "Backspace" });
		expect(row).not.toHaveAttribute("data-show-patch-delete-target");

		fireEvent.keyDown(window, { key: "Delete" });
		await waitFor(() => expect(row).toHaveAttribute("data-show-patch-delete-target", "true"));
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		fireEvent.click(row);
		const dialog = await screen.findByRole("alertdialog", { name: "Delete or unpatch Split Wash 17?" });
		expect(patchFeature.deleteFixture).not.toHaveBeenCalled();
		fireEvent.click(within(dialog).getByRole("button", { name: "Abort" }));
		expect(patchFeature.deleteFixture).not.toHaveBeenCalled();
		expect(row).not.toHaveAttribute("data-show-patch-delete-target");

		fireEvent.keyDown(window, { key: "Delete" });
		await waitFor(() => expect(row).toHaveAttribute("data-show-patch-delete-target", "true"));
		fireEvent.click(row);
		fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete fixture" }));
		await waitFor(() =>
			expect(patchFeature.deleteFixture).toHaveBeenCalledWith("fixture-split"),
		);
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
	});

	it("confirms a multi-patch row without targeting its parent fixture", async () => {
		const { current } = fixturesWithConflict();
		server.patch.fixtures = [current];
		renderWithPatchCommand("DELETE");
		const row = screen.getByRole("row", { name: /Multi-patch/ });
		await waitFor(() => expect(row).toHaveAttribute("data-show-patch-delete-target", "true"));
		fireEvent.click(row);
		const dialog = await screen.findByRole("alertdialog", { name: /Delete multi-patch/ });
		expect(patchFeature.deleteMultipatch).not.toHaveBeenCalled();
		fireEvent.click(within(dialog).getByRole("button", { name: "Delete multi-patch" }));
		await waitFor(() => expect(patchFeature.deleteMultipatch).toHaveBeenCalledWith("fixture-split", "current-mp"));
		expect(patchFeature.deleteFixture).not.toHaveBeenCalled();
	});
});

function renderWithPatchCommand(text: string) {
	const store = new ProgrammingInteractionStore();
	let current = commandLine(1, text);
	const loadSnapshot = async () => programmingSnapshot({ command: current });
	const replaceCommandLine = async (_deskId: string, value: string) => {
		current = commandLine(current.revision + 1, value);
		return current;
	};
	function DeleteKeyboard() {
		useShowPatchDeleteKey(true, false);
		return null;
	}
	render(
		<ProgrammingInteractionViewProvider
			store={store}
			showId={SHOW_ID}
			deskId={DESK_ID}
			transport={null}
			loadSnapshot={loadSnapshot}
			replaceCommandLine={replaceCommandLine}
		>
			<DeleteKeyboard />
			<input aria-label="Fixture note editor" />
			<FixturePatchSetup />
		</ProgrammingInteractionViewProvider>,
	);
	return { store };
}

describe("schema-v2 current-fixture conflict resolution", () => {
	it("unpatches every split and multi-patch range on the current fixture", async () => {
		const { current, blocked } = fixturesWithConflict();
		server.patch.fixtures = [current, blocked];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		await requestConflictingSplitPatch();

		fireEvent.click(
			screen.getByRole("button", { name: "Unpatch current fixture" }),
		);
		await waitFor(() =>
			expect(patchFeature.updateFixture).toHaveBeenCalledWith("fixture-split", {
				universe: null,
				address: null,
				split_patches: [
					{ split: 1, universe: null, address: null },
					{ split: 3, universe: null, address: null },
				],
				multipatch: [
					{
						id: "current-mp",
						name: "Current duplicate",
						universe: null,
						address: null,
						split_patches: [
							{ split: 1, universe: null, address: null },
							{ split: 3, universe: null, address: null },
						],
						location: { x: 0, y: 0, z: 0 },
						rotation: { x: 0, y: 0, z: 0 },
					},
				],
			}),
		);
	});
});

describe("schema-v2 all-conflict resolution", () => {
	it("unpatches every conflict and applies the requested split atomically", async () => {
		const { current, blocked } = fixturesWithConflict();
		server.patch.fixtures = [current, blocked];
		state.patchSetArmed = true;
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
		render(<FixturePatchSetup />);
		await requestConflictingSplitPatch();

		fireEvent.click(
			screen.getByRole("button", { name: "Unpatch conflicts and apply" }),
		);
		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		const candidates = patchFeature.patchFixtures.mock.calls[0][0] as Array<{
			fixture: PatchedFixture;
		}>;
		expect(candidates).toHaveLength(2);
		expect(candidates[0].fixture).toMatchObject({
			fixture_id: "fixture-blocked",
			universe: null,
			address: null,
			split_patches: [
				{ split: 1, universe: null, address: null },
				{ split: 3, universe: null, address: null },
			],
			multipatch: [
				{
					id: "blocked-mp",
					name: "Blocked duplicate",
					universe: null,
					address: null,
					split_patches: [
						{ split: 1, universe: null, address: null },
						{ split: 3, universe: null, address: null },
					],
					location: { x: 0, y: 0, z: 0 },
					rotation: { x: 0, y: 0, z: 0 },
				},
			],
		});
		expect(candidates[1].fixture).toMatchObject({
			fixture_id: "fixture-split",
			split_patches: [
				{ split: 1, universe: 1, address: 101 },
				{ split: 3, universe: 4, address: 401 },
			],
			universe: 1,
			address: 101,
		});
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
		expect(confirm).toHaveBeenCalledOnce();
	});
});

describe("CSV patch import", () => {
	/** Import CSV lives in the Show Patch Settings title, not in the Fixtures header. */
	function openCsvImport() {
		const header = screen
			.getByText("Show Patch")
			.closest("header") as HTMLElement;
		expect(
			within(header).queryByRole("button", { name: "Import CSV" }),
		).not.toBeInTheDocument();
		fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
		const settings = screen.getByRole("dialog", { name: "Show Patch" });
		fireEvent.click(
			within(settings).getByRole("button", { name: "Import CSV" }),
		);
		expect(
			screen.queryByRole("dialog", { name: "Show Patch" }),
		).not.toBeInTheDocument();
	}

	function libraryProfile(manufacturer: string, name: string, id: string) {
		const profile = blankFixtureProfile();
		profile.id = id;
		profile.manufacturer = manufacturer;
		profile.name = name;
		profile.short_name = name;
		return profile;
	}

	it("assigns columns, matches exactly, resolves unknown types in the wizard, and imports once", async () => {
		const dimmer = libraryProfile("Generic", "Dimmer", "profile-dimmer");
		const wash = libraryProfile("Acme", "Wash", "profile-wash");
		server.fixtureProfiles = [dimmer, wash];
		server.patch.fixtures = [];
		patchFeature.patchFixtures.mockResolvedValue([
			{ fixtureId: "a", selectionFixtureIds: ["a"] },
			{ fixtureId: "b", selectionFixtureIds: ["b"] },
		]);
		render(<FixturePatchSetup />);
		openCsvImport();
		const csv = [
			"Patch;Fixture ID;Fixture Name;Manufacturer;Fixture Type;Mode;X;Y;Z;RotX;RotY;RotZ;Notes",
			`1.1;201;Dim A;generic;DIMMER;${dimmer.modes[0].name};1;2;3;0;0;90;front`,
			"2.1;202;Wash A;Other;Mystery;Basic;0;0;0;0;0;0;",
		].join("\n");
		fireEvent.change(screen.getByLabelText("CSV file"), {
			target: { files: [new File([csv], "rig.csv", { type: "text/csv" })] },
		});

		await screen.findByRole("list", { name: "Column assignments" });
		expect(
			screen.getByRole("button", { name: "Assign column Fixture Type" }),
		).toHaveTextContent("Fixture Type");
		expect(
			screen.getByRole("button", { name: "Assign column RotZ" }),
		).toHaveTextContent("RotZ");
		expect(
			screen.getByRole("button", { name: "Assign column Notes" }),
		).toHaveTextContent("Ignore");

		fireEvent.click(screen.getByRole("button", { name: "Next: fixture types" }));
		expect(
			screen.getByRole("heading", { name: "Other Mystery · Basic" }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: /^generic DIMMER.*Exact match/ }),
		).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Next: review" })).toBeDisabled();

		fireEvent.click(screen.getByRole("button", { name: /^WashAcme/ }));
		fireEvent.click(screen.getByRole("button", { name: "Use this fixture" }));
		fireEvent.click(screen.getByRole("button", { name: "Next: review" }));
		fireEvent.click(screen.getByRole("button", { name: "Import 2 fixtures" }));

		await waitFor(() =>
			expect(patchFeature.patchFixtures).toHaveBeenCalledOnce(),
		);
		const candidates = patchFeature.patchFixtures.mock.calls[0][0] as Array<{
			fixture: PatchedFixture;
		}>;
		expect(candidates.map((candidate) => candidate.fixture)).toMatchObject([
			{
				fixture_number: 201,
				name: "Dim A",
				definition: { manufacturer: "Generic", name: "Dimmer" },
				universe: 1,
				address: 1,
				location: { x: 1000, y: 2000, z: 3000 },
				rotation: { x: 0, y: 0, z: 90 },
			},
			{
				fixture_number: 202,
				name: "Wash A",
				definition: { manufacturer: "Acme", name: "Wash" },
				universe: 2,
				address: 1,
			},
		]);
		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: /Import CSV/ }),
			).not.toBeInTheDocument(),
		);
	});

	it("cancels safely: Stay keeps the file, Yes, close imports nothing", async () => {
		server.fixtureProfiles = [
			libraryProfile("Generic", "Dimmer", "profile-dimmer"),
		];
		server.patch.fixtures = [];
		render(<FixturePatchSetup />);
		openCsvImport();
		// Nothing chosen yet: closing needs no confirmation.
		fireEvent.click(screen.getByRole("button", { name: "Close Import CSV" }));
		expect(
			screen.queryByRole("dialog", { name: /Import CSV/ }),
		).not.toBeInTheDocument();

		openCsvImport();
		fireEvent.change(screen.getByLabelText("CSV file"), {
			target: {
				files: [
					new File(["Fixture Type,Patch\nDimmer,1.1\n"], "one.csv", {
						type: "text/csv",
					}),
				],
			},
		});
		await screen.findByRole("list", { name: "Column assignments" });
		fireEvent.click(screen.getByRole("button", { name: "Close Import CSV" }));
		fireEvent.click(screen.getByRole("button", { name: "Stay in Import CSV" }));
		expect(
			screen.getByRole("list", { name: "Column assignments" }),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Close Import CSV" }));
		fireEvent.click(screen.getByRole("button", { name: "Yes, close" }));
		expect(
			screen.queryByRole("dialog", { name: /Import CSV/ }),
		).not.toBeInTheDocument();
		expect(patchFeature.patchFixtures).not.toHaveBeenCalled();
	});

	it("explains an empty file and marks invalid rows Not imported", async () => {
		server.fixtureProfiles = [
			libraryProfile("Generic", "Dimmer", "profile-dimmer"),
		];
		server.patch.fixtures = [];
		render(<FixturePatchSetup />);
		openCsvImport();
		fireEvent.change(screen.getByLabelText("CSV file"), {
			target: { files: [new File([""], "empty.csv", { type: "text/csv" })] },
		});
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"empty.csv contains no rows.",
		);
		expect(
			screen.queryByRole("button", { name: "Next: fixture types" }),
		).toBeDisabled();

		fireEvent.change(screen.getByLabelText("CSV file"), {
			target: {
				files: [
					new File(
						["Fixture Type,Patch\nDimmer,1.1\nDimmer,99.999\n"],
						"bad.csv",
						{ type: "text/csv" },
					),
				],
			},
		});
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Next: fixture types" }),
			).toBeEnabled(),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Next: fixture types" }),
		);
		const table = screen.getByRole("table", { name: "Fixtures to import" });
		expect(within(table).getByText("Not imported")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Import 1 fixture" }),
		).toBeInTheDocument();
	});

	it("keeps the dialog open with a visible error when the server rejects the import", async () => {
		const dimmer = libraryProfile("Generic", "Dimmer", "profile-dimmer");
		server.fixtureProfiles = [dimmer];
		server.patch.fixtures = [];
		patchFeature.patchFixtures.mockRejectedValue(
			new Error("Fixture ID 1 is already patched"),
		);
		render(<FixturePatchSetup />);
		openCsvImport();
		fireEvent.change(screen.getByLabelText("CSV file"), {
			target: {
				files: [
					new File(["Fixture Type,Patch\nDimmer,1.1\n"], "one.csv", {
						type: "text/csv",
					}),
				],
			},
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Next: fixture types" }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Import 1 fixture" }));

		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Fixture ID 1 is already patched",
		);
		expect(
			screen.getByRole("dialog", { name: /Import CSV/ }),
		).toBeInTheDocument();
	});
});


describe("installed Position calibration", () => {
	it.each([false, true])("clears only the selected physical calibration (copy=%s)", async (copy) => {
		const calibration = { revision: 1, quality: "estimated" as const, source: null, pan_zero_degrees: 90, tilt_zero_degrees: -12 };
		const fixture = policyFixture();
		fixture.position_calibration = calibration;
		fixture.multipatch![0].position_calibration = { ...calibration, pan_zero_degrees: -90 };
		server.patch.fixtures = [fixture];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: copy ? "Pan and Tilt Opposite hang" : "Pan and Tilt 17" }));
		fireEvent.click(await screen.findByRole("button", { name: "Position calibration…" }));
		const dialog = await screen.findByRole("dialog", { name: copy ? "Position calibration Opposite hang" : "Position calibration 17" });
		expect(within(dialog).getByLabelText("Pan zero offset (°)")).toHaveValue(copy ? "-90" : "90");
		fireEvent.click(within(dialog).getByRole("button", { name: "Clear calibration" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith("fixture-split", copy ? "physical-copy" : null, {
			type: "set_position_calibration", calibration: null,
		}));
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
	});

	it.each([false, true])("authors saved-only calibration for the exact physical target (copy=%s)", async (copy) => {
		server.patch.fixtures = [policyFixture()];
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		fireEvent.click(screen.getByRole("button", { name: copy ? "Pan and Tilt Opposite hang" : "Pan and Tilt 17" }));
		fireEvent.click(await screen.findByRole("button", { name: "Position calibration…" }));
		const dialog = await screen.findByRole("dialog", { name: copy ? "Position calibration Opposite hang" : "Position calibration 17" });
		expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
		expect(within(dialog).getByText(/They correct how\s+Position Angles and Target values reach its DMX/)).toBeInTheDocument();
		fireEvent.change(within(dialog).getByLabelText("Pan zero offset (°)"), { target: { value: "-720.5" } });
		fireEvent.change(within(dialog).getByLabelText("Tilt zero offset (°)"), { target: { value: "12.25" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Calibration quality" }));
		fireEvent.click(await screen.findByRole("option", { name: "Measured" }));
		expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
		fireEvent.change(within(dialog).getByLabelText("Calibration source"), { target: { value: "Rig record" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith("fixture-split", copy ? "physical-copy" : null, {
			type: "set_position_calibration", calibration: { revision: 0, quality: "measured", source: "Rig record", pan_zero_degrees: -720.5, tilt_zero_degrees: 12.25 },
		}));
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
		expect(server.patch.fixtures[0].position_calibration).toBeUndefined();
		expect(server.patch.fixtures[0].multipatch?.[0].invert_tilt).toBe(true);
	});
});


describe("installed Color calibration through setup", () => {
 it.each([false, true])("saves and reopens the exact lamp and rejects a changed source while open (copy=%s)", async (copy) => {
  const fixture = appearanceFixture();
  const mode = fixture.definition.profile_snapshot!.modes[0];
  mode.heads[0].name = "Main";
  const pathId = crypto.randomUUID();
  mode.color_physical = {version:1,revision:0,paths:[{id:pathId,head_id:mode.heads[0].id,controls:[],source:{type:"unknown"},filters:[],measurements:[]}]};
  const identity = {profile_id:crypto.randomUUID(),profile_revision:1,profile_digest:"a".repeat(64),mode_id:crypto.randomUUID(),head_id:mode.heads[0].id,path_id:pathId,model_revision:0,native_layout_signature:"b".repeat(64)};
  fixture.definition.color_calibration_context = {mode,identities:[identity]};
  server.patch.fixtures = [fixture];
  patchFeature.updateFixtureIntent.mockImplementation(async (_fixtureId, instanceId, action) => {
   const physical = instanceId ? fixture.multipatch![0] : fixture;
   physical.color_calibration = action.calibration;
   return true;
  });
  state.patchSetArmed = true;
  const view = render(<FixturePatchSetup />);
  fireEvent.click(screen.getByRole("button", {name:copy ? /Light source Opposite hang:/ : /Light source 17:/}));
  fireEvent.click(await screen.findByRole("button", {name:"Color calibration…"}));
  const name = copy ? "Color calibration Opposite hang" : "Color calibration 17";
  const dialog = await screen.findByRole("dialog", {name});
  fireEvent.click(within(dialog).getByRole("button", {name:"Add Main whole-path observation"}));
  fireEvent.change(within(dialog).getByLabelText("Main observation 1 X"), {target:{value:"0.31"}});
  fireEvent.change(within(dialog).getByLabelText("Main observation 1 Y"), {target:{value:"0.42"}});
  fireEvent.click(within(dialog).getByRole("button", {name:"Save"}));
  await waitFor(() => expect(screen.queryByRole("dialog", {name})).not.toBeInTheDocument());
  expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith("fixture-split", copy ? "physical-copy" : null, {type:"set_color_calibration",calibration:expect.objectContaining({paths:[expect.objectContaining({source_identity:identity,measurements:[expect.objectContaining({xyz:{x:0.31,y:0.42,z:0}})]})]})});
  expect((copy ? fixture : fixture.multipatch![0]).color_calibration).toBeUndefined();
  expect(patchFeature.updateFixture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"Color calibration…"}));
  const reopened = await screen.findByRole("dialog", {name});
  expect(within(reopened).getByLabelText("Main observation 1 Y")).toHaveValue("0.42");
  fixture.definition.color_calibration_context = {mode,identities:[{...identity,profile_revision:2,profile_digest:"c".repeat(64)}]};
  view.rerender(<FixturePatchSetup />);
  expect(within(reopened).getByRole("status")).toHaveTextContent("inactive");
  expect(within(reopened).getByRole("button", {name:"Save"})).toBeDisabled();
  expect((copy ? fixture.multipatch![0] : fixture).color_calibration!.paths[0].source_identity.profile_revision).toBe(1);
  fireEvent.click(within(reopened).getByRole("button", {name:"Close Color calibration"}));
  expect(screen.queryByRole("dialog", {name})).not.toBeInTheDocument();
 });
});


it("requires explicit cross-family head correspondence and submits one sparse replacement", async () => {
	const fixture = splitFixture();
	const source = fixture.definition.profile_snapshot!;
	source.modes[0].heads[0].master_shared = false;
	fixture.logical_heads = [{fixture_id: "old-logical", profile_head_id: source.modes[0].heads[0].id, head_index: 0}];
	const replacement = blankFixtureProfile(); replacement.id = "replacement-profile"; replacement.revision = 1;
	replacement.manufacturer = "Other manufacturer"; replacement.name = "Wheel mover";
	replacement.modes[0].id = "replacement-mode"; replacement.modes[0].heads[0].master_shared = false;
	replacement.modes[0].heads[0].name = "Optical head";
	server.fixtureProfiles = [source, replacement]; server.patch.fixtures = [fixture];
	state.patchSetArmed = true;
	render(<FixturePatchSetup />);
	const row = screen.getByRole("row", {name:/17 Split Wash 17/}) as HTMLTableRowElement;
	fireEvent.click(within(row.cells[3]).getByRole("button"));
 await readyModeReview();
	fireEvent.click(screen.getByRole("button", {name:"Replace fixture with another product"}));
	const picker = screen.getByRole("button", {name:/Acme.*Split Wash.*Default.*4ch/});
	fireEvent.click(picker);
	const option = screen.getByRole("option", {name:/Other manufacturer.*Wheel mover/}) as HTMLOptionElement;
	fireEvent.click(option);
	const dialog = document.querySelector(".patch-edit-modal") as HTMLElement;
	const set = within(dialog.querySelector("header")!).getByRole("button", { name: "Set" });
	fireEvent.click(set);
	expect(patchFeature.updateFixtureIntent).not.toHaveBeenCalled();
	expect(set).toBeDisabled();
	expect(
		within(dialog.querySelector(".import-workflow__footer")!).getByRole("status"),
	).toHaveTextContent("Resolve 1 correspondence before Set.");
	fireEvent.click(screen.getByRole("button", {name:/Choose correspondence/}));
	fireEvent.click(screen.getByRole("option", {name:/Optical head/}));
	expect(set).toBeEnabled();
	fireEvent.click(set);
	await waitFor(() => expect(patchFeature.updateFixtureIntent).toHaveBeenCalledWith("fixture-split", null,
		{type:"replace_profile",profileId:"replacement-profile",profileRevision:replacement.revision,modeId:"replacement-mode",
		 headMapping:[{fixtureId:"old-logical",targetProfileHeadId:replacement.modes[0].heads[0].id}],
		 rootProgrammingMapping:[],expectedShowRevision:1,expectedPatchRevision:1},expect.any(Function)));
	expect(patchFeature.updateFixture).not.toHaveBeenCalled();
	expect(patchFeature.patchFixtures).not.toHaveBeenCalled();
});


it("cancels cross-family replacement without sending any patch mutation", async () => {
	const fixture = splitFixture(); server.fixtureProfiles = [fixture.definition.profile_snapshot!];
	server.patch.fixtures = [fixture]; state.patchSetArmed = true;
	render(<FixturePatchSetup />);
	const row = screen.getByRole("row", {name:/17 Split Wash 17/}) as HTMLTableRowElement;
	fireEvent.click(within(row.cells[3]).getByRole("button"));
 await readyModeReview();
	fireEvent.click(screen.getByRole("button", {name:"Replace fixture with another product"}));
	fireEvent.click(screen.getByRole("button", {name:"Cancel fixture mode"}));
	expect(document.querySelector(".patch-edit-modal")).toBeNull();
	expect(patchFeature.updateFixtureIntent).not.toHaveBeenCalled();
	expect(patchFeature.updateFixture).not.toHaveBeenCalled();
	expect(patchFeature.patchFixtures).not.toHaveBeenCalled();
});

describe("immutable imported mode editor", () => {
	function importedFixture() {
		const fixture = splitFixture();
		const profile = blankFixtureProfile();
		profile.id = "imported-photon";
		profile.revision = 2;
		profile.manufacturer = "ACME";
		profile.name = "Imported Photon";
		profile.short_name = "Photon";
		const base = profile.modes[0];
		profile.modes = [
			{
				...structuredClone(base),
				id: "mode-28",
				name: "Mode 1 28CH",
				splits: [{ number: 1, footprint: 28 }],
			},
			{
				...structuredClone(base),
				id: "mode-31",
				name: "Mode 2 31CH",
				splits: [{ number: 1, footprint: 31 }],
			},
		];
		fixture.definition = fixtureDefinitionFromProfileMode(
			profile,
			profile.modes[1],
		);
		fixture.split_patches = [{ split: 1, universe: 1, address: 101 }];
		return fixture;
	}
	async function openMode() {
		state.patchSetArmed = true;
		render(<FixturePatchSetup />);
		fireEvent.click(
			screen.getByRole("button", { name: /Fixture and mode 17:/ }),
		);
        await readyModeReview();
		return screen
			.getByRole("heading", { name: "Set fixture mode" })
			.closest("section") as HTMLElement;
	}
	it("opens exact embedded modes absent from global library and cancels without authoring", async () => {
		const fixture = importedFixture();
		server.patch.fixtures = [fixture];
		server.fixtureProfiles = [];
		const before = structuredClone(server.patch.fixtures);
		const dialog = await openMode();
		expect(within(dialog).getByText("Choose fixture mode")).toBeInTheDocument();
		const picker = within(dialog).getByRole("button", { name: /^Mode 2 31CH/ });
		fireEvent.click(picker);
		expect(
			screen.getByRole("option", { name: /^Mode 1 28CH/ }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("option", { name: /^Mode 2 31CH/ }),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("option", { name: /^Mode 2 31CH/ }));
		expect(
			within(dialog).getByRole("button", {
				name: "Replace fixture with another product",
			}),
		).toBeEnabled();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Cancel fixture mode" }),
		);
		expect(server.patch.fixtures).toEqual(before);
		expect(server.fixtureProfiles).toEqual([]);
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
		expect(patchFeature.updateFixtureIntent).not.toHaveBeenCalled();
	});
	it("preserves old profile revision and current mode while offering explicit global replacement products", async () => {
		const fixture = importedFixture();
		const profile = fixture.definition.profile_snapshot;
		if (!profile) throw new Error("source snapshot missing");
		const newer = structuredClone(profile);
		newer.revision = 3;
		newer.modes = [
			{
				...structuredClone(newer.modes[0]),
				id: "new-mode",
				name: "New global mode",
			},
		];
		const other = blankFixtureProfile();
		other.id = "other-product";
		other.name = "Other product";
		server.fixtureProfiles = [newer, other];
		server.patch.fixtures = [fixture];
		const before = structuredClone({
			fixtures: server.patch.fixtures,
			profiles: server.fixtureProfiles,
		});
		const dialog = await openMode();
		expect(
			within(dialog).getByRole("button", { name: /^Mode 2 31CH/ }),
		).toBeInTheDocument();
		expect(
			within(dialog)
				.getByText(/Destination:/)
				.closest("p")?.textContent,
		).toContain("Mode 2 31CH");
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Replace fixture with another product",
			}),
		);
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: /Imported Photon.*Mode 2 31CH/,
			}),
		);
		expect(
			screen.getByRole("option", { name: /Imported Photon.*New global mode/ }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("option", { name: /Other product/ }),
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("option", { name: /Imported Photon.*Mode 2 31CH/ }),
		);
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Cancel fixture mode" }),
		);
		expect({
			fixtures: server.patch.fixtures,
			profiles: server.fixtureProfiles,
		}).toEqual(before);
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
		expect(patchFeature.updateFixtureIntent).not.toHaveBeenCalled();
		state.patchSetArmed = true;
		fireEvent.click(
			screen.getByRole("button", { name: /Fixture and mode 17:/ }),
		);
        await readyModeReview();
		const reopened = screen
			.getByRole("heading", { name: "Set fixture mode" })
			.closest("section") as HTMLElement;
		fireEvent.click(
			within(reopened.querySelector("header") as HTMLElement).getByRole(
				"button",
				{ name: "Set" },
			),
		);
		expect(patchFeature.updateFixture).toHaveBeenCalledOnce();
		expect(
			patchFeature.updateFixture.mock.calls[0]?.[1]?.definition,
		).toMatchObject({
			profile_id: profile.id,
			revision: 2,
			mode_id: "mode-31",
			profile_snapshot: { id: profile.id, revision: 2 },
		});
	});
	it("shows actionable unavailable metadata and disables both Set actions", async () => {
		const fixture = importedFixture();
		delete fixture.definition.profile_snapshot;
		server.patch.fixtures = [fixture];
		server.fixtureProfiles = [];
		const dialog = await openMode();
		expect(within(dialog).getByRole("alert")).toHaveTextContent(
			/embedded.*profile.*mode.*unavailable/i,
		);
		for (const button of within(dialog).getAllByRole("button", { name: "Set" }))
			expect(button).toBeDisabled();
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
		expect(patchFeature.updateFixtureIntent).not.toHaveBeenCalled();
	});
});


describe("fixture name physical confirmation", () => {
	function openNameEditor() {
		render(<FixturePatchSetup />);
		const row = screen.getByRole("row", { name: /17 Split Wash 17/ }) as HTMLTableRowElement;
		rightClick(within(row.cells[2]).getByRole("button"));
		const dialog = screen.getByRole("heading", { name: "Set fixture name" }).closest("section") as HTMLElement;
		expect(within(dialog).queryByRole("button", { name: "Set" })).not.toBeInTheDocument();
		return { dialog, input: within(dialog).getByRole("textbox", { name: "Fixture name" }) };
	}

	it("commits the focused input current text once on physical Enter without leaking the key", async () => {
		const { input } = openNameEditor();
		const escaped = vi.fn();
		document.addEventListener("keydown", escaped);
		try {
			fireEvent.change(input, { target: { value: "Physical rename" } });
			expect(patchFeature.updateFixture).not.toHaveBeenCalled();
			fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
			await waitFor(() => expect(patchFeature.updateFixture).toHaveBeenCalledExactlyOnceWith(
				"fixture-split", { name: "Physical rename" },
			));
			expect(screen.queryByRole("heading", { name: "Set fixture name" })).not.toBeInTheDocument();
			expect(escaped).not.toHaveBeenCalled();
			expectContextEditWithoutSetArm();
		} finally {
			document.removeEventListener("keydown", escaped);
		}
	});

	it("uses the live native input value rather than a stale controlled draft", async () => {
		const { input } = openNameEditor();
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		if (!setter) throw new Error("Native input value setter unavailable");
		setter.call(input, "Native current value");
		fireEvent.keyDown(input, { key: "Enter" });
		await waitFor(() => expect(patchFeature.updateFixture).toHaveBeenCalledExactlyOnceWith(
			"fixture-split", { name: "Native current value" },
		));
	});

	it.each([
		{ label: "composition", event: { isComposing: true } },
		{ label: "legacy IME composition", event: { keyCode: 229 } },
		{ label: "repeat", event: { repeat: true } },
	])("does not commit or leak $label Enter, then accepts an ordinary Enter", async ({ event }) => {
		const { input } = openNameEditor();
		const escaped = vi.fn();
		document.addEventListener("keydown", escaped);
		try {
			fireEvent.change(input, { target: { value: "Guarded rename" } });
			fireEvent.keyDown(input, { key: "Enter", ...event });
			expect(patchFeature.updateFixture).not.toHaveBeenCalled();
			expect(screen.getByRole("heading", { name: "Set fixture name" })).toBeInTheDocument();
			expect(escaped).not.toHaveBeenCalled();
			fireEvent.keyDown(input, { key: "Enter" });
			fireEvent.keyDown(input, { key: "Enter", repeat: true });
			await waitFor(() => expect(patchFeature.updateFixture).toHaveBeenCalledExactlyOnceWith(
				"fixture-split", { name: "Guarded rename" },
			));
			expect(escaped).not.toHaveBeenCalled();
		} finally {
			document.removeEventListener("keydown", escaped);
		}
	});

	it("cancels an edited name without writing and leaves its original name intact", () => {
		const { dialog, input } = openNameEditor();
		fireEvent.change(input, { target: { value: "Discarded rename" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Cancel fixture name" }));
		expect(patchFeature.updateFixture).not.toHaveBeenCalled();
		expect(server.patch.fixtures[0].name).toBe("Split Wash 17");
		expect(screen.queryByRole("heading", { name: "Set fixture name" })).not.toBeInTheDocument();
	});

	it("retains software keyboard confirmation through the real input modal", async () => {
		const { dialog, input } = openNameEditor();
		fireEvent.change(input, { target: { value: "Software rename" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Open keyboard" }));
		fireEvent.click(screen.getByRole("button", { name: "Enter · Confirm" }));
		await waitFor(() => expect(patchFeature.updateFixture).toHaveBeenCalledExactlyOnceWith(
			"fixture-split", { name: "Software rename" },
		));
		expect(screen.queryByRole("heading", { name: "Set fixture name" })).not.toBeInTheDocument();
	});

});

describe("Show Patch marquee", () => {
	const start = { pointerId: 2, button: 0, pointerType: "mouse", clientX: 25, clientY: 50 };
	const end = { ...start, clientX: 350, clientY: 130 };

	function mountPatch() {
		server.patch.fixtures = [17, 18, 19].map((n) => ({
			...splitFixture(), fixture_id: "f" + n, fixture_number: n, name: "Lamp " + n,
		}));
		server.patch.fixtures[1].logical_heads = [
			{ head_index: 1, fixture_id: "left" },
			{ head_index: 2, fixture_id: "right" },
		];
		const { container } = render(<FixturePatchSetup />);
		const viewport = container.querySelector<HTMLElement>(".patch-table-wrap")!;
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 240));
		const rows = viewport.querySelectorAll<HTMLElement>("tr[data-fixture-id]");
		rows.forEach((row, i) => {
			vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40 + i * 50, 500, 50));
		});
		return { target: rows[0].querySelector("button")!, rows };
	}

	it.each([
		[{}, ["f17", "left", "right"]],
		[{ ctrlKey: true }, ["f19", "left", "f17", "right"]],
		[{ metaKey: true }, ["f19", "left", "f17", "right"]],
	] as const)("selects rows and expands heads, with modifiers %j", (modifiers, expected) => {
		programming.selection.selected = ["f19", "left"];
		const { target, rows } = mountPatch();
		fireEvent.pointerDown(target, { ...start, ...modifiers });
		fireEvent.pointerMove(window, end);
		expect(document.querySelector(".fixture-marquee")).toBeInTheDocument();
		expect(programming.actions.replace).not.toHaveBeenCalled();
		fireEvent.pointerUp(window, end);
		fireEvent.click(target, { detail: 1 });
		expect(programming.actions.replace).toHaveBeenCalledExactlyOnceWith({ resolvedFixtures: expected });
		expect(programming.actions.gesture).not.toHaveBeenCalled();
		expect(patchFeature.selectPatchInstance).toHaveBeenLastCalledWith({
			fixtureId: "f18", multipatchInstanceId: null,
		});

		fireEvent.click(rows[2], { shiftKey: true });
		expect(programming.actions.replace).toHaveBeenLastCalledWith({
			resolvedFixtures: ["left", "right", "f19"],
		});
	});

	it("counts a physical copy only once and keeps unpatched fixtures selectable", () => {
		const unpatched = {
			...splitFixture(), fixture_id: "unpatched", fixture_number: 18,
			address: null, universe: null, split_patches: [],
		};
		server.patch.fixtures = [policyFixture(), unpatched];
		const { container } = render(<FixturePatchSetup />);
		const viewport = container.querySelector<HTMLElement>(".patch-table-wrap")!;
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 240));
		const rows = viewport.querySelectorAll<HTMLElement>("tbody tr");
		rows.forEach((row, i) => {
			vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40 + i * 50, 500, 50));
		});
		expect(rows[1]).toHaveAttribute("data-multipatch-owner", "fixture-split");
		fireEvent.pointerDown(rows[1], { ...start, clientY: 120 });
		fireEvent.pointerMove(window, { ...end, clientY: 160 });
		fireEvent.pointerUp(window, { ...end, clientY: 160 });
		expect(programming.actions.replace).toHaveBeenCalledExactlyOnceWith({
			resolvedFixtures: ["fixture-split", "unpatched"],
		});
	});

	it("leaves SET editing armed", () => {
		state.patchSetArmed = true;
		const { target } = mountPatch();
		fireEvent.pointerDown(target, start);
		fireEvent.pointerMove(window, end);
		expect(document.querySelector(".fixture-marquee")).toBeNull();
		fireEvent.pointerUp(window, end);
		expect(programming.actions.replace).not.toHaveBeenCalled();
	});
});
