import { PlaybackConfigurationRequestHost } from "./PlaybackConfigurationRequestHost";
import { PlaybackRecordRequestHost } from "./PlaybackRecordRequestHost";
import { routeOperatorEvent } from "../../features/server/operatorEventRouting";
import { TimecodesApiClient } from "../../api/client/timecodes";
import { TimecodeActionsProvider } from "../../features/timecode/TimecodeActionsContext";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { PlaybackSoloEditorProvider } from "../../features/playbackSolo/PlaybackSoloEditorContext";
import { PlaybackPaneTitleControls } from "../../windows/PlaybackPaneTitleControls";
import { PlaybackSoloSettings } from "../modals/PlaybackSoloSettings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackSoloProvider } from "../../features/playbackSolo/PlaybackSoloContext";
import type {
	PlaybackSoloRegion,
	PlaybackSoloTransport,
} from "../../features/playbackSolo/contracts";
import { registerControlSurfaceTarget } from "../../features/controlSurfaceInteraction/registry";
import * as interactions from "../../features/controlSurfaceInteraction/SetInteractionProvider";
import {
	PlaybackFaderBank as PhysicalPlaybackFaderBank,
	playbackRowUnits,
} from "./PlaybackFaderBank";

vi.mock("./playbackFaderBank/PlaybackArtworkProvider", () => ({
	PlaybackArtworkProvider: ({ children }: { children: React.ReactNode }) =>
		children,
}));

vi.mock("./playbackFaderBank/usePlaybackArtwork", () => ({
	usePlaybackArtwork: () => undefined,
}));

describe("playback row height units", () => {
	const oneButton = {
		first_position: 1,
		count: 1,
		presentation: "buttons" as const,
		button_count: 1,
	};
	const multipleButtons = {
		first_position: 11,
		count: 1,
		presentation: "buttons" as const,
		button_count: 3,
	};
	const fader = {
		first_position: 21,
		count: 1,
		presentation: "fader" as const,
		button_count: 1,
	};

	it("uses 1/1/2 units with attached hardware", () => {
		expect(
			[oneButton, multipleButtons, fader].map((row) =>
				playbackRowUnits(row, true),
			),
		).toEqual([1, 1, 2]);
	});

	it("uses 1/2/4 units for touch controls", () => {
		expect(
			[oneButton, multipleButtons, fader].map((row) =>
				playbackRowUnits(row, false),
			),
		).toEqual([1, 2, 4]);
	});
});

const mocks = vi.hoisted(() => ({
	dispatch: vi.fn(),
	executeCommandLine: vi.fn(),
	replaceCommandLine: vi.fn(),
	refresh: vi.fn(),
	poolPlaybackAction: vi.fn(),
	resetCommandLine: vi.fn(),
	savePlaybackSlot: vi.fn(),
	clearPlaybackSlot: vi.fn(),
	mapExistingPlayback: vi.fn(),
	recordCue: vi.fn(),
	recordDefault: null as string | null,
	selectSurface: vi.fn(),
	selectedSurfaceId: "main",
	surfacePages: {} as Record<string, number>,
	commandLine: "FIXTURE",
	error: null as string | null,
	hardwareConnected: false,
	topologyReady: true,
	runtimeReady: true,
	groupReady: true,
	showObjectView: vi.fn(),
	portableGroups: vi.fn(),
	topologyView: vi.fn(),
	runtimeProjectionMismatch: false,
	runtimeCueListIdOverride: null as string | null,
	state: {
		midiProfile: null,
		playbackColumns: 1,
		playbackRows: 1,
		playbackPage: 0,
		cueListSetTarget: 12 as number | null,
		cueListSetArmed: true,
		playbackSetArmed: false,
		shiftArmed: false,
		updateArmed: false,
		storeArmed: false,
		blackout: false,
	},
	playbacks: {
		active_page: 1,
		pages: [{ number: 1, name: "Main", slots: {} as Record<string, number> }],
		pool: [] as Array<Record<string, any>>,
		active: [] as Array<Record<string, any>>,
		cue_lists: [
			{
				id: "front",
				name: "Front sequence",
				pool_number: 1,
				cues: [] as Array<Record<string, any>>,
				mode: "sequence",
				priority: 0,
				looped: false,
			},
		],
		desk: { buttons: 3 },
		selected_playback: null as number | null,
	},
	scopedCueLists: [] as Array<Record<string, any>>,
}));

function canonicalPage(page: {
	number: number;
	name: string;
	slots: Record<string, number>;
}) {
	return {
		number: page.number,
		name: page.name,
		assignments: Object.fromEntries(
			Object.entries(page.slots).flatMap(([position, fixtureId]) => {
				const fixture = mocks.playbacks.pool.find(
					(p) => p.number === fixtureId,
				);
				if (!fixture) return [];
				const { number, ...definition } = fixture;
				return [[position, definition]];
			}),
		),
	};
}

function PlaybackFaderBank(
	props: ComponentProps<typeof PhysicalPlaybackFaderBank>,
) {
	return (
		<PhysicalPlaybackFaderBank
			{...props}
			hardwareConnected={mocks.hardwareConnected}
		/>
	);
}

vi.mock("../../features/deskSnapshot/DeskSnapshotState", async (original) => ({
	...await original<typeof import("../../features/deskSnapshot/DeskSnapshotState")>(),
	useActiveShowId: () => "show-1",
	useSessionSnapshot: () => ({ desk: { id: "desk-1" } }),
}));
vi.mock("../../features/screens/ScreensContext", () => ({
	useScreens: () => ({
		selectSurface: mocks.selectSurface,
		surfaces: {
			playback_surfaces: { main: { page_source: { type: "own", page: mocks.playbacks.active_page } } },
			resolved_pages: { main: mocks.playbacks.active_page },
		},
	}),
	useScreensOptional: () => ({
		selectSurface: mocks.selectSurface,
		surfaces: { playback_surfaces: {}, resolved_pages: mocks.surfacePages },
	}),
}));

vi.mock("../../features/cueRecording/CueRecordingProvider", () => ({
	useCueRecording: () => ({ record: mocks.recordCue }),
}));
vi.mock("../../features/programmingUpdate/ProgrammingUpdateProvider", () => ({
	useProgrammingUpdate: () =>
		mocks.recordDefault === null
			? null
			: {
					loadSettings: async () => ({
						cue_mode: "existing_in_current_cue",
						preset_mode: "update_existing",
						group_mode: "update_existing",
						show_update_modal_on_touch: true,
						record_default: mocks.recordDefault,
						update_default: "smart",
					}),
				},
}));
vi.mock(
	"../../features/programmingInteraction/ProgrammingInteractionView",
	() => ({
		useProgrammingCommandLineView: () => ({
			text: mocks.commandLine,
			target: "FIXTURE",
			pristine: false,
			revision: 1,
			pendingChoice: null,
		}),
		useProgrammingCommandLineActions: () => ({
			replace: mocks.replaceCommandLine,
			reset: mocks.resetCommandLine,
			execute: mocks.executeCommandLine,
		}),
		useProgrammingInteractionStatus: () => ({ status: "ready", error: null }),
	}),
);
vi.mock("../../features/playbackTopology/PlaybackTopologyView", () => ({
	usePlaybackPagesView: () => ({
		ready: mocks.topologyReady, error: null,
		pages: mocks.playbacks.pages.map((body) => ({
			kind: "playback_page", id: `page-object-${body.number}`, revision: 3,
			updated_at: "", body: canonicalPage(body),
		})),
	}),
	usePlaybackTopologyView: () => {
		mocks.topologyView();
		return {
			ready: mocks.topologyReady,
			error: mocks.error ? new Error(mocks.error) : null,
			cueLists: mocks.scopedCueLists.map((body) => ({
				kind: "cue_list",
				id: body.storageId ?? `cue-list-object-${body.id}`,
				revision: 2,
				updated_at: "",
				body,
			})),
			playbacks: mocks.playbacks.pool.map((body) => ({
				kind: "playback",
				id: `playback-object-${body.number}`,
				revision: 5,
				updated_at: "",
				body,
			})),
			pages: mocks.playbacks.pages.map((body) => ({
				kind: "playback_page",
				id: `page-object-${body.number}`,
				revision: 3,
				updated_at: "",
				body: canonicalPage(body),
			})),
		};
	},
}));
vi.mock("../../features/playbackTopology/PlaybackTopologyProvider", () => ({
	usePlaybackTopologyActions: () => ({
		assignPlayback: mocks.savePlaybackSlot,
		updatePlayback: mocks.savePlaybackSlot,
		clearPlayback: mocks.clearPlaybackSlot,
		mapExistingPlayback: mocks.mapExistingPlayback,
		error: mocks.error ? new Error(mocks.error) : null,
	}),
}));
vi.mock("../../features/playbackRuntime/PlaybackRuntimeView", () => {
	const reference = (number: unknown) =>
		typeof number === "number" ? { id: `cue-${number}`, number } : null;
	const cueListProjection = (number: number, playback: Record<string, any>) => {
		const active = mocks.playbacks.active.find(
			(candidate) => candidate.playback_number === number,
		);
		return {
			scope: { show_id: "show-1", show_revision: 9 },
			identity: { kind: "playback", page: 1, position: number },
			target: "cue_list",
			cue_list_id:
				mocks.runtimeCueListIdOverride ?? playback.target.cue_list_id,
			runtime: active
				? {
						cue_index: active.cue_index ?? -1,
						previous_index: active.previous_index ?? null,
						current: reference(
							active.current_cue_number ??
								mocks.scopedCueLists[0]?.cues?.[active.cue_index]?.number,
						),
						loaded: reference(active.loaded_cue_number),
						normal_next: reference(active.normal_next_cue_number),
						effective_next: reference(active.effective_next_cue_number),
						effective_next_is_loaded: Boolean(active.effective_next_is_loaded),
						paused: Boolean(active.paused),
						activated_at: active.activated_at ?? "",
						master: active.master ?? 0,
						fader_position: active.fader_position ?? active.master ?? 0,
						fader_pickup_required: Boolean(active.fader_pickup_required),
						fader_pickup_target: active.fader_pickup_target ?? null,
						flash: Boolean(active.flash),
						temporary: Boolean(active.temporary),
						temporary_active: Boolean(active.temporary_active),
						temporary_master: active.temporary_master ?? 0,
						swap_active: Boolean(active.swap_active),
						enabled: active.enabled ?? true,
						transition_timing_bypassed: Boolean(
							active.transition_timing_bypassed,
						),
						manual_xfade_position: active.manual_xfade_position ?? 0,
						manual_xfade_direction:
							active.manual_xfade_direction ?? "towards_high",
						manual_xfade_progress: active.manual_xfade_progress ?? 0,
					}
				: null,
		};
	};
	const projection = (number: number) => {
		const playback = mocks.playbacks.pool.find(
			(candidate) => candidate.number === number,
		);
		if (!playback)
			return {
				scope: { show_id: "show-1", show_revision: 9 },
				identity: { kind: "playback", page: 1, position: number },
				target: "missing",
			};
		if (mocks.runtimeProjectionMismatch)
			return {
				scope: { show_id: "show-1", show_revision: 9 },
				identity: { kind: "playback", page: 1, position: number },
				target: "missing",
			};
		if (playback.target.type === "cue_list")
			return cueListProjection(number, playback);
		const active = mocks.playbacks.active.find(
			(candidate) => candidate.playback_number === number,
		);
		return {
			scope: { show_id: "show-1", show_revision: 9 },
			identity: { kind: "playback", page: 1, position: number },
			target: playback.target.type,
			...(playback.target.type === "macro" ? { macro_id: playback.target.macro_id } : {}),
			...(playback.target.type === "timecode" ? { timecode_id: playback.target.timecode_id } : {}),
			...(playback.target.type === "dynamic" ? { dynamic_id: playback.target.assignment.dynamic_id, runtime: null } : {}),
			...(playback.target.type === "group"
				? {
						group_id: playback.target.group_id,
						master: active?.master ?? 1,
						flash_level: 1,
						fader_position: active?.fader_position ?? 0,
						fader_pickup_required: Boolean(active?.fader_pickup_required),
						fader_pickup_target: active?.fader_pickup_target ?? null,
					}
				: {}),
		};
	};
	const runtimeActions = { playbackAction: mocks.poolPlaybackAction };
	const slotProjection = (address?: {page: number; position: number}) => {
		if (!address) return undefined;
		const number = mocks.playbacks.pages.find(
			(p) => p.number === address.page,
		)?.slots[String(address.position)];
		const value = projection(number ?? address.position);
		return { ...value, identity: { kind: "playback", ...address } };
	};
	return {
		usePlaybackRuntimeActions: () => runtimeActions,
		usePlaybackRuntimeAuthority: () => null,
		usePlaybackRuntimeStatus: () => ({
			status: mocks.runtimeReady ? "ready" : "loading",
			error: null,
		}),
		usePlaybackDeskView: () => ({
			scope: { show_id: "show-1", show_revision: 9 },
			desk_id: "desk-1",
			command_page:
				mocks.surfacePages[mocks.selectedSurfaceId] ??
				mocks.playbacks.active_page,
			selected_surface_id: mocks.selectedSurfaceId,
			resolved_pages: {
				main: mocks.playbacks.active_page,
				...mocks.surfacePages,
			},
			selected_playback:
				mocks.playbacks.selected_playback == null
					? null
					: { page: 1, position: 1 },
		}),
		usePlaybackSlotProjection: slotProjection,
		usePlaybackBankReadiness: (
			assignments: Array<{ address: { page: number; position: number }; target: unknown }>,
			matches: (target: unknown, projection: unknown) => boolean,
		) =>
			assignments.every(({address, target}) => matches(target, slotProjection(address)))
				? "ready"
				: "mismatch",
	};
});
vi.mock("../../features/showObjects/ShowObjectsState", () => ({
	useDynamics: () => [],
	useMacros: () => [],
	useTimecodes: () => [],
	usePortableGroups: (enabled: boolean) => mocks.portableGroups(enabled) ?? [],
	useShowObjectCollectionsReady: () => mocks.groupReady,
	useCueLists: () =>
		mocks.scopedCueLists.map((body) => ({
			kind: "cue_list",
			id: body.id,
			revision: 1,
			updated_at: "",
			body,
		})),
	usePlaybackDefinitions: () =>
		mocks.playbacks.pool.map((body) => ({
			kind: "playback",
			id: String(body.number),
			revision: 1,
			updated_at: "",
			body,
		})),
	usePlaybackPages: () =>
		mocks.playbacks.pages.map((body) => ({
			kind: "playback_page",
			id: String(body.number),
			revision: 1,
			updated_at: "",
			body: canonicalPage(body),
		})),
}));
vi.mock("../../features/showObjects/ShowObjectsView", () => ({
	useShowObjectView: mocks.showObjectView,
	useShowObjectKindsView: () => undefined,
}));
vi.mock("../../features/server/useShowObjectsState", () => ({
	useGroups: () => [],
}));
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ state: mocks.state, dispatch: mocks.dispatch }),
}));

afterEach(cleanup);

