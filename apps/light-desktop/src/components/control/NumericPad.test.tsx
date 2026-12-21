import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerControlSurfaceTarget } from "../../features/controlSurfaceInteraction/registry";
import "../../styles.css";
import {
	emptyProgrammerValuesState,
	type ProgrammerValuesState,
} from "../../features/programmerValues/storeState";
import { useNormalProgrammerValueCount } from "../../features/programmerValues/useProgrammerValuesActivity";
import { useNumericPadController } from "./numericPad/useNumericPadController";
import { softwareDeskKeypadLayout } from "@tosklight/ui/programmer-keypad";
import {
	NumericPad,
	shiftedSoftwareKeyLabel,
	softwareDeskKeyLabel,
} from "./NumericPad";

const dispatch = vi.fn((action: { type: string; value?: boolean }) => {
	if (action.type === "SET_SHIFT_ARMED")
		state.shiftArmed = Boolean(action.value);
});
const server = {
	bootstrap: { active_programmers: [] as Array<Record<string, unknown>> },
	session: { session_id: "desk-session", user: { id: "operator" } },
	selectedFixtures: [] as string[],
	configuration: { programmer_fade_millis: 3_000 },
	commandLine: "FIXTURE",
	commandTargetMode: "FIXTURE",
	commandLinePristine: true,
	resetCommandLine: vi.fn(),
	clearProgrammer: vi.fn(),
	undoProgrammer: vi.fn(),
	executeCommandLine: vi.fn().mockResolvedValue(true),
	setCommandLine: vi.fn(),
	setControlTiming: vi.fn(),
	playbacks: {
		selected_playback: 42,
		active: [
			{
				playback_number: 7,
				cue_list_id: "running",
				cue_index: 0,
				paused: false,
				master: 1,
				flash: false,
			},
		],
	},
};
const state = {
	storeArmed: false,
	cueListSetArmed: false,
	builtIn: null as string | null,
	activeDeskId: "programming",
	desks: [
		{ id: "desk-one", name: "Desk One", panes: [] },
		{ id: "desk-two", name: "Desk Two", panes: [] },
		{ id: "desk-three", name: "Desk Three", panes: [] },
	],
	patchSetArmed: false,
	presetSetArmed: false,
	playbackSetArmed: false,
	shiftArmed: false,
};
const valuesActivity = {
	current: {
		authority: "loading" as "loading" | "normal" | "preload",
		ready: false,
		valueCount: 0,
		pendingValueCount: 0,
	},
};
const normalActivityState = { current: emptyProgrammerValuesState() };
const programmerValuesActions = {
	clear: vi.fn().mockResolvedValue(null),
};
const selectionActions = {
	replace: vi.fn().mockResolvedValue(null),
};
const programmerActions = {
	toggleFixtureFreeze: vi.fn().mockResolvedValue(undefined),
};
const assignInteraction = {
	arm: vi.fn().mockResolvedValue(true),
	clear: vi.fn().mockResolvedValue(false),
	cancel: vi.fn().mockResolvedValue(false),
	enter: vi.fn().mockResolvedValue(false),
};
let assignInteractionEnabled = false;
const preloadLifecycle = {
	ready: true,
	armed: false,
	active: false,
	pending: false,
	phase: "idle" as const,
	error: null,
	actions: {
		enter: vi.fn().mockResolvedValue(null),
		go: vi.fn().mockResolvedValue(null),
		clearPending: vi.fn().mockResolvedValue(null),
		release: vi.fn().mockResolvedValue(null),
	},
};
const commandProjection = {
	text: "FIXTURE",
	target: "FIXTURE" as const,
	pristine: true,
	pendingChoice: null,
	revision: 1,
};
const commandActions = {
	replace: vi.fn(async (text: string) => {
		commandProjection.text = text;
		commandProjection.pristine =
			text.trim().toUpperCase() === commandProjection.target;
		return true;
	}),
	reset: vi.fn(async () => {
		commandProjection.text = commandProjection.target;
		commandProjection.pristine = true;
		return true;
	}),
	flush: vi.fn().mockResolvedValue(true),
	execute: vi.fn().mockResolvedValue({ executed: true, report: "none" }),
	executeAfterPendingWrites: vi.fn(),
};
const commandStore = {
	getSnapshot: () => ({
		commandLine: commandProjection,
		selection: { selected: server.selectedFixtures },
	}),
	captureScope: () => 0,
	isScopeCurrent: (scope: number) => scope === 0,
};
let playbackDesk: {
	active_page: number;
	selected_playback: number | null;
} | null = {
	active_page: 1,
	selected_playback: 42,
};
let runtimeStatus: "ready" | "loading" | "error" = "ready";

