import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { Button, ModalFrame, ModalProvider } from "@tosklight/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandHistoryEntry, SessionResponse } from "../../api/types";
import { registerControlSurfaceTarget } from "../../features/controlSurfaceInteraction/registry";
import { DeskStateDiagnosticsProvider } from "../../features/deskState/DeskStateDiagnosticsState";
import {
	requestSystemControlsTab,
	useRequestedSystemControlsTab,
} from "../../features/deskState/deskStateDiagnostics";
import { ProgrammingInteractionViewProvider } from "../../features/programmingInteraction/ProgrammingInteractionView";
import { ProgrammingInteractionStore } from "../../features/programmingInteraction/store";
import {
	commandChange,
	commandLine,
	DESK_ID,
	FakeProgrammingTransport,
	programmingSnapshot,
	SHOW_ID,
	settleSession,
} from "../../features/programmingInteraction/testFixtures";
import { createCommandLineTestAuthority } from "../../features/programmingInteraction/testing/commandLineTestAuthority";
import { createCommandLineActions as createServerCommandLineActions } from "../../features/server/commandLine";
import type { ServerController } from "../../features/server/model";
import { routeOperatorEvent } from "../../features/server/operatorEventRouting";
import type { ServerState } from "../../features/server/useServerState";
import { CommandLineBar } from "./CommandLineBar";
import { useNumericPadController } from "./numericPad/useNumericPadController";

const activity = vi.hoisted(() => ({
	current: {
		authority: "loading" as "loading" | "normal" | "preload",
		ready: false,
		valueCount: 0,
		pendingValueCount: 0,
	},
}));

const highlight = vi.hoisted(() => ({ active: false }));
const playbackContext = vi.hoisted(() => ({
	desk: { selected_surface_id: "main", command_page: 2 },
	surfaces: {
		main: { name: "Main", page_source: { type: "own", page: 2 } },
		"screen:closed": {
			name: "Screen 1",
			page_source: { type: "own", page: 7 },
		},
	},
}));
vi.mock(
	"../../features/playbackRuntime/PlaybackRuntimeView",
	async (original) => ({
		...(await original<object>()),
		usePlaybackDeskView: () => playbackContext.desk,
	}),
);
vi.mock("../../features/screens/ScreensContext", async (original) => ({
	...(await original<object>()),
	useScreens: () => ({
		surfaces: {
			playback_surfaces: playbackContext.surfaces,
			resolved_pages: { main: 2 },
		},
		updatePlaybackSurface: vi.fn(),
	}),
	useScreensOptional: () => ({
		surfaces: { playback_surfaces: playbackContext.surfaces },
		screens: {
			screens: [{ surface_id: "screen:closed", desired_open: false }],
		},
	}),
}));

const playbackQueue = vi.hoisted(() => ({
	current: null as null | {
		sessionId: string;
		revision: number;
		actions: Array<{
			address: { page: number; position: number };
			controlSource: { surface_id: string; control_id: number };
			action: "go" | "back" | "temporary_on" | "temporary_off";
		}>;
	},
}));

const preloadLifecycle = vi.hoisted(() => ({
	ready: true,
	armed: false,
	active: false,
	pending: false,
	phase: "idle" as const,
	error: null as string | null,
	actions: {
		enter: vi.fn().mockResolvedValue(null),
		go: vi.fn().mockResolvedValue(null),
		clearPending: vi.fn().mockResolvedValue(null),
		release: vi.fn().mockResolvedValue(null),
	},
}));

const soloBridge = vi.hoisted(() => ({
	editor: null as null | {
		selecting: boolean;
		name: string;
		selected: { page: number; position: number }[];
		ready: boolean;
		saving: boolean;
		error: null;
		setName: ReturnType<typeof vi.fn>;
		save: ReturnType<typeof vi.fn>;
		cancel: ReturnType<typeof vi.fn>;
	},
}));
vi.mock("../../features/playbackSolo/PlaybackSoloEditorContext", () => ({
	usePlaybackSoloEditor: () => soloBridge.editor,
}));
const state = {
	midiProfile: false,
	controlMode: "programmer",
	updateArmed: false,
	storeArmed: false,
	shiftArmed: false,
	cueListSetArmed: false,
	playbackSetArmed: false,
	presetSetArmed: false,
	regularNumberShortcuts: true,
	playbackPage: 0,
	playbackPageNames: ["Main"],
	builtIn: null as string | null,
	patchSetArmed: false,
};
const dispatch = vi.fn((action: { type: string; value?: boolean }) => {
	if (action.type === "SET_UPDATE_ARMED")
		state.updateArmed = Boolean(action.value);
	if (action.type === "SET_STORE_ARMED")
		state.storeArmed = Boolean(action.value);
	if (action.type === "SET_SHIFT_ARMED")
		state.shiftArmed = Boolean(action.value);
});
const server = {
	bootstrap: {
		hardware_connected: false,
		active_programmers: [] as Array<{
			session_id: string;
			values?: unknown[];
			group_values?: Record<string, Record<string, unknown>>;
			preload_pending?: unknown[];
			preload_group_pending?: Record<string, Record<string, unknown>>;
			preload_playback_pending?: Array<{
				action: string;
				playback_number: number;
			}>;
		}>,
		frame_rate_hz: 60,
		active_timecode: null as string | null,
	},
	session: { session_id: "session-a" },
	selectedFixtures: [],
	playbacks: null,
	commandLine: "FIXTURE",
	commandTargetMode: "FIXTURE",
	commandLinePristine: true,
	commandHistory: [
		{
			id: "entry-2",
			desk_id: "desk-a",
			session_id: "session-a",
			command: "FIXTURE 2 AT FULL",
			status: "rejected",
			feedback: "Fixture 2 is not patched",
			source: "software",
			at: "2026-07-17T20:00:02Z",
		},
		{
			id: "entry-1",
			desk_id: "desk-a",
			session_id: "session-a",
			command: "FIXTURE 1 AT FULL",
			status: "accepted",
			feedback: "Applied to 1 target(s)",
			source: "osc",
			at: "2026-07-17T20:00:01Z",
		},
	] as readonly CommandHistoryEntry[],
	error: null as string | null,
	status: "connected",
	poolPlaybackAction: vi.fn(),
	setPlaybackPage: vi.fn(),
	executeCommandLine: vi.fn().mockResolvedValue(true),
	setCommandLine: vi.fn((value: string) => {
		server.commandLine = value;
	}),
	resetCommandLine: vi.fn(),
	dismissError: vi.fn(),
};

vi.mock("../../api/ServerContext", () => ({ useServer: () => server }));
vi.mock(
	"../../features/commandHistory/CommandHistoryState",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		useCommandHistory: () => server.commandHistory,
	}),
);
vi.mock("../../features/deskSnapshot/DeskSnapshotState", () => ({
	useBootstrapReady: () => server.bootstrap !== null,
	useFrameRateHz: () => server.bootstrap?.frame_rate_hz ?? null,
	useActiveTimecode: () => server.bootstrap?.active_timecode ?? null,
	useTimecodeClockDetail: () => null,
	useHardwareConnected: () => server.bootstrap?.hardware_connected ?? false,
}));
// This harness exercises the software keypad, not the Playback key authority,
// which owns its own hydration and is covered by useCommandLineShortcuts.test.
vi.mock("./commandLine/playbackShortcutAuthority", () => ({
	usePlaybackShortcutAuthority: () => ({
		ready: false,
		activePage: null,
		pages: [],
		slotPlayback: () => null,
	}),
}));
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ state, dispatch }),
}));
vi.mock("../../features/outputRuntime/OutputRuntimeView", () => ({
	useOutputRuntimeBlackout: () => false,
}));
vi.mock("../../features/highlight/HighlightState", () => ({
	useHighlightSnapshot: () => ({ active: highlight.active }),
}));
vi.mock("../../features/shellStatus/ShellStatusState", () => ({
	useConnectionStatus: () => server.status,
	useServerError: () => server.error,
}));
vi.mock("../../features/shellStatus/ShellStatusActionsProvider", () => ({
	useShellStatusActions: () => ({ dismissError: server.dismissError }),
}));
vi.mock("../../features/programmerValues/useProgrammerValuesActivity", () => ({
	useProgrammerValuesActivity: () => activity.current,
}));
vi.mock(
	"../../features/programmerPreloadPlaybackQueue/ProgrammerPreloadPlaybackQueueView",
	() => ({
		useProgrammerPreloadPlaybackQueueView: () => playbackQueue.current,
	}),
);
vi.mock(
	"../../features/programmerPreloadLifecycle/ProgrammerPreloadLifecycleView",
	() => ({ useProgrammerPreloadLifecycleView: () => preloadLifecycle }),
);