function resetPlaybackFaderMocks() {
	mocks.playbacks.pages = [{ number: 1, name: "Main", slots: {} }];
	mocks.selectedSurfaceId = "main";
	mocks.surfacePages = {};
	mocks.selectSurface
		.mockReset()
		.mockImplementation(async (surfaceId: string) => {
			mocks.selectedSurfaceId = surfaceId;
		});
	mocks.dispatch.mockReset();
	mocks.executeCommandLine.mockReset().mockResolvedValue(true);
	mocks.replaceCommandLine.mockReset().mockResolvedValue(true);
	mocks.refresh.mockReset().mockResolvedValue(undefined);
	mocks.poolPlaybackAction
		.mockReset()
		.mockResolvedValue({ status: "no_change" });
	mocks.resetCommandLine.mockReset();
	mocks.savePlaybackSlot.mockReset().mockResolvedValue(true);
	mocks.clearPlaybackSlot.mockReset().mockResolvedValue(true);
	mocks.mapExistingPlayback
		.mockReset()
		.mockResolvedValue({ status: "changed" });
	mocks.recordCue.mockReset().mockResolvedValue({ status: "changed" });
	mocks.playbacks.cue_lists = [
		{
			id: "front",
			name: "Front sequence",
			pool_number: 1,
			cues: [],
			mode: "sequence",
			priority: 0,
			looped: false,
		},
	];
	mocks.scopedCueLists = mocks.playbacks.cue_lists.map((cueList) => ({
		...cueList,
		cues: [...cueList.cues],
	}));
	mocks.commandLine = "FIXTURE";
	mocks.recordDefault = null;
	mocks.error = null;
	mocks.hardwareConnected = false;
	mocks.topologyReady = true;
	mocks.runtimeReady = true;
	mocks.groupReady = true;
	mocks.showObjectView.mockReset();
	mocks.portableGroups.mockReset();
	mocks.topologyView.mockReset();
	mocks.runtimeProjectionMismatch = false;
	mocks.runtimeCueListIdOverride = null;
	Object.assign(mocks.state, {
		cueListSetTarget: 12,
		cueListSetArmed: true,
		playbackSetArmed: false,
		shiftArmed: false,
		updateArmed: false,
		storeArmed: false,
		blackout: false,
	});
	mocks.playbacks.pages[0].slots = {};
	mocks.playbacks.pool = [];
	mocks.playbacks.active = [];
	mocks.playbacks.selected_playback = null;
}

function playbackDefinition(
	number: number,
	overrides: Record<string, unknown> = {},
) {
	return {
		number,
		name: "Front Wash",
		target: { type: "cue_list", cue_list_id: "front" },
		buttons: ["go", "go_minus", "flash"],
		button_count: 3,
		fader: "master",
		has_fader: true,
		go_activates: true,
		auto_off: true,
		xfade_millis: 0,
		color: "#20c997",
		flash_release: "release_all",
		protect_from_swap: false,
		...overrides,
	};
}

function assignPlayback(overrides: Record<string, unknown> = {}) {
	mocks.playbacks.pages[0].slots = { "1": 7 };
	mocks.playbacks.pool = [playbackDefinition(7, overrides)];
	Object.assign(mocks.state, {
		cueListSetTarget: null,
		cueListSetArmed: false,
	});
}

