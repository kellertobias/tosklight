import {
	act,
	cleanup,
	fireEvent,
	render as rtlRender,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { ModalProvider } from "@tosklight/ui/modals";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeedGroupId, SpeedGroupSoundState } from "../../api/types";
import { HardwareControlSummary } from "./HardwareControlSummary";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui);
const renderWithModals = (ui: Parameters<typeof rtlRender>[0]) =>
	rtlRender(ui, { wrapper: ModalProvider });

const dispatch = vi.fn();
const state = {
	playbackPage: 0,
	playbackSetArmed: false,
	shiftArmed: false,
};
let playbackDesk: { command_page: number } | null = { command_page: 1 };
let runtimeStatus: "ready" | "loading" | "error" = "ready";
let speedRuntimeReady = true;
let speedRuntimeBpms = [120, 90, 60, 30, 15];
let topologyReady = true;
let pageObjects = [
	{
		kind: "playback_page" as const,
		id: "legacy-page-one",
		revision: 3,
		updated_at: "",
		body: { number: 1, name: "Main", assignments: {} },
	},
];
const topologyActions = {
	createPage: vi.fn(async (): Promise<object | null> => ({})),
	renamePage: vi.fn(async (): Promise<object | null> => ({})),
	error: null as Error | null,
};
const runtimeActions = { setActivePage: vi.fn(async () => true) };
const server = {
	session: null as { session_id: string; desk: { id: string } } | null,
	playbacks: {
		command_page: 9,
		pages: [{ number: 9, name: "Stale", assignments: {} }],
	},
	configuration: {
		speed_groups_bpm: [120, 90, 60, 30, 15],
		programmer_fade_millis: 3_000,
		sequence_master_fade_millis: 3_000,
		release_fade_millis: 2_000,
	},
	setControlTiming: vi.fn(),
	highlightError: null,
	dismissHighlightError: vi.fn(),
	speedGroup: vi.fn(),
	updateSpeedGroup: vi.fn(),
	observeSpeedGroup: vi.fn(),
	speedGroupAction: vi.fn(),
};

vi.mock("../../state/AppContext", () => ({
	useApp: () => ({
		state,
		dispatch: (action: { type: string; value?: boolean }) => {
			if (action.type === "SET_PLAYBACK_SET_ARMED")
				state.playbackSetArmed = Boolean(action.value);
			if (action.type === "SET_SHIFT_ARMED")
				state.shiftArmed = Boolean(action.value);
			dispatch(action);
		},
	}),
}));
vi.mock("../../api/ServerContext", () => ({ useServer: () => server }));
vi.mock("../../features/configuration/ConfigurationActionsProvider", () => ({
	useConfigurationActions: () => ({
		setControlTiming: server.setControlTiming,
	}),
}));
vi.mock("../../features/configuration/ConfigurationState", () => ({
	useProgrammerFadeMillis: () => server.configuration.programmer_fade_millis,
	useSequenceMasterFadeMillis: () =>
		server.configuration.sequence_master_fade_millis,
	useReleaseFadeMillis: () => server.configuration.release_fade_millis,
	useSpeedGroupsBpm: () => server.configuration.speed_groups_bpm,
}));
vi.mock(
	"../../features/soundToLight/SoundToLightContext",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		useSoundToLightActions: () => ({
			speedGroup: server.speedGroup,
			updateSpeedGroup: server.updateSpeedGroup,
			observeSpeedGroup: server.observeSpeedGroup,
			speedGroupAction: server.speedGroupAction,
		}),
	}),
);
vi.mock(
	"../../features/deskSnapshot/DeskSnapshotState",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		useSessionSnapshot: () => server.session,
	}),
);
vi.mock("../../features/playbackRuntime/PlaybackRuntimeView", () => ({
	usePlaybackDeskView: () => playbackDesk,
	usePlaybackRuntimeActions: () => runtimeActions,
	usePlaybackRuntimeStatus: () => ({ status: runtimeStatus, error: null }),
}));
vi.mock("../../features/speedGroupRuntime/SpeedGroupRuntimeView", () => ({
	useSpeedGroupRuntimeView: () => ({
		ready: speedRuntimeReady,
		projection: {
			groups: speedRuntimeBpms.map((manualBpm) => ({ manualBpm })),
		},
	}),
}));
vi.mock("../../features/playbackTopology/PlaybackTopologyProvider", () => ({
	usePlaybackTopologyActions: () => topologyActions,
}));
vi.mock("../../features/playbackTopology/PlaybackTopologyView", () => ({
	usePlaybackPagesView: () => ({
		ready: topologyReady,
		error: null,
		pages: topologyReady ? pageObjects : [],
	}),
}));

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	server.session = null;
	state.playbackSetArmed = false;
	state.shiftArmed = false;
	playbackDesk = { command_page: 1 };
	runtimeStatus = "ready";
	speedRuntimeReady = true;
	speedRuntimeBpms = [120, 90, 60, 30, 15];
	topologyReady = true;
	topologyActions.error = null;
	pageObjects = [
		{
			kind: "playback_page",
			id: "legacy-page-one",
			revision: 3,
			updated_at: "",
			body: { number: 1, name: "Main", assignments: {} },
		},
	];
	vi.clearAllMocks();
});