beforeEach(() => {
	server.status = "connected";
	server.bootstrap.hardware_connected = false;
	playbackContext.desk = { selected_surface_id: "main", command_page: 2 };
	vi.useFakeTimers();
	state.updateArmed = false;
	state.storeArmed = false;
	state.shiftArmed = false;
	state.builtIn = null;
	state.patchSetArmed = false;
	state.midiProfile = false;
	state.regularNumberShortcuts = true;
	preloadLifecycle.ready = true;
	preloadLifecycle.armed = false;
	preloadLifecycle.active = false;
	preloadLifecycle.pending = false;
	server.commandLine = "FIXTURE";
	server.bootstrap.active_programmers = [];
	server.bootstrap.active_timecode = null;
	server.error = null;
	requestSystemControlsTab("running");
	activity.current = {
		authority: "loading",
		ready: false,
		valueCount: 0,
		pendingValueCount: 0,
	};
	playbackQueue.current = null;
	highlight.active = false;
	vi.clearAllMocks();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((onResolve) => {
		resolve = onResolve;
	});
	return { promise, resolve };
}

function RequestedSystemControlsTab() {
	return (
		<output aria-label="Requested system controls tab">
			{useRequestedSystemControlsTab()}
		</output>
	);
}

describe("scoped command-line integration", () => {
	function oscEscape(deskId: string, action = "escape") {
		routeOperatorEvent(
			{
				type: "operator_notification",
				notification: {
					type: "desk_action",
					revision: 1,
					notification: {
						action,
						desk_id: deskId,
						session_id: "attached-osc-session",
						path: "desk",
						request_id: null,
						control: null,
						value: null,
					},
				},
			},
			{ session_id: "session-a", desk: { id: DESK_ID } } as SessionResponse,
			{} as ServerState,
		);
	}

	it.each([
		"storeArmed",
		"updateArmed",
	] as const)("OSC Escape leaves %s through the mounted shared command owner", async (armed) => {
		server.bootstrap.hardware_connected = true;
		state[armed] = true;
		const authority = createCommandLineTestAuthority({
			deskId: DESK_ID,
			text: armed === "storeArmed" ? "RECORD " : "UPDATE PBK 3.5",
		});
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);
		act(() => oscEscape("other-desk"));
		await act(authority.settle);
		expect(state[armed]).toBe(true);
		expect(authority.writes).toHaveLength(0);
		act(() => oscEscape(DESK_ID));
		await act(authority.settle);
		expect(state[armed]).toBe(false);
		expect(authority.store.getSnapshot().commandLine?.text).toBe("FIXTURE");
		expect(authority.writes).toHaveLength(1);
		expect(authority.store.getSnapshot().selection?.selected).toEqual([]);
	});

	it("OSC Escape retains active FileManager ownership instead of clearing the programmer", async () => {
		state.storeArmed = true;
		const authority = createCommandLineTestAuthority({
			deskId: DESK_ID,
			text: "RECORD ",
		});
		const handle = vi.fn();
		const unregister = registerControlSurfaceTarget({
			id: "test-active-files",
			priority: 100,
			accepts: (intent) =>
				intent.type === "file_operation_key" && intent.action === "escape",
			handle,
		});
		try {
			render(authority.wrap(<CommandLineBar />));
			await act(authority.settle);
			act(() => oscEscape(DESK_ID));
			await act(authority.settle);
			expect(handle).toHaveBeenCalledTimes(1);
			expect(state.storeArmed).toBe(true);
			expect(authority.writes).toHaveLength(0);
		} finally {
			unregister();
		}
	});

	it.each([
		true,
		false,
	])("OSC Escape respects an active modal's escape policy %s", async (canClose) => {
		server.bootstrap.hardware_connected = true;
		state.storeArmed = true;
		const close = vi.fn();
		const authority = createCommandLineTestAuthority({
			deskId: DESK_ID,
			text: "RECORD ",
		});
		render(
			authority.wrap(
				<ModalProvider>
					<CommandLineBar />
					<ModalFrame
						title="Owned test modal"
						ariaLabel="Owned test modal"
						onClose={close}
						policy={{ escape: canClose }}
					>
						<p>Owned modal content</p>
					</ModalFrame>
				</ModalProvider>,
			),
		);
		await act(authority.settle);
		act(() => oscEscape(DESK_ID));
		await act(authority.settle);
		expect(close).toHaveBeenCalledTimes(canClose ? 1 : 0);
		expect(state.storeArmed).toBe(true);
		expect(authority.writes).toHaveLength(0);
	});

	it.each([
		"touch",
		"keyboard",
	])("leaves armed Record using ordinary Escape from %s", (source) => {
		state.storeArmed = true;
		render(<CommandLineBar />);
		if (source === "touch")
			fireEvent.click(screen.getByRole("button", { name: "ESC" }));
		else fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_STORE_ARMED",
			value: false,
		});
		expect(state.storeArmed).toBe(false);
	});
	it("does not turn an unrelated failed request into programmer feedback", () => {
		server.error = "CITP discovery request failed";
		render(<CommandLineBar />);
		expect(
			screen.getByRole("textbox", { name: "Command line" }),
		).not.toHaveClass("error");
		expect(screen.queryByText("CITP discovery request failed")).toBeNull();
	});

	it("clears current local command feedback on edit without deleting rejection history", () => {
		render(<CommandLineBar />);
		fireEvent(
			window,
			new CustomEvent("light:command-error", {
				detail: "Command revision changed on another surface",
			}),
		);
		expect(screen.getByRole("textbox", { name: "Command line" })).toHaveClass(
			"error",
		);
		fireEvent(window, new CustomEvent("light:command-error", { detail: null }));
		expect(
			screen.getByRole("textbox", { name: "Command line" }),
		).not.toHaveClass("error");
		expect(
			screen.queryByText("Command revision changed on another surface"),
		).toBeNull();
		expect(server.commandHistory.length).toBeGreaterThan(0);
	});
	it("marks a rejected command locally without turning it into a Desk State warning", () => {
		render(
			<>
				<CommandLineBar />
				<RequestedSystemControlsTab />
			</>,
		);

		fireEvent(
			window,
			new CustomEvent("light:command-error", {
				detail: "Fixture 17 is not patched. Patch it and retry.",
			}),
		);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Fixture 17 is not patched. Patch it and retry.",
		);
		expect(screen.getByRole("textbox", { name: "Command line" })).toHaveClass(
			"error",
		);
		expect(screen.queryByLabelText(/Desk State needs attention/u)).toBeNull();
		expect(
			screen.getByLabelText("Requested system controls tab"),
		).toHaveTextContent("running");
	});

	it("opens current duplicate output diagnostics on the exact Desk state tab", async () => {
		render(
			<DeskStateDiagnosticsProvider
				enabled
				outputRoutes={[]}
				pollMilliseconds={60_000}
				readDiagnostics={async () =>
					({
						outputRoutes: [
							{
								protocol: "art_net",
								universe: 7,
								destination: "10.0.0.17:6454",
								enabled: true,
							},
							{
								protocol: "art_net",
								universe: 7,
								destination: "10.0.0.17:6454",
								enabled: true,
							},
						],
					}) as never
				}
			>
				<CommandLineBar />
				<RequestedSystemControlsTab />
			</DeskStateDiagnosticsProvider>,
		);
		await act(async () => await Promise.resolve());

		fireEvent.click(
			screen.getByRole("button", {
				name: /Desk State needs attention: Duplicate output/u,
			}),
		);
		expect(
			screen.getByLabelText("Requested system controls tab"),
		).toHaveTextContent("desk-state");
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "systemControlsOpen",
			value: true,
		});
	});
	it("renders optimistic edits and waits for the revisioned write before Enter", async () => {
		const store = new ProgrammingInteractionStore();
		const transport = new FakeProgrammingTransport();
		const pendingWrite = deferred<ReturnType<typeof commandLine>>();
		const replaceCommandLine = vi.fn(() => pendingWrite.promise);
		const loadSnapshot = vi
			.fn()
			.mockResolvedValueOnce(programmingSnapshot())
			.mockResolvedValueOnce(
				programmingSnapshot({ sequence: 12, command: commandLine(3) }),
			);
		render(
			<ProgrammingInteractionViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				store={store}
				transport={transport}
				loadSnapshot={loadSnapshot}
				replaceCommandLine={replaceCommandLine}
				executeCommand={({ command, target, pristine }) =>
					server.executeCommandLine(command, { target, pristine })
				}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>,
		);
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });

		fireEvent.change(input, { target: { value: "FIXTURE 1" } });
		expect(input).toHaveValue("FIXTURE 1");
		expect(replaceCommandLine).toHaveBeenCalledWith(DESK_ID, "FIXTURE 1", 1);
		expect(server.setCommandLine).not.toHaveBeenCalled();

		fireEvent.keyDown(input, { key: "Enter" });
		expect(server.executeCommandLine).not.toHaveBeenCalled();
		await act(async () => {
			pendingWrite.resolve(commandLine(2, "FIXTURE 1"));
			await settleSession();
		});

		expect(server.executeCommandLine).toHaveBeenCalledWith("FIXTURE 1", {
			target: "FIXTURE",
			pristine: false,
		});
		expect(input).toHaveValue("FIXTURE");
	});

	it("observes remote Record and Preload inspection without echoing a key", async () => {
		const authority = createCommandLineTestAuthority({ deskId: DESK_ID, text: "RECORD " });
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);
		expect(state.storeArmed).toBe(true);
		act(() => oscEscape(DESK_ID, "preload-inspect"));
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL", modal: "preloadStoreOpen", value: true,
		});
		expect(authority.writes).toHaveLength(0);
	});

	it("renders an authoritative OSC command event without a legacy write", async () => {
		const store = new ProgrammingInteractionStore();
		const transport = new FakeProgrammingTransport();
		render(
			<ProgrammingInteractionViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				store={store}
				transport={transport}
				loadSnapshot={async () => programmingSnapshot()}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>,
		);
		await act(settleSession);

		act(() =>
			transport.emit({
				type: "event",
				sequence: 12,
				correlationId: null,
				change: commandChange({ revision: 2, text: "FIXTURE 12" }),
			}),
		);

		expect(screen.getByRole("textbox", { name: "Command line" })).toHaveValue(
			"FIXTURE 12",
		);
		expect(server.setCommandLine).not.toHaveBeenCalled();
	});

	it.each([
		"touch",
		"authoritative hardware",
		"no new edit",
	] as const)("preserves the command target after completion and %s input", async (source) => {
		let projection = commandLine(1, "FIXTURE 101");
		const transport = new FakeProgrammingTransport();
		const executeCommand = vi.fn(async () => {
			projection = commandLine(projection.revision + 1, "FIXTURE");
			return true;
		});
		function PlaybackKey() {
			const numericPad = useNumericPadController();
			return <Button onClick={() => numericPad.press("PLAYBACK")}>PBK</Button>;
		}
		render(
			<ProgrammingInteractionViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				store={new ProgrammingInteractionStore()}
				transport={transport}
				loadSnapshot={async () => programmingSnapshot({ command: projection })}
				replaceCommandLine={async (_deskId, value, revision) => {
					projection = commandLine(revision + 1, value);
					return projection;
				}}
				executeCommand={executeCommand}
			>
				<PlaybackKey />
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>,
		);
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(window, { key: "Enter", code: "Enter" });
		await act(settleSession);
		expect(input).toHaveClass("completed");
		if (source === "touch") {
			fireEvent.click(screen.getByRole("button", { name: "PBK" }));
			await act(settleSession);
		} else if (source === "authoritative hardware") {
			projection = commandLine(projection.revision + 1, "PBK");
			act(() =>
				transport.emit({
					type: "event",
					sequence: 12,
					correlationId: null,
					change: commandChange({ revision: projection.revision, text: "PBK" }),
				}),
			);
		}
		if (source !== "no new edit") {
			expect(input).toHaveValue("PBK");
			expect(input).not.toHaveClass("completed");
		}
		for (const digit of ["3", "0", "1"]) {
			fireEvent.keyDown(window, { key: digit, code: `Digit${digit}` });
			await act(settleSession);
		}
		const entered = source === "no new edit" ? "F301" : "PBK 301";
		expect(input).toHaveValue(entered);
		fireEvent.keyDown(window, { key: "Enter", code: "Enter" });
		await act(settleSession);
		expect(executeCommand).toHaveBeenLastCalledWith({
			command: entered,
			target: "FIXTURE",
			pristine: false,
		});
	});

	it("keeps parser rejection out of history and retires feedback after the next successful execution", async () => {
		const command = "FIXTUREPBK4.301";
		const feedback = "fixture number is invalid";
		let accepted = false;
		render(
			<ProgrammingInteractionViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				store={new ProgrammingInteractionStore()}
				transport={new FakeProgrammingTransport()}
				loadSnapshot={async () =>
					programmingSnapshot({
						command: commandLine(
							accepted ? 2 : 1,
							accepted ? "FIXTURE" : command,
						),
					})
				}
				replaceCommandLine={async (_deskId, value, revision) =>
					commandLine(revision + 1, value)
				}
				executeCommand={async () => {
					if (!accepted)
						window.dispatchEvent(
							new CustomEvent("light:command-error", { detail: feedback }),
						);
					return accepted;
				}}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>,
		);
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		expect(input).toHaveValue(command);
		expect(input).toHaveClass("rejected");
		expect(screen.getByRole("alert")).toHaveTextContent(feedback);
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).toBeNull();

		accepted = true;
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		expect(input).toHaveValue("FIXTURE");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).toBeNull();
	});

	it.each([
		["FIXTURE 2 THRU 3 + 1 AT NOPE", "level must be a percentage or FULL"],
		["GROUP 100 DIV 2 OFFSET 2", "OFFSET must be smaller than DIV"],
		["FIXTURE 1 AT POSITION X DIV 30", "Pan requires a number"],
	])("retains rejected input with a local toast: %s", async (command, feedback) => {
		const store = new ProgrammingInteractionStore();
		const transport = new FakeProgrammingTransport();
		render(
			<ProgrammingInteractionViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				store={store}
				transport={transport}
				loadSnapshot={async () =>
					programmingSnapshot({ command: commandLine(1, command) })
				}
				replaceCommandLine={async (_deskId, value, revision) =>
					commandLine(revision + 1, value)
				}
				executeCommand={async () => {
					window.dispatchEvent(
						new CustomEvent("light:command-error", { detail: feedback }),
					);
					return false;
				}}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>,
		);
		await act(settleSession);

		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);

		expect(input).toHaveValue(command);
		expect(screen.getByText(feedback)).toBeInTheDocument();
		expect(input).toHaveClass("rejected");
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).toBeNull();
		expect(screen.getByRole("alert")).toHaveClass("command-feedback-toast");
		act(() => vi.advanceTimersByTime(600));
		expect(input).not.toHaveClass("error");
		expect(input).toHaveClass("rejected");
		act(() => vi.advanceTimersByTime(2000));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(input).toHaveValue(command);
	});
});