describe("PlaybackFaderBank playback edit commands", () => {
	beforeEach(() => {
		resetPlaybackFaderMocks();
		assignPlayback();
	});

	it.each([
		[" mov  ", "MOVE"],
		["CpY", "COPY"],
	])("uses the shared %s source across pages without firing Flash", (input, operation) => {
		mocks.commandLine = input;
		const { rerender } = render(<PlaybackFaderBank count={1} />);
		const flash = screen.getByRole("button", { name: "FLASH" });
		fireEvent.pointerDown(flash, { pointerType: "touch", pointerId: 7 });
		fireEvent.focus(flash);
		fireEvent.pointerUp(flash, { pointerType: "touch", pointerId: 7 });
		fireEvent.click(flash);
		expect(mocks.replaceCommandLine).toHaveBeenCalledExactlyOnceWith(`${operation} PBK 1 . 1 AT`);
		expect(mocks.executeCommandLine).not.toHaveBeenCalled();

		mocks.commandLine = mocks.replaceCommandLine.mock.calls[0][0];
		rerender(<PlaybackFaderBank tilePresentation count={1} pageNumber={2} firstSlot={3} />);
		const empty = screen.getByRole("button", { name: "Playback 2.3: Empty" });
		expect(empty).toBeEnabled();
		fireEvent.click(within(empty).getByText("Empty"));
		expect(mocks.executeCommandLine).toHaveBeenCalledExactlyOnceWith(
			`${operation} PBK 1 . 1 AT PBK 2 . 3`,
		);
		expect(mocks.selectSurface).not.toHaveBeenCalled();
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it.each(["del", "DELETE"])("routes %s from a hardware Flash button once on keyboard activation", (input) => {
		mocks.hardwareConnected = true;
		mocks.commandLine = input;
		render(<PlaybackFaderBank count={1} />);
		const flash = screen.getByRole("button", { name: "FLASH" });
		fireEvent.keyDown(flash, { key: " " });
		fireEvent.keyDown(flash, { key: " ", repeat: true });
		fireEvent.keyUp(flash, { key: " " });
		expect(mocks.executeCommandLine).toHaveBeenCalledExactlyOnceWith("DELETE PBK 1 . 1");
		expect(mocks.replaceCommandLine).not.toHaveBeenCalled();
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("targets an empty hardware button and takes the page from the displayed surface", () => {
		mocks.hardwareConnected = true;
		mocks.surfacePages = { side: 5 };
		mocks.commandLine = "cpy pbk 3.2 at";
		const { container } = render(<PlaybackFaderBank surfaceId="side" firstSlot={8} count={1} />);
		const button = container.querySelector("button")!;
		expect(button).toBeEnabled();
		fireEvent.keyDown(button, { key: "Enter" });
		expect(mocks.executeCommandLine).toHaveBeenCalledExactlyOnceWith("COPY PBK 3 . 2 AT PBK 5 . 8");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("leaves an undotted keyboard source on the selected surface when tapping a second screen", () => {
		mocks.commandLine = "COPY PBK 1 AT";
		mocks.surfacePages = { side: 5 };
		render(<PlaybackFaderBank surfaceId="side" tilePresentation firstSlot={31} count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "Playback 5.31: Empty" }));
		expect(mocks.executeCommandLine).toHaveBeenCalledExactlyOnceWith("COPY PBK 1 AT PBK 5 . 31");
		expect(mocks.selectSurface).not.toHaveBeenCalled();
	});

	it("targets every expanded button, including unused ones, without deleting on a fader gesture", () => {
		assignPlayback({
			footprint: {
				type: "wider",
				right_buttons: ["go", "none", "flash"],
				right_fader: "x_fade",
			},
		});
		mocks.hardwareConnected = true;
		mocks.commandLine = "DELETE";
		render(<PlaybackFaderBank playbackLayout={{ rows: [{
			first_position: 1, count: 2, presentation: "fader", button_count: 3,
		}] }} />);
		const buttons = screen.getAllByRole("button");
		expect(buttons).toHaveLength(6);
		for (const button of buttons) {
			expect(button).toBeEnabled();
			fireEvent.pointerDown(button, { pointerId: 7 });
			fireEvent.pointerUp(button, { pointerId: 7 });
			fireEvent.click(button);
		}
		expect(mocks.executeCommandLine.mock.calls).toEqual(buttons.map(() => ["DELETE PBK 1 . 1"]));
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		mocks.executeCommandLine.mockClear();
		for (const fader of screen.getAllByRole("slider")) {
			fireEvent.input(fader, { target: { value: "42" } });
			fireEvent.click(fader);
		}
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2);
		expect(mocks.executeCommandLine).not.toHaveBeenCalled();
	});

	it.each(["go", "none"])("uses an encoder's %s center push for Move and leaves its value ring alone", (action) => {
		assignPlayback({ buttons: [action, "none", "none"] });
		mocks.commandLine = "MOVE";
		const { container } = render(<PlaybackFaderBank playbackLayout={{ rows: [{
			first_position: 1, count: 1, presentation: "push_encoder", button_count: 1,
		}] }} />);
		fireEvent.click(container.querySelector(".touch-encoder-ridges")!);
		expect(mocks.replaceCommandLine).not.toHaveBeenCalled();
		expect(container.querySelector(".touch-encoder-push")).toBeEnabled();
		fireEvent.click(container.querySelector(".touch-encoder-push")!);
		expect(mocks.replaceCommandLine).toHaveBeenCalledExactlyOnceWith("MOVE PBK 1 . 1 AT");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("shows the Move destination on an empty second-screen button row", () => {
		mocks.commandLine = "MOVE PBK 1 . 2 AT";
		const { container } = render(<PlaybackFaderBank surfaceId="side" pageNumber={2} playbackLayout={{ rows: [{
			first_position: 31, count: 1, presentation: "buttons", button_count: 1,
		}] }} />);
		const target = container.querySelector("[data-playback-slot='31']")!;
		expect(target).toHaveClass("command-target-move");
		fireEvent.click(target.querySelector("button")!);
		expect(mocks.executeCommandLine).toHaveBeenCalledExactlyOnceWith("MOVE PBK 1 . 2 AT PBK 2 . 31");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it.each(["MOVE", "COPY", "DELETE"])("does not start %s on an empty slot", (input) => {
		mocks.commandLine = input;
		render(<PlaybackFaderBank tilePresentation firstSlot={4} count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "Playback 1.4: Empty" }));
		expect(mocks.executeCommandLine).not.toHaveBeenCalled();
		expect(mocks.replaceCommandLine).not.toHaveBeenCalled();
	});

	it("leaves occupied destination rejection to the server without falling through to transport", () => {
		mocks.commandLine = "MOVE PBK 1 . 2 AT";
		mocks.executeCommandLine.mockResolvedValueOnce({ executed: false, report: "none" });
		render(<PlaybackFaderBank tilePresentation count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "Playback 1.1: Front Wash" }));
		expect(mocks.executeCommandLine).toHaveBeenCalledExactlyOnceWith("MOVE PBK 1 . 2 AT PBK 1 . 1");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it.each(["MOVE CUE 1 AT", "COPY PRESET 1 . 2 AT"])("leaves %s alone", (command) => {
		mocks.commandLine = command;
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "GO +" }));
		expect(mocks.executeCommandLine).not.toHaveBeenCalled();
		expect(mocks.replaceCommandLine).not.toHaveBeenCalled();
		expect(mocks.poolPlaybackAction).toHaveBeenCalledOnce();
	});
});

describe("PlaybackFaderBank layout and configuration surfaces", () => {
	beforeEach(resetPlaybackFaderMocks);
	it("keeps a newly assigned dormant Dynamic Off and operable without activating it on render", () => {
		assignPlayback({
			target: {
				type: "dynamic",
				assignment: {
					dynamic_id: "dynamic-32",
					last_known_pool_number: 32,
					fader_mode: "size_and_master",
				},
			},
			buttons: ["off", "pause", "flash"],
		});
		const { container } = render(<PlaybackFaderBank count={1} />);
		const card = container.querySelector<HTMLElement>("[data-playback-slot]");
		expect(card?.querySelector(".playback-summary > span")).toHaveTextContent(/^OFF$/);
		expect(card?.querySelector(".vertical-touch-fader strong")).toHaveTextContent(/^0%$/);
		expect(screen.queryByText("Unavailable")).toBeNull();
		expect(screen.getByRole("slider")).toBeEnabled();
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});
	it.each([
		false,
		true,
	])("keeps duplicate-address cells in their own rows with assigned=%s", (assigned) => {
		if (assigned) assignPlayback();
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 2,
							presentation: "buttons",
							button_count: 1,
						},
						{
							first_position: 1,
							count: 2,
							presentation: "buttons",
							button_count: 1,
						},
					],
				}}
			/>,
		);
		const cards = [
			...container.querySelectorAll<HTMLElement>("[data-playback-slot]"),
		];
		expect(
			cards.map((card) => [
				card.dataset.playbackSlot,
				card.style.gridRow,
				card.style.gridColumn,
			]),
		).toEqual([
			["1", "1 / span 1", "1 / span 1"],
			["2", "1 / span 1", "2 / span 1"],
			["1", "2 / span 1", "1 / span 1"],
			["2", "2 / span 1", "2 / span 1"],
		]);
	});
	it("keeps duplicate physical Flash controls independent through page change, cancel and unmount", async () => {
		assignPlayback({ buttons: ["flash", "none", "none"], button_count: 1 });
		const held = new Set<string>();
		mocks.poolPlaybackAction.mockImplementation(
			async (_address, action, input) => {
				if (action === "flash") {
					const source = JSON.stringify(input.control_source);
					if (input.pressed) held.add(source);
					else held.delete(source);
				}
				return { status: "changed" };
			},
		);
		const layout = {
			rows: [0, 1].map(() => ({
				first_position: 1,
				count: 1,
				presentation: "buttons" as const,
				button_count: 1,
			})),
		};
		const bank = render(
			<PlaybackFaderBank playbackLayout={layout} pageNumber={1} />,
		);
		const buttons = within(bank.container).getAllByRole("button", {
			name: /FLASH/,
		});
		fireEvent.pointerDown(buttons[0], { pointerId: 41, button: 0 });
		fireEvent.pointerDown(buttons[1], { pointerId: 42, button: 0 });
		await waitFor(() => expect(held.size).toBe(2));
		const presses = mocks.poolPlaybackAction.mock.calls.slice(0, 2);
		expect(presses.map(([address]) => address)).toEqual([
			{ page: 1, position: 1 },
			{ page: 1, position: 1 },
		]);
		expect(presses[0][2].control_source).not.toEqual(
			presses[1][2].control_source,
		);
		bank.rerender(<PlaybackFaderBank playbackLayout={layout} pageNumber={2} />);
		expect(held.size).toBe(2);
		fireEvent.pointerCancel(window, { pointerId: 41 });
		await waitFor(() => expect(held.size).toBe(1));
		expect(mocks.poolPlaybackAction.mock.calls[2]).toEqual([
			{ page: 1, position: 1 },
			"flash",
			{ pressed: false, control_source: presses[0][2].control_source },
		]);
		bank.unmount();
		await waitFor(() => expect(held.size).toBe(0));
		expect(mocks.poolPlaybackAction.mock.calls[3]).toEqual([
			{ page: 1, position: 1 },
			"flash",
			{ pressed: false, control_source: presses[1][2].control_source },
		]);
	});
	it("selects the keyboard-focused surface and projects its authoritative command page", async () => {
		assignPlayback();
		mocks.surfacePages = { main: 1, second: 2 };
		mocks.playbacks.pages.push({
			number: 2,
			name: "Second",
			slots: { "1": 7 },
		});
		const banks = (projected = false) => (
			<>
				<PlaybackFaderBank
					surfaceId="main"
					pageNumber={projected ? 1 : undefined}
				/>
				<PlaybackFaderBank
					surfaceId="second"
					pageNumber={projected ? 2 : undefined}
				/>
			</>
		);
		const bank = render(banks());
		const second = bank.container.querySelector<HTMLElement>(
			'[data-playback-surface="second"]',
		)!;
		const button = within(second).getByRole("button", { name: "GO +" });
		fireEvent.focus(button);
		await waitFor(() =>
			expect(mocks.selectSurface).toHaveBeenCalledWith("second"),
		);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		bank.rerender(banks(true));
		expect(second).toHaveAttribute("data-command-surface", "true");
		expect(
			bank.container.querySelector('[data-playback-surface="main"]'),
		).toHaveAttribute("data-command-surface", "false");
		expect(mocks.surfacePages[mocks.selectedSurfaceId]).toBe(2);
		fireEvent.keyDown(button, { key: "Enter" });
		fireEvent.keyUp(button, { key: "Enter" });
		fireEvent.click(button);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 2, position: 1 },
			"button",
			expect.objectContaining({ button: 1 }),
		);
		mocks.playbacks.pages.pop();
	});
	it.each([
		{ hardware: false, assigned: [] },
		{ hardware: true, assigned: [] },
		{ hardware: false, assigned: [301, 204, 250] },
		{ hardware: true, assigned: [301, 204, 250] },
	])("preserves sparse second-screen rows with hardware=$hardware and assigned=$assigned", ({
		hardware,
		assigned,
	}) => {
		mocks.hardwareConnected = hardware;
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
		});
		mocks.playbacks.pages[0].slots = Object.fromEntries(
			assigned.map((position) => [String(position), position]),
		);
		mocks.playbacks.pool = assigned.map((position) =>
			playbackDefinition(position),
		);
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 301,
							count: 5,
							presentation: "push_encoder",
							button_count: 1,
						},
						...Array.from({ length: 5 }, (_, index) => ({
							first_position: 201 + index * 10,
							count: 10,
							presentation: "buttons" as const,
							button_count: 1,
						})),
					],
				}}
			/>,
		);
		const cards = [
			...container.querySelectorAll<HTMLElement>("[data-playback-slot]"),
		];
		expect(cards.map((card) => Number(card.dataset.playbackSlot))).toEqual([
			301,
			302,
			303,
			304,
			305,
			...Array.from({ length: 50 }, (_, index) => 201 + index),
		]);
		for (const card of cards) {
			const position = Number(card.dataset.playbackSlot);
			const row = position >= 301 ? 1 : Math.floor((position - 201) / 10) + 2;
			const column =
				position >= 301 ? position - 300 : ((position - 201) % 10) + 1;
			expect(card.style.gridRow, `row for ${position}`).toBe(`${row} / span 1`);
			expect(card.style.gridColumn, `column for ${position}`).toBe(
				`${column} / span 1`,
			);
		}
	});
	it.each([
		false,
		true,
	])("keeps five configured push encoders above the matrix with hardware=%s", (hardware) => {
		mocks.hardwareConnected = hardware;
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
		});
		const positions = [
			...Array.from({ length: 5 }, (_, index) => 301 + index),
			...Array.from({ length: 50 }, (_, index) => 201 + index),
		];
		mocks.playbacks.pages[0].slots = Object.fromEntries(
			positions.map((position) => [String(position), position]),
		);
		mocks.playbacks.pool = positions.map((position) =>
			playbackDefinition(position, {
				name: `Position ${position}`,
				button_count: 1,
				buttons: ["go", "none", "none"],
			}),
		);
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 301,
							count: 5,
							presentation: "push_encoder",
							button_count: 1,
						},
						...Array.from({ length: 5 }, (_, index) => ({
							first_position: 201 + index * 10,
							count: 10,
							presentation: "buttons" as const,
							button_count: 1,
						})),
					],
				}}
			/>,
		);
		const cards = [
			...container.querySelectorAll<HTMLElement>("[data-playback-slot]"),
		];
		expect(cards.map((card) => Number(card.dataset.playbackSlot))).toEqual(
			positions,
		);
		expect(container.querySelectorAll(".playback-push-encoder")).toHaveLength(
			5,
		);
		const encoder = within(cards[0]).getByRole("group", { name: "Master" });
		fireEvent.pointerDown(encoder, { pointerId: 73, button: 0, clientY: 100 });
		fireEvent.pointerMove(encoder, { pointerId: 73, clientY: 160 });
		fireEvent.pointerUp(encoder, { pointerId: 73, clientY: 160 });
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 301 },
			"master-absolute",
			{
				value: expect.any(Number),
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 7,
				},
			},
		);
		expect(mocks.poolPlaybackAction.mock.calls.at(-1)?.[2].value).toBeLessThan(
			1,
		);
		mocks.poolPlaybackAction.mockClear();
		fireEvent.wheel(encoder, { deltaY: 100 });
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 301 },
			"master-absolute",
			{
				value: expect.any(Number),
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 7,
				},
			},
		);
		expect(
			cards
				.slice(5)
				.every((card) => card.querySelector(".touch-encoder") === null),
		).toBe(true);
	});

	it("does not render stale topology while scoped authority is loading", () => {
		assignPlayback();
		mocks.topologyReady = false;
		render(<PlaybackFaderBank count={1} />);

		expect(screen.getByRole("status")).toHaveTextContent("Loading Playbacks…");
		expect(
			screen.queryByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		).not.toBeInTheDocument();
	});

	it("rejects a loaded runtime projection that does not match topology", () => {
		assignPlayback();
		mocks.runtimeProjectionMismatch = true;
		render(<PlaybackFaderBank count={1} />);

		expect(screen.getByRole("alert")).toHaveTextContent(
			"Playback runtime authority does not match the visible topology",
		);
		expect(screen.queryByRole("slider")).not.toBeInTheDocument();
	});

	it("rejects a runtime Cuelist projection with a foreign semantic ID", () => {
		assignPlayback();
		mocks.runtimeCueListIdOverride = "foreign-cuelist";
		render(<PlaybackFaderBank count={1} />);

		expect(screen.getByRole("alert")).toHaveTextContent(
			"Playback runtime authority does not match the visible topology",
		);
		expect(screen.queryByRole("slider")).not.toBeInTheDocument();
	});

	it("does not rerender for an unrelated parent-context change", () => {
		assignPlayback();
		function Parent({ label }: { label: string }) {
			return (
				<div data-unrelated={label}>
					<PlaybackFaderBank count={1} />
				</div>
			);
		}
		const { rerender } = render(<Parent label="before" />);
		const renders = mocks.topologyView.mock.calls.length;

		rerender(<Parent label="after" />);

		expect(mocks.topologyView).toHaveBeenCalledTimes(renders);
	});

	it("activates the Group collection only for a visible Group playback", () => {
		assignPlayback();
		const { unmount } = render(<PlaybackFaderBank count={1} />);
		expect(mocks.showObjectView).toHaveBeenCalledWith("group", false);
		expect(mocks.portableGroups).toHaveBeenCalledWith(false);
		unmount();
		mocks.showObjectView.mockReset();
		mocks.portableGroups.mockReset();
		assignPlayback({ target: { type: "group", group_id: "group-front" } });
		render(<PlaybackFaderBank count={1} />);

		expect(mocks.showObjectView).toHaveBeenCalledWith("group", true);
		expect(mocks.portableGroups).toHaveBeenCalledWith(true);
	});

	it("projects arbitrary row starts and fills touch height with weighted tracks", () => {
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
		});
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 1,
							presentation: "buttons" as const,
							button_count: 1,
						},
						{
							first_position: 11,
							count: 1,
							presentation: "buttons" as const,
							button_count: 3,
						},
						{
							first_position: 21,
							count: 1,
							presentation: "fader" as const,
							button_count: 1,
						},
					],
				}}
			/>,
		);

		expect(container.querySelector(".playback-fader-bank")).toHaveStyle({
			gridTemplateRows: "minmax(0, 1fr) minmax(0, 2fr) minmax(0, 4fr)",
		});
		expect(
			[...container.querySelectorAll("[data-playback-slot]")].map((element) =>
				element.getAttribute("data-playback-slot"),
			),
		).toEqual(["1", "11", "21"]);
		expect(
			container.querySelectorAll('[data-ui-component="touch-playback-card"]'),
		).toHaveLength(3);
	});

	it("renders one wider anchor, suppresses the claimed slot, and routes its extra controls", () => {
		assignPlayback({
			footprint: {
				type: "wider",
				right_buttons: ["go", "pause", "flash"],
				right_fader: "x_fade",
			},
		});
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 2,
							presentation: "fader" as const,
							button_count: 3,
						},
					],
				}}
			/>,
		);

		const cards = container.querySelectorAll("[data-playback-slot]");
		expect(cards).toHaveLength(1);
		expect(cards[0]).toHaveAttribute("data-playback-slot", "1");
		expect(cards[0]).toHaveStyle({ gridColumn: "1 / span 2" });
		expect(
			screen.getByLabelText("Right controls for Playback 1"),
		).toBeInTheDocument();
		const extraButton = container.querySelector(
			'[data-playback-button-index="4"]',
		);
		expect(extraButton).not.toBeNull();
		if (extraButton) fireEvent.click(extraButton);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			"button",
			{
				button: 4,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 4,
				},
			},
		);
		expect(screen.getAllByRole("slider")).toHaveLength(2);
		fireEvent.change(screen.getByLabelText("Right fader · x fade"), {
			target: { value: "25" },
		});
		expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 },
			"configured-fader-absolute",
			{
				fader: 2,
				value: 0.25,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 8,
				},
			},
		);
	});

	it.each([
		1, 2,
	] as const)("limits a wider Playback to its persisted %i-button topology", (buttonCount) => {
		assignPlayback({
			button_count: buttonCount,
			footprint: {
				type: "wider",
				right_buttons: ["go", "pause", "flash"],
				right_fader: "x_fade",
			},
		});
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 2,
							presentation: "fader" as const,
							button_count: 3,
						},
					],
				}}
			/>,
		);

		expect(
			container.querySelectorAll(
				".expanded-playback-controls [data-playback-button-index]",
			),
		).toHaveLength(buttonCount);
		expect(
			container.querySelector('[data-playback-button-index="4"]'),
		).not.toBeNull();
		expect(
			container.querySelector('[data-playback-button-index="6"]'),
		).toBeNull();
	});

	it("fills hardware height with faderless and fader row weights", () => {
		mocks.hardwareConnected = true;
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
		});
		const { container } = render(
			<PlaybackFaderBank
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 1,
							presentation: "buttons" as const,
							button_count: 1,
						},
						{
							first_position: 11,
							count: 1,
							presentation: "buttons" as const,
							button_count: 3,
						},
						{
							first_position: 21,
							count: 1,
							presentation: "fader" as const,
							button_count: 1,
						},
					],
				}}
			/>,
		);
		expect(container.querySelector(".playback-fader-bank")).toHaveStyle({
			gridTemplateRows: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr)",
		});
		expect(
			container.querySelectorAll(
				'[data-ui-component="hardware-playback-card"]',
			),
		).toHaveLength(3);
	});

	it("assigns the selected Cuelist source to the touched physical page slot", async () => {
		mocks.scopedCueLists[0].pool_number = 12;
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Assign Cuelist 12 to page 1 playback 1",
			}),
		);
		await waitFor(() =>
			expect(mocks.savePlaybackSlot).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				expect.objectContaining({
					target: { type: "cue_list", cue_list_id: "front" },
				}),
				{ expectedPageRevision: 3, expectedPageObjectId: "page-object-1" },
			),
		);
		expect(mocks.executeCommandLine).not.toHaveBeenCalled();
		expect(mocks.refresh).not.toHaveBeenCalled();
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "SET_CUELIST_SET_ARMED",
			value: false,
		});
	});

	it.each([
		[
			"software representation",
			() =>
				screen.getByRole("button", {
					name: "Playback representation page 1 playback 1",
				}),
		],
		["top button", () => screen.getByRole("button", { name: "GO +" })],
		["middle button", () => screen.getByRole("button", { name: "GO −" })],
		["bottom button", () => screen.getByRole("button", { name: "FLASH" })],
		[
			"fader track and handle",
			() => screen.getByRole("slider", { name: "Master" }),
		],
	])("SET intercepts the %s without executing it and Close is inert", (_surface, target) => {
		assignPlayback();
		mocks.state.playbackSetArmed = true;
		const { container } = render(<PlaybackFaderBank count={1} />);
		expect(container.querySelector("article")).toHaveClass(
			"playback-command-target",
			"command-target-set",
		);
		expect(screen.getByText("SET", { exact: true })).toBeInTheDocument();
		fireEvent.pointerDown(target(), { pointerId: 3 });
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toHaveAttribute("data-page", "1");
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toHaveAttribute("data-slot", "1");
		fireEvent.click(
			screen.getByRole("button", { name: "Close playback configuration" }),
		);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		expect(mocks.savePlaybackSlot).not.toHaveBeenCalled();
		expect(mocks.clearPlaybackSlot).not.toHaveBeenCalled();
	});

	it("opens the same configuration for a command-line ASSIGN PBK request", () => {
		assignPlayback();
		render(<><PlaybackFaderBank count={1} /><PlaybackConfigurationRequestHost /></>);
		fireEvent(
			window,
			new CustomEvent("light:playback-configuration", {
				detail: { desk_id: "desk-1", address: { page: 1, position: 1 } },
			}),
		);
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toHaveAttribute("data-slot", "1");
	});

	it.each([
		{ page: 4, position: 102 },
		{ page: 1, position: 401 },
		{ page: 1, position: 1000 },
	])("opens explicit command configuration outside the visible bank: %j", (address) => {
		assignPlayback();
		render(<><PlaybackFaderBank count={1} /><PlaybackConfigurationRequestHost /></>);
		fireEvent(window, new CustomEvent("light:playback-configuration", {
			detail: { desk_id: "desk-1", address },
		}));
		const dialog = screen.getByRole("dialog", { name: "Playback Configuration" });
		expect(dialog).toHaveAttribute("data-page", String(address.page));
		expect(dialog).toHaveAttribute("data-slot", String(address.position));
		expect(mocks.savePlaybackSlot).not.toHaveBeenCalled();
		expect(mocks.clearPlaybackSlot).not.toHaveBeenCalled();
	});

	it("opens one command editor and retains the exact page revision across visible page changes", async () => {
		assignPlayback();
		const view = render(<>
			<PlaybackFaderBank count={1} />
			<PlaybackFaderBank count={1} surfaceId="pane" />
			<PlaybackConfigurationRequestHost />
		</>);
		fireEvent(window, new CustomEvent("light:playback-configuration", {
			detail: { desk_id: "desk-1", address: { page: 1, position: 401 } },
		}));
		expect(screen.getAllByRole("dialog", { name: "Playback Configuration" })).toHaveLength(1);
		mocks.surfacePages.main = 2;
		view.rerender(<>
			<PlaybackFaderBank count={1} />
			<PlaybackFaderBank count={1} surfaceId="pane" />
			<PlaybackConfigurationRequestHost />
		</>);
		fireEvent.change(screen.getByLabelText("Playback name"), { target: { value: "Exact 1.401" } });
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
		await waitFor(() => expect(mocks.savePlaybackSlot).toHaveBeenCalledOnce());
		expect(mocks.savePlaybackSlot).toHaveBeenCalledWith(
			{ page: 1, position: 401 },
			expect.objectContaining({ name: "Exact 1.401" }),
			{ expectedPageRevision: 3, expectedPageObjectId: "page-object-1" },
		);
	});

	it("opens the assigned off-screen target without borrowing the visible cell definition", () => {
		assignPlayback();
		mocks.playbacks.pool.push(playbackDefinition(8, { name: "Off-screen High" }));
		mocks.playbacks.pages.push({ number: 4, name: "Remote", slots: { "102": 8 } });
		render(<><PlaybackFaderBank count={1} /><PlaybackConfigurationRequestHost /></>);
		fireEvent(window, new CustomEvent("light:playback-configuration", {
			detail: { desk_id: "desk-1", address: { page: 4, position: 102 } },
		}));
		expect(screen.getByLabelText("Playback name")).toHaveValue("Off-screen High");
		expect(screen.getByRole("dialog", { name: "Playback Configuration" })).toHaveAttribute("data-page", "4");
		expect(mocks.selectSurface).not.toHaveBeenCalled();
	});

	it("does not open another desk's command configuration", () => {
		assignPlayback();
		render(<><PlaybackFaderBank count={1} /><PlaybackConfigurationRequestHost /></>);
		fireEvent(window, new CustomEvent("light:playback-configuration", {
			detail: { desk_id: "other-desk", address: { page: 1, position: 1 } },
		}));
		expect(screen.queryByRole("dialog", { name: "Playback Configuration" })).not.toBeInTheDocument();
		expect(mocks.dispatch).not.toHaveBeenCalled();
	});

	it.each([
		["card label", () => screen.getByText("Front Wash")],
		["top button", () => screen.getByRole("button", { name: "GO +" })],
		["middle button", () => screen.getByRole("button", { name: "GO −" })],
		["bottom button", () => screen.getByRole("button", { name: "FLASH" })],
		[
			"fader track and handle",
			() => screen.getByRole("slider", { name: "Page 1 playback 1 fader" }),
		],
	])("SET intercepts the hardware-layout %s", (_surface, target) => {
		assignPlayback();
		mocks.hardwareConnected = true;
		mocks.state.playbackSetArmed = true;
		const { container } = render(<PlaybackFaderBank count={1} />);
		expect(container.querySelector("article")).toHaveClass(
			"playback-command-target",
			"command-target-set",
		);
		expect(screen.getByText("SET", { exact: true })).toBeInTheDocument();
		fireEvent.pointerDown(target(), { pointerId: 3 });
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toHaveAttribute("data-slot", "1");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it.each([
		["touch", false, "virtual"],
		["hardware-connected", true, "physical"],
	] as const)("OFF makes the entire %s Playback an authoritative Off target", async (_surface, hardwareConnected, actionSurface) => {
		assignPlayback();
		mocks.hardwareConnected = hardwareConnected;
		mocks.commandLine = "OFF";
		const { container } = render(<PlaybackFaderBank count={1} />);

		expect(container.querySelector("article")).toHaveClass(
			"playback-command-target",
			"command-target-off",
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Turn off Front Wash" }),
		);

		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"off",
				{
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 7,
					},
				},
			),
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		expect(mocks.resetCommandLine).toHaveBeenCalledOnce();
	});

	it("OFF targets only the chosen Playback and is valid when it is already off", async () => {
		mocks.playbacks.pages[0].slots = { "1": 7, "2": 8 };
		mocks.playbacks.pool = [
			playbackDefinition(7),
			playbackDefinition(8, { name: "Neighbor" }),
		];
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
		});
		mocks.commandLine = "OFF";
		mocks.poolPlaybackAction.mockResolvedValue({ status: "no_change" });
		render(<PlaybackFaderBank count={2} />);

		fireEvent.click(screen.getByRole("button", { name: "Turn off Neighbor" }));

		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 2 },
				"off",
				{
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 7,
					},
				},
			),
		);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalledWith(
			7,
			"off",
			expect.anything(),
		);
		expect(mocks.resetCommandLine).toHaveBeenCalledOnce();
	});

	it("opens an empty slot without fabricating a playback number and allocates a changed draft on Apply", async () => {
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
			playbackSetArmed: true,
		});
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		);
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toHaveAttribute("data-topology", "3 buttons · fader");
		expect(screen.getByRole("radio", { name: "None" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
		fireEvent.change(screen.getByLabelText("Playback name"), {
			target: { value: "New Playback" },
		});
		expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
		await waitFor(() => expect(mocks.savePlaybackSlot).toHaveBeenCalledOnce());
		expect(mocks.savePlaybackSlot).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			expect.objectContaining({
				button_count: 3,
				has_fader: true,
			}),
			{
				expectedPageRevision: 3,
				expectedPageObjectId: "page-object-1",
			},
		);
	});

	it("assigns the armed Group to an empty page slot as a Group Master", async () => {
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
			playbackSetArmed: false,
		});
		mocks.commandLine = "ASSIGN GROUP 21";
		render(<PlaybackFaderBank count={1} />);

		fireEvent.click(
			screen.getByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		);

		await waitFor(() => expect(mocks.savePlaybackSlot).toHaveBeenCalledOnce());
		expect(mocks.savePlaybackSlot).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			expect.objectContaining({
				name: "Group 21",
				target: { type: "group", group_id: "21" },
			}),
			expect.objectContaining({
				expectedPageRevision: 3,
				expectedPageObjectId: "page-object-1",
			}),
		);
		expect(mocks.resetCommandLine).toHaveBeenCalledOnce();
	});

	it("accepts a complete remote Group source even when the local screen missed ASSIGN", async () => {
		const local = vi.spyOn(interactions, "useSetInteraction").mockReturnValue({
			ready: true,
			state: { phase: "idle", scope: { deskId: "main", showId: "show", surfaceId: "screen" } },
			arm: vi.fn(), chooseGroup: vi.fn(), choosePlayback: vi.fn(), enter: vi.fn(),
			clear: vi.fn(), cancel: vi.fn(), direct: vi.fn(),
		});
		try {
			Object.assign(mocks.state, { cueListSetTarget: null, cueListSetArmed: false });
			mocks.commandLine = "ASSIGN GROUP 7";
			mocks.executeCommandLine.mockResolvedValueOnce({ executed: true });
			const { container } = render(<PlaybackFaderBank pageNumber={2} firstSlot={31} count={1} tilePresentation />);
			const target = within(container.querySelector("article")!).getAllByRole("button")[0];
			expect(target).toBeEnabled();
			fireEvent.click(target);
			expect(mocks.executeCommandLine).toHaveBeenCalledWith("ASSIGN GROUP 7 AT PBK 2 . 31");
			expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		} finally {
			local.mockRestore();
		}
	});

	it.each([
		["software tile", false, true, "DYNAMIC"],
		["attached button", true, false, "CUELIST"],
		["software representation", false, false, "MACRO"],
		["secondary tile", true, true, "TIMECODE"],
	] as const)("assigns the shared command to an empty %s on the first tap", async (_label, hardware, tile, source) => {
		Object.assign(mocks.state, { cueListSetTarget: null, cueListSetArmed: false });
		mocks.hardwareConnected = hardware;
		mocks.commandLine = `ASSIGN ${source} 7`;
		mocks.executeCommandLine.mockResolvedValueOnce({ executed: true });
		const { container } = render(<PlaybackFaderBank pageNumber={4} firstSlot={31} count={1} tilePresentation={tile} />);
		const card = container.querySelector("article")!;
		const target = within(card).getAllByRole("button")[0];
		expect(target).toBeEnabled();
		fireEvent.pointerDown(target, { pointerType: "touch", pointerId: 7 });
		fireEvent.pointerUp(target, { pointerType: "touch", pointerId: 7 });
		fireEvent.click(target);
		await waitFor(() => expect(mocks.executeCommandLine).toHaveBeenCalledOnce());
		expect(mocks.executeCommandLine).toHaveBeenCalledWith(`ASSIGN ${source} 7 AT PBK 4 . 31`);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("does not flash a held button when touching an assigned playback as a Dynamic destination", () => {
		assignPlayback();
		mocks.hardwareConnected = true;
		mocks.commandLine = "ASSIGN DYNAMIC 2 AT";
		mocks.executeCommandLine.mockResolvedValueOnce({ executed: true });
		render(<PlaybackFaderBank count={1} />);
		const target = screen.getByRole("button", { name: "FLASH" });
		fireEvent.pointerDown(target, { pointerType: "touch", pointerId: 3 });
		fireEvent.pointerUp(target, { pointerType: "touch", pointerId: 3 });
		fireEvent.click(target);
		expect(mocks.executeCommandLine).toHaveBeenCalledWith("ASSIGN DYNAMIC 2 AT PBK 1");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("uses the scoped Cuelist authority for an empty slot default", () => {
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
			playbackSetArmed: true,
		});
		mocks.playbacks.cue_lists = [
			{ ...mocks.playbacks.cue_lists[0], id: "legacy", name: "Legacy" },
		];
		mocks.scopedCueLists = [
			{
				...mocks.playbacks.cue_lists[0],
				id: "scoped",
				name: "Scoped",
				pool_number: 1,
			},
		];

		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		);

		expect(screen.getByRole("radio", { name: "1 Scoped" })).toHaveAttribute(
			"aria-checked",
			"true",
		);
		expect(screen.queryByRole("radio", { name: "1 Legacy" })).toBeNull();
	});
});