describe("compact encoder timing and speed summary", () => {
	it("keeps only programmer fade and Page beside all five tappable speed groups", () => {
		render(<HardwareControlSummary encoders={<div data-testid="mini-encoders" />} />);
		expect(screen.getByRole("button", { name: /Prog Fade/ })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Page 1" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /Cue Fade/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /^Release/ })).toBeNull();
		for (const group of "ABCDE") expect(screen.getByRole("button", { name: new RegExp(`Speed group ${group},`) })).toBeInTheDocument();
		expect(screen.getByTestId("mini-encoders")).toBeInTheDocument();
	});

	it("does not consume global hardware Page actions when secondary page controls are hidden", async () => {
		pageObjects[0].body.assignments = { "1": { name: "Speed A", target: { type: "speed_group", group: "A" } } };
		render(<HardwareControlSummary encoders={<div />} pageControl={null} />);
		expect(screen.queryByRole("button", { name: "Page 1" })).toBeNull();
		window.dispatchEvent(new CustomEvent("light:playback-page-step", { detail: 1 }));
		window.dispatchEvent(new CustomEvent("light:playback-page-menu"));
		await act(async () => { await Promise.resolve(); });
		expect(runtimeActions.setActivePage).not.toHaveBeenCalled();
		expect(topologyActions.createPage).not.toHaveBeenCalled();
		expect(screen.queryByRole("dialog", { name: /Playback Pages/i })).toBeNull();
	});

	it("renders the explicit secondary Page control without the global Page", () => {
		render(<HardwareControlSummary encoders={<div />} pageControl={<button type="button">Screen Page 7</button>} />);
		expect(screen.getByRole("button", { name: "Screen Page 7" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Page 1" })).toBeNull();
	});
});

function soundState(group: SpeedGroupId): SpeedGroupSoundState {
	const bpm = server.configuration.speed_groups_bpm[group.charCodeAt(0) - 65];
	return {
		group,
		configuration: {
			enabled: false,
			analysis_mode: "tempo_bpm",
			frequency: { type: "preset", preset: "low" },
			input_gain_db: 0,
			confidence_threshold: 0.65,
			smoothing: 0.35,
			minimum_bpm: 40,
			maximum_bpm: 240,
			signal_hold_millis: 2_000,
			multiplier: 1,
		},
		snapshot: {
			manual_bpm: bpm,
			sound_bpm: null,
			effective_bpm: bpm,
			source: "manual",
			sound_status: { state: "disabled" },
			paused: false,
			phase_advancing: true,
			speed_master_scale: 1,
			sound_multiplier: 1,
			source_available: false,
			usable_signal: false,
			input_level: 0,
			selected_band_level: 0,
		},
	};
}

describe("HardwareControlSummary playback pages", () => {
	it("handles hardware page-step events without the disabled computer-keyboard listener", async () => {
		pageObjects.push({
			...pageObjects[0],
			id: "page-two",
			body: { number: 2, name: "Second", assignments: {} },
		});
		const view = render(<HardwareControlSummary />);
		act(() =>
			window.dispatchEvent(
				new CustomEvent("light:playback-page-step", { detail: 1 }),
			),
		);
		await waitFor(() =>
			expect(runtimeActions.setActivePage).toHaveBeenCalledWith(2),
		);
		playbackDesk = { command_page: 2 };
		view.rerender(<HardwareControlSummary />);
		act(() =>
			window.dispatchEvent(
				new CustomEvent("light:playback-page-step", { detail: -1 }),
			),
		);
		await waitFor(() =>
			expect(runtimeActions.setActivePage).toHaveBeenCalledWith(1),
		);
		runtimeActions.setActivePage.mockClear();
		runtimeStatus = "loading";
		view.rerender(<HardwareControlSummary />);
		act(() =>
			window.dispatchEvent(
				new CustomEvent("light:playback-page-step", { detail: 1 }),
			),
		);
		await act(async () => {});
		expect(runtimeActions.setActivePage).not.toHaveBeenCalled();
	});
	it("keeps Release directly reachable beside the other timing masters", () => {
		renderWithModals(<HardwareControlSummary />);
		fireEvent.click(screen.getByRole("button", { name: /Release/ }));
		expect(
			screen.getByRole("dialog", { name: "Release fade value" }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("heading", { name: "Release" }),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "4" }));
		fireEvent.click(screen.getByRole("button", { name: "ENTER" }));
		expect(server.setControlTiming).toHaveBeenCalledWith({
			release_fade_millis: 4_000,
		});
	});

	it("opens the page menu on a new desk before the first page exists", () => {
		pageObjects = [];
		render(<HardwareControlSummary />);
		act(() => { window.dispatchEvent(new Event("light:playback-page-menu")); });
		expect(screen.getByRole("dialog", { name: "Playback pages" })).toBeVisible();
		expect(screen.getByRole("button", { name: "Add new page" })).toBeEnabled();
		expect(runtimeActions.setActivePage).not.toHaveBeenCalled();
	});

	it("offers Add new page from the hardware-connected page menu", async () => {
		render(<HardwareControlSummary />);
		fireEvent.click(screen.getByRole("button", { name: "Page 1" }));
		fireEvent.click(
			within(screen.getByRole("dialog", { name: "Playback pages" })).getByRole(
				"button",
				{ name: "Add new page" },
			),
		);
		await waitFor(() =>
			expect(topologyActions.createPage).toHaveBeenCalledWith(2),
		);
		expect(runtimeActions.setActivePage).toHaveBeenCalledWith(2);
	});

	it("uses SET then Page to rename instead of opening the page menu", () => {
		state.playbackSetArmed = true;
		render(<HardwareControlSummary />);
		fireEvent.click(screen.getByRole("button", { name: "Page 1" }));
		expect(
			screen.getByRole("dialog", { name: "Rename playback page 1" }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("dialog", { name: "Playback pages" }),
		).not.toBeInTheDocument();
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PLAYBACK_SET_ARMED",
			value: false,
		});
	});

	it("opens the same scoped Page rename on right-click", () => {
		render(<HardwareControlSummary />);
		const page = screen.getByRole("button", { name: "Page 1" });

		expect(fireEvent.contextMenu(page)).toBe(false);

		expect(
			screen.getByRole("dialog", { name: "Rename playback page 1" }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("dialog", { name: "Playback pages" }),
		).not.toBeInTheDocument();
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_PLAYBACK_SET_ARMED",
			value: false,
		});
	});

	it("renders the scoped Playback desk page instead of stale bootstrap state", () => {
		playbackDesk = { command_page: 2 };
		pageObjects = [
			...pageObjects,
			{
				...pageObjects[0],
				id: "page-two",
				body: { number: 2, name: "Second", assignments: {} },
			},
		];
		render(<HardwareControlSummary />);

		expect(screen.getByRole("button", { name: "Page 2" })).toBeVisible();
		expect(
			screen.queryByRole("button", { name: "Page 1" }),
		).not.toBeInTheDocument();
	});

	it("hides a retained desk Page while runtime authority repairs", () => {
		runtimeStatus = "loading";
		playbackDesk = { command_page: 1 };

		render(<HardwareControlSummary />);

		expect(
			screen.getByRole("button", { name: "Playback page loading" }),
		).toBeDisabled();
		expect(screen.queryByRole("button", { name: "Page 1" })).toBeNull();
	});

	it("shows explicit loading and disables an open menu during runtime repair", () => {
		const view = render(<HardwareControlSummary />);
		fireEvent.click(screen.getByRole("button", { name: "Page 1" }));
		const pages = screen.getByRole("dialog", { name: "Playback pages" });

		runtimeStatus = "loading";
		view.rerender(<HardwareControlSummary />);

		expect(within(pages).getByRole("status")).toHaveTextContent(
			"Loading Playback pages…",
		);
		expect(
			within(pages).getByRole("button", { name: "Add new page" }),
		).toBeDisabled();
		expect(within(pages).getByRole("button", { name: /Main/ })).toBeDisabled();
	});

	it("renders loading instead of desk or bootstrap state before Page authority", () => {
		topologyReady = false;

		render(<HardwareControlSummary />);

		expect(
			screen.getByRole("button", { name: "Playback page loading" }),
		).toBeDisabled();
		expect(
			screen.queryByRole("button", { name: "Page 9" }),
		).not.toBeInTheDocument();
	});
});

describe("HardwareControlSummary Speed Groups", () => {
	it("shows live learned BPM and never falls back to stale configuration during repair", () => {
		const view = renderWithModals(<HardwareControlSummary />);
		speedRuntimeBpms = [150, 100, 70, 40, 20];
		view.rerender(<HardwareControlSummary />);
		expect(
			screen.getByRole("button", { name: "Speed group A, 150.0 BPM" }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Speed group A, 120.0 BPM" }),
		).toBeNull();
		speedRuntimeReady = false;
		view.rerender(<HardwareControlSummary />);
		expect(
			screen.queryByRole("button", { name: "Speed group A, 150.0 BPM" }),
		).toBeNull();
		expect(
			screen.queryByRole("button", { name: "Speed group A, 120.0 BPM" }),
		).toBeNull();
	});
	it("uses the authoritative Learn action for an ordinary touch activation", async () => {
		server.session = { session_id: "session-a", desk: { id: "desk-a" } };
		server.speedGroup.mockImplementation(async (group: SpeedGroupId) =>
			soundState(group),
		);
		server.speedGroupAction.mockImplementation(async (group: SpeedGroupId) =>
			soundState(group),
		);
		renderWithModals(<HardwareControlSummary />);
		await waitFor(() => expect(server.speedGroup).toHaveBeenCalledTimes(5));

		fireEvent.click(
			screen.getByRole("button", { name: "Speed group A, 120.0 BPM" }),
		);

		await waitFor(() =>
			expect(server.speedGroupAction).toHaveBeenCalledWith(
				"A",
				expect.objectContaining({
					action: "learn",
					captured_at_millis: expect.any(Number),
				}),
			),
		);
		expect(server.setControlTiming).not.toHaveBeenCalled();
	});

	it("opens settings through Shift, hold, and the marked right-click without Learn", async () => {
		server.session = { session_id: "session-a", desk: { id: "desk-a" } };
		server.speedGroup.mockImplementation(async (group: SpeedGroupId) =>
			soundState(group),
		);
		renderWithModals(<HardwareControlSummary />);
		await waitFor(() => expect(server.speedGroup).toHaveBeenCalledTimes(5));
		const speedGroup = screen.getByRole("button", {
			name: "Speed group A, 120.0 BPM",
		});

		fireEvent.click(speedGroup, { shiftKey: true });
		expect(
			screen.getByRole("dialog", { name: "Speed Group A Sound to Light" }),
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("button", { name: "Close Speed Group settings" }),
		);

		vi.useFakeTimers();
		fireEvent.pointerDown(speedGroup);
		act(() => vi.advanceTimersByTime(650));
		fireEvent.pointerUp(speedGroup);
		fireEvent.click(speedGroup);
		expect(
			screen.getByRole("dialog", { name: "Speed Group A Sound to Light" }),
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("button", { name: "Close Speed Group settings" }),
		);
		vi.useRealTimers();

		fireEvent.contextMenu(speedGroup);

		expect(
			screen.getByRole("dialog", { name: "Speed Group A Sound to Light" }),
		).toBeInTheDocument();
		expect(server.speedGroupAction).not.toHaveBeenCalled();
	});
});