describe("Shift+Record Update gestures", () => {
	it("uses scoped recordable values and playback queue without stale bootstrap", () => {
		server.bootstrap.active_programmers = [
			{
				session_id: "session-a",
				values: [{}, {}, {}, {}],
				preload_pending: [{}, {}, {}, {}],
				preload_group_pending: { front: { intensity: {}, pan: {} } },
				preload_playback_pending: [{ action: "go", playback_number: 4 }],
			},
		];
		activity.current = {
			authority: "preload",
			ready: true,
			valueCount: 2,
			pendingValueCount: 2,
		};
		playbackQueue.current = {
			sessionId: "user-a",
			revision: 3,
			actions: [
				{
					address: { page: 1, position: 4 },
					action: "go",
					controlSource: { surface_id: "virtual:test", control_id: 4 },
				},
				{
					address: { page: 1, position: 7 },
					action: "back",
					controlSource: { surface_id: "virtual:test", control_id: 7 },
				},
				{
					address: { page: 1, position: 8 },
					action: "temporary_on",
					controlSource: { surface_id: "virtual:test", control_id: 8 },
				},
				{
					address: { page: 1, position: 9 },
					action: "temporary_off",
					controlSource: { surface_id: "virtual:test", control_id: 9 },
				},
			],
		};
		preloadLifecycle.armed = true;

		const { rerender } = render(<CommandLineBar />);

		expect(screen.getByRole("button", { name: "PRELOAD GO" })).toHaveAttribute(
			"title",
			"Pending Preload: PROG 2 · GO 1.4 · GO MINUS 1.7 · TEMP ON 1.8 · TEMP OFF 1.9",
		);
		expect(screen.queryByText(/PROG 6/)).not.toBeInTheDocument();

		preloadLifecycle.armed = false;
		activity.current = {
			authority: "loading",
			ready: false,
			valueCount: 0,
			pendingValueCount: 0,
		};
		rerender(<CommandLineBar />);
		expect(screen.getByRole("button", { name: "REC" })).toHaveClass(
			"record-empty",
		);

		activity.current = {
			authority: "normal",
			ready: true,
			valueCount: 1,
			pendingValueCount: 0,
		};
		rerender(<CommandLineBar />);
		expect(screen.getByRole("button", { name: "REC" })).toHaveClass(
			"record-ready",
		);
	});

	it("opens bounded desk history without changing or executing the unfinished command", async () => {
		server.commandLine = "FIXTURE 7 AT";
		const authority = createCommandLineTestAuthority({ text: "FIXTURE 7 AT" });
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);

		fireEvent.click(screen.getByRole("textbox", { name: "Command line" }));
		const panel = screen.getByRole("dialog", { name: "Command line history" });
		expect(panel).toHaveTextContent("FIXTURE 2 AT FULL");
		expect(panel).toHaveTextContent("Rejected");
		expect(panel).toHaveTextContent("FIXTURE 1 AT FULL");
		expect(panel).toHaveTextContent("Accepted");
		expect(authority.store.getSnapshot().commandLine?.text).toBe(
			"FIXTURE 7 AT",
		);
		expect(server.executeCommandLine).not.toHaveBeenCalled();

		fireEvent.click(screen.getAllByRole("button", { name: "Reuse" })[1]);
		await act(authority.settle);
		expect(authority.writes).toEqual([
			{
				deskId: authority.deskId,
				text: "FIXTURE 1 AT FULL",
				expectedRevision: 1,
			},
		]);
		expect(server.setCommandLine).not.toHaveBeenCalled();
		expect(server.executeCommandLine).not.toHaveBeenCalled();
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).not.toBeInTheDocument();
	});

	it("closes history with Escape or outside pointer input without clearing the command", async () => {
		server.commandLine = "GROUP 3 AT";
		const authority = createCommandLineTestAuthority({ text: "GROUP 3 AT" });
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);
		const input = screen.getByRole("textbox", { name: "Command line" });

		fireEvent.click(input);
		fireEvent.keyDown(window, { key: "Escape" });
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).not.toBeInTheDocument();
		expect(authority.store.getSnapshot().commandLine?.text).toBe("GROUP 3 AT");

		fireEvent.click(input);
		fireEvent.pointerDown(
			screen.getByRole("button", { name: /Open Running & Output/ }),
		);
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).not.toBeInTheDocument();
		expect(authority.store.getSnapshot().commandLine?.text).toBe("GROUP 3 AT");
		expect(authority.writes).toHaveLength(0);
	});

	it("uses gray for no timecode and blue only for a present timecode", () => {
		const { rerender } = render(<CommandLineBar />);
		expect(
			screen.getByText("No Timecode").closest(".timecode-status"),
		).toHaveClass("timecode-idle");

		server.bootstrap.active_timecode = "01:02:03:04";
		rerender(<CommandLineBar />);
		expect(screen.getByText("01:02:03:04")).toHaveClass("timecode-active");
	});

	it("replaces the DMX rate with the active Highlight indicator", () => {
		highlight.active = true;
		render(<CommandLineBar />);

		expect(screen.getByText("DMX · Highlight")).toHaveClass("highlight-status");
		expect(screen.queryByText("DMX 60Hz")).not.toBeInTheDocument();
	});

	it("keeps the command-to-REC/Preload space free of Highlight status panels in both layouts", () => {
		const { container, rerender } = render(<CommandLineBar />);
		const assertNoHighlightPanel = () => {
			const commandField = container.querySelector(".command-field");
			const recordPreload = container.querySelector(".command-record-preload");
			expect(commandField?.nextElementSibling).toBe(recordPreload);
			expect(
				container.querySelector('[aria-label="Highlight status"]'),
			).not.toBeInTheDocument();
			expect(
				container.querySelector(
					".highlight-feedback,.command-highlight-feedback",
				),
			).not.toBeInTheDocument();
		};
		assertNoHighlightPanel();

		state.midiProfile = true;
		rerender(<CommandLineBar />);
		assertNoHighlightPanel();
	});

	it.each(["patch", "presets", "cuelists"])("routes Home through the selected %s SET target", (target) => {
		state.builtIn = target;
		const set = vi.fn();
		const release = registerControlSurfaceTarget({
			id: target,
			priority: 100,
			accepts: ({ type }) => type === "set",
			handle: set,
		});
		render(<CommandLineBar />);

		fireEvent.keyDown(window, { code: "Home", key: "Home" });

		expect(set).toHaveBeenCalledOnce();
		expect(set.mock.calls[0][0]).toEqual({
			type: "set",
			source: "keyboard",
		});
		expect(server.setCommandLine).not.toHaveBeenCalled();
		release();
	});

	it.each(["Digit2", "Numpad2"])("opens the same Color family from shifted %s", async (code) => {
		const authority = createCommandLineTestAuthority();
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);
		fireEvent.keyDown(window, { key: code === "Digit2" ? '"' : "2", code, shiftKey: true });
		await act(authority.settle);
		expect(authority.store.getSnapshot().commandLine?.text).toBe("COLOR");
	});

	it("drops pending Record and Preload gestures on a lost connection", () => {
		const view = render(<CommandLineBar />);
		fireEvent.keyDown(window, { code: "End", key: "End" });
		fireEvent.keyDown(window, { code: "Backquote", key: "^" });
		server.status = "offline";
		view.rerender(<CommandLineBar />);
		server.status = "connected";
		view.rerender(<CommandLineBar />);
		act(() => vi.advanceTimersByTime(2700));
		fireEvent.keyUp(window, { code: "End", key: "End" });
		fireEvent.keyUp(window, { code: "Backquote", key: "^" });
		expect(dispatch).not.toHaveBeenCalledWith(
			expect.objectContaining({ type: "SET_MODAL", value: true }),
		);
		expect(preloadLifecycle.actions.enter).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.go).not.toHaveBeenCalled();
		expect(state.storeArmed).toBe(false);
	});

	it("disables the complete software keyboard shortcut layer", () => {
		state.builtIn = "patch";
		state.regularNumberShortcuts = false;
		const set = vi.fn();
		render(
			<>
				<Button data-keypad-key="SET" onClick={set}>
					SET target
				</Button>
				<CommandLineBar />
			</>,
		);

		fireEvent.keyDown(window, { code: "Home", key: "Home" });
		fireEvent.keyDown(window, {
			code: "Delete",
			key: "Delete",
			shiftKey: true,
		});

		expect(set).not.toHaveBeenCalled();
		expect(dispatch).not.toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "systemControlsOpen",
			value: true,
		});
		expect(server.setCommandLine).not.toHaveBeenCalled();
	});

	it.each([
		false,
		true,
	])("clears pending Preload on unlatched physical Shift-click (hardware=%s)", async (hardware) => {
		server.bootstrap.hardware_connected = hardware;
		preloadLifecycle.armed = true;
		preloadLifecycle.pending = true;
		state.shiftArmed = false;
		render(<CommandLineBar />);
		const button = screen.getByRole("button", { name: "PRELOAD GO" });
		await act(async () => {
			fireEvent.pointerDown(button, { shiftKey: true });
			fireEvent.pointerUp(button, { shiftKey: true });
			fireEvent.click(button, { shiftKey: true });
		});
		expect(preloadLifecycle.actions.clearPending).toHaveBeenCalledOnce();
		expect(preloadLifecycle.actions.go).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.enter).not.toHaveBeenCalled();
		server.bootstrap.hardware_connected = false;
	});

	it.each([
		false,
		true,
	])("preserves plain GO and latched Shift clear (hardware=%s)", async (hardware) => {
		server.bootstrap.hardware_connected = hardware;
		preloadLifecycle.armed = true;
		preloadLifecycle.pending = true;
		const mounted = render(<CommandLineBar />);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "PRELOAD GO" }));
		});
		expect(preloadLifecycle.actions.go).toHaveBeenCalledOnce();
		expect(preloadLifecycle.actions.clearPending).not.toHaveBeenCalled();
		state.shiftArmed = true;
		mounted.rerender(<CommandLineBar />);
		await act(async () => {
			fireEvent.click(
				screen.getByRole("button", {
					name: "PRELOAD GO, Shift: CLEAR PRELOAD",
				}),
			);
		});
		expect(preloadLifecycle.actions.clearPending).toHaveBeenCalledOnce();
		expect(preloadLifecycle.actions.go).toHaveBeenCalledOnce();
		expect(preloadLifecycle.actions.enter).not.toHaveBeenCalled();
	});

	it.each([
		false,
		true,
	])("holds Preload to inspect without GO or clear (Shift=%s)", (shiftKey) => {
		preloadLifecycle.armed = true;
		render(<CommandLineBar />);
		const button = screen.getByRole("button", { name: "PRELOAD GO" });
		fireEvent.pointerDown(button, { shiftKey });
		act(() => vi.advanceTimersByTime(1200));
		fireEvent.pointerUp(button, { shiftKey });
		fireEvent.click(button, { shiftKey });
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "preloadStoreOpen",
			value: true,
		});
		expect(preloadLifecycle.actions.go).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.clearPending).not.toHaveBeenCalled();
		expect(preloadLifecycle.actions.enter).not.toHaveBeenCalled();
	});

	it("keeps single, second-press, and long-press software gestures mutually exclusive", async () => {
		const menu = vi.fn();
		const settings = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "update-test",
			priority: 1,
			accepts: ({ type }) =>
				type === "update_target_menu" || type === "update_settings",
			handle: (intent) =>
				intent.type === "update_target_menu" ? menu() : settings(),
		});
		state.shiftArmed = true;
		const authority = createCommandLineTestAuthority();
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);
		const record = screen.getByRole("button", {
			name: "REC, Shift: UPDATE",
		});
		expect(record).toHaveTextContent("RECUPDATE");

		fireEvent.pointerDown(record);
		fireEvent.pointerUp(record);
		fireEvent.click(record);
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_UPDATE_ARMED",
			value: true,
		});
		await act(authority.settle);
		expect(authority.writes).toEqual([
			{
				deskId: authority.deskId,
				text: "UPDATE ",
				expectedRevision: 1,
			},
		]);
		expect(server.setCommandLine).not.toHaveBeenCalled();
		expect(menu).not.toHaveBeenCalled();

		fireEvent.pointerDown(record);
		fireEvent.pointerUp(record);
		fireEvent.click(record);
		expect(menu).toHaveBeenCalledTimes(1);

		state.updateArmed = false;
		fireEvent.pointerDown(record);
		vi.advanceTimersByTime(2500);
		fireEvent.pointerUp(record);
		fireEvent.click(record);
		expect(settings).toHaveBeenCalledTimes(1);
		expect(
			dispatch.mock.calls.filter(
				([action]) =>
					action.type === "SET_UPDATE_ARMED" && action.value === true,
			),
		).toHaveLength(1);

		release();
	});

	it("uses the same exclusive gestures for Shift+End on a software-only desk", async () => {
		const menu = vi.fn();
		const settings = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "update-test",
			priority: 1,
			accepts: ({ type }) =>
				type === "update_target_menu" || type === "update_settings",
			handle: (intent) =>
				intent.type === "update_target_menu" ? menu() : settings(),
		});
		const authority = createCommandLineTestAuthority();
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);

		fireEvent.keyDown(window, { code: "End", key: "End", shiftKey: true });
		vi.advanceTimersByTime(100);
		fireEvent.keyUp(window, { code: "End", key: "End", shiftKey: true });
		expect(state.updateArmed).toBe(true);
		await act(authority.settle);
		expect(authority.writes).toEqual([
			{
				deskId: authority.deskId,
				text: "UPDATE ",
				expectedRevision: 1,
			},
		]);

		fireEvent.keyDown(window, { code: "End", key: "End", shiftKey: true });
		fireEvent.keyUp(window, { code: "End", key: "End", shiftKey: true });
		expect(menu).toHaveBeenCalledTimes(1);

		state.updateArmed = false;
		fireEvent.keyDown(window, { code: "End", key: "End", shiftKey: true });
		vi.advanceTimersByTime(2500);
		fireEvent.keyUp(window, { code: "End", key: "End", shiftKey: true });
		expect(settings).toHaveBeenCalledTimes(1);
		expect(state.updateArmed).toBe(false);

		release();
	});

	it("opens Record Settings after the documented unshifted hold", async () => {
		const authority = createCommandLineTestAuthority();
		render(authority.wrap(<CommandLineBar />));
		await act(authority.settle);
		const record = screen.getByRole("button", { name: "REC" });

		fireEvent.pointerDown(record);
		vi.advanceTimersByTime(2500);
		fireEvent.pointerUp(record);
		fireEvent.click(record);
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "storeSettingsOpen",
			value: true,
		});

		dispatch.mockClear();
		fireEvent.keyDown(window, { code: "End", key: "End" });
		vi.advanceTimersByTime(2500);
		fireEvent.keyUp(window, { code: "End", key: "End" });
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "storeSettingsOpen",
			value: true,
		});
	});
});