describe("PlaybackFaderBank configuration shortcuts", () => {
	beforeEach(resetPlaybackFaderMocks);

	it("opens configuration when SHIFT is followed by the first playback button", () => {
		assignPlayback();
		mocks.state.shiftArmed = true;
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "GO +" }));
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toBeInTheDocument();
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("routes Update before playback execution with concrete playback and current Cue context", () => {
		assignPlayback();
		mocks.state.updateArmed = true;
		mocks.scopedCueLists[0].cues = [
			{
				id: "cue-2",
				number: 2,
				name: "Look",
				fade_millis: 0,
				delay_millis: 0,
				trigger: { type: "manual" },
				changes: [],
			},
		];
		mocks.playbacks.active = [
			{
				playback_number: 7,
				cue_list_id: "front",
				cue_index: 0,
				paused: false,
				master: 1,
				flash: false,
			},
		];
		const selected = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "update-test",
			priority: 1,
			accepts: ({ type }) => type === "update_target",
			handle: selected,
		});
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "GO +" }));
		expect(selected.mock.calls[0][0]).toEqual({
			type: "update_target",
			source: "touch",
			target: {
				family: { type: "cue" },
				object_id: "front",
				playback_address: { page: 1, position: 1 },
				cue_id: "cue-2",
				cue_number: 2,
				validate_active_context: true,
			},
		});
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		release();
	});
});

describe("PlaybackFaderBank selection and Record targets", () => {
	beforeEach(resetPlaybackFaderMocks);
	it("uses SELECT then any playback touch without firing the mapped button", async () => {
		assignPlayback();
		mocks.commandLine = "SELECT";
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "GO +" }));
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"select",
				{
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 7,
					},
				},
			),
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		expect(mocks.refresh).not.toHaveBeenCalled();
		expect(mocks.resetCommandLine).toHaveBeenCalledOnce();
	});

	it("makes the hardware card one display-only Cuelist selection surface", async () => {
		assignPlayback();
		mocks.hardwareConnected = true;
		mocks.scopedCueLists[0].cues = [
			{
				id: "cue-1",
				number: 1,
				name: "Opening",
				fade_millis: 0,
				delay_millis: 0,
				trigger: { type: "manual" },
				changes: [],
			},
		];
		const { container } = render(<PlaybackFaderBank count={1} />);
		expect(
			screen.queryByRole("button", { name: /Playback representation/ }),
		).not.toBeInTheDocument();
		const card = container.querySelector(".hardware-playback-card")!;
		fireEvent.click(card.querySelector("header b")!);
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"select",
				{
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 7,
					},
				},
			),
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "OPEN_BUILTIN",
			kind: "cuelists",
		});
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "OPEN_BUILTIN_CUELIST",
			number: 1,
		});
	});

	it("separates configured-color running, explicit selection, and empty states", () => {
		assignPlayback({ color: "#f6e58d" });
		mocks.playbacks.active = [
			{
				playback_number: 7,
				enabled: true,
				cue_index: 0,
				paused: false,
				master: 1,
				flash: false,
			},
		];
		mocks.playbacks.selected_playback = 7;
		const { container } = render(<PlaybackFaderBank count={2} />);
		expect(container.querySelector('[data-playback-slot="1"]')).toHaveClass(
			"playback-colored",
			"running",
			"selected",
		);
		expect(container.querySelector('[data-playback-slot="1"]')).toHaveStyle({
			"--playback-color": "#f6e58d",
		});
		expect(container.querySelector('[data-playback-slot="2"]')).toHaveClass(
			"empty",
		);
		expect(container.querySelector('[data-playback-slot="2"]')).not.toHaveClass(
			"playback-colored",
			"running",
			"selected",
		);
	});

	it("does not select the hardware card when a real button or fader operates", () => {
		assignPlayback();
		mocks.hardwareConnected = true;
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(screen.getByRole("button", { name: "GO +" }));
		fireEvent.input(
			screen.getByRole("slider", { name: "Page 1 playback 1 fader" }),
			{ target: { value: "42" } },
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			"button",
			{
				button: 1,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 1,
				},
			},
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			"master-absolute",
			{
				value: 0.42,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 7,
				},
			},
		);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			"select",
			{
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 7,
				},
			},
		);
	});
});

