import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../state/AppContext";
import {
	createDefaultDynamicDefinition,
	createDefaultDynamicLane,
	DynamicsWindow,
} from "./DynamicsWindow";
import type { DynamicLaneProjection } from "./../api/types";
import {
	commitEditableLane,
	editableLane,
} from "../features/dynamics/editableLane";
import type { ScalarDynamicLane } from "../features/dynamics/laneModel";
import { lanePreview } from "./dynamics/DynamicsEditor";
import { publishObjectEditorRequest, currentObjectEditorRequest, resetObjectEditorRequestsForTests } from "../features/controlSurfaceInteraction/objectEditorRequest";

let dynamics: Array<Record<string, unknown>> = [];
let deleteArmed = false;
const deleteDynamic = vi.fn();
const updateDynamic = vi.fn();
const resetCommand = vi.fn();
const replaceCommand = vi.fn();
const executeCommand = vi.fn();
let commandText = "";
let commandPristine = true;
let selected: string[] = [];
let selectedGroupId: string | null = null;
let selectionRule = { type: "all" };
let groupFixtures: string[] = [];
const speedGroupAction = vi.fn();
const toggleDynamic = vi.fn();
let runtimeDefinitions: Array<Record<string, unknown>> = [];
let runtimeSpeedGroups: Array<Record<string, unknown>> = [];
let speedGroupProjection: { authorityId: string; revision: number } | null =
	null;
const runtimeSnapshot = vi.fn();
const showObjectsStore = {
	subscribe: () => () => undefined,
	getSnapshot: () => ({ dynamics, authorityGeneration: 1, showRevision: 1 }),
	beginOptimistic: vi.fn(() => crypto.randomUUID()),
	settlePending: vi.fn(),
	installObject: vi.fn(),
	rollback: vi.fn(),
};

vi.mock("../features/showObjects/ShowObjectsState", () => ({
	useDynamics: () => dynamics,
	usePortableGroups: () => [{ id: "front", body: { fixtures: groupFixtures } }],
	usePresets: () => [],
	useShowObjectsStore: () => showObjectsStore,
}));
vi.mock("../features/showObjects/ShowObjectsView", () => ({
	useShowObjectView: () => undefined,
}));
vi.mock("../components/control/useSoundToLight", () => ({
	useSoundToLight: () => ({
		action: speedGroupAction,
	}),
}));
vi.mock("../features/speedGroupRuntime/SpeedGroupRuntimeView", () => ({
	useSpeedGroupRuntimeView: () => ({
		projection: speedGroupProjection
			? { ...speedGroupProjection, groups: [] }
			: null,
	}),
}));
vi.mock("../features/deskSnapshot/DeskSnapshotState", () => ({
	useActiveShowId: () => "show-test",
	useAttributeRegistry: () => [
		{
			id: "intensity",
			label: "Intensity",
			family: "Intensity",
			recordable: true,
			value_type: "continuous",
			normalized_min: 0,
			normalized_max: 1,
		},
		{
			id: "pan",
			label: "Pan",
			family: "Position",
			recordable: true,
			value_type: "continuous",
			normalized_min: 0,
			normalized_max: 1,
		},
	],
	useHardwareConnected: () => false,
}));
vi.mock("../features/dynamics/DynamicsActionsContext", () => ({
	useDynamicsActions: () => ({
		dynamics: {
			runtime: runtimeSnapshot,
			toggle: toggleDynamic,
		},
		showObjects: {
			deleteDynamic,
			updateDynamic,
		},
	}),
}));
vi.mock("../components/control/commandLine/useCommandLineSurface", () => ({
	useCommandLineSurface: () => ({
		read: () => ({ text: commandText, pristine: commandPristine }),
		reset: resetCommand,
		replace: replaceCommand,
		execute: executeCommand,
	}),
}));
vi.mock(
	"../features/programmingInteraction/ProgrammingInteractionView",
	() => ({
		useProgrammingSelectionView: () => ({
			selected,
			expression: selectedGroupId
				? { type: "live_group", groupId: selectedGroupId, rule: selectionRule }
				: { type: "static" },
		}),
		useProgrammingCommandLineActions: () => ({ reset: resetCommand }),
		useProgrammingDeleteCommandActive: () => deleteArmed,
	}),
);

function renderWindow() {
	return render(windowView());
}

function windowView() {
	return (
		<AppProvider>
			<TestShiftLatch />
			<DynamicsWindow compact={false} />
		</AppProvider>
	);
}

function TestShiftLatch() {
	const { state, dispatch } = useApp();
	return (
		<>
			<button
				type="button"
				aria-pressed={state.shiftArmed}
				onClick={() => dispatch({ type: "SET_SHIFT_ARMED", value: true })}
			>
				Arm software Shift
			</button>
			<button onClick={() => dispatch({ type: "SET_STORE_ARMED", value: true })}>
				Arm Record
			</button>
			<button onClick={() => dispatch({ type: "SET_UPDATE_ARMED", value: true })}>
				Arm Update
			</button>
		</>
	);
}

/** A Pan lane is a typed Angle lane in degrees under programming contract 1 (TL-648). */
const PAN_ANGLE_LANE = expect.objectContaining({
	address: { representation: { kind: "angles" }, component: { kind: "pan" } },
});

function scalar(lane: DynamicLaneProjection) {
	return lane as ScalarDynamicLane;
}

function dynamicObject({
	multipleLanes = false,
	mode,
}: {
	multipleLanes?: boolean;
	mode?: "keyframes" | "max_min" | "middle_amplitude";
} = {}) {
	const body = createDefaultDynamicDefinition(1, "intensity", {
		definition: "dynamic-1",
		lane: "lane-1",
	});
	if (mode) scalar(body.lanes[0]).mode = mode;
	if (multipleLanes)
		body.lanes.push(createDefaultDynamicLane("position.pan", "lane-2"));
	return {
		kind: "dynamic",
		id: "dynamic-1",
		revision: 3,
		updated_at: "2026-07-27T00:00:00.000Z",
		body: { ...body, name: "Pulse" },
	};
}