vi.mock("../../api/ServerContext", () => ({ useServer: () => server }));
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ state, dispatch }),
	useOptionalApp: () => ({ state, dispatch }),
}));
vi.mock(
	"../../features/programmerValues/useProgrammerValuesActivity",
	async (importOriginal) => ({
		...(await importOriginal()),
		useProgrammerValuesActivity: () => valuesActivity.current,
	}),
);
vi.mock("../../features/programmerValues/ProgrammerValuesView", () => ({
	useProgrammerValuesSelector: (
		selector: (state: ProgrammerValuesState) => number | null,
		_equal: unknown,
		enabled: boolean,
	) => (enabled ? selector(normalActivityState.current) : null),
	useProgrammerValuesActions: () => programmerValuesActions,
}));
vi.mock("../../features/programmerActions/ProgrammerActionsContext", () => ({
	useProgrammerActions: () => programmerActions,
}));
vi.mock(
	"../../features/programmerPreloadLifecycle/ProgrammerPreloadLifecycleView",
	() => ({ useProgrammerPreloadLifecycleView: () => preloadLifecycle }),
);
vi.mock("../../features/playbackRuntime/PlaybackRuntimeView", () => ({
	usePlaybackDeskView: () => playbackDesk,
	usePlaybackRuntimeStatus: () => ({ status: runtimeStatus, error: null }),
}));
vi.mock(
	"../../features/controlSurfaceInteraction/SetInteractionProvider",
	() => ({
		useSetInteraction: () =>
			assignInteractionEnabled ? assignInteraction : null,
	}),
);
vi.mock(
	"../../features/programmingInteraction/ProgrammingInteractionView",
	async (importOriginal) => ({
		...(await importOriginal()),
		useProgrammingCommandLineView: () => commandProjection,
		useProgrammingCommandLineReady: () => true,
		useProgrammingCommandLineActions: () => commandActions,
		useProgrammingInteractionStore: () => commandStore,
		useProgrammingSelectionView: () => ({
			selected: server.selectedFixtures,
			expression: { type: "static" },
			revision: 1,
			gestureOpen: false,
		}),
		useProgrammingSelectionActions: () => selectionActions,
	}),
);

afterEach(() => {
	cleanup();
	server.bootstrap.active_programmers = [];
	server.selectedFixtures = [];
	normalActivityState.current = emptyProgrammerValuesState();
	commandProjection.text = "FIXTURE";
	commandProjection.pristine = true;
	state.shiftArmed = false;
	assignInteractionEnabled = false;
	preloadLifecycle.ready = true;
	preloadLifecycle.armed = false;
	preloadLifecycle.active = false;
	preloadLifecycle.pending = false;
	state.activeDeskId = "programming";
	server.playbacks.selected_playback = 42;
	playbackDesk = { active_page: 1, selected_playback: 42 };
	runtimeStatus = "ready";
	valuesActivity.current = {
		authority: "loading",
		ready: false,
		valueCount: 0,
		pendingValueCount: 0,
	};
	(state as { builtIn: string | null }).builtIn = null;
	(state.desks[0] as { panes: Array<{ kind: string }> }).panes = [];
	vi.clearAllMocks();
});

