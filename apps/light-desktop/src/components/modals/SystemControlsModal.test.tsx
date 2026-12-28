import type { MacroExecution, TimecodeRuntime } from "../../api/runtimeModels";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestSystemControlsTab } from "../../features/deskState/deskStateDiagnostics";
import { SystemControlsModal } from "./SystemControlsModal";
import type { RunningCueListSource } from "./systemControls/runningPlaybackAuthority";

const dispatch = vi.fn();
const clearProgrammer = vi.fn().mockResolvedValue(undefined);
const release = vi.fn().mockResolvedValue(null);
const authorityCalls: boolean[] = [];
const appState = { systemControlsOpen: true };
const deskState = vi.hoisted(() => ({ error: null as string | null }));
const lighting = vi.hoisted(() => ({
	connected: false,
	desk: {
		id: "desk-1",
		hardware_led_brightness: 75,
		hardware_gooseneck_brightness: 50,
		hardware_gooseneck_color: 25,
	},
	save: vi.fn().mockResolvedValue(undefined),
}));
const visualizerModel = vi.hoisted(() => ({
	connected: false,
	view: {
		target: "main",
		mode: "full_3d" as const,
		quality: "high" as const,
		exposure: 1,
		ambient: 0.05,
		revision: 1,
		physicsResetGeneration: 0,
	},
	targets: ["main"],
	target: "main",
	busy: false,
	error: null as string | null,
	selectTarget: vi.fn(),
	selectMode: vi.fn(),
	selectQuality: vi.fn(),
	resetPhysics: vi.fn(),
}));
const lifecycle = vi.hoisted(() => ({
	projection: {
		revision: 1,
		programmers: [
			{
				programmerId: "programmer-1",
				connected: true,
				selectedFixtureCount: 1,
				normalValueCount: 3,
				sessions: [{ sessionId: "session-1" }],
			},
		],
	} as ProgrammerProjection | null,
}));
const dynamicsRuntime = vi.hoisted(() => ({
	off: vi.fn().mockResolvedValue(true),
	authority: {
		ready: true,
		loading: false,
		error: null,
		rows: [
			{
				key: "dynamic-instance:dynamic-controller",
				instanceId: "dynamic-instance",
				dynamicId: "dynamic-7",
				poolNumber: 7,
				name: "Circle",
				targets: ["fixture-1"],
				pending: false,
				instancePaused: false,
				speedSource: "Speed Group A",
				controllerId: "dynamic-controller",
				source: "Playback 12",
				stopMode: "playback",
				stopOwner: { kind: "playback", page: 1, position: 12 },
				priority: 1,
				size: 1,
				speedMultiplier: 1,
				phaseOffsetDegrees: 0,
				paused: false,
				winning: true,
				releasing: false,
				activationMix: 1,
			},
		],
		stoppingControllerIds: new Set<string>(),
		canStop: true,
		off: vi.fn(),
	},
}));
dynamicsRuntime.authority.off = dynamicsRuntime.off;
const originalDynamicRow = dynamicsRuntime.authority.rows[0];

interface ProgrammerProjection {
	revision: number;
	programmers: Array<{
		programmerId: string;
		connected: boolean;
		selectedFixtureCount: number;
		normalValueCount: number;
		sessions: Array<{ sessionId: string }>;
	}>;
}