describe("PlaybackFaderBank Record targets", () => {
	beforeEach(resetPlaybackFaderMocks);

	it("makes the entire touch playback area one explicit-page Record target", async () => {
		assignPlayback();
		mocks.hardwareConnected = false;
		mocks.state.storeArmed = true;
		mocks.playbacks.pages.push({
			number: 3,
			name: "Page 3",
			slots: { "1": 7 },
		});
		const { container } = render(
			<PlaybackFaderBank pageNumber={3} count={1} />,
		);
		const card = container.querySelector("article")!;
		expect(card).toHaveClass(
			"store-target",
			"playback-command-target",
			"command-target-record",
		);
		expect(screen.getByText("RECORD TARGET")).toBeInTheDocument();
		const surfaces = [
			screen.getByRole("button", {
				name: "Playback representation page 3 playback 1",
			}),
			screen.getByRole("button", { name: "GO +" }),
			screen.getByRole("button", { name: "GO −" }),
			screen.getByRole("button", { name: "FLASH" }),
			screen.getByRole("slider", { name: "Master" }),
		];
		for (const surface of surfaces) {
			expect(fireEvent.pointerDown(surface, { pointerId: 4 })).toBe(true);
			fireEvent.click(surface);
		}
		await waitFor(() =>
			expect(mocks.recordCue).toHaveBeenCalledTimes(surfaces.length),
		);
		for (const call of mocks.recordCue.mock.calls)
			expect(call).toEqual([
				{
					target: { kind: "playback", page: 3, position: 1 },
					operation: "overwrite",
					timing: {},
					cueOnly: false,
					capturePolicy: "current_capture",
					activationPolicy: "go_to_if_normal",
				},
			]);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		expect(mocks.dispatch).toHaveBeenCalledTimes(surfaces.length);
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "SET_STORE_ARMED",
			value: false,
		});
		mocks.playbacks.pages.pop();
	});

	it("intercepts every attached hardware button and never its fader", async () => {
		assignPlayback();
		mocks.hardwareConnected = true;
		mocks.state.storeArmed = true;
		mocks.playbacks.pages.push({
			number: 3,
			name: "Page 3",
			slots: { "1": 7 },
		});
		render(<PlaybackFaderBank pageNumber={3} count={1} />);

		fireEvent.input(
			screen.getByRole("slider", { name: "Page 3 playback 1 fader" }),
			{
				target: { value: "42" },
			},
		);
		expect(mocks.recordCue).not.toHaveBeenCalled();

		mocks.poolPlaybackAction.mockClear();
		for (const name of ["GO +", "GO −", "FLASH"]) {
			const target = screen.getByRole("button", { name });
			fireEvent.pointerDown(target, { pointerId: 7 });
			fireEvent.pointerUp(target, { pointerId: 7 });
			fireEvent.click(target);
		}
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledTimes(3));
		expect(mocks.recordCue).toHaveBeenCalledWith({
			target: { kind: "playback", page: 3, position: 1 },
			operation: "overwrite",
			timing: {},
			cueOnly: false,
			capturePolicy: "current_capture",
			activationPolicy: "go_to_if_normal",
		});
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		mocks.playbacks.pages.pop();
	});

	it("uses all three expanded buttons, including an unused one, for a remote Record option", async () => {
		assignPlayback({
			footprint: {
				type: "wider",
				right_buttons: ["go", "none", "flash"],
				right_fader: "x_fade",
			},
		});
		mocks.hardwareConnected = true;
		mocks.commandLine = "REC + ";
		render(<PlaybackFaderBank playbackLayout={{ rows: [{
			first_position: 1, count: 2, presentation: "fader", button_count: 3,
		}] }} />);
		const buttons = within(screen.getByLabelText("Right controls for Playback 1")).getAllByRole("button");
		expect(buttons).toHaveLength(3);
		for (const button of buttons) {
			expect(button).toBeEnabled();
			fireEvent.pointerDown(button, { pointerId: 7 });
			fireEvent.pointerUp(button, { pointerId: 7 });
			fireEvent.click(button);
		}
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledTimes(3));
		expect(mocks.recordCue).toHaveBeenCalledWith(expect.objectContaining({ operation: "merge" }));
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it.each([
		["Add Cue", "overwrite", false],
		["Merge Cue", "merge", true],
		["Overwrite Cue", "overwrite", true],
	] as const)("asks for %s when the target contains exactly one Cue", async (label, operation, exactCue) => {
		assignPlayback();
		mocks.state.storeArmed = true;
		mocks.scopedCueLists[0].cues = [
			{
				id: "cue-2-0",
				number: "2.0",
				name: "Look",
				fade_millis: 0,
				delay_millis: 0,
				trigger: { type: "manual" },
				changes: [],
			},
		];
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		);
		expect(
			await screen.findByRole("dialog", { name: "Record Cue choice" }),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: label }));
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledOnce());
		expect(mocks.recordCue).toHaveBeenCalledWith({
			target: { kind: "playback", page: 1, position: 1 },
			operation,
			...(exactCue ? { cueNumber: "2.0" } : {}),
			timing: {},
			cueOnly: false,
			capturePolicy: "current_capture",
			activationPolicy: "go_to_if_normal",
		});
	});

	it.each([
		["merge", "RECORD ", "merge"],
		["add_existing", "RECORD ", "add_missing"],
		["add_cue", "RECORD ", "add_cue"],
		["merge", "RECORD ADD CUE ", "add_cue"],
		["add_cue", "RECORD SMART ", null],
	] as const)("records with the stored %s default or the line's one-off option (%s)", async (recordDefault, commandLine, operation) => {
		assignPlayback();
		mocks.state.storeArmed = true;
		mocks.recordDefault = recordDefault;
		mocks.commandLine = commandLine;
		mocks.scopedCueLists[0].cues = [
			{
				id: "cue-2-0",
				number: "2.0",
				name: "Look",
				fade_millis: 0,
				delay_millis: 0,
				trigger: { type: "manual" },
				changes: [],
			},
		];
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		);
		if (operation === null) {
			expect(
				await screen.findByRole("dialog", { name: "Record Cue choice" }),
			).toBeInTheDocument();
			expect(mocks.recordCue).not.toHaveBeenCalled();
			return;
		}
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledOnce());
		expect(
			screen.queryByRole("dialog", { name: "Record Cue choice" }),
		).toBeNull();
		expect(mocks.recordCue).toHaveBeenCalledWith(
			expect.objectContaining({
				target: { kind: "playback", page: 1, position: 1 },
				operation,
			}),
		);
		expect(mocks.recordCue.mock.calls[0][0]).not.toHaveProperty("cueNumber");
	});

	it.each([
		["touch", false],
		["hardware-connected", true],
	] as const)("records an empty %s playback card instead of requiring a child control", async (_surface, hardware) => {
		mocks.hardwareConnected = hardware;
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
			storeArmed: true,
		});
		const { container } = render(
			<PlaybackFaderBank pageNumber={4} count={1} />,
		);
		fireEvent.click(
			hardware
				? screen.getAllByRole("button", { name: "RECORD" }).at(-1)!
				: container.querySelector("article")!,
		);
		await waitFor(() =>
			expect(mocks.recordCue).toHaveBeenCalledWith({
				target: { kind: "playback", page: 4, position: 1 },
				operation: "overwrite",
				timing: {},
				cueOnly: false,
				capturePolicy: "current_capture",
				activationPolicy: "go_to_if_normal",
			}),
		);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it.each([false, true])("uses a remote RECORD on a playback-only screen without a command bar (attached %s)", async (hardware) => {
		mocks.hardwareConnected = hardware;
		mocks.commandLine = "RECORD ";
		Object.assign(mocks.state, { cueListSetTarget: null, cueListSetArmed: false, storeArmed: false });
		const { container } = render(<PlaybackFaderBank pageNumber={2} firstSlot={31} count={1} tilePresentation={!hardware} />);
		const target = within(container.querySelector("article")!).getAllByRole("button")[0];
		expect(target).toBeEnabled();
		fireEvent.pointerDown(target, { pointerType: "touch", pointerId: 4 });
		fireEvent.pointerUp(target, { pointerType: "touch", pointerId: 4 });
		fireEvent.click(target);
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledOnce());
		expect(mocks.recordCue).toHaveBeenCalledWith(expect.objectContaining({
			target: { kind: "playback", page: 2, position: 31 },
		}));
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("keeps Record armed and the command intact when the typed action fails", async () => {
		mocks.state.storeArmed = true;
		mocks.recordCue.mockResolvedValueOnce(null);
		const { container } = render(
			<PlaybackFaderBank pageNumber={4} count={1} />,
		);

		fireEvent.click(container.querySelector("article")!);
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledOnce());
		expect(mocks.dispatch).not.toHaveBeenCalledWith({
			type: "SET_STORE_ARMED",
			value: false,
		});
		expect(mocks.resetCommandLine).not.toHaveBeenCalled();
	});
});