describe("NumericPad Clear and SET routing", () => {
	it("cancels unfinished input before deselecting and keeps Programmer values", () => {
		server.selectedFixtures = ["fixture-1"];
		commandProjection.text = "FIXTURE 2 AT";
		commandProjection.pristine = false;
		valuesActivity.current = { authority: "normal", ready: true, valueCount: 1, pendingValueCount: 0 };
		const { result } = renderHook(() => useNumericPadController());

		act(() => result.current.escape());
		expect(commandActions.reset).toHaveBeenCalledOnce();
		expect(selectionActions.replace).not.toHaveBeenCalled();

		act(() => result.current.escape());
		expect(selectionActions.replace).toHaveBeenCalledWith({ resolvedFixtures: [] });
		server.selectedFixtures = [];
		act(() => result.current.escape());
		expect(selectionActions.replace).toHaveBeenCalledOnce();
		expect(programmerValuesActions.clear).not.toHaveBeenCalled();
	});

	it.each(["touch", "keyboard", "hardware"] as const)("ESC from %s leaves Record and preserves programmer values and selection", (source) => {
		state.storeArmed = true;
		server.selectedFixtures = ["fixture-1"];
		valuesActivity.current = { authority: "normal", ready: true, valueCount: 1, pendingValueCount: 0 };
		const hook = renderHook(() => useNumericPadController());
		act(() => hook.result.current.press("ESC", source));
		expect(dispatch).toHaveBeenCalledWith({ type: "SET_STORE_ARMED", value: false });
		expect(commandActions.reset).toHaveBeenCalledOnce();
		expect(selectionActions.replace).not.toHaveBeenCalled();
		expect(programmerValuesActions.clear).not.toHaveBeenCalled();
		state.storeArmed = false;
	});
	it("ignores stale bootstrap values and clears selection before scoped normal values", () => {
		server.bootstrap.active_programmers = [
			{
				session_id: "desk-session",
				values: [
					{
						fixture_id: "fixture-1",
						attribute: "intensity",
						value: { kind: "normalized", value: 0.5 },
					},
				],
				group_values: {},
			},
		];
		const { rerender } = render(<NumericPad />);
		const clear = () => screen.getByRole("button", { name: "CLR" });
		expect(clear()).toHaveClass("clear-idle");

		server.selectedFixtures = ["fixture-1"];
		valuesActivity.current = {
			authority: "normal",
			ready: true,
			valueCount: 1,
			pendingValueCount: 0,
		};
		rerender(<NumericPad />);
		expect(clear()).toHaveClass("clear-active");
		fireEvent.click(clear());
		expect(selectionActions.replace).toHaveBeenCalledWith({
			resolvedFixtures: [],
		});
		expect(programmerValuesActions.clear).not.toHaveBeenCalled();

		server.selectedFixtures = [];
		rerender(<NumericPad />);
		expect(clear()).toHaveClass("clear-warning");
		fireEvent.click(clear());
		expect(programmerValuesActions.clear).toHaveBeenCalledWith(
			expect.any(String),
		);

		valuesActivity.current = {
			authority: "normal",
			ready: true,
			valueCount: 0,
			pendingValueCount: 0,
		};
		rerender(<NumericPad />);
		expect(clear()).toHaveClass("clear-idle");
	});

	it("routes Clear through the active Preload authority", () => {
		preloadLifecycle.armed = true;
		valuesActivity.current = {
			authority: "preload",
			ready: true,
			valueCount: 1,
			pendingValueCount: 1,
		};
		render(<NumericPad />);

		const clear = screen.getByRole("button", { name: "CLR" });
		expect(clear).toHaveClass("clear-warning");
		fireEvent.click(clear);

		expect(preloadLifecycle.actions.clearPending).toHaveBeenCalledOnce();
		expect(programmerValuesActions.clear).not.toHaveBeenCalled();
	});

	it("clears Normal selection while committed Preload remains active", () => {
		preloadLifecycle.active = true;
		server.selectedFixtures = ["fixture-1"];
		valuesActivity.current = {
			authority: "normal",
			ready: true,
			valueCount: 1,
			pendingValueCount: 0,
		};
		render(<NumericPad />);
		fireEvent.click(screen.getByRole("button", { name: "CLR" }));
		expect(selectionActions.replace).toHaveBeenCalledExactlyOnceWith({
			resolvedFixtures: [],
		});
		expect(programmerValuesActions.clear).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.clearPending).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
		expect(preloadLifecycle.active).toBe(true);
	});
	it("clears a Normal Dynamic Off value without releasing committed Preload", () => {
		preloadLifecycle.active = true;
		normalActivityState.current = {
			...emptyProgrammerValuesState(),
			status: "ready",
			projection: {
				revision: 1,
				fixtureValues: [],
				groupValues: [],
				dynamicValues: [
					{
						fixtureId: "00000000-0000-4001-8000-0000000001ca",
						attribute: "position",
						value: {
							type: "dynamic_off",
							instance_link: "2670bfdb-73f6-4337-b1bf-d3bd580558a8",
							timing: {},
						},
						programmerOrder: 792,
						changedAtMillis: 1792033376377,
					},
				],
			},
		};
		const { result } = renderHook(() => useNormalProgrammerValueCount());
		const count = result.current;
		expect(count).toBe(1);
		if (count === null) throw new Error("ready Dynamic Off count required");
		valuesActivity.current = {
			authority: "normal",
			ready: true,
			valueCount: count,
			pendingValueCount: 0,
		};
		const { rerender } = render(<NumericPad />);
		fireEvent.click(screen.getByRole("button", { name: "CLR" }));
		expect(programmerValuesActions.clear).toHaveBeenCalledExactlyOnceWith(
			expect.any(String),
		);
		expect(selectionActions.replace).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.clearPending).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
		expect(preloadLifecycle.active).toBe(true);
		valuesActivity.current = { ...valuesActivity.current, valueCount: 0 };
		rerender(<NumericPad />);
		fireEvent.click(screen.getByRole("button", { name: "CLR" }));
		expect(programmerValuesActions.clear).toHaveBeenCalledOnce();
		expect(preloadLifecycle.actions.clearPending).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
	});
	it.each([
		{ armed: true, authority: "normal" as const },
		{ armed: false, authority: "preload" as const },
	])("preserves pending CLR authority for armed=$armed authority=$authority", ({
		armed,
		authority,
	}) => {
		preloadLifecycle.armed = armed;
		preloadLifecycle.active = true;
		server.selectedFixtures = ["fixture-1"];
		valuesActivity.current = {
			authority,
			ready: true,
			valueCount: 1,
			pendingValueCount: authority === "preload" ? 1 : 0,
		};
		render(<NumericPad />);
		fireEvent.click(screen.getByRole("button", { name: "CLR" }));
		expect(preloadLifecycle.actions.clearPending).toHaveBeenCalledOnce();
		expect(programmerValuesActions.clear).not.toHaveBeenCalled();
		expect(selectionActions.replace).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
	});

	it("shows shifted Freeze as a stable action instead of blinking Clear", () => {
		valuesActivity.current = {
			authority: "normal",
			ready: true,
			valueCount: 1,
			pendingValueCount: 0,
		};
		state.shiftArmed = true;
		render(<NumericPad inputMode="touch" />);

		const freeze = screen.getByRole("button", {
			name: "CLR, Shift: FREEZE",
		});
		expect(freeze).toHaveClass("freeze-action", "clear-idle");
		expect(freeze).not.toHaveClass("clear-warning");
		expect(getComputedStyle(freeze).animationName).toBe("none");
	});

	it("arms playback configuration when a Virtual Playback grid is the available target surface", () => {
		const release = registerControlSurfaceTarget({
			id: "virtual-playbacks",
			priority: 100,
			accepts: ({ type }) => type === "set",
			handle: () =>
				dispatch({
					type: "SET_PLAYBACK_SET_ARMED",
					value: !state.playbackSetArmed,
				}),
		});
		render(<NumericPad />);
		fireEvent.click(screen.getByRole("button", { name: "SET" }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PLAYBACK_SET_ARMED",
			value: true,
		});
		release();
	});

	it("routes software SET to a height-constrained Cue settings editor", () => {
		const set = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "compact-cue-properties",
			priority: 300,
			accepts: ({ type }) => type === "set",
			handle: set,
		});
		render(<NumericPad />);

		fireEvent.click(screen.getByRole("button", { name: "SET" }));

		expect(set).toHaveBeenCalledOnce();
		expect(set.mock.calls[0][0]).toEqual({ type: "set", source: "touch" });
		expect(commandActions.replace).not.toHaveBeenCalled();
		release();
	});

	it("arms the same selected Patch target from the software SET key", () => {
		state.builtIn = "patch";
		const release = registerControlSurfaceTarget({
			id: "patch",
			priority: 100,
			accepts: ({ type }) => type === "set",
			handle: () =>
				dispatch({
					type: "SET_PATCH_ARMED",
					value: !state.patchSetArmed,
				}),
		});
		render(<NumericPad />);

		fireEvent.click(screen.getByRole("button", { name: "SET" }));

		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PATCH_ARMED",
			value: true,
		});
		expect(commandActions.replace).not.toHaveBeenCalled();
		release();
	});

	it("does not let a hidden Presets pane steal SET from another visible built-in", () => {
		state.activeDeskId = "desk-one";
		(state as { builtIn: string | null }).builtIn = "groups";
		(state.desks[0] as { panes: Array<{ kind: string }> }).panes = [
			{ kind: "presets" },
		];
		render(<NumericPad />);
		fireEvent.click(screen.getByRole("button", { name: "SET" }));
		expect(dispatch).not.toHaveBeenCalledWith({
			type: "SET_PRESET_SET_ARMED",
			value: true,
		});
		expect(commandActions.replace).toHaveBeenCalledWith("SET");
	});

	it("keeps SET as a command token once Copy or Move entry has started", () => {
		state.activeDeskId = "desk-one";
		(state.desks[0] as { panes: Array<{ kind: string }> }).panes = [
			{ kind: "presets" },
		];
		commandProjection.text = "COPY";
		commandProjection.pristine = false;
		render(<NumericPad />);

		fireEvent.click(screen.getByRole("button", { name: "SET" }));
		expect(dispatch).not.toHaveBeenCalledWith({
			type: "SET_PRESET_SET_ARMED",
			value: true,
		});
		expect(commandActions.replace).toHaveBeenCalledWith("COPY SET");
	});
});