function runningSource(
	playbackNumber: number | null,
	cueListId: string,
	label: string,
	options: { paused?: boolean; master?: number; dynamic?: boolean } = {},
): RunningCueListSource {
	const identity =
		playbackNumber == null
			? ({ kind: "cue_list", cue_list_id: cueListId } as const)
			: ({ kind: "playback", page: 1, position: playbackNumber } as const);
	return {
		key:
			identity.kind === "cue_list"
				? `cuelist:${cueListId}`
				: `playback:1.${playbackNumber}`,
		identity,
		cueListId,
		label,
		runtime: {
			cue_index: 0,
			current: {
				id: `${cueListId}-cue-1`,
				number: playbackNumber == null ? "3" : "1",
			},
			master: options.master ?? 1,
			paused: options.paused ?? false,
		} as RunningCueListSource["runtime"],
		cueList: {
			id: cueListId,
			name: playbackNumber == null ? "Direct sequence" : "Main Cuelist",
			cues: [
				{
					id: `${cueListId}-cue-1`,
					number: playbackNumber == null ? "3" : "1",
				} as RunningCueListSource["cue"],
			],
		} as RunningCueListSource["cueList"],
		cue: {
			id: `${cueListId}-cue-1`,
			number: playbackNumber == null ? "3" : "1",
		} as RunningCueListSource["cue"],
	};
}

const mapped = runningSource(12, "cue-list-1", "Main playback", {
	master: 0.75,
	dynamic: true,
});
const direct = runningSource(null, "cue-list-2", "Direct sequence", {
	paused: true,
});
direct.identity = { kind: "direct_cue_list", cue_list_id: direct.cueListId };
direct.key = `direct-cuelist:${direct.cueListId}`;
const playbackAuthority = {
	ready: true,
	loading: false,
	canRelease: true,
	sources: [mapped, direct] as readonly RunningCueListSource[],
	assignedSources: [mapped] as readonly RunningCueListSource[],
	dynamics: [{ source: mapped, index: 0 }],
	release,
};
const outputAuthority = vi.hoisted(() => ({
	viewCalls: [] as boolean[],
	actionCalls: [] as boolean[],
	view: {
		projection: {
			showId: "show-a",
			identity: "global_master" as const,
			revision: 1,
			grandMaster: 1,
			blackout: false,
		},
		status: "ready" as const,
		error: null,
		repairRequired: false,
		pending: false,
		ready: true,
	},
	actions: { setOutput: vi.fn().mockResolvedValue(null) } as {
		setOutput: ReturnType<typeof vi.fn>;
	} | null,
}));
let legacyReads = 0;
const server = {
	setProgrammer: vi.fn(),
	selectedFixtures: [],
	patch: { fixtures: [] },
	session: { user: { id: "operator", name: "Operator" } },
	get bootstrap() {
		legacyReads += 1;
		throw new Error("System Controls must not read bootstrap Programmers");
	},
	get playbacks() {
		legacyReads += 1;
		throw new Error(
			"System Controls must not read the legacy Playback snapshot",
		);
	},
	clearProgrammer,
	controlFixtureAction: vi.fn().mockResolvedValue(undefined),
};
const preloadLifecycleCalls: boolean[] = [];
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