describe("Playback Record desk actions", () => {
	beforeEach(() => {
		resetPlaybackFaderMocks();
		mocks.commandLine = "RECORD ";
	});

	function request(control = "7", value = "72", desk_id = "desk-1", session_id: string | null = "session-1") {
		type Args = Parameters<typeof routeOperatorEvent>;
		act(() => routeOperatorEvent({
			type: "operator_notification",
			notification: {
				type: "desk_action",
				revision: 1,
				notification: { action: "record-playback", control, value, desk_id, session_id, path: null },
			},
		} as Args[0], { desk: { id: "desk-1" }, session_id: "session-1" } as Args[1], {} as Args[2]));
	}

	it("prompts once for an off-page Cue and resets the desk only after committing", async () => {
		assignPlayback();
		mocks.playbacks.pages.push({ number: 7, name: "Other", slots: { "72": 7 } });
		mocks.scopedCueLists[0].cues = [{ number: "2.0" }];
		render(<PlaybackRecordRequestHost />);
		request();
		request("3", "2");
		const merge = await screen.findByRole("button", { name: "Merge Cue" });
		expect(screen.getByRole("dialog")).toHaveTextContent("Playback 7.72");
		expect(mocks.recordCue).not.toHaveBeenCalled();
		expect(mocks.resetCommandLine).not.toHaveBeenCalled();
		fireEvent.click(merge);
		await waitFor(() => expect(mocks.resetCommandLine).toHaveBeenCalledOnce());
		expect(mocks.recordCue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
			operation: "merge", cueNumber: "2.0",
			target: { kind: "playback", page: 7, position: 72 },
		}));
		expect(mocks.dispatch).toHaveBeenCalledWith({ type: "SET_STORE_ARMED", value: false });
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("ignores another desk, another session and malformed addresses", () => {
		render(<PlaybackRecordRequestHost />);
		request("1", "1", "desk-2");
		request("1", "1", "desk-1", "session-2");
		request("1.2", "1");
		request("1", "0");
		request("1", "1001");
		request("100", "1");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(mocks.topologyView).not.toHaveBeenCalled();
	});

	it("asks before creating an empty playback and keeps REC armed on cancel or failure", async () => {
		render(<PlaybackRecordRequestHost />);
		request("99", "1000", "desk-1", null);
		await screen.findByRole("button", { name: "Add Cue" });
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(mocks.recordCue).not.toHaveBeenCalled();
		mocks.recordCue.mockResolvedValueOnce(null);
		request();
		fireEvent.click(await screen.findByRole("button", { name: "Add Cue" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(mocks.recordCue).toHaveBeenCalledOnce();
		expect(mocks.dispatch).not.toHaveBeenCalled();
		expect(mocks.resetCommandLine).not.toHaveBeenCalled();
	});

	it("waits for the command projection and drops a replaced command", async () => {
		mocks.commandLine = "FIXTURE";
		const { rerender } = render(<PlaybackRecordRequestHost />);
		request();
		expect(screen.queryByRole("button", { name: "Add Cue" })).toBeNull();
		mocks.commandLine = "RECORD ";
		rerender(<PlaybackRecordRequestHost />);
		await screen.findByRole("button", { name: "Add Cue" });
		mocks.commandLine = "SET";
		rerender(<PlaybackRecordRequestHost />);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(mocks.recordCue).not.toHaveBeenCalled();
		expect(mocks.resetCommandLine).not.toHaveBeenCalled();
	});

	it.each([
		["RECORD ADD EXISTING ", "Add Existing", "add_missing"],
		["REC + ", "Merge", "merge"],
		["RECORD ", "Add Cue", "add_cue"],
	])("resolves %s against the desk default before confirming", async (text, label, operation) => {
		assignPlayback();
		mocks.recordDefault = "add_cue";
		mocks.commandLine = text;
		render(<PlaybackRecordRequestHost />);
		request("1", "1");
		const button = await screen.findByRole("button", { name: label });
		expect(mocks.recordCue).not.toHaveBeenCalled();
		fireEvent.click(button);
		await waitFor(() => expect(mocks.resetCommandLine).toHaveBeenCalledOnce());
		expect(mocks.recordCue).toHaveBeenCalledWith(expect.objectContaining({ operation }));
	});
});

describe("PlaybackFaderBank action dispatch and persistence", () => {
	beforeEach(resetPlaybackFaderMocks);
	it.each([false, true])(
		"labels LoTP Group Masters with hardware %s",
		(hardware) => {
			assignPlayback({ target: { type: "group", group_id: "group-front" } });
			mocks.hardwareConnected = hardware;
			mocks.portableGroups.mockReturnValue([
				{
					id: "group-front",
					body: { fixtures: ["one", "two"], group_master_mode: "lotp" },
				},
			]);
			render(<PlaybackFaderBank count={1} />);
			expect(
				screen.getByText(hardware ? "LoTP" : "LoTP · 2 Fixtures"),
			).toBeInTheDocument();
		},
	);

	it.each([
		false,
		true,
	])("uses the controllable master for software and physical position for hardware (%s)", async (hardware) => {
		assignPlayback();
		mocks.hardwareConnected = hardware;
		mocks.playbacks.active = [
			{
				playback_number: 7,
				cue_list_id: "front",
				cue_index: 0,
				master: 1,
				fader_position: 0,
				fader_pickup_required: true,
				fader_pickup_target: 1,
			},
		];
		render(<PlaybackFaderBank count={1} />);
		const slider = screen.getByRole("slider", {
			name: hardware ? "Page 1 playback 1 fader" : "Master",
		});
		expect(slider).toHaveValue(hardware ? "0" : "100");
		if (hardware) {
			expect(document.querySelector(".hardware-fader")).toHaveAttribute(
				"data-pickup-physical",
				"0",
			);
			expect(document.querySelector(".hardware-fader")).toHaveAttribute(
				"data-pickup-target",
				"1",
			);
		} else {
			expect(slider.closest("label")).toHaveTextContent("100%");
			vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
				top: 100,
				bottom: 500,
				height: 400,
				width: 100,
				left: 0,
				right: 100,
				x: 0,
				y: 100,
				toJSON: () => undefined,
			});
			fireEvent.pointerDown(slider, {
				clientX: 50,
				clientY: 120,
				pointerId: 1,
			});
			fireEvent.pointerUp(slider, { clientX: 50, clientY: 120, pointerId: 1 });
			await waitFor(() =>
				expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
					{ page: 1, position: 1 },
					"master-absolute",
					{
						value: 1,
						control_source: {
							surface_id: expect.stringMatching(/^software:/),
							control_id: 7,
						},
					},
				),
			);
		}
	});

	it("commits rapid and slow touch fader changes as absolute values with retained surface source", async () => {
		assignPlayback({ target: { type: "group", group_id: "group-front" } });
		render(<PlaybackFaderBank count={1} />);
		const fader = screen.getByRole("slider", { name: "Group master" });

		fireEvent.input(fader, { target: { value: "87" } });
		fireEvent.input(fader, { target: { value: "13" } });
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
				{ page: 1, position: 1 },
				"master-absolute",
				{
					value: 0.13,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 7,
					},
				},
			),
		);

		fireEvent.input(fader, { target: { value: "42" } });
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
				{ page: 1, position: 1 },
				"master-absolute",
				{
					value: 0.42,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 7,
					},
				},
			),
		);
		expect(
			mocks.poolPlaybackAction.mock.calls.every(
				([address, action, options]) =>
					address.page === 1 &&
					address.position === 1 &&
					action === "master-absolute" &&
					options.control_source.surface_id ===
						mocks.poolPlaybackAction.mock.calls[0][2].control_source.surface_id,
			),
		).toBe(true);
	});
	it("keeps the zero Group Master warning with the intensity instead of the summary", () => {
		assignPlayback({ target: { type: "group", group_id: "group-front" } });
		mocks.playbacks.active = [{ playback_number: 7, master: 0 }];
		const { container } = render(<PlaybackFaderBank count={1} />);

		expect(screen.getByText("0% master · ▲")).toBeInTheDocument();
		expect(container.querySelector(".playback-summary")).not.toHaveTextContent(
			"0%",
		);
		expect(
			container.querySelector(".vertical-touch-fader > strong"),
		).toHaveTextContent("0% master · ▲");
	});
	it("dispatches the configured index and the concrete held Flash lifetime", async () => {
		assignPlayback();
		const { container } = render(<PlaybackFaderBank count={1} />);
		expect(container.querySelector(".vertical-touch-fader-stack")).toHaveClass(
			"action-count-3",
		);
		const go = screen.getByRole("button", { name: "GO +" });
		fireEvent.pointerDown(go, { pointerId: 3 });
		expect(go).toHaveClass("playback-button-active");
		fireEvent.click(go);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			"button",
			{
				button: 1,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 1,
				},
			},
		);
		const flash = screen.getByRole("button", { name: "FLASH" });
		fireEvent.pointerDown(flash, { pointerId: 4 });
		fireEvent.pointerUp(flash, { pointerId: 4 });
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"flash",
				{
					pressed: true,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 3,
					},
				},
			),
		);
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"flash",
				{
					pressed: false,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 3,
					},
				},
			),
		);
	});

	it.each([
		"cancel",
		"lost capture",
	])("releases a held Flash once after pointer %s", async (release) => {
		assignPlayback();
		render(<PlaybackFaderBank count={1} />);
		const flash = screen.getByRole("button", { name: "FLASH" });
		fireEvent.pointerDown(flash, { pointerId: 4 });
		if (release === "cancel") fireEvent.pointerCancel(flash, { pointerId: 4 });
		else {
			fireEvent.lostPointerCapture(flash, { pointerId: 4 });
			await waitFor(() =>
				expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1),
			);
			fireEvent.pointerUp(window, { pointerId: 4 });
		}
		fireEvent.lostPointerCapture(flash, { pointerId: 4 });

		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2),
		);
		expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 },
			"flash",
			{
				pressed: false,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 3,
				},
			},
		);
	});

	it.each(["pointerup", "pointercancel"])("releases an actual encoder center's original address/source after page change on %s", async (finish) => {
		assignPlayback({ buttons: ["flash", "none", "none"], button_count: 1 });
		const playbackLayout = { rows: [{ first_position: 1, count: 1, presentation: "push_encoder" as const, button_count: 1 }] };
		const bank = render(<PlaybackFaderBank surfaceId="main" count={1} playbackLayout={playbackLayout} />);
		const center = bank.container.querySelector(".touch-encoder-push")!;
		fireEvent(center, Object.assign(new Event("pointerdown", { bubbles: true }), { pointerId: 44 }));
		await waitFor(() => expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 }, "flash", expect.objectContaining({ pressed: true }),
		));
		const source = mocks.poolPlaybackAction.mock.calls[0][2].control_source;
		bank.rerender(<PlaybackFaderBank surfaceId="main" pageNumber={2} count={1} playbackLayout={playbackLayout} />);
		fireEvent(window, Object.assign(new Event(finish), { pointerId: 44 }));
		await waitFor(() => expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 }, "flash", { pressed: false, control_source: source },
		));
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("releases the original encoder center keyboard hold after its page disappears", async () => {
		assignPlayback({ buttons: ["flash", "none", "none"], button_count: 1 });
		const playbackLayout = { rows: [{ first_position: 1, count: 1, presentation: "push_encoder" as const, button_count: 1 }] };
		const bank = render(<PlaybackFaderBank surfaceId="main" count={1} playbackLayout={playbackLayout} />);
		const center = bank.container.querySelector(".touch-encoder-push")!;
		fireEvent.keyDown(center, { key: " ", repeat: false });
		fireEvent.keyDown(center, { key: " ", repeat: true });
		await waitFor(() => expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 }, "flash", expect.objectContaining({ pressed: true }),
		));
		const source = mocks.poolPlaybackAction.mock.calls[0][2].control_source;
		bank.rerender(<PlaybackFaderBank surfaceId="main" pageNumber={2} count={1} playbackLayout={playbackLayout} />);
		fireEvent.keyUp(window, { key: " " });
		await waitFor(() => expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 }, "flash", { pressed: false, control_source: source },
		));
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("keeps two mounted controls of the same configured surface independently held", async () => {
		assignPlayback();
		const held = new Set<string>();
		mocks.poolPlaybackAction.mockImplementation(
			async (_address, action, input) => {
				if (action === "flash") {
					const key = JSON.stringify(input.control_source);
					if (input.pressed) held.add(key);
					else held.delete(key);
				}
				return { status: "changed" };
			},
		);
		const first = render(<PlaybackFaderBank surfaceId="main" count={1} />);
		const second = render(<PlaybackFaderBank surfaceId="main" count={1} />);
		fireEvent(
			within(first.container).getByRole("button", { name: "FLASH" }),
			Object.assign(new Event("pointerdown", { bubbles: true }), {
				pointerId: 4,
			}),
		);
		fireEvent(
			within(second.container).getByRole("button", { name: "FLASH" }),
			Object.assign(new Event("pointerdown", { bubbles: true }), {
				pointerId: 5,
			}),
		);
		await waitFor(() => expect(held.size).toBe(2));
		const presses = mocks.poolPlaybackAction.mock.calls.slice(0, 2);
		expect(presses.map(([address]) => address)).toEqual([
			{ page: 1, position: 1 },
			{ page: 1, position: 1 },
		]);
		expect(presses[0][2].control_source).not.toEqual(
			presses[1][2].control_source,
		);
		first.rerender(
			<PlaybackFaderBank surfaceId="main" pageNumber={2} count={1} />,
		);
		await Promise.resolve();
		expect(held.size).toBe(2);
		expect(
			within(first.container).queryByRole("button", { name: "FLASH" }),
		).not.toBeInTheDocument();
		fireEvent(window, Object.assign(new Event("pointerup"), { pointerId: 99 }));
		await Promise.resolve();
		expect(held.size).toBe(2);
		fireEvent(window, Object.assign(new Event("pointerup"), { pointerId: 4 }));
		await waitFor(() => expect(held.size).toBe(1));
		first.unmount();
		expect(mocks.poolPlaybackAction.mock.calls[2][0]).toEqual({
			page: 1,
			position: 1,
		});
		expect(mocks.poolPlaybackAction.mock.calls[2][2]).toEqual({
			pressed: false,
			control_source: presses[0][2].control_source,
		});
		second.unmount();
		await waitFor(() => expect(held.size).toBe(0));
		expect(mocks.poolPlaybackAction.mock.calls[3][2]).toEqual({
			pressed: false,
			control_source: presses[1][2].control_source,
		});
	});

	it("retains a keyboard hold through an empty page until the actual key release", async () => {
		assignPlayback();
		const bank = render(<PlaybackFaderBank count={1} />);
		fireEvent.keyDown(screen.getByRole("button", { name: "FLASH" }), {
			key: " ",
			repeat: false,
		});
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1),
		);
		const press = mocks.poolPlaybackAction.mock.calls[0];
		bank.rerender(<PlaybackFaderBank pageNumber={2} count={1} />);
		await Promise.resolve();
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		fireEvent.keyUp(window, { key: "Enter" });
		await Promise.resolve();
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		fireEvent.keyUp(window, { key: " " });
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2),
		);
		expect(mocks.poolPlaybackAction.mock.calls[1]).toEqual([
			press[0],
			"flash",
			{ pressed: false, control_source: press[2].control_source },
		]);
	});

	it("releases a held Flash when the bank unmounts", async () => {
		assignPlayback();
		const { unmount } = render(<PlaybackFaderBank count={1} />);
		fireEvent.pointerDown(screen.getByRole("button", { name: "FLASH" }), {
			pointerId: 4,
		});
		unmount();

		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2),
		);
		expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 },
			"flash",
			{
				pressed: false,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 3,
				},
			},
		);
	});

	it("orders release after a delayed press and retains its original semantic", async () => {
		assignPlayback();
		let resolvePress!: (value: { status: string }) => void;
		mocks.poolPlaybackAction
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolvePress = resolve;
					}),
			)
			.mockResolvedValue({ status: "no_change" });
		const { rerender } = render(<PlaybackFaderBank count={1} />);
		fireEvent.pointerDown(screen.getByRole("button", { name: "FLASH" }), {
			pointerId: 4,
		});
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"flash",
				{
					pressed: true,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 3,
					},
				},
			),
		);
		mocks.playbacks.pool = [
			playbackDefinition(7, { buttons: ["go", "go_minus", "swap"] }),
		];
		mocks.hardwareConnected = true;
		rerender(<PlaybackFaderBank count={1} />);

		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(1);
		fireEvent.pointerUp(window, { pointerId: 4 });
		resolvePress({ status: "changed" });
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
				{ page: 1, position: 1 },
				"flash",
				{
					pressed: false,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 3,
					},
				},
			),
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2);
		expect(screen.getByRole("button", { name: "SWAP" })).toBeInTheDocument();
	});

	it("omits disabled touch buttons while preserving configured button indices", async () => {
		assignPlayback({ buttons: ["go", "none", "flash"], button_count: 3 });
		const { container } = render(<PlaybackFaderBank count={1} />);
		expect(
			screen.queryByRole("button", { name: "DISABLED" }),
		).not.toBeInTheDocument();
		expect(container.querySelector(".vertical-touch-fader-stack")).toHaveClass(
			"action-count-2",
		);
		expect(
			container.querySelectorAll(".vertical-touch-fader-actions .ui-button"),
		).toHaveLength(2);
		fireEvent.pointerDown(screen.getByRole("button", { name: "FLASH" }), {
			pointerId: 4,
		});
		await waitFor(() =>
			expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				"flash",
				{
					pressed: true,
					control_source: {
						surface_id: expect.stringMatching(/^software:/),
						control_id: 3,
					},
				},
			),
		);
	});

	it("makes one configured faderless touch action fill its playback section", () => {
		assignPlayback({
			buttons: ["flash", "none", "none"],
			button_count: 1,
			has_fader: false,
		});
		const { container } = render(<PlaybackFaderBank count={1} />);
		const action = screen.getByRole("button", { name: "FLASH" });
		expect(action).toHaveClass("single-button-playback-action");
		expect(
			action.querySelector(".single-button-playback-identity strong"),
		).toHaveTextContent("1.1");
		expect(action).toHaveTextContent("Front Wash");
		expect(action).toHaveTextContent("FLASH");
		expect(
			container.querySelector(".faderless-playback-actions"),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "DISABLED" }),
		).not.toBeInTheDocument();
	});

	it("compacts only the one-unit software row so every card fits its track", () => {
		assignPlayback({
			buttons: ["go", "none", "none"],
			button_count: 1,
			has_fader: false,
		});
		const { container, rerender } = render(
			<PlaybackFaderBank
				count={1}
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 1,
							presentation: "buttons" as const,
							button_count: 1,
						},
					],
				}}
			/>,
		);
		expect(container.querySelector(".touch-playback-card")).toHaveClass(
			"playback-row-compact",
		);

		rerender(
			<PlaybackFaderBank
				count={1}
				playbackLayout={{
					rows: [
						{
							first_position: 1,
							count: 1,
							presentation: "buttons" as const,
							button_count: 2,
						},
					],
				}}
			/>,
		);
		expect(container.querySelector(".touch-playback-card")).not.toHaveClass(
			"playback-row-compact",
		);
	});

	it.each([
		["two", ["go", "flash", "none"], 2],
		["three", ["go", "go_minus", "flash"], 3],
	] as const)("lays out %s faderless touch buttons side by side", (_count, actions, visibleCount) => {
		assignPlayback({
			buttons: actions,
			button_count: visibleCount,
			has_fader: false,
		});
		const { container } = render(<PlaybackFaderBank count={1} />);
		const actionRow = container.querySelector(".faderless-playback-actions")!;
		expect(actionRow).toHaveStyle({
			"--playback-action-count": String(visibleCount),
		});
		expect(actionRow.querySelectorAll(".ui-button")).toHaveLength(visibleCount);
		expect(
			container.querySelector(".single-button-playback-action"),
		).not.toBeInTheDocument();
	});
});

describe("PlaybackFaderBank pane footprints", () => {
	beforeEach(resetPlaybackFaderMocks);

	const rows = [1, 3, 5].map((first_position) => ({
		first_position,
		count: 2,
		presentation: "buttons" as const,
		button_count: 1,
	}));

	it("expands three authored actions in a one-button layout, including on a hardware-linked pane", () => {
		assignPlayback({ footprint: { type: "pane_normal" } });
		const { container, rerender } = render(
			<PlaybackFaderBank paneFootprints tilePresentation playbackLayout={{ rows }} />,
		);
		const anchor = () => container.querySelector<HTMLElement>('[data-playback-slot="1"]')!;
		expect(anchor()).toHaveStyle({ gridRow: "1 / span 3" });
		expect(anchor()).toHaveAttribute("data-has-fader", "false");
		expect(anchor()).toHaveAttribute("data-button-count", "3");
		expect(container.querySelector('[data-playback-slot="3"]')).toBeNull();
		expect(container.querySelector('[data-playback-slot="5"]')).toBeNull();
		expect(container.querySelector('[data-playback-slot="2"]')).toBeInTheDocument();
		rerender(
			<PlaybackFaderBank paneFootprints hardwareConnected playbackLayout={{ rows }} />,
		);
		expect(anchor()).toHaveAttribute("data-ui-component", "touch-playback-card");
		fireEvent.click(anchor().querySelector<HTMLButtonElement>('[data-playback-button-index="2"]')!);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
			{ page: 1, position: 1 },
			"button",
			{
				button: 2,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 2,
				},
			},
		);
	});

	it("shows an explicit Single Button or an unfit expansion as one action in a controls pane", () => {
		assignPlayback({ footprint: { type: "pane_normal" } });
		const { container, rerender } = render(
			<PlaybackFaderBank paneFootprints playbackLayout={{ rows: rows.slice(0, 2) }} />,
		);
		expect(screen.getByRole("button", { name: "Playback 1.1: Front Wash" })).toBeInTheDocument();
		expect(container.querySelector('[data-playback-slot="3"]')).toBeInTheDocument();
		assignPlayback({ footprint: { type: "single_button" } });
		rerender(<PlaybackFaderBank paneFootprints playbackLayout={{ rows }} />);
		expect(screen.getByRole("button", { name: "Playback 1.1: Front Wash" })).toBeInTheDocument();
		expect(container.querySelector('[data-playback-slot="5"]')).toBeInTheDocument();
	});

	it("routes Wider controls to the anchor and respects the pane row's fader capability", () => {
		assignPlayback({
			footprint: {
				type: "pane_wider",
				right_buttons: ["pause", "none", "none"],
				right_fader: "master",
			},
		});
		const { rerender } = render(
			<PlaybackFaderBank
				paneFootprints
				tilePresentation
				playbackLayout={{ rows: rows.map((row) => ({ ...row, presentation: "fader" })) }}
			/>,
		);
		const rightControls = () =>
			within(screen.getByRole("group", { name: "Right controls for Playback 1" }));
		fireEvent.click(rightControls().getByRole("button", { name: "PAUSE" }));
		expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 },
			"button",
			{
				button: 4,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 4,
				},
			},
		);
		fireEvent.change(rightControls().getByRole("slider"), { target: { value: "75" } });
		expect(mocks.poolPlaybackAction).toHaveBeenLastCalledWith(
			{ page: 1, position: 1 },
			"configured-fader-absolute",
			{
				fader: 2,
				value: 0.75,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 8,
				},
			},
		);
		rerender(<PlaybackFaderBank paneFootprints tilePresentation playbackLayout={{ rows }} />);
		expect(rightControls().queryByRole("slider")).not.toBeInTheDocument();
	});
});