describe("NumericPad layout and Shift routing", () => {
	it("keeps compact software labels and exposes every shifted caption", () => {
		expect(softwareDeskKeyLabel("PLAYBACK")).toBe("PBK");
		expect(
			(
				["CUE", "PLAYBACK", "ESC", "ENT", "CLR", "PRE", "REC", "MOV"] as const
			).map((key) => shiftedSoftwareKeyLabel(key, true)),
		).toEqual([
			"TIMECODE",
			"MACRO",
			"UNDO",
			"LOCK",
			"FREEZE",
			"CLEAR PRELOAD",
			"UPDATE",
			"COPY",
		]);
	});
	it("uses six-row grids with aligned Highlight actions, a 2x2 Fade control, and a single-row Enter key", () => {
		const { container } = render(<NumericPad />);
		expect(
			container.querySelector(".numeric-pad-command-section"),
		).toBeInTheDocument();
		expect(
			container.querySelector(".numeric-pad-number-section"),
		).toBeInTheDocument();
		expect(container.querySelector(".numeric-pad-fade")).toHaveStyle({
			gridColumn: "1 / span 2",
			gridRow: "1 / span 2",
		});
		expect(container.querySelector(".numeric-pad-fade")).toHaveAttribute(
			"data-grid-column-span",
			"2",
		);
		expect(container.querySelector(".numeric-pad-fade")).toHaveAttribute(
			"data-grid-row-span",
			"2",
		);
		for (const {
			key,
			section,
			column,
			row,
			rowSpan = 1,
		} of softwareDeskKeypadLayout("keyboard")) {
			const expectedColumn = section === "commands" ? column : column - 3;
			const expectedRow = row + 1;
			expect(container.querySelector(`[data-keypad-key="${key}"]`)).toHaveStyle(
				{
					gridColumn: `${expectedColumn}`,
					gridRow: `${expectedRow} / span ${rowSpan}`,
				},
			);
		}
		const highlight = screen.getByRole("region", {
			name: "Highlight and selection stepping",
		});
		expect(highlight.parentElement).toHaveClass("numeric-pad-number-section");
		expect(
			[...highlight.querySelectorAll("button")].map(
				(button) => button.textContent,
			),
		).toEqual(["HIGH", "PREV", "NEXT", "ALL"]);
		expect(highlight.querySelector(".highlight-toggle")).toHaveTextContent(
			/^HIGH$/,
		);
		expect(highlight.querySelector(".highlight-previous")).toHaveTextContent(
			/^PREV$/,
		);
		expect(highlight.querySelector(".highlight-next")).toHaveTextContent(
			/^NEXT$/,
		);
		expect(highlight.querySelector(".highlight-all")).toHaveTextContent(
			/^ALL$/,
		);
		expect(screen.getByRole("button", { name: "SET" })).toHaveAttribute(
			"data-keypad-key",
			"SET",
		);
		expect(screen.getByRole("button", { name: "CUE" })).toHaveAttribute(
			"data-keypad-key",
			"CUE",
		);
		expect(
			screen.queryByRole("button", { name: "SHIFT" }),
		).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "PBK" })).toHaveAttribute(
			"data-keypad-key",
			"PLAYBACK",
		);
		expect(screen.getByRole("button", { name: "←" })).toHaveStyle({
			gridColumn: "1",
			gridRow: "6 / span 1",
		});
		expect(screen.getByRole("button", { name: "0" })).toHaveStyle({
			gridColumn: "2",
			gridRow: "6 / span 1",
		});
		expect(screen.getByRole("button", { name: "TRU" })).toHaveStyle({
			gridColumn: "4",
			gridRow: "4 / span 1",
		});
		expect(screen.getByRole("button", { name: "ENT" })).toHaveStyle({
			gridColumn: "4",
			gridRow: "6 / span 1",
		});
	});

	it("renders inactive HIGH with the same neutral off treatment as idle CLR", () => {
		render(<NumericPad />);

		const highStyle = getComputedStyle(
			screen.getByRole("button", { name: "Turn Highlight on" }),
		);
		const clearStyle = getComputedStyle(
			screen.getByRole("button", { name: "CLR" }),
		);

		expect(highStyle.backgroundColor).toBe(clearStyle.backgroundColor);
		expect(highStyle.backgroundColor).toBe("rgb(23, 28, 34)");
		expect(highStyle.borderTopColor).toBe(clearStyle.borderTopColor);
		expect(highStyle.borderTopWidth).toBe(clearStyle.borderTopWidth);
		expect(highStyle.borderTopStyle).toBe(clearStyle.borderTopStyle);
	});
});