const automation = vi.hoisted(() => ({
	timecodes: [] as TimecodeRuntime[],
	macros: [] as MacroExecution[],
	loading: false,
	error: null as string | null,
	stop: vi.fn().mockResolvedValue(true),
	cancel: vi.fn().mockResolvedValue(true),
}));
const automationActions = {
	timecodes: { runtime: vi.fn(), stop: automation.stop },
	macros: { runtime: vi.fn(), cancel: automation.cancel },
	showObjects: { objects: vi.fn() },
};
vi.mock("../../features/running/RunningRuntimeActionsContext", () => ({
	useRunningRuntimeActions: () => automationActions,
}));
vi.mock("../../features/running/useRunningSupplementalAuthority", () => ({
	useRunningSupplementalAuthority: () => ({
		...automation,
		timecodeDefinitions: [],
		stopTimecode: automation.stop,
		cancelMacro: automation.cancel,
	}),
}));
vi.mock("../../api/ServerContext", () => ({ useServer: () => server }));
vi.mock("../../features/deskSnapshot/DeskSnapshotState", () => ({
	useSessionSnapshot: () => server.session,
	useActiveShowId: () => "show-a",
	useHardwareConnected: () => lighting.connected,
}));
vi.mock("../../features/screens/ScreensContext", () => ({
	useScreens: () => ({
		session: { session_id: "session-1", desk: lighting.desk },
		updateControlDesk: lighting.save,
	}),
}));
vi.mock("../../features/shellStatus/ShellStatusState", () => ({
	useServerError: () => deskState.error,
}));
vi.mock(
	"../../features/programmerActions/ProgrammerActionsContext",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		useProgrammerActions: () => ({
			clearProgrammer: server.clearProgrammer,
			controlFixtureAction: server.controlFixtureAction,
		}),
	}),
);
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ state: appState, dispatch }),
}));
vi.mock("../../features/outputRuntime/OutputRuntimeView", () => ({
	useOutputRuntimeView: (enabled = true) => {
		outputAuthority.viewCalls.push(enabled);
		return outputAuthority.view;
	},
	useOutputRuntimeActions: (enabled = true) => {
		outputAuthority.actionCalls.push(enabled);
		return enabled ? outputAuthority.actions : null;
	},
}));
vi.mock("../../features/programmerLifecycle/ProgrammerLifecycleView", () => ({
	useProgrammerLifecycleView: () => lifecycle.projection,
}));
vi.mock(
	"../../features/programmerPreloadLifecycle/ProgrammerPreloadLifecycleView",
	() => ({
		useProgrammerPreloadLifecycleView: (enabled = true) => {
			preloadLifecycleCalls.push(enabled);
			return preloadLifecycle;
		},
	}),
);
vi.mock("./systemControls/runningPlaybackAuthority", () => ({
	useRunningPlaybackAuthority: (enabled: boolean) => {
		authorityCalls.push(enabled);
		return playbackAuthority;
	},
}));
vi.mock("./systemControls/runningDynamicsAuthority", () => ({
	useRunningDynamicsAuthority: () => dynamicsRuntime.authority,
}));
vi.mock("./systemControls/useVisualizerViewControls", () => ({
	useVisualizerViewControls: () => visualizerModel,
}));

afterEach(() => {
	automation.timecodes = [];
	automation.macros = [];
	automation.loading = false;
	automation.error = null;
	mapped.identity = { kind: "playback", page: 1, position: 12 };
	cleanup();
	vi.clearAllMocks();
	legacyReads = 0;
	authorityCalls.length = 0;
	preloadLifecycleCalls.length = 0;
	outputAuthority.viewCalls.length = 0;
	outputAuthority.actionCalls.length = 0;
	outputAuthority.actions = { setOutput: vi.fn().mockResolvedValue(null) };
	Object.assign(outputAuthority.view, {
		projection: {
			showId: "show-a",
			identity: "global_master",
			revision: 1,
			grandMaster: 1,
			blackout: false,
		},
		status: "ready",
		ready: true,
	});
	preloadLifecycle.ready = true;
	preloadLifecycle.active = false;
	Object.assign(dynamicsRuntime.authority, {
		ready: true,
		loading: false,
		rows: [originalDynamicRow],
		canStop: true,
	});
	appState.systemControlsOpen = true;
	lighting.connected = false;
	visualizerModel.connected = false;
	deskState.error = null;
	requestSystemControlsTab("running");
	Object.assign(playbackAuthority, {
		ready: true,
		loading: false,
		canRelease: true,
		sources: [mapped, direct],
		assignedSources: [mapped],
		dynamics: [{ source: mapped, index: 0 }],
	});
	lifecycle.projection = {
		revision: 1,
		programmers: [
			{
				programmerId: "programmer-1",
				connected: true,
				selectedFixtureCount: 1,
				normalValueCount: 3,
				sessions: [{ sessionId: "session-1" }],
			},
		],
	};
});