describe("shared command rejection presentation", () => {
	it.each(["F4", "FIXTURE"])("retains an actual software keypad rejection through writer reconciliation until attached %s", async next => {
		let projection = commandLine(1, "G999AT50", "GROUP");
		const store = new ProgrammingInteractionStore();
		const transport = new FakeProgrammingTransport();
		const executeRequest = vi.fn(async () => { throw new Error("No Selection"); });
		const replace = vi.fn();
		const actions = createServerCommandLineActions({
			api: { programming: { executeCommandLine: executeRequest } },
			programmingInteractionStore: store,
			commandLine: projection.text,
			commandLinePristine: false,
			commandLineEpoch: { current: 0 },
			commandLineWrite: { current: Promise.resolve() },
			commandTargetModeRef: { current: "GROUP" },
			setCommandTargetMode: vi.fn(),
		} as unknown as ServerController);
		function KeypadEnter() {
			const keypad = useNumericPadController();
			return <Button onClick={() => keypad.press("ENT")}>Keypad Enter</Button>;
		}
		render(<ProgrammingInteractionViewProvider showId={SHOW_ID} deskId={DESK_ID}
			store={store} transport={transport}
			loadSnapshot={async () => programmingSnapshot({ command: { ...projection, revision: ++projection.revision } })}
			replaceCommandLine={replace}
			executeCommand={({ command, target, pristine }) => actions.executeCommandLine(command, { target, pristine })}>
			<KeypadEnter /><CommandLineBar />
		</ProgrammingInteractionViewProvider>);
		await act(settleSession);
		fireEvent.click(screen.getByRole("button", { name: "Keypad Enter" }));
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		expect(executeRequest).toHaveBeenCalledTimes(1);
		expect(executeRequest).toHaveBeenCalledWith("G999AT50");
		expect(input).toHaveValue("G999AT50");
		expect(input).toHaveClass("rejected");
		expect(input).toHaveClass("error");
		expect(screen.getByRole("alert")).toHaveTextContent("No Selection");
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		act(() => vi.advanceTimersByTime(2600));
		expect(input).toHaveValue("G999AT50");
		expect(input).toHaveClass("rejected");
		expect(input).not.toHaveClass("error");
		expect(screen.queryByRole("alert")).toBeNull();
		projection = commandLine(projection.revision + 1, next);
		act(() => transport.emit({ type: "event", sequence: 20, correlationId: null,
			change: commandChange({ revision: projection.revision, text: next }) }));
		expect(input).toHaveValue(next);
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(replace).not.toHaveBeenCalled();
	});

	it("suppresses an actual keypad transport rejection after its authority epoch retires", async () => {
		const gate = deferred<boolean>();
		const store = new ProgrammingInteractionStore();
		const replace = vi.fn();
		const executeRequest = vi.fn(async () => { await gate.promise; throw new Error("No Selection"); });
		const actions = createServerCommandLineActions({
			api: { programming: { executeCommandLine: executeRequest } },
			programmingInteractionStore: store,
			commandLine: "G999AT50", commandLinePristine: false,
			commandLineEpoch: { current: 0 }, commandLineWrite: { current: Promise.resolve() },
			commandTargetModeRef: { current: "GROUP" }, setCommandTargetMode: vi.fn(),
		} as unknown as ServerController);
		function KeypadEnter() {
			const keypad = useNumericPadController();
			return <Button onClick={() => keypad.press("ENT")}>Keypad Enter</Button>;
		}
		render(<ProgrammingInteractionViewProvider showId={SHOW_ID} deskId={DESK_ID}
			store={store} transport={null}
			loadSnapshot={async () => programmingSnapshot({ command: commandLine(1, "G999AT50", "GROUP") })}
			replaceCommandLine={replace}
			executeCommand={({ command, target, pristine }) => actions.executeCommandLine(command, { target, pristine })}>
			<KeypadEnter /><CommandLineBar />
		</ProgrammingInteractionViewProvider>);
		await act(settleSession);
		fireEvent.click(screen.getByRole("button", { name: "Keypad Enter" }));
		await act(settleSession);
		expect(executeRequest).toHaveBeenCalledTimes(1);
		act(() => {
			store.reset(SHOW_ID, DESK_ID, "replacement-authority");
			store.installSnapshot(programmingSnapshot({ command: commandLine(1, "F4") }));
		});
		await act(async () => { gate.resolve(false); await settleSession(); });
		act(() => vi.advanceTimersByTime(1));
		const input = screen.getByRole("textbox", { name: "Command line" });
		expect(input).toHaveValue("F4");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		expect(replace).not.toHaveBeenCalled();
	});
	function mountedAuthority(text = "DELETE GROUP 991", executeCommand?: () => Promise<boolean>, readText?: () => string) {
		const transport = new FakeProgrammingTransport();
		const replace = vi.fn();
		const store = new ProgrammingInteractionStore();
		const view = () => (
			<ProgrammingInteractionViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				store={store}
				transport={transport}
				loadSnapshot={loadSnapshot}
				replaceCommandLine={replace}
				executeCommand={executeCommand}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>
		);
		let snapshotRevision = 0;
		const loadSnapshot = async () => programmingSnapshot({
			command: commandLine(++snapshotRevision, readText?.() ?? text)
		});
		const mounted = render(view());
		let sequence = 10;
		const edit = (text: string, revision: number) => act(() => transport.emit({
			type: "event",
			sequence: ++sequence,
			correlationId: null,
			change: commandChange({
				revision,
				text
			})
		}));
		return {
			...mounted,
			store,
			replace,
			edit,
			view
		};
	}
	it.each(["rejected", "reset"])("keeps an unlabelled operator rejection through %s execution reconciliation without opening diagnostics", async reconciliation => {
		const outcome = deferred<boolean>();
		const execute = vi.fn(() => outcome.promise);
		const invalid = "FIXTURE 2 THRU 3 + 1 AT NOPE";
		let authoritative = invalid;
		const authority = mountedAuthority(invalid, execute, () => authoritative);
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		expect(execute).toHaveBeenCalledTimes(1);
		fireEvent(window, new CustomEvent("light:command-error", {
			detail: { message: "level must be a percentage or FULL", kind: "operator" }
		}));
		if (reconciliation === "reset") authoritative = "FIXTURE";
		await act(async () => { outcome.resolve(false); await settleSession(); });
		expect(input).toHaveValue(invalid);
		expect(input).toHaveClass("rejected");
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		expect(screen.getByRole("alert")).toHaveTextContent("level must be a percentage or FULL");
		act(() => vi.advanceTimersByTime(2600));
		expect(input).toHaveValue(invalid);
		expect(input).toHaveClass("rejected");
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		expect(authority.replace).not.toHaveBeenCalled();
		authority.edit("F4", 3);
		expect(input).toHaveValue("F4");
		expect(input).not.toHaveClass("rejected");
	});
	it("does not replace dismissed operator feedback with diagnostics when a real attached edit precedes the failed result", async () => {
		const outcome = deferred<boolean>();
		let authoritative = "FIXTURE 2 THRU 3 + 1 AT NOPE";
		const authority = mountedAuthority(authoritative, () => outcome.promise, () => authoritative);
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		fireEvent(window, new CustomEvent("light:command-error", {
			detail: { message: "level must be a percentage or FULL", kind: "operator" }
		}));
		authoritative = "F4";
		authority.edit(authoritative, 2);
		await act(async () => { outcome.resolve(false); await settleSession(); });
		expect(input).toHaveValue("F4");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		expect(authority.replace).not.toHaveBeenCalled();
	});
	it.each([false, true])("retains real execution diagnostics when feedback was reported: %s", async reported => {
		const outcome = deferred<boolean>();
		const authority = mountedAuthority("FIXTURE 1", () => outcome.promise);
		await act(settleSession);
		fireEvent.keyDown(screen.getByRole("textbox", { name: "Command line" }), { key: "Enter" });
		await act(settleSession);
		if (reported) fireEvent(window, new CustomEvent("light:command-error", {
			detail: { message: "Invalid server response\ndiagnostic detail", kind: "unexpected" }
		}));
		await act(async () => { outcome.resolve(false); await settleSession(); });
		expect(screen.getByRole("dialog", { name: "Command line history" })).toBeInTheDocument();
		if (reported) expect(screen.getByRole("alert")).toHaveTextContent("diagnostic detail");
		else expect(screen.getByRole("alert")).toHaveTextContent("The command could not be executed.");
		expect(authority.replace).not.toHaveBeenCalled();
	});
	it.each([false, true])("isolates a new writer from an old pending execution when new feedback is reported: %s", async reported => {
		const oldOutcome = deferred<boolean>(), newOutcome = deferred<boolean>();
		const oldExecute = vi.fn(() => oldOutcome.promise), newExecute = vi.fn(() => newOutcome.promise);
		const stores = [new ProgrammingInteractionStore(), new ProgrammingInteractionStore()];
		const replace = vi.fn();
		const view = (index: number) => (
			<ProgrammingInteractionViewProvider
				showId={index ? "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" : SHOW_ID}
				deskId={DESK_ID}
				store={stores[index]}
				transport={null}
				loadSnapshot={async () => programmingSnapshot({ command: commandLine(1, `FIXTURE ${index + 1}`) })}
				replaceCommandLine={replace}
				executeCommand={index ? newExecute : oldExecute}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>
		);
		const mounted = render(view(0));
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		fireEvent(window, new CustomEvent("light:command-error", {
			detail: { message: "old operator rejection", kind: "operator" }
		}));
		mounted.rerender(view(1));
		await act(settleSession);
		expect(input).not.toHaveClass("rejected");
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		if (reported) fireEvent(window, new CustomEvent("light:command-error", {
			detail: { message: "new operator rejection", kind: "operator" }
		}));
		await act(async () => { newOutcome.resolve(false); await settleSession(); });
		expect(input).toHaveValue("FIXTURE 2");
		if (reported) {
			expect(input).toHaveClass("rejected");
			expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
			expect(screen.getByRole("alert")).toHaveTextContent("new operator rejection");
		} else expect(screen.getByRole("dialog", { name: "Command line history" })).toBeInTheDocument();
		await act(async () => { oldOutcome.resolve(false); await settleSession(); });
		expect(input).toHaveValue("FIXTURE 2");
		expect(oldExecute).toHaveBeenCalledTimes(1);
		expect(newExecute).toHaveBeenCalledTimes(1);
		expect(replace).not.toHaveBeenCalled();
	});
	it("discards an old scope's unreported failed execution result instead of opening new-scope diagnostics", async () => {
		const outcome = deferred<boolean>();
		const execute = vi.fn(() => outcome.promise), replace = vi.fn();
		const stores = [new ProgrammingInteractionStore(), new ProgrammingInteractionStore()];
		const view = (index: number) => (
			<ProgrammingInteractionViewProvider
				showId={index ? "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" : SHOW_ID}
				deskId={DESK_ID}
				store={stores[index]}
				transport={null}
				loadSnapshot={async () => programmingSnapshot({ command: commandLine(1, `FIXTURE ${index + 1}`) })}
				replaceCommandLine={replace}
				executeCommand={execute}
			>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>
		);
		const mounted = render(view(0));
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		mounted.rerender(view(1));
		await act(settleSession);
		expect(input).toHaveValue("FIXTURE 2");
		await act(async () => { outcome.resolve(false); await settleSession(); });
		act(() => vi.advanceTimersByTime(1));
		expect(input).toHaveValue("FIXTURE 2");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		expect(execute).toHaveBeenCalledTimes(1);
		expect(replace).not.toHaveBeenCalled();
	});
	it("retains current-scope unreconciled diagnostics after scheduled delivery", async () => {
		const outcome = deferred<boolean>();
		let unavailable = false;
		const authority = mountedAuthority("FIXTURE 1", () => outcome.promise, () => {
			if (unavailable) throw new Error("snapshot unavailable");
			return "FIXTURE 1";
		});
		await act(settleSession);
		fireEvent.keyDown(screen.getByRole("textbox", { name: "Command line" }), { key: "Enter" });
		await act(settleSession);
		unavailable = true;
		await act(async () => { outcome.resolve(true); await settleSession(); });
		act(() => vi.advanceTimersByTime(1));
		expect(screen.getByRole("dialog", { name: "Command line history" })).toBeInTheDocument();
		expect(screen.getByRole("alert")).toHaveTextContent("could not be synchronized");
		expect(authority.replace).not.toHaveBeenCalled();
	});
	it("accepts a current-scope execution after its action facade refreshes", async () => {
		const outcome = deferred<boolean>();
		const execute = vi.fn(() => outcome.promise), replace = vi.fn();
		const store = new ProgrammingInteractionStore();
		let projection = commandLine(1, "FIXTURE 1");
		const loadSnapshot = async () => programmingSnapshot({ command: projection });
		const view = () => (
			<ProgrammingInteractionViewProvider showId={SHOW_ID} deskId={DESK_ID}
				store={store} transport={null} loadSnapshot={loadSnapshot}
				replaceCommandLine={replace} executeCommand={() => execute()}>
				<CommandLineBar />
			</ProgrammingInteractionViewProvider>
		);
		const mounted = render(view());
		await act(settleSession);
		const input = screen.getByRole("textbox", { name: "Command line" });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(settleSession);
		mounted.rerender(view());
		projection = commandLine(2, "FIXTURE");
		await act(async () => { outcome.resolve(true); await settleSession(); });
		expect(input).toHaveValue("FIXTURE");
		expect(input).toHaveClass("completed");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("dialog", { name: "Command line history" })).toBeNull();
		expect(execute).toHaveBeenCalledTimes(1);
		expect(replace).not.toHaveBeenCalled();
	});
	it("clears feedback across a batched authority epoch replacement with the same show, desk and command", async () => {
		const authority = mountedAuthority();
		await act(settleSession);
		fireEvent(window, new CustomEvent("light:command-error", {
			detail: { message: "Not allowed", kind: "operator", command: "DELETE GROUP 991" }
		}));
		const input = screen.getByRole("textbox", { name: "Command line" });
		expect(input).toHaveClass("rejected");
		act(() => {
			authority.store.reset(SHOW_ID, DESK_ID, "replacement-authority");
			authority.store.installSnapshot(programmingSnapshot({ command: commandLine(1, "DELETE GROUP 991") }));
		});
		expect(input).toHaveValue("DELETE GROUP 991");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(authority.replace).not.toHaveBeenCalled();
	});
	it("does not replay retained OSC history from a replaced authority epoch", async () => {
		const previous = server.commandHistory;
		const authority = mountedAuthority("FIXTURE");
		await act(settleSession);
		try {
			act(() => {
				server.commandHistory = [{ id: "replacement-history", desk_id: DESK_ID,
					session_id: "old-authority", command: "OLD COMMAND", feedback: "Not allowed",
					status: "rejected", source: "osc", at: new Date().toISOString() }, ...previous];
				authority.store.reset(SHOW_ID, DESK_ID, "replacement-authority");
				authority.store.installSnapshot(programmingSnapshot({ command: commandLine(1, "FIXTURE") }));
			});
			expect(screen.getByRole("textbox", { name: "Command line" })).toHaveValue("FIXTURE");
			expect(screen.getByRole("textbox", { name: "Command line" })).not.toHaveClass("rejected");
			expect(screen.queryByRole("alert")).toBeNull();
			expect(authority.replace).not.toHaveBeenCalled();
		} finally { server.commandHistory = previous; }
	});
	it.each(["FIXTURE", "F4"])("new attached authority %s replaces a retained software rejection without another write", async next => {
		const authority = mountedAuthority();
		await act(settleSession);
		fireEvent(window, new CustomEvent("light:command-error", {
			detail: {
				message: "Not allowed",
				kind: "operator",
				command: "DELETE GROUP 991"
			}
		}));
		const input = screen.getByRole("textbox", {
			name: "Command line"
		});
		act(() => vi.advanceTimersByTime(2600));
		expect(input).toHaveValue("DELETE GROUP 991");
		expect(input).toHaveClass("rejected");
		authority.edit("FIXTURE", 2);
		if (next === "F4") authority.edit("F4", 3);
		expect(input).toHaveValue(next);
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(authority.replace).not.toHaveBeenCalled();
		expect(server.setCommandLine).not.toHaveBeenCalled();
		expect(server.executeCommandLine).not.toHaveBeenCalled();
	});
	it("preserves a fresh OSC rejection across late same-command authority and unrelated updates, then clears on the next edit", async () => {
		const previous = server.commandHistory;
		const authority = mountedAuthority("FIXTURE");
		await act(settleSession);
		try {
			server.commandHistory = [{
				id: "osc-delete-new",
				desk_id: DESK_ID,
				session_id: "attached-osc",
				command: "DELETE GROUP 991",
				feedback: "Not allowed",
				status: "rejected",
				source: "osc",
				at: new Date().toISOString()
			}, ...previous];
			authority.rerender(authority.view());
			const input = screen.getByRole("textbox", {
				name: "Command line"
			});
			authority.edit("DELETE GROUP 991", 2);
			act(() => authority.store.applyChange({
				deskId: DESK_ID,
				selection: {
					selected: [],
					expression: {
						type: "static"
					},
					revision: 2,
					gestureOpen: false
				}
			}, 12));
			act(() => vi.advanceTimersByTime(2600));
			expect(input).toHaveValue("DELETE GROUP 991");
			expect(input).toHaveClass("rejected");
			authority.edit("F4", 3);
			expect(input).toHaveValue("F4");
			expect(input).not.toHaveClass("rejected");
			expect(authority.replace).not.toHaveBeenCalled();
		} finally {
			server.commandHistory = previous;
		}
	});
	it("does not clear a new rejection delivered in the same render as matching authority", async () => {
		const authority = mountedAuthority("FIXTURE");
		await act(settleSession);
		act(() => {
			authority.edit("DELETE GROUP 991", 2);
			window.dispatchEvent(new CustomEvent("light:command-error", {
				detail: {
					message: "Not allowed",
					kind: "operator",
					command: "DELETE GROUP 991"
				}
			}));
		});
		const input = screen.getByRole("textbox", {
			name: "Command line"
		});
		expect(input).toHaveValue("DELETE GROUP 991");
		expect(input).toHaveClass("rejected");
		expect(screen.getByRole("alert")).toHaveTextContent("Not allowed");
		authority.edit("DELETE GROUP 991", 3);
		expect(input).toHaveClass("rejected");
		authority.edit("F4", 4);
		expect(input).toHaveValue("F4");
		expect(input).not.toHaveClass("rejected");
		expect(authority.replace).not.toHaveBeenCalled();
	});
	it.each(["desk", "show"])("does not retain a rejected command through unavailable %s authority", async scope => {
		const authority = mountedAuthority();
		await act(settleSession);
		fireEvent(window, new CustomEvent("light:command-error", {
			detail: {
				message: "Not allowed",
				kind: "operator",
				command: "DELETE GROUP 991"
			}
		}));
		const input = screen.getByRole("textbox", {
			name: "Command line"
		});
		expect(input).toHaveClass("rejected");
		act(() => authority.store.reset(scope === "show" ? "other-show" : SHOW_ID, scope === "desk" ? "other-desk" : DESK_ID));
		expect(input).toHaveValue("");
		expect(input).not.toHaveClass("rejected");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(authority.replace).not.toHaveBeenCalled();
	});
	it("ignores a fresh rejection from another desk", async () => {
		const previous = server.commandHistory;
		const authority = mountedAuthority();
		await act(settleSession);
		try {
			server.commandHistory = [{
				id: "other-desk-rejection",
				desk_id: "other-desk",
				session_id: "attached-osc",
				command: "OTHER COMMAND",
				feedback: "Not allowed",
				status: "rejected",
				source: "osc",
				at: new Date().toISOString()
			}, ...previous];
			authority.rerender(authority.view());
			expect(screen.getByRole("textbox", {
				name: "Command line"
			})).toHaveValue("DELETE GROUP 991");
			expect(screen.getByRole("textbox", {
				name: "Command line"
			})).not.toHaveClass("rejected");
			expect(screen.queryByRole("alert")).toBeNull();
			expect(authority.replace).not.toHaveBeenCalled();
		} finally {
			server.commandHistory = previous;
		}
	});

	it.each([
		[
			"FIXTURE 1 AT POSITION X DIV 30",
			"Pan requires a number",
			"Pan requires a number",
		],
		[
			"UPDATE MIXED PRESET 150",
			"unknown Preset family MIXED",
			"Unknown Preset Family",
		],
		[
			"UPDATE PANIC PRESET 150",
			"unknown Preset family PANIC",
			"Unknown Preset Family",
		],
	])("retains fresh OSC family syntax rejection after blink without opening diagnostics or writing: %s", (command, feedback, summary) => {
		const previousHistory = server.commandHistory;
		const { rerender } = render(<CommandLineBar />);
		const entry = {
			id: "osc-family-syntax",
			desk_id: "desk-a",
			session_id: "session-a",
			command,
			feedback,
			status: "rejected" as const,
			source: "osc" as const,
			at: new Date().toISOString(),
		};
		server.commandHistory = [entry, ...previousHistory];
		rerender(<CommandLineBar />);
		const input = screen.getByRole("textbox", { name: "Command line" });
		expect(input).toHaveValue(entry.command);
		expect(input).toHaveClass("error", "rejected");
		expect(screen.getByRole("alert")).toHaveTextContent(summary);
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).toBeNull();
		act(() => vi.advanceTimersByTime(600));
		expect(input).not.toHaveClass("error");
		expect(input).toHaveClass("rejected");
		act(() => vi.advanceTimersByTime(2000));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(input).toHaveValue(entry.command);
		expect(server.commandHistory[0]).toBe(entry);
		expect(server.setCommandLine).not.toHaveBeenCalled();
		server.commandHistory = previousHistory;
	});

	it.each([
		["Update would not change Group 1 1", "No Changes"],
		["Update would not change Front wash front-wash", "No Changes"],
		[
			"Update would not change Cuelist 5 6b53ba0e-099c-4656-b309-1311c53484b6",
			"No Changes",
		],
		[
			"Playback 3.5 has no current Cue; identify an explicit Cue",
			"No Current Cue",
		],
	])("keeps fresh OSC Update refusal brief and armed: %s", (feedback, summary) => {
		state.updateArmed = true;
		const previousHistory = server.commandHistory;
		const { rerender } = render(<CommandLineBar />);
		const entry = {
			id: "osc-update-refusal",
			desk_id: "desk-a",
			session_id: "session-a",
			command: "UPDATE PBK 3.5",
			feedback,
			status: "rejected" as const,
			source: "osc" as const,
			at: new Date().toISOString(),
		};
		server.commandHistory = [entry, ...previousHistory];
		rerender(<CommandLineBar />);
		const input = screen.getByRole("textbox", { name: "Command line" });
		expect(input).toHaveValue(entry.command);
		expect(input).toHaveClass("error", "rejected");
		expect(screen.getByRole("alert")).toHaveTextContent(summary);
		expect(screen.getByRole("alert")).not.toHaveTextContent("6b53ba0e");
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).toBeNull();
		act(() => vi.advanceTimersByTime(600));
		expect(input).not.toHaveClass("error");
		expect(input).toHaveClass("rejected");
		act(() => vi.advanceTimersByTime(2000));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(input).toHaveValue(entry.command);
		expect(state.updateArmed).toBe(true);
		expect(server.commandHistory[0]).toBe(entry);
		expect(server.setCommandLine).not.toHaveBeenCalled();
		server.commandHistory = previousHistory;
	});

	it("shows a fresh OSC rejection briefly without changing authoritative command or history", () => {
		const { rerender } = render(<CommandLineBar />);
		const previousHistory = server.commandHistory;
		const entry = {
			id: "osc-new-rejection",
			desk_id: "desk-a",
			session_id: "session-a",
			command: "COLOR PRESET 999",
			feedback: "Preset not Recorded",
			status: "rejected" as const,
			source: "osc" as const,
			at: new Date().toISOString(),
		};
		server.commandHistory = [entry, ...previousHistory];
		rerender(<CommandLineBar />);
		const input = screen.getByRole("textbox", { name: "Command line" });
		expect(input).toHaveValue(entry.command);
		expect(input).toHaveClass("error", "rejected");
		expect(screen.getByRole("alert")).toHaveTextContent(entry.feedback);
		expect(
			screen.queryByRole("dialog", { name: "Command line history" }),
		).toBeNull();
		act(() => vi.advanceTimersByTime(600));
		expect(input).not.toHaveClass("error");
		expect(input).toHaveClass("rejected");
		act(() => vi.advanceTimersByTime(2000));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(input).toHaveValue(entry.command);
		expect(server.commandHistory[0]).toBe(entry);
		expect(server.setCommandLine).not.toHaveBeenCalled();
		server.commandHistory = previousHistory;
	});
	it("retains unexpected errors in the larger diagnostic history", () => {
		render(<CommandLineBar />);
		fireEvent(
			window,
			new CustomEvent("light:command-error", {
				detail: {
					message: "Invalid server response\ndiagnostic detail",
					kind: "unexpected",
				},
			}),
		);
		expect(
			screen.getByRole("dialog", { name: "Command line history" }),
		).toHaveTextContent("diagnostic detail");
	});
});