describe("PlaybackFaderBank faderless controls and runtime feedback", () => {
	beforeEach(resetPlaybackFaderMocks);

	it("dispatches TEMP as a press-to-toggle action on successive clicks", () => {
		assignPlayback({
			buttons: ["temp", "none", "none"],
			button_count: 1,
			has_fader: false,
		});
		render(<PlaybackFaderBank count={1} />);
		const temp = screen.getByRole("button", { name: "TEMP" });
		fireEvent.click(temp);
		fireEvent.click(temp);
		expect(mocks.poolPlaybackAction).toHaveBeenNthCalledWith(
			1,
			{ page: 1, position: 1 },
			"button",
			{
				button: 1,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 1,
				},
			},
		);
		expect(mocks.poolPlaybackAction).toHaveBeenNthCalledWith(
			2,
			{ page: 1, position: 1 },
			"button",
			{
				button: 1,
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^software:/),
					control_id: 1,
				},
			},
		);
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(2);
	});

	it("renders only persisted controls for a one-button faderless playback", () => {
		assignPlayback({
			buttons: ["toggle", "none", "none"],
			button_count: 1,
			has_fader: false,
		});
		render(<PlaybackFaderBank count={1} />);
		expect(screen.getByRole("button", { name: "TOGGLE" })).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "GO −" }),
		).not.toBeInTheDocument();
		expect(screen.queryByRole("slider")).not.toBeInTheDocument();
	});

	it("shows X-fade direction/progress without pickup presentation in touch mode", () => {
		assignPlayback({ fader: "x_fade" });
		mocks.playbacks.active = [
			{
				playback_number: 7,
				cue_list_id: "front",
				cue_index: 0,
				current_cue_number: 1,
				effective_next_cue_number: 2,
				enabled: true,
				master: 1,
				flash: false,
				fader_position: 0.25,
				fader_pickup_required: true,
				fader_pickup_target: 0,
				manual_xfade_position: 0.25,
				manual_xfade_direction: "towards_high",
				manual_xfade_progress: 0.25,
			},
		];
		render(<PlaybackFaderBank count={1} />);
		expect(screen.getByText("Travel towards high")).toBeInTheDocument();
		expect(screen.getByText("Cue 1 → 2 · 25%")).toBeInTheDocument();
		expect(screen.queryByText(/Physical/)).not.toBeInTheDocument();
		expect(
			document.querySelector(".hardware-fader-pickup-difference"),
		).not.toBeInTheDocument();
	});

	it("uses the authoritative pickup target only while hardware authority requires it", () => {
		assignPlayback();
		mocks.hardwareConnected = true;
		mocks.playbacks.active = [
			{
				playback_number: 7,
				cue_list_id: "front",
				cue_index: 0,
				current_cue_number: 1,
				enabled: false,
				master: 1,
				fader_position: 0.8,
				fader_pickup_required: true,
				fader_pickup_target: 0.1,
			},
		];
		const rendered = render(<PlaybackFaderBank count={1} />);
		const fader = document.querySelector(".hardware-fader");
		expect(fader).toHaveAttribute("data-pickup-physical", "0.8");
		expect(fader).toHaveAttribute("data-pickup-target", "0.1");
		expect(fader).toHaveAttribute("data-pickup-direction", "lower");
		expect(
			screen.getByRole("slider", { name: "Page 1 playback 1 fader" }),
		).toHaveAttribute(
			"aria-description",
			"Physical 80%. Target 10%. Lower to 10%.",
		);
		expect(
			document.querySelector(".hardware-fader-pickup-difference"),
		).toBeInTheDocument();
		expect(document.querySelector("article")).not.toHaveClass(
			"pickup-required",
		);

		mocks.playbacks.active[0] = {
			...mocks.playbacks.active[0],
			fader_position: 0.8,
			fader_pickup_required: false,
			fader_pickup_target: null,
		};
		rendered.rerender(
			<PlaybackFaderBank key="replacement-authority" count={1} />,
		);
		expect(
			document.querySelector(".hardware-fader-pickup-difference"),
		).not.toBeInTheDocument();
		expect(screen.queryByText(/Physical/)).not.toBeInTheDocument();
	});

	it("shows authoritative pickup feedback for a physical Group Master", () => {
		assignPlayback({ target: { type: "group", group_id: "group-front" } });
		mocks.hardwareConnected = true;
		mocks.playbacks.active = [
			{
				playback_number: 7,
				master: 0.75,
				fader_position: 0.2,
				fader_pickup_required: true,
				fader_pickup_target: 0.75,
			},
		];

		render(<PlaybackFaderBank count={1} />);

		const fader = document.querySelector(".hardware-fader");
		expect(fader).toHaveAttribute("data-pickup-physical", "0.2");
		expect(fader).toHaveAttribute("data-pickup-target", "0.75");
		expect(fader).toHaveAttribute("data-pickup-direction", "raise");
	});

	it("routes a playback right-click directly to that card", () => {
		assignPlayback();
		const { container } = render(<PlaybackFaderBank count={1} />);
		fireEvent.contextMenu(container.querySelector("article")!);
		expect(
			screen.getByRole("dialog", { name: "Playback Configuration" }),
		).toBeInTheDocument();
	});

	it("clears atomically through None plus Apply", async () => {
		assignPlayback();
		mocks.state.playbackSetArmed = true;
		render(<PlaybackFaderBank count={1} />);
		fireEvent.click(
			screen.getByRole("button", {
				name: "Playback representation page 1 playback 1",
			}),
		);
		fireEvent.click(screen.getByRole("radio", { name: "None" }));
		expect(mocks.clearPlaybackSlot).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
		await waitFor(() =>
			expect(mocks.clearPlaybackSlot).toHaveBeenCalledWith(
				{ page: 1, position: 1 },
				{
					expectedPageRevision: 3,
					expectedPageObjectId: "page-object-1",
				},
			),
		);
		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Playback Configuration" }),
			).not.toBeInTheDocument(),
		);
	});
});

function soloBank(
	initial: readonly PlaybackSoloRegion[] = [],
	presentation: "buttons" | "push_encoder" = "buttons",
	layout?: ComponentProps<typeof PhysicalPlaybackFaderBank>["playbackLayout"],
	tilePresentation = false,
) {
	let regions = initial;
	let revision = 1;
	const save = vi.fn<PlaybackSoloTransport["save"]>(
		async (_scope, expectedRevision, next, requestId) => {
			expect(expectedRevision).toBe(revision);
			regions = structuredClone(next);
			revision += 1;
			return {
				showId: "show-1",
				revision,
				regions,
				requestId,
				changed: true,
				replayed: false,
			};
		},
	);
	const transport: PlaybackSoloTransport = {
		loadSnapshot: async () => ({ showId: "show-1", revision, regions }),
		save,
		subscribe: (_scope, observer) => {
			queueMicrotask(() => observer.ready?.());
			return { close: () => {} };
		},
	};
	function SettingsHost() {
		const [open, setOpen] = useState(false);
		return <>
			<PlaybackPaneTitleControls surfaceId="main" />
			<button onClick={() => setOpen(true)}>Manage Solo Regions</button>
			{open && <PlaybackSoloSettings surfaceId="main" onClose={() => setOpen(false)} />}
		</>;
	}
	const view = () => (
		<PlaybackSoloProvider
			authority={{ authorityId: "desk-session", scope: { showId: "show-1" } }}
			transport={transport}
		>
			<PlaybackSoloEditorProvider>
			<SettingsHost />
			<PlaybackFaderBank
				pageNumber={mocks.playbacks.active_page}
				tilePresentation={tilePresentation}
				count={4}
				playbackLayout={
					layout ?? {
						rows: [
							{
								first_position: 1,
								count: 4,
								presentation,
								button_count: 1,
							},
						],
					}
				}
			/>
			</PlaybackSoloEditorProvider>
		</PlaybackSoloProvider>
	);
	const rendered = render(view());
	return {
		...rendered,
		save,
		regions: () => regions,
		rerenderBank: () => rendered.rerender(view()),
	};
}