describe("SystemControlsModal", () => {
	it("adjusts connected hardware lighting alongside Desk State without touching DMX output", async () => {
		lighting.connected = true;
		const view = render(<SystemControlsModal />);
		expect(screen.queryByLabelText("Hardware lighting")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("tab", { name: "Desk State" }));
		expect(screen.getByLabelText("Desk state diagnostics")).toBeInTheDocument();
		const panel = within(screen.getByRole("region", { name: "Hardware lighting" }));
		for (const [name, field, initial, value] of [
			["LED brightness (%)", "hardware_led_brightness", 75, 0],
			["Gooseneck brightness (%)", "hardware_gooseneck_brightness", 50, 80],
			["Gooseneck color (white %)", "hardware_gooseneck_color", 25, 100],
		] as const) {
			const slider = panel.getByRole("slider", { name });
			expect(slider).toHaveValue(String(initial));
			fireEvent.pointerDown(slider);
			fireEvent.input(slider, { target: { value: String(value) } });
			fireEvent.pointerUp(slider);
			await waitFor(() => expect(lighting.save).toHaveBeenLastCalledWith(lighting.desk, {
				throwOnError: true,
				hardwareLighting: { [field]: value },
			}));
		}
		expect(outputAuthority.actions?.setOutput).not.toHaveBeenCalled();
		lighting.connected = false;
		view.rerender(<SystemControlsModal />);
		expect(screen.queryByLabelText("Hardware lighting")).not.toBeInTheDocument();
		expect(screen.getByLabelText("Desk state diagnostics")).toBeInTheDocument();
	});

	it("switches the core states through title-bar tabs with a stable All Off action", () => {
		render(<SystemControlsModal />);

		expect(screen.getByRole("tab", { name: "Running" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(screen.getAllByRole("dialog")).toHaveLength(1);
		fireEvent.click(screen.getByRole("tab", { name: "Desk State" }));
		expect(screen.getByRole("button", { name: "All Off" })).toBeInTheDocument();
		expect(screen.getByText("No desk errors")).toBeInTheDocument();
		expect(
			screen.getByText(
				"Output and desk authorities have no current global fault.",
			),
		).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "Active Programmers" }));
		expect(screen.getByRole("button", { name: "All Off" })).toBeInTheDocument();
		expect(screen.getByText("Operator · This desk")).toBeInTheDocument();
		expect(screen.getAllByRole("dialog")).toHaveLength(1);
	});

	it("shows external Visualizer controls only while its session is connected", () => {
		visualizerModel.connected = true;
		const rendered = render(<SystemControlsModal />);

		expect(screen.getByRole("tab", { name: "Visualizer" })).toBeInTheDocument();
		expect(screen.queryByLabelText("Visualizer view")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("tab", { name: "Visualizer" }));
		expect(screen.getByLabelText("Visualizer view")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "All Off" })).toBeInTheDocument();

		visualizerModel.connected = false;
		rendered.rerender(<SystemControlsModal />);
		expect(
			screen.queryByRole("tab", { name: "Visualizer" }),
		).not.toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Running" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(screen.queryByLabelText("Visualizer view")).not.toBeInTheDocument();
	});
	it("shows each scoped running source without reading broad Playback state", () => {
		render(<SystemControlsModal />);

		const titleBar = screen
			.getByRole("heading", {
				name: "Running & Output",
			})
			.closest(".ui-modal-titlebar");
		expect(titleBar).toHaveTextContent("3 active items");
		expect(titleBar).toContainElement(
			screen.getByRole("button", { name: "All Off" }),
		);
		expect(screen.getByRole("button", { name: "All Off" })).toHaveClass(
			"system-controls-all-off",
			"ui-danger",
		);
		expect(titleBar).toContainElement(
			screen.getByRole("tab", { name: "Active Programmers" }),
		);
		expect(
			screen.queryByText("Shift + Clear / Shift + Delete"),
		).not.toBeInTheDocument();
		expect(screen.getByText("Main playback")).toBeInTheDocument();
		expect(screen.getByText("Direct sequence")).toBeInTheDocument();
		expect(screen.getByText("Circle · Dynamic 7")).toBeInTheDocument();
		expect(screen.queryByText("Operator · This desk")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("tab", { name: "Active Programmers" }));
		expect(screen.getByText("Operator · This desk")).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Close" }),
		).not.toBeInTheDocument();
		expect(
			screen.getByText("1 selected fixture · 3 values · 1 session · Connected"),
		).toBeInTheDocument();
		expect(legacyReads).toBe(0);
	});

	it("releases the exact source selected by each control", () => {
		render(<SystemControlsModal />);

		fireEvent.click(
			screen.getByRole("button", { name: "Turn off Playback Main playback" }),
		);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Turn off Direct Cuelist Direct sequence",
			}),
		);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Turn off Dynamic 7 Circle from Playback 12",
			}),
		);
		fireEvent.click(screen.getByRole("tab", { name: "Active Programmers" }));
		fireEvent.click(
			screen.getAllByRole("button", { name: "Clear programmer" })[0],
		);

		expect(release).toHaveBeenNthCalledWith(1, mapped);
		expect(release).toHaveBeenNthCalledWith(2, direct);
		expect(dynamicsRuntime.off).toHaveBeenCalledWith(
			dynamicsRuntime.authority.rows[0],
		);
		expect(clearProgrammer).toHaveBeenCalledWith("session-1");
	});

	it("releases the exact sparse page address independently of Cuelist Pool number", () => {
		mapped.identity = { kind: "playback", page: 99, position: 1000 };
		mapped.cueListNumber = 12;
		render(<SystemControlsModal />);
		expect(screen.getByText(/Page 99 · Playback 1000/)).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("button", { name: "Turn off Playback Main playback" }),
		);
		expect(release).toHaveBeenCalledWith(mapped);
		expect(mapped.identity).toEqual({
			kind: "playback",
			page: 99,
			position: 1000,
		});
	});

	it("groups the desk's sessions and uses safe lifecycle counts", () => {
		lifecycle.projection?.programmers[0].sessions.push({
			sessionId: "session-2",
		});
		lifecycle.projection?.programmers.push({
			programmerId: "programmer-2",
			connected: true,
			selectedFixtureCount: 0,
			normalValueCount: 3,
			sessions: [{ sessionId: "session-3" }],
		});

		render(<SystemControlsModal />);
		fireEvent.click(screen.getByRole("tab", { name: "Active Programmers" }));

		expect(screen.getAllByText(/3 values/)).toHaveLength(2);
		expect(
			screen.getByText(
				"1 selected fixture · 3 values · 2 sessions · Connected",
			),
		).toBeInTheDocument();
		expect(
			screen.getByText(
				"0 selected fixtures · 3 values · 1 session · Connected",
			),
		).toBeInTheDocument();
		fireEvent.click(
			screen.getAllByRole("button", { name: "Clear programmer" })[1],
		);
		expect(clearProgrammer).toHaveBeenCalledWith("session-3");
	});

	it("never falls back to stale bootstrap Programmers while loading", () => {
		lifecycle.projection = null;
		render(<SystemControlsModal />);
		fireEvent.click(screen.getByRole("tab", { name: "Active Programmers" }));

		expect(screen.getByText("Programmers loading…")).toBeInTheDocument();
		expect(screen.queryByText(/2 values/)).not.toBeInTheDocument();
		expect(legacyReads).toBe(0);
	});

	it("turns every distinct running source off without clearing Programmers", async () => {
		playbackAuthority.sources = [mapped, mapped, direct];
		preloadLifecycle.active = true;
		render(<SystemControlsModal />);
		fireEvent.click(screen.getByRole("button", { name: "All Off" }));
		const confirmation = screen.getByRole("alertdialog", {
			name: "Confirm All Off",
		});
		expect(release).not.toHaveBeenCalled();
		expect(dynamicsRuntime.off).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
		fireEvent.click(
			within(confirmation).getByRole("button", { name: "Confirm All Off" }),
		);

		await waitFor(() => expect(release).toHaveBeenCalledTimes(2));
		expect(release).toHaveBeenCalledWith(mapped);
		expect(release).toHaveBeenCalledWith(direct);
		expect(dynamicsRuntime.off).toHaveBeenCalledOnce();
		expect(clearProgrammer).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).toHaveBeenCalledOnce();
		expect(dispatch).not.toHaveBeenCalledWith({ type: "RELEASE_PRELOAD" });
	});

	it("cancels All Off without changing desk output", () => {
		preloadLifecycle.active = true;
		render(<SystemControlsModal />);
		fireEvent.click(screen.getByRole("button", { name: "All Off" }));
		const confirmation = screen.getByRole("alertdialog", {
			name: "Confirm All Off",
		});
		fireEvent.click(
			within(confirmation).getByRole("button", { name: "Cancel" }),
		);

		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(release).not.toHaveBeenCalled();
		expect(dynamicsRuntime.off).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
	});

	it("keeps the confirmation actionable when one running item fails", async () => {
		release.mockRejectedValueOnce(new Error("release refused"));
		render(<SystemControlsModal />);
		fireEvent.click(screen.getByRole("button", { name: "All Off" }));
		const confirmation = screen.getByRole("alertdialog", {
			name: "Confirm All Off",
		});
		fireEvent.click(
			within(confirmation).getByRole("button", { name: "Confirm All Off" }),
		);

		await waitFor(() =>
			expect(within(confirmation).getByRole("alert")).toHaveTextContent(
				"1 running item could not be turned off",
			),
		);
		expect(confirmation).toBeInTheDocument();
		expect(
			within(confirmation).getByRole("button", { name: "Confirm All Off" }),
		).toBeEnabled();
	});

	it("treats confirmation backdrop dismissal as Cancel", () => {
		render(<SystemControlsModal />);
		fireEvent.click(screen.getByRole("button", { name: "All Off" }));
		const confirmation = screen.getByRole("alertdialog", {
			name: "Confirm All Off",
		});
		const confirmationLayer = confirmation.closest("[data-modal-id]");
		expect(confirmationLayer).not.toBeNull();
		fireEvent.pointerDown(confirmationLayer as HTMLElement);

		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(release).not.toHaveBeenCalled();
		expect(dynamicsRuntime.off).not.toHaveBeenCalled();
	});

	it("refuses All Off while Playback authority is loading", () => {
		Object.assign(playbackAuthority, {
			ready: false,
			loading: true,
			canRelease: false,
			sources: [],
			assignedSources: [],
			dynamics: [],
		});
		render(<SystemControlsModal />);

		expect(screen.getByText("Running Playbacks loading…")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "All Off" })).toBeDisabled();
		expect(release).not.toHaveBeenCalled();
		expect(clearProgrammer).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.release).not.toHaveBeenCalled();
	});

	it("routes Grand Master and blackout only through scoped Output actions", async () => {
		render(<SystemControlsModal />);

		fireEvent.input(screen.getByRole("slider", { name: "Grand Master" }), {
			target: { value: "42" },
		});
		await waitFor(() =>
			expect(outputAuthority.actions?.setOutput).toHaveBeenCalledWith({
				grandMaster: 0.42,
			}),
		);
		fireEvent.click(screen.getByRole("button", { name: "BLACKOUT" }));

		expect(outputAuthority.actions?.setOutput).toHaveBeenNthCalledWith(1, {
			grandMaster: 0.42,
		});
		expect(outputAuthority.actions?.setOutput).toHaveBeenNthCalledWith(2, {
			blackout: true,
		});
	});

	it("refuses Output mutations while projection or writer authority is loading", () => {
		outputAuthority.view.ready = false;
		outputAuthority.actions = null;
		render(<SystemControlsModal />);

		const slider = screen.getByRole("slider", { name: "Grand Master" });
		const blackout = screen.getByRole("button", { name: "BLACKOUT" });
		expect(slider).toBeDisabled();
		expect(blackout).toBeDisabled();
		fireEvent.input(slider, { target: { value: "42" } });
		fireEvent.click(blackout);
		expect(outputAuthority.actions).toBeNull();
	});

	it("keeps scoped authority dormant while the modal is closed", () => {
		appState.systemControlsOpen = false;
		render(<SystemControlsModal />);

		expect(authorityCalls).toEqual([false]);
		expect(preloadLifecycleCalls).toEqual([false]);
		expect(outputAuthority.viewCalls).toEqual([false]);
		expect(outputAuthority.actionCalls).toEqual([false]);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});
});