describe("NumericPad Shift routing", () => {
	it("arms ASSIGN only from shifted SET", () => {
		assignInteractionEnabled = true;
		const { rerender } = render(<NumericPad inputMode="touch" />);
		fireEvent.click(screen.getByRole("button", { name: "SET" }));
		expect(assignInteraction.arm).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: "SHIFT" }));
		rerender(<NumericPad inputMode="touch" />);
		fireEvent.click(screen.getByRole("button", { name: "SET, Shift: ASSIGN" }));
		expect(assignInteraction.arm).toHaveBeenCalledWith("touch");
	});

	it("keeps touch Shift latched and routes current shifted actions", () => {
		const { rerender } = render(<NumericPad inputMode="touch" />);
		fireEvent.click(screen.getByRole("button", { name: "SHIFT" }));
		rerender(<NumericPad inputMode="touch" />);
		const clear = screen.getByRole("button", {
			name: "CLR, Shift: FREEZE",
		});
		expect(clear).toHaveTextContent("CLRFREEZE");
		expect(clear.querySelector("small")).toHaveTextContent("FREEZE");
		fireEvent.click(clear);
		expect(commandActions.replace).toHaveBeenCalledWith("FREEZE");
		commandProjection.text = "FREEZE F1";
		commandProjection.pristine = false;
		fireEvent.click(
			screen.getByRole("button", { name: "1, Shift: INTENSITY" }),
		);
		expect(commandActions.replace).toHaveBeenCalledWith("FREEZE F1 INTENSITY");
		fireEvent.click(
			screen.getByRole("button", { name: "CUE, Shift: TIMECODE" }),
		);
		expect(commandActions.replace).toHaveBeenCalledWith(
			"FREEZE F1 INTENSITY TIMECODE",
		);
		const playback = screen.getByRole("button", { name: "PBK, Shift: MACRO" });
		expect(playback).toHaveTextContent("PBKMACRO");
		fireEvent.click(playback);
		expect(commandActions.replace).toHaveBeenCalledWith(
			"FREEZE F1 INTENSITY TIMECODE MACRO",
		);
		expect(state.shiftArmed).toBe(true);
	});

	it("toggles touch Shift off only when Shift is pressed again", () => {
		render(<NumericPad inputMode="touch" />);
		fireEvent.click(screen.getByRole("button", { name: "SHIFT" }));
		expect(state.shiftArmed).toBe(true);
		fireEvent.click(screen.getByRole("button", { name: "SHIFT" }));
		expect(state.shiftArmed).toBe(false);
	});
});