describe("DynamicsWindow", () => {
	it("derives the pool symbol from configured lanes and updates it after editing", () => {
		const object = dynamicObject({ multipleLanes: true });
		object.body.icon = "star";
		dynamics = [object];
		const view = renderWindow();
		expect(screen.getByRole("img", { name: "Lanes: Intensity, Position" })).toBeTruthy();
		object.body.lanes = [createDefaultDynamicLane("color.hue", "color-lane"), createDefaultDynamicLane("zoom", "zoom-lane")];
		view.rerender(windowView());
		expect(screen.getByRole("img", { name: "Lanes: Color, Other" })).toBeTruthy();
		expect(screen.queryByRole("img", { name: "Lanes: Intensity, Position" })).toBeNull();
	});

	afterEach(cleanup);
	beforeEach(() => {
		resetObjectEditorRequestsForTests();
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			value: {
				getItem: vi.fn(() => null),
				setItem: vi.fn(),
				removeItem: vi.fn(),
				clear: vi.fn(),
			},
		});
		dynamics = [];
		runtimeDefinitions = [];
		deleteArmed = false;
		commandText = "";
		commandPristine = true;
		selected = [];
		selectedGroupId = null;
		selectionRule = { type: "all" };
		groupFixtures = [];
		replaceCommand.mockReset().mockResolvedValue(true);
		executeCommand.mockReset().mockResolvedValue(true);
		deleteDynamic.mockReset().mockResolvedValue(undefined);
		updateDynamic
			.mockReset()
			.mockImplementation(
				async (_showId: string, id: string, expectedRevision: number) => {
					const object = dynamics.find((candidate) => candidate.id === id);
					return {
						request_id: crypto.randomUUID(),
						replayed: false,
						show_id: "show-test",
						show_revision: expectedRevision + 1,
						event_sequence: expectedRevision + 1,
						object: { ...object, revision: expectedRevision + 1 },
					};
				},
			);
		resetCommand.mockReset().mockResolvedValue(true);
		speedGroupAction.mockReset().mockResolvedValue({});
		runtimeSpeedGroups = [];
		speedGroupProjection = null;
		runtimeSnapshot.mockReset().mockImplementation(async () => ({
			global_paused: false,
			instances: [],
			definitions: runtimeDefinitions,
			speed_groups: runtimeSpeedGroups,
		}));
		toggleDynamic.mockReset().mockResolvedValue({});
	});

	it("opens the requested Dynamic editor after its object arrives without toggling output", () => {
		const request = { kind: "dynamic" as const, objectId: "dynamic-7" };
		publishObjectEditorRequest(request);
		const view = renderWindow();
		expect(currentObjectEditorRequest()).toBe(request);
		const body = createDefaultDynamicDefinition(7, "intensity", {
			definition: "dynamic-7",
			lane: "lane-7",
		});
		dynamics = [
			{ kind: "dynamic", id: "dynamic-7", revision: 1, updated_at: "", body },
		];
		view.rerender(windowView());
		expect(screen.getByText("+ Add Lane")).toBeInTheDocument();
		expect(currentObjectEditorRequest()).toBeNull();
		expect(executeCommand).not.toHaveBeenCalled();
		expect(toggleDynamic).not.toHaveBeenCalled();
		expect(updateDynamic).not.toHaveBeenCalled();
	});

	it("does not manufacture an icon for a new or iconless Dynamic", () => {
		const body = createDefaultDynamicDefinition(7, "intensity", {
			definition: "dynamic-7",
			lane: "lane-7",
		});
		expect(body.icon).toBeUndefined();
		dynamics = [
			{
				kind: "dynamic",
				id: "dynamic-7",
				revision: 1,
				updated_at: "",
				body,
			},
		];
		const { container } = renderWindow();
		expect(
			container.querySelector(".dynamic-pool-card .pool-card-icon"),
		).not.toBeInTheDocument();
	});

	it("keeps a visible numbered label for an unnamed populated Dynamic", () => {
		const unnamed = dynamicObject();
		unnamed.body.name = "   ";
		dynamics = [unnamed];
		const { container } = renderWindow();

		const card = screen.getByRole("button", { name: /Dynamic 1/i });
		expect(card).not.toHaveClass("empty");
		expect(within(card).getByText("Dynamic 1")).toBeVisible();

		fireEvent.click(screen.getByRole("button", { name: "Arm software Shift" }));
		expect(
			container.querySelector(".dynamic-pool-card .pool-card-name"),
		).toHaveTextContent("Dynamic 1");
	});

	it("keeps Dynamic 29's storage identity visible through editing, ordering and reconnect projection", () => {
		const makeDynamic = (poolNumber: number) => {
			const object = dynamicObject();
			object.id = `dynamic-${poolNumber}`;
			object.body.id = object.id;
			object.body.pool_number = poolNumber;
			object.body.name = `Dynamic ${poolNumber}`;
			return object;
		};
		const neighbors = [makeDynamic(28), makeDynamic(29), makeDynamic(30)];
		dynamics = neighbors;
		const rendered = renderWindow();

		const dynamic29 = () => screen.getByRole("button", { name: /Dynamic 29/i });
		expect(dynamic29()).toHaveAttribute("data-pool-slot-id", "dynamic-29");
		expect(dynamic29()).toHaveAttribute("data-pool-position", "28");
		expect(dynamic29()).not.toHaveClass("empty");

		fireEvent.contextMenu(dynamic29());
		fireEvent.click(screen.getByRole("button", { name: "← Dynamics" }));
		dynamics = [neighbors[2], neighbors[0], neighbors[1]];
		rendered.rerender(windowView());
		expect(dynamic29()).toHaveAttribute("data-pool-slot-id", "dynamic-29");
		expect(dynamic29()).not.toHaveClass("empty");

		// A genuinely absent collection remains empty; reconnecting the authoritative object restores
		// that same storage identity rather than synthesizing a numbered Dynamic.
		dynamics = [];
		rendered.rerender(windowView());
		expect(document.querySelector('[data-pool-position="28"]')).toHaveClass(
			"empty",
		);
		dynamics = neighbors;
		rendered.rerender(windowView());
		expect(dynamic29()).toHaveAttribute("data-pool-slot-id", "dynamic-29");
	});

	it("explains a partial-coverage warning when the Dynamic tile is touched", async () => {
		const dynamic29 = dynamicObject();
		dynamic29.id = "dynamic-29";
		dynamic29.body.id = dynamic29.id;
		dynamic29.body.pool_number = 29;
		dynamic29.body.name = "Sunstrip Rain";
		dynamics = [dynamic29];
		runtimeDefinitions = [
			{
				dynamic_id: dynamic29.id,
				target_count: 80,
				compatible_target_count: 80,
				missing_target_count: 0,
				unpatched_target_count: 0,
				lane_count: 3,
				supported_address_count: 160,
				skipped_address_count: 80,
				warning:
					"160 of 240 target/lane addresses run; 80 skipped (0 missing targets, 0 unpatched targets)",
			},
		];
		renderWindow();

		const warning = await screen.findByRole("img", {
			name: /160 of 240 target\/lane addresses run; 80 skipped/i,
		});
		expect(warning).toHaveAttribute(
			"title",
			expect.stringContaining(
				"Open the Dynamic editor to change its targets or lanes.",
			),
		);
		fireEvent.click(screen.getByRole("button", { name: /Sunstrip Rain/i }));
		expect(executeCommand).toHaveBeenCalledWith("DYNAMIC 29", { type: "dynamic", pool_number: 29 });
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Dynamic 29: 160 of 240 target/lane addresses run; 80 skipped",
		);
	});

	it("explains a stored validation error and sends the operator to the editor", () => {
		const invalid = dynamicObject() as ReturnType<typeof dynamicObject> & {
			validationError?: string;
		};
		invalid.validationError = "Lane 2 has no attribute.";
		dynamics = [invalid];
		renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }));
		expect(toggleDynamic).not.toHaveBeenCalled();
		expect(executeCommand).not.toHaveBeenCalled();
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Dynamic 1: Lane 2 has no attribute. Open the Dynamic editor to correct it.",
		);
	});

	it("routes repeated ordinary Dynamic tile taps through the command authority with pool provenance", () => {
		dynamics = [dynamicObject()];
		renderWindow();
		const tile = screen.getByRole("button", { name: /Pulse/i });
		fireEvent.click(tile);
		fireEvent.click(tile);
		expect(executeCommand.mock.calls).toEqual([
			["DYNAMIC 1", { type: "dynamic", pool_number: 1 }],
			["DYNAMIC 1", { type: "dynamic", pool_number: 1 }],
		]);
		expect(toggleDynamic).not.toHaveBeenCalled();
	});

	it("executes a Dynamic against the visible Group selection through the command authority", () => {
		dynamics = [dynamicObject()];
		commandText = "GROUP 18";
		commandPristine = false;
		renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }));

		expect(executeCommand).toHaveBeenCalledWith("GROUP 18 DYNAMIC 1", { type: "dynamic", pool_number: 1 });
		expect(toggleDynamic).not.toHaveBeenCalled();
	});

	it("uses OFF followed by a Dynamic as an explicit Dynamic off command", () => {
		dynamics = [dynamicObject()];
		commandText = "OFF";
		commandPristine = false;
		renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }));

		expect(executeCommand).toHaveBeenCalledWith("DYNAMIC 1 OFF", { type: "dynamic", pool_number: 1 });
		expect(toggleDynamic).not.toHaveBeenCalled();
	});

	it("shows running fixture counts instead of target binding metadata", () => {
		const groupDynamic = dynamicObject({ multipleLanes: true });
		groupDynamic.id = "dynamic-group";
		groupDynamic.body.id = "dynamic-group";
		groupDynamic.body.pool_number = 18;
		groupDynamic.body.name = "Group Pulse";
		groupDynamic.body.target_binding = {
			type: "live_group",
			group_id: "18",
		};
		const selectionDynamic = dynamicObject({ multipleLanes: true });
		selectionDynamic.id = "dynamic-selection";
		selectionDynamic.body.id = "dynamic-selection";
		selectionDynamic.body.pool_number = 19;
		selectionDynamic.body.name = "Selection Pulse";
		selectionDynamic.body.target_binding = {
			type: "frozen_targets",
			targets: ["fixture-1", "fixture-2"],
		};
		dynamics = [groupDynamic, selectionDynamic];

		renderWindow();

		const groupCard = screen.getByRole("button", { name: /Group Pulse/i });
		expect(
			groupCard.querySelector(".pool-card-information > small"),
		).toHaveTextContent("0");
		expect(within(groupCard).queryByText(/Live Group/i)).toBeNull();
		expect(groupCard.querySelector(".pool-card-information")).not.toHaveTextContent(/lanes?/i);
		const selectionCard = screen.getByRole("button", {
			name: /Selection Pulse/i,
		});
		expect(
			selectionCard.querySelector(".pool-card-information > small"),
		).toHaveTextContent("0");
		expect(within(selectionCard).queryByText(/targets?/i)).toBeNull();
		expect(selectionCard.querySelector(".pool-card-information")).not.toHaveTextContent(/lanes?/i);
	});

	it("uses the shared pool without pagination or implementation legend", () => {
		renderWindow();

		expect(screen.getByText("Dynamics")).toBeInTheDocument();
		expect(screen.queryByText(/Immediate, server-authoritative/i)).toBeNull();
		expect(screen.queryByLabelText(/Dynamic pool page/i)).toBeNull();
		expect(screen.getAllByText("Empty").length).toBeGreaterThan(0);
	});

	it("keeps Shift-click as the populated Dynamic editor path", () => {
		dynamics = [dynamicObject()];
		renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		expect(
			screen.getByRole("button", { name: "← Dynamics" }),
		).toBeInTheDocument();
		expect(
			screen.getAllByText("Intensity", { selector: "strong" }),
		).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		expect(
			screen.getByRole("dialog", { name: "Dynamic Settings" }),
		).toBeInTheDocument();
		expect(screen.getByLabelText("Name")).toHaveValue("Pulse");
		const settings = within(screen.getByRole("dialog", { name: "Dynamic Settings" }));
		expect(settings.queryByRole("button", { name: "Take Selection" })).toBeNull();
		fireEvent.click(screen.getByRole("tab", { name: "Targets" }));
		expect(
			settings.getByRole("button", { name: "Take Selection" }),
		).toBeInTheDocument();
	});

	it("returns from the Dynamic editor directly to the Dynamic pool", () => {
		dynamics = [dynamicObject()];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		fireEvent.click(screen.getByRole("button", { name: "← Dynamics" }));

		expect(screen.queryByRole("button", { name: "← Dynamics" })).toBeNull();
		expect(screen.getByText("Dynamics")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Pulse/i })).toBeInTheDocument();
		expect(screen.queryByRole("list", { name: "Dynamic lanes" })).toBeNull();
	});

	it("takes a filtered Group in order and keeps the saved selection after Programmer Clear", async () => {
		const dynamic = dynamicObject();
		dynamics = [dynamic];
		selected = ["b", "a"];
		selectedGroupId = "front";
		selectionRule = { type: "odd" };
		const view = renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), { shiftKey: true });
		const sidebar = screen.getByLabelText("Selection preview");
		const take = within(sidebar).getByRole("button", { name: "Take Selection" });
		const clear = within(sidebar).getByRole("button", { name: "Clear Selection" });
		expect(clear).toBeDisabled();
		fireEvent.click(take);
		const binding = { type: "frozen_targets", targets: ["b", "a"] };
		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test", "dynamic-1", 3,
				{ type: "set_target_binding", target_binding: binding }, undefined,
			),
		);
		dynamics = [{ ...dynamic, revision: 4, body: { ...dynamic.body, target_binding: binding } }];
		selected = [];
		selectedGroupId = null;
		view.rerender(windowView());
		expect(take).toBeDisabled();
		expect(Array.from(sidebar.querySelectorAll("[data-fixture-id]"), (el) => el.getAttribute("data-fixture-id"))).toEqual(["b", "a"]);
		expect(clear).toBeEnabled();
		fireEvent.click(clear);
		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test", "dynamic-1", 4,
				{ type: "set_target_binding", target_binding: { type: "targetless" } }, undefined,
			),
		);
		dynamics = [{ ...dynamic, revision: 5 }];
		view.rerender(windowView());
		expect(sidebar).toHaveTextContent("Dynamic selection");
		expect(sidebar).not.toHaveTextContent(/Virtual fixtures|Front-end-only/i);
		expect(within(sidebar).queryByRole("img")).toBeNull();
		expect(clear).toBeDisabled();
		selected = ["c"];
		view.rerender(windowView());
		expect(sidebar.querySelector("[data-fixture-id]")).toHaveAttribute("data-fixture-id", "c");
	});

	it("follows a saved Group even while another fixture is selected", () => {
		const dynamic = dynamicObject();
		dynamic.body.target_binding = { type: "live_group", group_id: "front" };
		dynamics = [dynamic];
		groupFixtures = ["b", "a"];
		selected = ["other"];
		const view = renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), { shiftKey: true });
		const sidebar = screen.getByLabelText("Selection preview");
		expect(sidebar).toHaveTextContent("Live Group · front");
		expect(sidebar.querySelectorAll("[data-fixture-id]")).toHaveLength(2);
		groupFixtures = ["z"];
		view.rerender(windowView());
		expect(sidebar.querySelector("[data-fixture-id]")).toHaveAttribute("data-fixture-id", "z");
		groupFixtures = [];
		view.rerender(windowView());
		expect(sidebar).toHaveTextContent("No fixtures in the saved target");
		expect(within(sidebar).queryByRole("img")).toBeNull();
	});

	it("can take a selected Group even when no fixture selection is expanded", async () => {
		dynamics = [dynamicObject()];
		selectedGroupId = "front";
		renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		fireEvent.click(screen.getByRole("tab", { name: "Targets" }));
		const settings = within(screen.getByRole("dialog", { name: "Dynamic Settings" }));
		const takeSelection = settings.getByRole("button", {
			name: "Take Selection",
		});
		expect(takeSelection).toBeEnabled();
		fireEvent.click(takeSelection);
		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "set_target_binding",
					target_binding: { type: "live_group", group_id: "front" },
				}),
				undefined,
			),
		);
	});

	it("opens a populated Dynamic for editing from Shift-click", () => {
		dynamics = [dynamicObject()];
		renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		expect(
			screen.getByRole("button", { name: "← Dynamics" }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("list", { name: "Dynamic lanes" }),
		).toBeInTheDocument();
	});

	it("uses the authoritative Phase preview with truthful targetless guidance", () => {
		dynamics = [dynamicObject()];
		const { container } = renderWindow();

		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));

		expect(
			container.querySelector('aside[aria-label="Authoritative Phase preview"]'),
		).toBeInTheDocument();
		expect(screen.getByText(
			"Choose a saved Group or frozen targets to preview Phase ranks.",
		)).toBeInTheDocument();
		expect(container.querySelector(
			'[role="img"][aria-label="Front-end-only preview of 400 virtual fixtures"]',
		)).toBeNull();
		expect(screen.queryByRole("group", { name: "Phase quick controls" })).toBeNull();
		expect(screen.getAllByRole("radiogroup", { name: "Ordering mode" })).toHaveLength(1);
		expect(screen.getByRole("radio", { name: /^Linear$/ })).toHaveAttribute("aria-checked", "true");
	});

	it("sends speed-group taps to the selected group", async () => {
		const object = dynamicObject();
		object.body.speed = {
			type: "speed_group",
			group: "A",
			beats_per_cycle: { numerator: 4, denominator: 1 },
		};
		dynamics = [object];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("tab", { name: "Speed" }));

		fireEvent.click(
			screen.getByRole("button", {
				name: "Tap Speed Group A tempo, 120 BPM",
			}),
		);
		await vi.waitFor(() =>
			expect(speedGroupAction).toHaveBeenCalledWith("A", {
				action: "learn",
				captured_at_millis: expect.any(Number),
			}),
		);
	});

	it("resamples the authoritative beat after a Speed Group tap", async () => {
		const object = dynamicObject();
		object.body.speed = {
			type: "speed_group",
			group: "A",
			beats_per_cycle: { numerator: 4, denominator: 1 },
		};
		dynamics = [object];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("tab", { name: "Speed" }));
		await vi.waitFor(() => expect(runtimeSnapshot).toHaveBeenCalled());
		const before = runtimeSnapshot.mock.calls.length;

		fireEvent.click(
			screen.getByRole("button", { name: /^Tap Speed Group A tempo/ }),
		);

		await vi.waitFor(() => expect(speedGroupAction).toHaveBeenCalled());
		await vi.waitFor(() =>
			expect(runtimeSnapshot.mock.calls.length).toBeGreaterThan(before),
		);
	});

	it("flashes the upper-right beat circle from the authoritative Speed Group beat", async () => {
		const object = dynamicObject();
		object.body.speed = {
			type: "speed_group",
			group: "B",
			beats_per_cycle: { numerator: 4, denominator: 1 },
		};
		dynamics = [object];
		// A very slow beat keeps the sampled phase put for the length of the test.
		const transport = (phase: number, advancing: boolean) =>
			(["A", "B", "C", "D", "E"] as const).map((group) => ({
				group,
				effective_bpm: group === "B" ? 0.1 : 120,
				beat_phase: group === "B" ? phase : 0.5,
				phase_advancing: advancing,
				paused: !advancing,
			}));
		runtimeSpeedGroups = transport(0.05, true);
		speedGroupProjection = { authorityId: "authority", revision: 1 };
		const view = renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("tab", { name: "Speed" }));

		const tap = screen.getByRole("button", {
			name: /^Tap Speed Group B tempo/,
		});
		await vi.waitFor(() =>
			expect(
				within(tap).getByRole("img", { name: "Speed Group B beat, beat" }),
			).toHaveClass("dynamic-beat-indicator"),
		);

		// Another surface moves Group B off its beat and then pauses it: the authority
		// revision changes, the editor resamples at once, and the circle follows.
		runtimeSpeedGroups = transport(0.6, true);
		speedGroupProjection = { authorityId: "authority", revision: 2 };
		view.rerender(windowView());
		await vi.waitFor(() =>
			expect(
				within(tap).getByRole("img", {
					name: "Speed Group B beat, between beats",
				}),
			).toBeInTheDocument(),
		);

		runtimeSpeedGroups = transport(0.05, false);
		speedGroupProjection = { authorityId: "authority", revision: 3 };
		view.rerender(windowView());
		await vi.waitFor(() =>
			expect(
				within(tap).getByRole("img", { name: "Speed Group B beat, paused" }),
			).toBeInTheDocument(),
		);
	});

	it("shows the defensive first-lane action for a zero-lane projection", async () => {
		const object = dynamicObject();
		object.body.lanes = [];
		dynamics = [object];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		fireEvent.click(screen.getByRole("button", { name: "Add first lane" }));
		const dialog = screen.getByRole("dialog", {
			name: "Select lane attribute",
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Position" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Pan" }));

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "add_lane",
					lane: expect.objectContaining({ programming: PAN_ANGLE_LANE }),
				}),
				undefined,
			),
		);
	});

	it("uses the lane attribute picker when creating a Dynamic", () => {
		renderWindow();

		fireEvent.click(screen.getAllByRole("button", { name: /Empty/i })[0]);

		const dialog = screen.getByRole("dialog", {
			name: "Select lane attribute",
		});
		expect(dialog).toBeInTheDocument();
		expect(within(dialog).getByText("Create Dynamic 1")).toBeInTheDocument();
		expect(
			within(dialog).getByRole("button", { name: "Intensity" }),
		).toBeInTheDocument();
		expect(
			within(dialog).getByRole("button", { name: "Position" }),
		).toBeInTheDocument();
		expect(within(dialog).queryByRole("button", { name: "Pan" })).toBeNull();

		fireEvent.click(within(dialog).getByRole("button", { name: "Position" }));
		expect(
			within(dialog).getByRole("button", { name: "Pan" }),
		).toBeInTheDocument();
		expect(
			within(dialog).queryByRole("button", { name: "Intensity" }),
		).toBeNull();

		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Back to attribute groups",
			}),
		);
		expect(
			within(dialog).getByRole("button", { name: "Intensity" }),
		).toBeInTheDocument();
		expect(
			within(dialog).getByRole("button", { name: "Position" }),
		).toBeInTheDocument();
		expect(within(dialog).queryByLabelText("First lane")).toBeNull();
		expect(
			within(dialog).queryByRole("button", { name: "Create and edit" }),
		).toBeNull();
	});

	it("uses the lane attribute picker before adding a lane", async () => {
		dynamics = [dynamicObject()];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		fireEvent.click(screen.getByRole("button", { name: "+ Add Lane" }));
		const dialog = screen.getByRole("dialog", {
			name: "Select lane attribute",
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Position" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Pan" }));

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "add_lane",
					lane: expect.objectContaining({ programming: PAN_ANGLE_LANE }),
				}),
				undefined,
			),
		);
	});

	it("deletes an occupied Dynamic when Delete is armed", async () => {
		dynamics = [dynamicObject()];
		deleteArmed = true;
		renderWindow();

		const tile = screen.getByRole("button", { name: /Pulse/i });
		expect(tile).toHaveClass("delete-target");
		expect(tile).toHaveTextContent("Delete");
		fireEvent.click(tile);

		expect(deleteDynamic).toHaveBeenCalledWith("show-test", "dynamic-1", 3);
		await vi.waitFor(() => expect(resetCommand).toHaveBeenCalled());
	});

	it("outlines and targets an occupied Dynamic from the bare ASSIGN command", () => {
		dynamics = [dynamicObject()];
		commandText = "ASSIGN";
		renderWindow();

		const tile = screen.getByRole("button", { name: /Pulse/i });
		expect(tile).toHaveClass("set-target");
		expect(tile).toHaveTextContent("Assign");
		fireEvent.click(tile);
		expect(replaceCommand).toHaveBeenCalledWith("ASSIGN DYNAMIC 1");
	});

	it.each(["software latch", "physical Shift"] as const)(
		"chooses an ASSIGN source before the %s editor gesture",
		(shift) => {
			dynamics = [dynamicObject()];
			commandText = "ASSIGN";
			renderWindow();
			const latch = screen.getByRole("button", { name: "Arm software Shift" });
			if (shift === "software latch") {
				fireEvent.click(latch);
				expect(latch).toHaveAttribute("aria-pressed", "true");
			}
			fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
				shiftKey: shift === "physical Shift",
			});
			expect(replaceCommand).toHaveBeenCalledWith("ASSIGN DYNAMIC 1");
			expect(latch).toHaveAttribute("aria-pressed", "false");
			expect(screen.queryByRole("button", { name: "← Dynamics" })).toBeNull();
			expect(toggleDynamic).not.toHaveBeenCalled();
			expect(executeCommand).not.toHaveBeenCalled();
			expect(updateDynamic).not.toHaveBeenCalled();
		},
	);

	it.each(["Record", "Update"] as const)(
		"preserves the %s guard while ASSIGN is present",
		(mode) => {
			dynamics = [dynamicObject()];
			commandText = "ASSIGN";
			renderWindow();
			fireEvent.click(screen.getByRole("button", { name: `Arm ${mode}` }));
			fireEvent.click(screen.getByRole("button", { name: /Pulse/i }));
			expect(screen.getByText(new RegExp(`Finish or cancel ${mode}`))).toBeVisible();
			expect(replaceCommand).not.toHaveBeenCalled();
			expect(toggleDynamic).not.toHaveBeenCalled();
			expect(executeCommand).not.toHaveBeenCalled();
		},
	);

	it.each([
		["right-click", false],
		["macOS Control-click", true],
	] as const)("opens the full Dynamic tile editor from %s", (_label, ctrlKey) => {
		dynamics = [dynamicObject()];
		renderWindow();

		const tile = screen.getByRole("button", { name: /Pulse/i });
		fireEvent.contextMenu(tile, { ctrlKey });
		expect(
			screen.getByRole("button", { name: "← Dynamics" }),
		).toBeInTheDocument();
	});

	it("opens the full Dynamic tile editor on long press without toggling it", () => {
		vi.useFakeTimers();
		dynamics = [dynamicObject()];
		renderWindow();

		const tile = screen.getByRole("button", { name: /Pulse/i });
		fireEvent.pointerDown(tile);
		act(() => vi.advanceTimersByTime(650));
		fireEvent.pointerUp(tile);
		fireEvent.click(tile);

		expect(
			screen.getByRole("button", { name: "← Dynamics" }),
		).toBeInTheDocument();
		vi.useRealTimers();
	});

	it("selects one lane normally and adds a lane with Shift-click", () => {
		dynamics = [dynamicObject({ multipleLanes: true })];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		const laneList = screen.getByRole("list", { name: "Dynamic lanes" });
		const laneOneIdentity = within(laneList).getByRole("button", {
			name: "Select lane 1, Intensity",
		});
		const laneOneCurve = within(laneList).getByRole("button", {
			name: "Select Intensity lane from curve",
		});
		const laneTwoIdentity = within(laneList).getByRole("button", {
			name: "Select lane 2, Pan",
		});
		const laneTwoCurve = within(laneList).getByRole("button", {
			name: "Select Pan lane from curve",
		});
		expect(laneOneIdentity).toHaveAttribute("aria-pressed", "true");
		expect(laneOneCurve).toHaveAttribute("aria-pressed", "true");
		expect(laneTwoIdentity).toHaveAttribute("aria-pressed", "false");
		expect(laneTwoCurve).toHaveAttribute("aria-pressed", "false");

		fireEvent.click(laneTwoCurve);
		expect(laneOneIdentity).toHaveAttribute("aria-pressed", "false");
		expect(laneOneCurve).toHaveAttribute("aria-pressed", "false");
		expect(laneTwoIdentity).toHaveAttribute("aria-pressed", "true");
		expect(laneTwoCurve).toHaveAttribute("aria-pressed", "true");

		fireEvent.click(laneOneIdentity, { shiftKey: true });
		expect(laneOneIdentity).toHaveAttribute("aria-pressed", "true");
		expect(laneOneCurve).toHaveAttribute("aria-pressed", "true");
		expect(laneTwoIdentity).toHaveAttribute("aria-pressed", "true");
		expect(laneTwoCurve).toHaveAttribute("aria-pressed", "true");
		expect(laneList.querySelector("button button")).toBeNull();
	});

	it("keeps keyframe pointer interaction isolated from lane background selection", () => {
		const object = dynamicObject({ multipleLanes: true, mode: "keyframes" });
		object.body.lanes[1] = commitEditableLane(
			{ ...scalar(editableLane(object.body.lanes[1])!), mode: "keyframes" },
			object.body.lanes[1],
		);
		dynamics = [object];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		const laneList = screen.getByRole("list", { name: "Dynamic lanes" });
		const laneOneIdentity = within(laneList).getByRole("button", {
			name: "Select lane 1, Intensity",
		});
		const laneTwoIdentity = within(laneList).getByRole("button", {
			name: "Select lane 2, Pan",
		});
		const laneTwoCurve = within(laneList).getByRole("button", {
			name: "Select Pan lane from curve",
		});
		const keyframe = within(laneList).getByRole("button", {
			name: "Pan keyframe B",
		});
		const setPointerCapture = vi.fn();
		Object.defineProperty(keyframe, "setPointerCapture", {
			configurable: true,
			value: setPointerCapture,
		});

		fireEvent.pointerDown(keyframe, { pointerId: 17 });

		expect(setPointerCapture).toHaveBeenCalledWith(17);
		expect(laneOneIdentity).toHaveAttribute("aria-pressed", "false");
		expect(laneTwoIdentity).toHaveAttribute("aria-pressed", "true");
		expect(laneTwoCurve).toHaveAttribute("aria-pressed", "true");
		expect(laneList.querySelector("button button")).toBeNull();
	});

	it("maps a dragged keyframe center to the cursor without horizontal drift", async () => {
		dynamics = [dynamicObject({ mode: "keyframes" })];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		const keyframe = screen.getByRole("button", {
			name: "Intensity keyframe B",
		});
		const timeline = keyframe.parentElement;
		expect(timeline).not.toBeNull();
		Object.defineProperty(keyframe, "setPointerCapture", {
			configurable: true,
			value: vi.fn(),
		});
		Object.defineProperty(keyframe, "getBoundingClientRect", {
			configurable: true,
			value: () => ({
				left: 190,
				width: 50,
				right: 240,
				top: 0,
				bottom: 50,
				height: 50,
				x: 190,
				y: 0,
				toJSON: () => undefined,
			}),
		});
		Object.defineProperty(timeline, "getBoundingClientRect", {
			configurable: true,
			value: () => ({
				left: 100,
				width: 1000,
				right: 1100,
				top: 0,
				bottom: 120,
				height: 120,
				x: 100,
				y: 0,
				toJSON: () => undefined,
			}),
		});

		fireEvent.pointerDown(keyframe, { pointerId: 9, clientX: 215 });
		fireEvent.pointerMove(keyframe, { pointerId: 9, clientX: 500 });

		await vi.waitFor(() => {
			const intent = updateDynamic.mock.calls.at(-1)?.[3];
			expect(intent).toEqual(
				expect.objectContaining({
					type: "replace_lane",
					lane: expect.objectContaining({
						keyframes: expect.objectContaining({
							points: [
								expect.objectContaining({ position: 0 }),
								expect.objectContaining({ position: expect.closeTo(0.398, 3) }),
							],
						}),
					}),
				}),
			);
		});
	});

	it("uses and clears the software Shift latch for additive lane selection", () => {
		dynamics = [dynamicObject({ multipleLanes: true })];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		const shiftLatch = screen.getByRole("button", {
			name: "Arm software Shift",
		});
		const laneTwoIdentity = screen.getByRole("button", {
			name: "Select lane 2, Pan",
		});
		fireEvent.click(shiftLatch);
		expect(shiftLatch).toHaveAttribute("aria-pressed", "true");

		fireEvent.click(laneTwoIdentity);

		expect(
			screen.getByRole("button", { name: "Select lane 1, Intensity" }),
		).toHaveAttribute("aria-pressed", "true");
		expect(laneTwoIdentity).toHaveAttribute("aria-pressed", "true");
		expect(shiftLatch).toHaveAttribute("aria-pressed", "false");
	});

	it("uses phase-local ordering with visible uniform and per-lane scope", async () => {
		dynamics = [dynamicObject({ multipleLanes: true })];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));

		expect(
			screen.getByRole("radiogroup", { name: "Ordering mode" }),
		).toBeInTheDocument();
		expect(screen.getByRole("radio", { name: "Uniform" })).toHaveAttribute("aria-checked", "true");
		expect(screen.getByRole("radio", { name: "Per lane" })).toBeInTheDocument();
		expect(screen.queryByLabelText("Dynamic phase lane")).toBeNull();

		fireEvent.click(screen.getByRole("radio", { name: "Grid" }));

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "set_phase",
					phase: expect.objectContaining({
						ordering: {
							type: "spatial",
							shape: { type: "replace", value: {
								type: "grid", angle_degrees: 0, direction: "ascending",
							} },
						},
					}),
				}),
				undefined,
			),
		);
	});

	it("selects which lane is edited in per-lane phase spread mode", () => {
		const object = dynamicObject({ multipleLanes: true });
		object.body.phase_mode = "per_lane";
		object.body.lanes[0].phase = {
			...object.body.phase,
			span_degrees: 180,
		};
		object.body.lanes[1].phase = {
			...object.body.phase,
			span_degrees: 720,
		};
		dynamics = [object];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));

		const lanePicker = screen.getByLabelText("Dynamic phase lane");
		expect(lanePicker).toHaveTextContent("Lane 1 · intensity");
		expect(screen.getByLabelText("Span")).toHaveValue("180");

		fireEvent.click(lanePicker);
		fireEvent.click(screen.getByRole("option", { name: "Lane 2 · pan" }));

		expect(screen.getByLabelText("Dynamic phase lane")).toHaveTextContent(
			"Lane 2 · pan",
		);
		expect(screen.getByLabelText("Span")).toHaveValue("720");
	});

	it("shows every keyframe as a directly selectable card", () => {
		dynamics = [dynamicObject({ mode: "keyframes" })];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		const choices = screen.getByRole("group", { name: "Selected keyframe" });
		const first = within(choices).getByRole("button", { name: /^A,/ });
		const second = within(choices).getByRole("button", { name: /^B,/ });
		expect(first).toHaveAttribute("aria-pressed", "true");
		expect(second).toHaveAttribute("aria-pressed", "false");
		expect(within(choices).getByRole("note")).toHaveAccessibleName(
			"A prime, 100%, alias of A",
		);

		fireEvent.click(second);

		expect(first).toHaveAttribute("aria-pressed", "false");
		expect(second).toHaveAttribute("aria-pressed", "true");
	});

	it("deletes the selected non-closing keyframe", async () => {
		const object = dynamicObject({ mode: "keyframes" });
		const lane = scalar(object.body.lanes[0]);
		lane.keyframes.points.push({
			...lane.keyframes.points[1],
			position: 0.75,
		});
		dynamics = [object];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		expect(
			screen.getByRole("button", { name: "Delete keyframe A" }),
		).toBeDisabled();
		fireEvent.click(
			screen.getByRole("button", {
				name: /^B,/,
			}),
		);
		const deleteButton = screen.getByRole("button", {
			name: "Delete keyframe B",
		});
		expect(deleteButton).toBeEnabled();
		fireEvent.click(deleteButton);

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "replace_lane",
					lane_id: "lane-1",
					lane: expect.objectContaining({
						keyframes: expect.objectContaining({
							points: [
								expect.objectContaining({ position: 0 }),
								expect.objectContaining({ position: 0.75 }),
							],
						}),
					}),
				}),
				undefined,
			),
		);
	});

	it("cycles the vertically stacked Curve Composer method", async () => {
		dynamics = [dynamicObject()];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		const composer = screen.getByRole("region", { name: "Curve Composer" });
		expect(within(composer).queryByText("Curve")).not.toBeInTheDocument();
		expect(within(composer).queryByText("Composer")).not.toBeInTheDocument();
		const method = within(composer).getByRole("button", {
			name: "Curve method: Max / min. Press to select Middle / amplitude.",
		});
		expect(within(method).getByText("Max / min")).toHaveClass("is-active");
		expect(within(method).getByText("Keyframes")).not.toHaveClass("is-active");

		fireEvent.click(method);

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "replace_lane",
					lane_id: "lane-1",
					lane: expect.objectContaining({ mode: "middle_amplitude" }),
				}),
				undefined,
			),
		);
	});

	it("chooses a curve function from the grouped function modal", async () => {
		dynamics = [dynamicObject()];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		fireEvent.click(
			screen.getByRole("button", { name: "Curve function: Sinus" }),
		);
		const dialog = screen.getByRole("dialog", {
			name: "Choose curve function",
		});
		expect(dialog.querySelectorAll(".dynamic-function-icon")).toHaveLength(6);
		expect(within(dialog).getByText(/Shaped pulse/)).toBeInTheDocument();
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: /^PWM/,
			}),
		);

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "replace_lane",
					lane_id: "lane-1",
					lane: expect.objectContaining({
						mode: "max_min",
						width: 1,
						max_min: expect.objectContaining({ function: "pwm" }),
					}),
				}),
				undefined,
			),
		);
	});

	it("opens Change Attribute from the lane menu and submits the selected attribute", async () => {
		dynamics = [dynamicObject()];
		renderWindow();
		fireEvent.click(screen.getByRole("button", { name: /Pulse/i }), {
			shiftKey: true,
		});

		fireEvent.click(
			screen.getByRole("button", { name: "Intensity lane settings" }),
		);
		const menu = screen.getByRole("menu", { name: "Intensity lane menu" });
		expect(
			within(menu).getByRole("menuitem", { name: "Delete lane" }),
		).toBeDisabled();
		fireEvent.click(
			within(menu).getByRole("menuitem", { name: "Change attribute" }),
		);

		const dialog = screen.getByRole("dialog", {
			name: "Change lane attribute",
		});
		expect(dialog).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole("button", { name: "Position" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Pan" }));

		await vi.waitFor(() =>
			expect(updateDynamic).toHaveBeenCalledWith(
				"show-test",
				"dynamic-1",
				3,
				expect.objectContaining({
					type: "replace_lane",
					lane_id: "lane-1",
					lane: expect.objectContaining({ programming: PAN_ANGLE_LANE }),
				}),
				undefined,
			),
		);
	});
});

it("mirrors a migrated middle-amplitude waveform in the curve preview", () => {
	const lane = scalar(createDefaultDynamicLane("intensity", "lane-preview"));
	lane.mode = "middle_amplitude";
	lane.middle_amplitude.middle = { type: "value", value: 0.5 };
	lane.middle_amplitude.amplitude = 0.25;
	const ordinary = lanePreview(lane, [lane]);

	lane.middle_amplitude.invert_waveform = true;
	const inverted = lanePreview(lane, [lane]);

	expect(inverted.primaryPath).not.toBe(ordinary.primaryPath);
});