describe("shared Playback grid Solo configuration", () => {
	beforeEach(() => {
		resetPlaybackFaderMocks();
		mocks.playbacks.pages = [
			{ number: 1, name: "Main", slots: { "1": 1, "2": 2, "3": 3, "4": 4 } },
			{ number: 2, name: "Other", slots: { "1": 1 } },
		];
		mocks.playbacks.active_page = 1;
		mocks.playbacks.pool = [1, 2, 3, 4].map((position) =>
			playbackDefinition(position, {
				buttons: ["flash", "none", "none"],
				button_count: 1,
				has_fader: false,
			}),
		);
		Object.assign(mocks.state, {
			cueListSetTarget: null,
			cueListSetArmed: false,
		});
	});

	it("labels only saved current-page Solo members while retaining each tile's actual action", async () => {
		mocks.playbacks.pool = [1, 2, 3, 4].map(position => playbackDefinition(position, {
			buttons: [position === 2 ? "flash" : "go", "none", "none"], button_count: 1, has_fader: false,
		}));
		const bank = soloBank([{ id: "region", name: "Looks", members: [{ page: 1, position: 1 }, { page: 1, position: 2 }] }], "buttons", undefined, true);
		await screen.findByText("SOLO · GO +");
		expect(bank.container.querySelector('[data-playback-slot="2"] .playback-tile-action-label')).toHaveTextContent(/^FLASH$/);
		expect(bank.container.querySelector('[data-playback-slot="3"] .playback-tile-action-label')).toHaveTextContent(/^GO \+$/);
		mocks.playbacks.active_page = 2;
		bank.rerenderBank();
		await waitFor(() => expect(screen.queryByText("SOLO · GO +")).toBeNull());
	});

	it("re-enables Solo settings after saving one region color and lets another region save independently", async () => {
		const first = { id: "region-a", name: "Stage looks", members: [{ page: 1, position: 1 }] };
		const second = { id: "region-b", name: "Audience looks", members: [{ page: 1, position: 2 }] };
		const bank = soloBank([first, second]);
		await waitFor(() => expect(bank.container.querySelector('[data-playback-slot="1"]')).toHaveClass("playback-solo-member"));
		fireEvent.click(screen.getByRole("button", { name: "Manage Solo Regions" }));
		fireEvent.click(screen.getByRole("button", { name: "Stage looks" }));
		fireEvent.click(screen.getByRole("button", { name: /#FFB30F/ }));
		fireEvent.click(screen.getByRole("option", { name: "Use color #06b6d4" }));
		await waitFor(() => expect(bank.regions()[0].color).toBe("#06b6d4"));
		await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled());
		expect(screen.getByRole("button", { name: "Audience looks" })).toBeEnabled();
		fireEvent.click(screen.getByRole("button", { name: "Audience looks" }));
		fireEvent.click(screen.getByRole("button", { name: /#FFB30F/ }));
		fireEvent.click(screen.getByRole("option", { name: "Use color #22c55e" }));
		await waitFor(() => expect(bank.regions()).toEqual([
			{ ...first, color: "#06b6d4" },
			{ ...second, color: "#22c55e" },
		]));
		await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled());
		expect(bank.save).toHaveBeenCalledTimes(2);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("draws the outer Solo fence separately for repeated physical rows", async () => {
		const row = {
			first_position: 1,
			count: 2,
			presentation: "buttons" as const,
			button_count: 1,
		};
		const bank = soloBank(
			[
				{
					id: "both",
					name: "Both",
					members: [
						{ page: 1, position: 1 },
						{ page: 1, position: 2 },
					],
				},
			],
			"buttons",
			{ rows: [row, { ...row }] },
		);
		const cards = [
			...bank.container.querySelectorAll<HTMLElement>("[data-playback-slot]"),
		];
		await waitFor(() => expect(cards[0]).toHaveClass("solo-fence-top"));
		expect(cards[0]).not.toHaveClass("solo-fence-bottom", "solo-fence-right");
		expect(cards[1]).toHaveClass("solo-fence-top", "solo-fence-right");
		expect(cards[2]).toHaveClass("solo-fence-bottom", "solo-fence-left");
		expect(cards[2]).not.toHaveClass("solo-fence-top");
		expect(cards[3]).toHaveClass("solo-fence-bottom", "solo-fence-right");
	});

	it.each([
		false,
		true,
	])("selects and creates a named region without operating controls with hardware=%s", async (hardware) => {
		mocks.hardwareConnected = hardware;
		const bank = soloBank();
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Create Solo Region" }),
			).toBeEnabled(),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Create Solo Region" }),
		);
		await screen.findByLabelText("Solo Region name");
		for (const position of [1, 2]) {
			const card = bank.container.querySelector<HTMLElement>(
				`[data-playback-slot="${position}"]`,
			)!;
			const target =
				within(card).queryByRole("button", { name: /FLASH/ }) ?? card;
			fireEvent.pointerDown(target, { pointerId: position, button: 0 });
			fireEvent.pointerMove(target, { pointerId: position, clientY: 50 });
			fireEvent.pointerUp(target, { pointerId: position });
			fireEvent.click(target, { detail: 1 });
		}
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		expect(mocks.executeCommandLine).not.toHaveBeenCalled();
		const draftFirst = bank.container.querySelector(
			'[data-playback-slot="1"]',
		)!;
		const draftSecond = bank.container.querySelector(
			'[data-playback-slot="2"]',
		)!;
		expect(draftFirst).toHaveClass(
			"playback-solo-selected",
			"playback-solo-member",
			"solo-fence-top",
		);
		expect(draftFirst).not.toHaveClass("solo-fence-right");
		expect(draftSecond).not.toHaveClass("solo-fence-left");
		fireEvent.change(screen.getByLabelText("Solo Region name"), {
			target: { value: "Grid pair" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Save Solo Region" }));
		await waitFor(() => expect(bank.save).toHaveBeenCalledOnce());
		expect(bank.regions()[0]).toMatchObject({
			name: "Grid pair",
			members: [
				{ page: 1, position: 1 },
				{ page: 1, position: 2 },
			],
		});
		await waitFor(() =>
			expect(
				bank.container.querySelector('[data-playback-slot="1"]'),
			).toHaveClass("playback-solo-member"),
		);
		const first = bank.container.querySelector<HTMLElement>(
			'[data-playback-slot="1"]',
		)!;
		const second = bank.container.querySelector<HTMLElement>(
			'[data-playback-slot="2"]',
		)!;
		expect(first).not.toHaveClass("solo-fence-right");
		expect(second).not.toHaveClass("solo-fence-left");
		expect(first).toHaveClass(
			"solo-fence-top",
			"solo-fence-bottom",
			"solo-fence-left",
		);
		if (!hardware) {
			const flash = within(first).getByRole("button", { name: /FLASH/ });
			fireEvent.pointerDown(flash, { pointerId: 43, button: 0 });
			fireEvent.pointerUp(flash, { pointerId: 43 });
			await waitFor(() =>
				expect(mocks.poolPlaybackAction).toHaveBeenCalledWith(
					{ page: 1, position: 1 },
					"flash",
					{ pressed: false, control_source: expect.any(Object) },
				),
			);
		}
	});

	it("keeps encoder drag, wheel, absolute entry and keyboard gestures inert during configuration selection", async () => {
		mocks.playbacks.pool = [1, 2, 3, 4].map((position) =>
			playbackDefinition(position, {
				buttons: ["go", "none", "none"],
				button_count: 1,
				has_fader: true,
			}),
		);
		const bank = soloBank([], "push_encoder");
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Create Solo Region" }),
			).toBeEnabled(),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Create Solo Region" }),
		);
		await screen.findByLabelText("Solo Region name");
		const card = bank.container.querySelector<HTMLElement>(
			'[data-playback-slot="1"]',
		)!;
		const encoder = within(card).getByRole("group", { name: "Master" });
		fireEvent.focus(encoder);
		fireEvent.pointerDown(encoder, { pointerId: 81, button: 0, clientY: 100 });
		fireEvent.pointerMove(encoder, { pointerId: 81, clientY: 160 });
		fireEvent.pointerUp(encoder, { pointerId: 81 });
		fireEvent.wheel(encoder, { deltaY: 100 });
		fireEvent.keyDown(encoder, { key: "ArrowUp" });
		fireEvent.keyUp(encoder, { key: "ArrowUp" });
		fireEvent.click(
			within(card).getByRole("button", { name: "Set Master value" }),
			{ detail: 1 },
		);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		expect(card).toHaveClass("playback-solo-selected");
		const second = bank.container.querySelector<HTMLElement>(
			'[data-playback-slot="2"]',
		)!;
		const button = within(second).getByRole("button", { name: "GO +" });
		fireEvent.keyDown(button, { key: " ", code: "Space" });
		fireEvent.keyDown(button, { key: " ", code: "Space", repeat: true });
		fireEvent.keyUp(button, { key: " ", code: "Space" });
		expect(second).toHaveClass("playback-solo-selected");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
		fireEvent.click(
			screen.getByRole("button", { name: "Cancel" }),
		);
		expect(bank.save).not.toHaveBeenCalled();
		expect(mocks.selectSurface).toHaveBeenCalledTimes(1);
		expect(mocks.selectSurface).toHaveBeenCalledWith("main");
		expect(card).not.toHaveClass("playback-solo-selected");
	});

	it("creates one region from draft members selected on different pages", async () => {
		const bank = soloBank();
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Create Solo Region" }),
			).toBeEnabled(),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Create Solo Region" }),
		);
		await screen.findByLabelText("Solo Region name");
		fireEvent.pointerDown(
			bank.container.querySelector('[data-playback-slot="1"]')!,
			{ pointerId: 91, button: 0 },
		);
		mocks.playbacks.active_page = 2;
		bank.rerenderBank();
		fireEvent.pointerDown(
			bank.container.querySelector('[data-playback-slot="1"]')!,
			{ pointerId: 92, button: 0 },
		);
		expect(screen.getByRole("button", { name: "Save Solo Region" })).toBeEnabled();
		fireEvent.change(screen.getByLabelText("Solo Region name"), {
			target: { value: "Two pages" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Save Solo Region" }));
		await waitFor(() => expect(bank.save).toHaveBeenCalledOnce());
		expect(bank.regions()[0].members).toEqual([
			{ page: 1, position: 1 },
			{ page: 2, position: 1 },
		]);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});

	it("retains disconnected islands and cross-page membership through page changes and general editing", async () => {
		const bank = soloBank([
			{
				id: "region-a",
				name: "Across pages",
				members: [
					{ page: 1, position: 1 },
					{ page: 1, position: 2 },
					{ page: 1, position: 4 },
					{ page: 2, position: 1 },
				],
			},
		]);
		await waitFor(() =>
			expect(
				bank.container.querySelector('[data-playback-slot="4"]'),
			).toHaveClass("playback-solo-member"),
		);
		expect(
			bank.container.querySelector('[data-playback-slot="4"]'),
		).toHaveClass(
			"solo-fence-top",
			"solo-fence-right",
			"solo-fence-bottom",
			"solo-fence-left",
		);
		mocks.playbacks.active_page = 2;
		bank.rerenderBank();
		await waitFor(() =>
			expect(
				bank.container.querySelector('[data-playback-slot="1"]'),
			).toHaveClass("playback-solo-member"),
		);
		expect(bank.regions()[0].members).toHaveLength(4);
		expect(bank.save).not.toHaveBeenCalled();
		fireEvent.click(
			screen.getByRole("button", { name: "Manage Solo Regions" }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Across pages" }));
		fireEvent.click(screen.getByRole("button", { name: "Edit" }));
		expect(screen.queryByRole("region", { name: "Manage Solo Regions" })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(bank.save).not.toHaveBeenCalled();
		expect(bank.regions()[0].id).toBe("region-a");
		expect(bank.regions()[0].members).toHaveLength(4);
		fireEvent.click(screen.getByRole("button", { name: "Manage Solo Regions" }));
		fireEvent.click(screen.getByRole("button", { name: "Across pages" }));
		fireEvent.click(screen.getByRole("button", { name: "Edit" }));
		mocks.playbacks.active_page = 1;
		bank.rerenderBank();
		for (const position of [2, 4]) fireEvent.pointerDown(
			bank.container.querySelector(`[data-playback-slot="${position}"]`)!,
			{ pointerId: position, button: 0 },
		);
		fireEvent.click(screen.getByRole("button", { name: "Save Solo Region" }));
		await waitFor(() =>
			expect(bank.regions()[0].members).toEqual([
				{ page: 1, position: 1 },
				{ page: 2, position: 1 },
			]),
		);
		expect(bank.regions()[0].id).toBe("region-a");
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});
});

describe("scrollable software Playback panes", () => {
	beforeEach(resetPlaybackFaderMocks);
	it("keeps exact20×14 order with readable minimumgeometry", () => {
		mocks.surfacePages = { "pane:geometry": 1 };
		const rows = Array.from({ length: 14 }, (_, i) => ({
			first_position: 401 + i * 20,
			count: 20,
			presentation: "buttons" as const,
			button_count: 1,
		}));
		const { container } = render(
			<PlaybackFaderBank
				surfaceId="pane:geometry"
				scrollable
				playbackLayout={{ rows }}
			/>,
		);
		expect(container.querySelector(".playback-bank-viewport")).not.toBeNull();
		expect(container.querySelector(".playback-fader-bank")).toHaveStyle({
			gridTemplateColumns: "repeat(20, minmax(112px, 1fr))",
			minWidth: "2335px",
			minHeight: "1353px",
		});
		expect(
			[...container.querySelectorAll("[data-playback-slot]")].map((el) =>
				Number(el.getAttribute("data-playback-slot")),
			),
		).toEqual(Array.from({ length: 280 }, (_, i) => 401 + i));
		expect(screen.queryByRole("navigation", { name: "Scroll Playbacks" })).not.toBeInTheDocument();
		const viewport = container.querySelector<HTMLDivElement>(".playback-bank-viewport")!;
		// Free regions use the browser viewport itself; no permanent directional toolbar.
		viewport.scrollLeft = 464;
		viewport.scrollTop = 400;
		fireEvent.scroll(viewport);
		expect(viewport.scrollLeft).toBe(464);
		expect(viewport.scrollTop).toBe(400);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});
	it("fits Main15 configured rows with exact order and no scroll toolbar", () => {
		const layout = {
			rows: [
				{
					first_position: 1,
					count: 15,
					presentation: "fader" as const,
					button_count: 2,
				},
				{
					first_position: 101,
					count: 15,
					presentation: "buttons" as const,
					button_count: 1,
				},
			],
		};
		const { container } = render(
			<PlaybackFaderBank surfaceId="main" playbackLayout={layout} />,
		);
		expect(container.querySelector(".playback-fader-bank")).toHaveStyle({
			gridTemplateColumns: "repeat(15, minmax(0, 1fr))",
			gridTemplateRows: "minmax(0, 4fr) minmax(0, 1fr)",
		});
		expect(
			[...container.querySelectorAll("[data-playback-slot]")].map((el) =>
				Number(el.getAttribute("data-playback-slot")),
			),
		).toEqual([
			...Array.from({ length: 15 }, (_, i) => i + 1),
			...Array.from({ length: 15 }, (_, i) => 101 + i),
		]);
		expect(container.querySelector(".playback-bank-viewport")).toBeNull();
		expect(container.querySelector(".playback-bank-fixed")).not.toBeNull();
		expect(screen.queryByRole("navigation", { name: "Scroll Playbacks" })).not.toBeInTheDocument();
		const cards = [...container.querySelectorAll<HTMLElement>("[data-playback-slot]")];
		expect(cards.slice(0, 15).every((card) => card.dataset.playbackRow === "0")).toBe(true);
		expect(cards.slice(15).every((card) => card.dataset.playbackRow === "1")).toBe(true);
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});
	it("keeps attached hardware Main free of software scrolling controls", () => {
		mocks.hardwareConnected = true;
		const { container } = render(
			<PlaybackFaderBank surfaceId="main" scrollable count={15} />,
		);
		expect(container.querySelector(".playback-bank-viewport")).toBeNull();
		expect(
			screen.queryByRole("navigation", { name: "Scroll Playbacks" }),
		).toBeNull();
	});
	it("leaves a bank without scrollable opt-in fixed", () => {
		const { container } = render(<PlaybackFaderBank count={1} />);
		expect(container.querySelector(".playback-bank-viewport")).toBeNull();
		expect(container.querySelector(".playback-fader-bank")).not.toHaveStyle({
			minWidth: "112px",
		});
	});
});


describe("assigned Macro and Timecode cards", () => {
	beforeEach(resetPlaybackFaderMocks);
	it.each([false, true])("renders Macro ready with its real single-fire control (hardware %s)", (hardwareConnected) => {
		assignPlayback({ target: { type: "macro", macro_id: "macro-1" }, name: "House open", has_fader: false, buttons: ["go", "none", "none"], button_count: 1 });
		render(<PhysicalPlaybackFaderBank pageNumber={1} hardwareConnected={hardwareConnected} />);
		expect(screen.getByText("House open")).toBeTruthy();
		if (hardwareConnected) expect(screen.getByText("Ready")).toBeTruthy();
		expect(screen.queryByText("Unavailable")).toBeNull();
		const go = screen.getByRole("button", { name: /GO/ });
		expect(go).not.toBeDisabled();
		fireEvent.click(go);
		expect(mocks.poolPlaybackAction).toHaveBeenCalled();
	});
	it.each([false, true])("renders actual Timecode transport feedback (hardware %s)", async (hardwareConnected) => {
		assignPlayback({ target: { type: "timecode", timecode_id: "timecode-1" }, name: "Solo transport", has_fader: false, buttons: ["go", "pause", "off"] });
		const request = vi.fn().mockResolvedValue([{ timecode_id: "timecode-1", revision: 3, state: "playing", frame: 15, duration_frame: 2640, audio_linked: false, cue_list_clips: [] }]);
		const api = new TimecodesApiClient({ request, blob: vi.fn(), absoluteUrl: (path) => path, currentDeskId: () => "desk-1", sendAction: vi.fn() });
		render(<TimecodeActionsProvider api={api}><PhysicalPlaybackFaderBank pageNumber={1} hardwareConnected={hardwareConnected} /></TimecodeActionsProvider>);
		await waitFor(() => expect(screen.getByText("PLAYING")).toBeTruthy());
		expect(screen.getByText("Frame 15 / 2640")).toBeTruthy();
		expect(screen.getByText("Solo transport").closest(".running")).toBeTruthy();
		expect(request).toHaveBeenCalledTimes(1);
	});
});


it("outlines a failed Timecode authority read but not initial loading", async () => {
	resetPlaybackFaderMocks();
	assignPlayback({ target: { type: "timecode", timecode_id: "timecode-1" }, has_fader: false, buttons: ["go", "pause", "off"] });
	let reject!: (error: Error) => void;
	const request = vi.fn().mockReturnValue(new Promise((_, fail) => { reject = fail; }));
	const api = new TimecodesApiClient({ request, blob: vi.fn(), absoluteUrl: (path) => path, currentDeskId: () => "desk-1", sendAction: vi.fn() });
	const { container } = render(<TimecodeActionsProvider api={api}><PhysicalPlaybackFaderBank pageNumber={1} /></TimecodeActionsProvider>);
	expect(screen.getByText("Loading transport…")).toBeTruthy();
	expect(container.querySelector(".playback-runtime-error")).toBeNull();
	reject(new Error("Transport read failed"));
	await waitFor(() => expect(screen.getByText("Runtime unavailable")).toBeTruthy());
	expect(container.querySelector(".playback-runtime-error")).toBeTruthy();
});


it.each(["macro", "timecode"] as const)(
	"preserves wider %s buttons and row geometry without unsupported value controls",
	(family) => {
		resetPlaybackFaderMocks();
		assignPlayback({
			target: family === "macro"
				? { type: family, macro_id: "macro-1" }
				: { type: family, timecode_id: "timecode-1" },
			has_fader: false,
			buttons: ["go", "none", "none"],
			footprint: {
				type: "wider", right_buttons: ["go", "none", "none"], right_fader: "master",
			},
		});
		const { container } = render(
			<PhysicalPlaybackFaderBank
				pageNumber={1}
				playbackLayout={{ rows: [{
					first_position: 1, count: 2, presentation: "push_encoder", button_count: 3,
				}] }}
			/>,
		);
		expect(container.querySelector(".expanded-playback-controls.wider")).toBeTruthy();
		expect(container.querySelector(".expanded-playback-fader")).toBeNull();
		expect(screen.queryByRole("slider")).toBeNull();
		expect(container.querySelector(".touch-encoder")).toBeNull();
		const card = container.querySelector("[data-playback-slot='1']");
		expect(card).toHaveAttribute("data-row-units", "4");
		expect(card).toHaveAttribute("data-page", "1");
		expect(container.querySelector(".playback-fader-bank")).toHaveStyle({
			gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
		});
		expect(screen.getAllByRole("button", { name: /GO/ }).length)
			.toBeGreaterThanOrEqual(2);
	},
);


describe("Playback pane single-action tiles", () => {
	beforeEach(resetPlaybackFaderMocks);
	it("uses one GO button across title and current cue despite a three-control assignment", () => {
		assignPlayback({ buttons: ["go_minus", "go", "flash"] });
		const { container } = render(<PlaybackFaderBank count={1} tilePresentation />);
		const tile = container.querySelector("article")!;
		expect(within(tile).getAllByRole("button")).toHaveLength(1);
		expect(within(tile).queryByRole("slider")).toBeNull();
		for (const target of [tile.querySelector(".playback-tile-title")!, tile.querySelector(".playback-tile-summary")!, within(tile).getByRole("button")]) {
			fireEvent.click(target);
		}
		expect(mocks.poolPlaybackAction).toHaveBeenCalledTimes(3);
		for (const call of mocks.poolPlaybackAction.mock.calls) expect(call).toEqual([
			{ page: 1, position: 1 }, "button", expect.objectContaining({ button: 2, pressed: true }),
		]);
	});
	it("switches back to the saved separate controls without changing assignments", () => {
		assignPlayback();
		const { container, rerender } = render(<PlaybackFaderBank count={1} tilePresentation />);
		expect(container.querySelector(".playback-tile-card")).not.toBeNull();
		rerender(<PlaybackFaderBank count={1} tilePresentation={false} />);
		expect(container.querySelector(".playback-tile-card")).toBeNull();
		expect(screen.getByRole("slider")).toBeEnabled();
		expect(screen.getByRole("button", { name: "GO +" })).toBeEnabled();
		expect(mocks.savePlaybackSlot).not.toHaveBeenCalled();
	});
	it("retains Record interception on an empty tile", async () => {
		mocks.state.cueListSetTarget = null;
		mocks.state.cueListSetArmed = false;
		mocks.state.storeArmed = true;
		const { container } = render(<PlaybackFaderBank count={1} tilePresentation />);
		const tile = container.querySelector("article")!;
		const button = within(tile).getByRole("button");
		expect(button).toBeEnabled();
		fireEvent.click(button);
		await waitFor(() => expect(mocks.recordCue).toHaveBeenCalledTimes(1));
		expect(mocks.poolPlaybackAction).not.toHaveBeenCalled();
	});
});