it("visibly names the authoritative closed Screen context and updates its effective page", () => {
	state.controlMode = "playbacks";
	const { rerender } = render(<CommandLineBar />);
	expect(screen.getByLabelText("Playback command context")).toHaveTextContent(
		"MainPage 2",
	);
	const entered = (
		screen.getByRole("textbox", { name: "Command line" }) as HTMLInputElement
	).value;
	playbackContext.desk = {
		selected_surface_id: "screen:closed",
		command_page: 7,
	};
	rerender(<CommandLineBar />);
	expect(screen.getByLabelText("Playback command context")).toHaveTextContent(
		"Screen 1Page 7",
	);
	expect(screen.getByRole("textbox", { name: "Command line" })).toHaveValue(
		entered,
	);
	playbackContext.desk.command_page = 8;
	rerender(<CommandLineBar />);
	expect(screen.getByLabelText("Playback command context")).toHaveTextContent(
		"Screen 1Page 8",
	);
	expect(playbackContext.desk.selected_surface_id).toBe("screen:closed");
	state.controlMode = "programmer";
});

it("renders the local Solo draft actions in place of command entry and forwards actual edits/save/cancel", () => {
	const editor = {
		selecting: true,
		name: "Evening",
		selected: [
			{ page: 2, position: 1 },
			{ page: 4, position: 102 },
		],
		ready: true,
		saving: false,
		error: null,
		setName: vi.fn(),
		save: vi.fn().mockResolvedValue(undefined),
		cancel: vi.fn(),
	};
	soloBridge.editor = editor;
	try {
		render(<CommandLineBar />);
		expect(
			screen.queryByRole("textbox", { name: "Command line" }),
		).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("Solo Region name"), {
			target: { value: "Warm looks" },
		});
		expect(editor.setName).toHaveBeenCalledWith("Warm looks");
		fireEvent.click(screen.getByRole("button", { name: "Save Solo Region" }));
		expect(editor.save).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(editor.cancel).toHaveBeenCalledOnce();
	} finally {
		soloBridge.editor = null;
	}
});

it("opens the real local Playback settings modal on a held mode button without toggling mode", () => {
	render(<CommandLineBar />);
	const mode = screen.getByRole("button", { name: /PROG.*PLAYBK/ });
	dispatch.mockClear();
	fireEvent.pointerDown(mode);
	act(() => vi.advanceTimersByTime(650));
	fireEvent.pointerUp(mode);
	fireEvent.click(mode);
	expect(
		screen.getByRole("dialog", { name: "Playback section settings" }),
	).toBeInTheDocument();
	expect(screen.getByRole("tab", { name: "Page source" })).toBeInTheDocument();
	expect(
		screen.getByRole("tab", { name: "Manage Solo Regions" }),
	).toBeInTheDocument();
	expect(screen.getByLabelText("Page")).toHaveValue("2");
	expect(dispatch).not.toHaveBeenCalledWith(
		expect.objectContaining({ type: "SET_CONTROL_MODE" }),
	);
});