it.each(["timecode", "macro"] as const)(
	"counts and stops a %s-only owner through confirmed All Off",
	async (kind) => {
		playbackAuthority.sources = [];
		dynamicsRuntime.authority.rows = [];
		if (kind === "timecode") automation.timecodes = [{
			timecode_id: "transport-owner", revision: 1, state: "playing",
			frame: 10, duration_frame: 2640, audio_linked: false,
		}];
		else automation.macros = [{
			execution_id: "execution-owner", macro_id: "macro-1", macro_number: 4,
			macro_name: "Scene setup", source_revision: 1, desk_id: "desk-a",
			session_id: "session-a", state: "running", trigger: { type: "pool" },
			started_at: "2026-10-11T00:00:00Z",
		}];
		render(<SystemControlsModal />);
		expect(screen.getByText(/active items/)).toHaveTextContent("1 active items");
		expect(document.querySelector(`[data-running-kind="${kind}"]`)).toBeTruthy();
		const allOff = screen.getByRole("button", { name: "All Off" });
		expect(allOff).not.toBeDisabled();
		fireEvent.click(allOff);
		expect(automation.stop).not.toHaveBeenCalled();
		expect(automation.cancel).not.toHaveBeenCalled();
		fireEvent.click(within(screen.getByRole("alertdialog", {
			name: "Confirm All Off",
		})).getByRole("button", { name: "Confirm All Off" }));
		const action = kind === "timecode" ? automation.stop : automation.cancel;
		await waitFor(() => expect(action).toHaveBeenCalledOnce());
		expect(action).toHaveBeenCalledWith(kind === "timecode" ? "transport-owner" : "execution-owner");
		expect(release).not.toHaveBeenCalled();
		expect(dynamicsRuntime.off).not.toHaveBeenCalled();
		expect(clearProgrammer).not.toHaveBeenCalled();
	},
);