describe("NumericPad double presses", () => {
	it("holds Group to inspect the matching Group or Fixture pool without typing", () => {
		vi.useFakeTimers();
		const { rerender } = render(<NumericPad inputMode="touch" />);
		const hold = () => {
			const group = screen.getByRole("button", {
				name: state.shiftArmed ? "GRP, Shift: FIXTURE" : "GRP",
			});
			fireEvent.pointerDown(group);
			vi.advanceTimersByTime(650);
			fireEvent.pointerUp(group);
			fireEvent.click(group);
		};
		hold();
		expect(dispatch).toHaveBeenCalledWith({
			type: "OPEN_BUILTIN",
			kind: "groups",
		});
		expect(commandActions.replace).not.toHaveBeenCalled();
		state.shiftArmed = true;
		rerender(<NumericPad inputMode="touch" />);
		hold();
		expect(dispatch).toHaveBeenCalledWith({
			type: "OPEN_BUILTIN",
			kind: "fixtures",
		});
		vi.useRealTimers();
	});

	it("shows the documented Off, Cuelist, and unified Playback double intents", () => {
		const { container } = render(<NumericPad />);
		const pressTwice = (key: string) => {
			const button = container.querySelector(`[data-keypad-key="${key}"]`);
			expect(button).not.toBeNull();
			fireEvent.click(button as Element);
			fireEvent.click(button as Element);
		};

		pressTwice("OFF");
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "systemControlsOpen",
			value: true,
		});
		commandProjection.text = "FIXTURE";
		commandProjection.pristine = true;
		pressTwice("CUE");
		expect(commandActions.replace).toHaveBeenLastCalledWith("CUELIST");
		commandProjection.text = "FIXTURE";
		commandProjection.pristine = true;
		pressTwice("PLAYBACK");
		expect(commandActions.replace).toHaveBeenLastCalledWith("PBK");
	});

	it.each([
		["1", ".", ".", "F1 AT 0"],
		["1", "AT", "AT", "F1 AT 100"],
	])("executes %s %s %s once without a prior selection", (digit, first, second, command) => {
		const { container } = render(<NumericPad inputMode="touch" />);
		for (const key of [digit, first, second])
			fireEvent.click(container.querySelector(`[data-keypad-key="${key}"]`)!);
		expect(commandActions.execute).toHaveBeenCalledExactlyOnceWith(command);
	});

	it.each([false, true])("recognizes shifted Group twice with Shift re-applied=%s", (reapply) => {
		const { container, rerender } = render(<NumericPad inputMode="touch" />);
		for (const key of ["SHIFT", "GRP", ...(reapply ? ["SHIFT", "SHIFT"] : []), "GRP"]) {
			fireEvent.click(container.querySelector(`[data-keypad-key="${key}"]`)!);
			rerender(<NumericPad inputMode="touch" />);
		}
		expect(commandActions.replace).toHaveBeenLastCalledWith("DMX");
	});

	it("executes the selected Dot and At value shortcuts", () => {
		server.selectedFixtures = ["fixture-1"];
		const { container } = render(<NumericPad />);
		const dot = container.querySelector('[data-keypad-key="."]') as Element;
		fireEvent.click(dot);
		fireEvent.click(dot);
		expect(commandActions.execute).toHaveBeenCalledWith("AT 0");

		commandProjection.text = "FIXTURE";
		commandProjection.pristine = true;
		const at = container.querySelector('[data-keypad-key="AT"]') as Element;
		fireEvent.click(at);
		fireEvent.click(at);
		expect(commandActions.execute).toHaveBeenCalledWith("AT 100");
	});
});