it("blocks All Off while supplemental owner authority is loading or failed", () => {
	automation.loading = true;
	const { rerender } = render(<SystemControlsModal />);
	expect(screen.getByText("Main playback")).toBeInTheDocument();
	expect(screen.getByText(/active items/)).toHaveTextContent("3 active items");
	expect(screen.getByRole("button", { name: "All Off" })).toBeDisabled();
	automation.loading = false;
	automation.error = "Timecode authority unavailable";
	rerender(<SystemControlsModal />);
	expect(screen.getByRole("button", { name: "All Off" })).toBeDisabled();
	expect(screen.getByRole("alert")).toHaveTextContent("Timecode authority unavailable");
	expect(automation.stop).not.toHaveBeenCalled();
	expect(automation.cancel).not.toHaveBeenCalled();
});

it("retains the confirmation and partial failure when an automation owner refuses All Off", async () => {
	playbackAuthority.sources = [];
	dynamicsRuntime.authority.rows = [];
	automation.timecodes = [{
		timecode_id: "transport-owner", revision: 1, state: "playing",
		frame: 10, duration_frame: 2640, audio_linked: false,
	}];
	automation.stop.mockRejectedValueOnce(new Error("Stop failed"));
	render(<SystemControlsModal />);
	fireEvent.click(screen.getByRole("button", { name: "All Off" }));
	const confirmation = screen.getByRole("alertdialog", { name: "Confirm All Off" });
	fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm All Off" }));
	await waitFor(() => expect(within(confirmation).getByRole("alert"))
		.toHaveTextContent("1 running item could not be turned off"));
	expect(confirmation).toBeInTheDocument();
	expect(automation.stop).toHaveBeenCalledWith("transport-owner");
});
