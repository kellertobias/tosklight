import { act, cleanup, render, renderHook } from "@testing-library/react";
import { ModalFrame } from "@tosklight/ui/modals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaybackDefinition, PlaybackPage } from "../../../api/types";
import type { PlaybackRuntimeActions } from "../../../features/playbackRuntime/actionWriter";
import { useCommandLineShortcuts } from "./useCommandLineShortcuts";

const appState = {
	regularNumberShortcuts: true,
	builtIn: "playback",
	shiftArmed: false,
};
const appDispatch = vi.fn();

let deskPage: number | null = 2;
let runtimeStatus: "ready" | "loading" | "error" = "ready";
let collectionsReady = true;
let pages: PlaybackPage[] = [];
let playbacks: PlaybackDefinition[] = [];

const kindsViewCalls: { kinds: readonly string[]; enabled: boolean }[] = [];
const deskViewCalls: boolean[] = [];

/** Resolvers for every in-flight runtime action, so ordering stays observable. */
let inFlight: (() => void)[] = [];
const playbackAction = vi.fn(
	() =>
		new Promise((resolve) => {
			inFlight.push(() => resolve({}));
		}),
);
const setActivePage = vi.fn(async () => true);
let runtimeActions: Record<string, unknown> | null = {
	playbackAction,
	setActivePage,
};

const createPage = vi.fn(async () => ({}));
const topologyActions = { createPage, error: null };

vi.mock("../../../state/AppContext", () => ({
	useApp: () => ({ state: appState, dispatch: appDispatch }),
}));

// The shortcut path must never reach the broad Playback facade again.
vi.mock("../../../api/ServerContext", () => ({
	useServer: () => {
		throw new Error("shortcuts must not consult the broad Playback facade");
	},
}));

vi.mock("../../../features/playbackRuntime/PlaybackRuntimeView", () => ({
	usePlaybackRuntimeActions: () => runtimeActions,
	usePlaybackRuntimeStatus: () => ({ status: runtimeStatus, error: null }),
	usePlaybackDeskView: (enabled: boolean) => {
		deskViewCalls.push(enabled);
		return enabled && deskPage != null
			? { command_page: deskPage, selected_surface_id: "main" }
			: null;
	},
}));

vi.mock("../../../features/playbackTopology/PlaybackTopologyProvider", () => ({
	usePlaybackTopologyActions: () => topologyActions,
}));

vi.mock("../../../features/showObjects/ShowObjectsView", () => ({
	useShowObjectKindsView: (kinds: readonly string[], enabled: boolean) => {
		kindsViewCalls.push({ kinds, enabled });
	},
}));

vi.mock("../../../features/showObjects/ShowObjectsState", () => ({
	useShowObjectCollectionsReady: (_kinds: unknown, enabled: boolean) =>
		enabled && collectionsReady,
	usePlaybackPages: (enabled: boolean) => (enabled ? pages.map(asObject) : []),
	usePlaybackDefinitions: (enabled: boolean) =>
		enabled ? playbacks.map(asObject) : [],
	useCueLists: () => [],
	useShowObjectsStatus: () => ({ status: "ready", error: null }),
}));

function asObject<T>(body: T) {
	return { kind: "x", id: "x", revision: 1, updated_at: "", body };
}

function playback(
	number: number,
	button: PlaybackDefinition["buttons"][number],
): PlaybackDefinition {
	return {
		number,
		name: `PB ${number}`,
		buttons: [button, "none", "none"],
	} as unknown as PlaybackDefinition;
}

function page(number: number, slots: Record<string, number>): PlaybackPage {
	return {
		number,
		name: `Page ${number}`,
		get assignments() {
			return Object.fromEntries(
				Object.entries(slots).map(([position, source]) => [
					position,
					playbacks.find((value) => value.name === `PB ${source}`)!,
				]),
			);
		},
	};
}

const callbacks = {
	completed: false,
	commandLine: "",
	commandTargetMode: "FIXTURE" as const,
	commandLinePristine: true,
	replaceCommand: vi.fn(),
	execute: vi.fn(async () => undefined),
	armUpdateOrMenu: vi.fn(),
	escape: vi.fn(),
	pressSet: vi.fn(),
	toggleRecord: vi.fn(),
	inspectRecord: vi.fn(),
	advancePreload: vi.fn(),
	inspectPreload: vi.fn(),
	clear: vi.fn(),
	toggleFixtureFreeze: vi.fn(),
	selectFixtureFreezeFamily: vi.fn(),
	undo: vi.fn(),
};

function mount(hardware = false) {
	return renderHook(
		({ hardware: mode }: { hardware: boolean }) =>
			useCommandLineShortcuts(mode, callbacks),
		{ initialProps: { hardware } },
	);
}

function press(code: string, extra: KeyboardEventInit = {}) {
	const event = new KeyboardEvent("keydown", {
		key: code,
		code,
		cancelable: true,
		...extra,
	});
	act(() => {
		window.dispatchEvent(event);
	});
	return event;
}

function release(code: string) {
	act(() => {
		window.dispatchEvent(new KeyboardEvent("keyup", { key: code, code }));
	});
}

/** Lets the serialized send queue advance without settling in-flight sends. */
async function tick() {
	await act(async () => {
		for (let step = 0; step < 4; step += 1) await Promise.resolve();
	});
}

/** Settles every in-flight runtime action so a queued release can be sent. */
async function flush() {
	for (const resolve of inFlight.splice(0)) resolve();
	await tick();
}

beforeEach(() => {
	appState.regularNumberShortcuts = true;
	appState.shiftArmed = false;
	deskPage = 2;
	runtimeStatus = "ready";
	collectionsReady = true;
	pages = [page(1, {}), page(2, { "1": 10, "8": 88 }), page(3, {})];
	playbacks = [playback(10, "go"), playback(88, "flash")];
	runtimeActions = { playbackAction, setActivePage };
	topologyActions.createPage = createPage;
	inFlight = [];
	kindsViewCalls.length = 0;
	deskViewCalls.length = 0;
	vi.clearAllMocks();
});

// A leaked listener would preventDefault ahead of the next test's mount.
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("useCommandLineShortcuts playback keys", () => {
	it("keeps two mounted shortcut owners independent on the same desk surface and address", async () => {
		const held = new Set<string>();
		const send = vi.fn<PlaybackRuntimeActions["playbackAction"]>(
			async (address, _action, input) => {
				const source = input.control_source!;
				const key = `${address.page}.${address.position}:${source.surface_id}:${source.control_id}`;
				if (input.pressed) held.add(key);
				else if (input.pressed === false) held.delete(key);
				return null;
			},
		);
		runtimeActions = { playbackAction: send, setActivePage };
		// Separate windows deliver distinct events to their mounted listeners.
		const listeners = vi.spyOn(window, "addEventListener");
		const first = mount();
		const firstDown = [...listeners.mock.calls]
			.reverse()
			.find(([type]) => type === "keydown")![1] as EventListener;
		const second = mount();
		const secondDown = [...listeners.mock.calls]
			.reverse()
			.find(([type]) => type === "keydown")![1] as EventListener;
		const secondUp = [...listeners.mock.calls]
			.reverse()
			.find(([type]) => type === "keyup")![1] as EventListener;
		listeners.mockRestore();
		const down = (listener: EventListener, code: string) =>
			act(() =>
				listener(
					new KeyboardEvent("keydown", { key: code, code, cancelable: true }),
				),
			);
		down(firstDown, "F8");
		down(secondDown, "F8");
		await tick();
		expect(held.size).toBe(2);
		const firstSource = send.mock.calls[0][2].control_source;
		const secondSource = send.mock.calls[1][2].control_source;
		expect(firstSource).not.toEqual(secondSource);
		expect(firstSource?.surface_id).not.toBe("main");
		expect(secondSource?.surface_id).not.toBe("main");

		deskPage = 3;
		first.rerender({ hardware: false });
		second.rerender({ hardware: false });
		await tick();
		expect(held.size).toBe(2);
		first.unmount();
		await tick();
		expect(held.size).toBe(1);
		expect(send.mock.calls[2]).toEqual([
			{ page: 2, position: 8 },
			"flash",
			{ pressed: false, control_source: firstSource },
		]);
		act(() => secondUp(new KeyboardEvent("keyup", { key: "F8", code: "F8" })));
		await tick();
		expect(held.size).toBe(0);
		expect(send.mock.calls[3]).toEqual([
			{ page: 2, position: 8 },
			"flash",
			{ pressed: false, control_source: secondSource },
		]);

		down(secondDown, "F1");
		expect(send).toHaveBeenCalledTimes(4);
		deskPage = 2;
		second.rerender({ hardware: false });
		down(secondDown, "F1");
		expect(send).toHaveBeenLastCalledWith({ page: 2, position: 1 }, "go", {
			control_source: {
				surface_id: secondSource?.surface_id,
				control_id: expect.any(Number),
			},
		});
	});

	it("holds keyboard Shift only until the physical key is released", () => {
		mount();

		press("Shift", { code: "ShiftLeft", shiftKey: true });
		expect(appDispatch).toHaveBeenCalledWith({
			type: "SET_SHIFT_ARMED",
			value: true,
		});

		release("ShiftLeft");
		expect(appDispatch).toHaveBeenLastCalledWith({
			type: "SET_SHIFT_ARMED",
			value: false,
		});
	});

	it("routes Shift Delete into Freeze command mode", () => {
		mount();

		press("Delete", { shiftKey: true });

		expect(callbacks.toggleFixtureFreeze).toHaveBeenCalledTimes(1);
		expect(callbacks.clear).not.toHaveBeenCalled();
	});

	it("routes shifted family numbers while Freeze is pending", () => {
		callbacks.commandLine = "FREEZE F1";
		mount();

		press("1", { code: "Digit1", shiftKey: true });

		expect(callbacks.selectFixtureFreezeFamily).toHaveBeenCalledWith("1");
	});

	it("hydrates only Page and Playback definitions plus the desk projection", () => {
		mount();

		expect(kindsViewCalls[0]).toEqual({
			kinds: ["playback_page"],
			enabled: true,
		});
		expect(deskViewCalls).toContain(true);
	});

	it("resolves F1-F8 against the authoritative current Page", () => {
		mount();

		press("F1");

		expect(playbackAction).toHaveBeenCalledWith(
			{ page: 2, position: 1 },
			"go",
			{
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	it("maps a configured underscore action to its wire action", () => {
		playbacks = [playback(10, "go_minus"), playback(88, "flash")];
		mount();

		press("F1");

		expect(playbackAction).toHaveBeenCalledWith(
			{ page: 2, position: 1 },
			"go-minus",
			{
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	it("routes a claimed wider shortcut position to the anchor's right control", () => {
		pages = [page(2, { "1": 10 })];
		playbacks = [
			{
				...playback(10, "go"),
				footprint: {
					type: "wider",
					right_buttons: ["go_minus", "none", "none"],
					right_fader: "master",
				},
			},
		];
		mount();

		press("F2");

		expect(playbackAction).toHaveBeenCalledWith(
			{ page: 2, position: 1 },
			"go-minus",
			{
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	it("does not repeat a one-shot Playback action while a key is held", () => {
		mount();

		press("F1");
		press("F1", { repeat: true });

		expect(playbackAction).toHaveBeenCalledOnce();
	});

	it("ignores an unmapped slot and a configured action of none", () => {
		playbacks = [playback(10, "none"), playback(88, "flash")];
		mount();

		press("F1");
		press("F5");

		expect(playbackAction).not.toHaveBeenCalled();
	});

	it("serializes a Flash release after its press and ignores repeats", async () => {
		mount();

		press("F8");
		press("F8", { repeat: true });
		await tick();
		expect(playbackAction).toHaveBeenCalledTimes(1);
		expect(playbackAction).toHaveBeenCalledWith(
			{ page: 2, position: 8 },
			"flash",
			{
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);

		release("F8");
		await tick();
		// The release must not overtake the still-pending press.
		expect(playbackAction).toHaveBeenCalledTimes(1);

		await flush();

		expect(playbackAction).toHaveBeenNthCalledWith(
			2,
			{ page: 2, position: 8 },
			"flash",
			{
				pressed: false,
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	it("treats Swap as a held action and serializes its release", async () => {
		playbacks = [playback(10, "swap"), playback(88, "flash")];
		mount();

		press("F1");
		await tick();
		expect(playbackAction).toHaveBeenCalledWith(
			{ page: 2, position: 1 },
			"swap",
			{
				pressed: true,
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);

		release("F1");
		await tick();
		expect(playbackAction).toHaveBeenCalledOnce();

		await flush();
		expect(playbackAction).toHaveBeenNthCalledWith(
			2,
			{ page: 2, position: 1 },
			"swap",
			{
				pressed: false,
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	it("retains original exact address and semantic when assignment changes while held", async () => {
		const view = mount();

		press("F8");
		await tick();
		pages = [page(2, { "8": 99 })];
		playbacks = [playback(99, "flash")];
		act(() => {
			view.rerender({ hardware: false });
		});
		release("F8");
		await flush();

		expect(playbackAction).toHaveBeenNthCalledWith(
			2,
			{ page: 2, position: 8 },
			"flash",
			{
				pressed: false,
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	it("releases a held Flash when the runtime authority is replaced", async () => {
		const view = mount();

		press("F8");
		await tick();
		runtimeActions = { playbackAction, setActivePage };
		act(() => {
			view.rerender({ hardware: false });
		});
		await flush();

		expect(playbackAction).toHaveBeenNthCalledWith(
			2,
			{ page: 2, position: 8 },
			"flash",
			{
				pressed: false,
				control_source: {
					surface_id: expect.stringMatching(/^keyboard:/),
					control_id: expect.any(Number),
				},
			},
		);
	});

	const teardowns: [string, (view: ReturnType<typeof mount>) => void][] = [
		["window blur", () => window.dispatchEvent(new Event("blur"))],
		["listener teardown", (view) => view.unmount()],
		[
			"hardware mode taking the keys",
			(view) => view.rerender({ hardware: true }),
		],
	];

	for (const [name, teardown] of teardowns)
		it(`releases a held Flash on ${name}`, async () => {
			const view = mount();

			press("F8");
			await tick();
			act(() => teardown(view));
			await flush();

			expect(playbackAction).toHaveBeenNthCalledWith(
				2,
				{ page: 2, position: 8 },
				"flash",
				{
					pressed: false,
					control_source: {
						surface_id: expect.stringMatching(/^keyboard:/),
						control_id: expect.any(Number),
					},
				},
			);
		});
});

describe("useCommandLineShortcuts page keys", () => {
	it.each([
		["PageUp", "PageDown", 0],
		["PageUp", "PageDown", 350],
		["PageDown", "PageUp", 350],
	] as const)("opens the Page menu once for %s then %s after %d ms", async (first, second, delay) => {
		vi.useFakeTimers();
		const open = vi.fn();
		window.addEventListener("light:playback-page-menu", open);
		try {
			mount();
			press(first);
			act(() => vi.advanceTimersByTime(delay));
			await tick();
			press(second);
			press(second, { repeat: true });
			release(first);
			release(second);
			await tick();
			expect(open).toHaveBeenCalledOnce();
			expect(setActivePage).not.toHaveBeenCalled();
			expect(createPage).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener("light:playback-page-menu", open);
		}
	});

	it("cancels a held page key on blur and accepts the next tap", async () => {
		mount();
		press("PageUp");
		act(() => { window.dispatchEvent(new Event("blur")); });
		release("PageUp");
		await tick();
		expect(setActivePage).not.toHaveBeenCalled();
		press("PageDown");
		release("PageDown");
		await tick();
		expect(setActivePage).toHaveBeenCalledWith(1);
	});

	it("steps to an existing Page through the scoped desk action", async () => {
		mount();

		press("PageUp");
		release("PageUp");
		await tick();
		expect(setActivePage).toHaveBeenCalledWith(3);

		press("PageDown");
		release("PageDown");
		await tick();
		expect(setActivePage).toHaveBeenCalledWith(1);
	});

	it("creates the next Page only after the last nonempty Page", async () => {
		pages = [page(1, {}), page(2, { "1": 10 })];
		deskPage = 2;
		mount();

		press("PageUp");
		release("PageUp");
		await tick();

		expect(createPage).toHaveBeenCalledWith(3);
		expect(setActivePage).toHaveBeenCalledWith(3);
	});

	it("serializes rapid and repeated Page creation keys", async () => {
		pages = [page(1, {}), page(2, { "1": 10 })];
		deskPage = 2;
		let resolveCreate: (value: object) => void = () => undefined;
		topologyActions.createPage = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveCreate = resolve;
				}),
		);
		mount();

		press("PageUp");
		press("PageUp");
		press("PageUp", { repeat: true });
		release("PageUp");
		await tick();

		expect(topologyActions.createPage).toHaveBeenCalledOnce();
		resolveCreate({});
		await tick();
		expect(setActivePage).toHaveBeenCalledOnce();
		expect(setActivePage).toHaveBeenCalledWith(3);
	});

	it("does not select a Page created by a replaced topology writer", async () => {
		pages = [page(1, {}), page(2, { "1": 10 })];
		deskPage = 2;
		let resolveCreate: (value: object) => void = () => undefined;
		topologyActions.createPage = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveCreate = resolve;
				}),
		);
		const view = mount();
		press("PageUp");
		release("PageUp");
		await tick();

		topologyActions.createPage = vi.fn(async () => ({}));
		act(() => view.rerender({ hardware: false }));
		resolveCreate({});
		await tick();

		expect(setActivePage).not.toHaveBeenCalled();
	});

	it("does not select a Page created for a replaced runtime writer", async () => {
		pages = [page(1, {}), page(2, { "1": 10 })];
		deskPage = 2;
		let resolveCreate: (value: object) => void = () => undefined;
		topologyActions.createPage = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveCreate = resolve;
				}),
		);
		const view = mount();
		press("PageUp");
		release("PageUp");
		await tick();

		const replacementSetActivePage = vi.fn(async () => true);
		runtimeActions = {
			playbackAction,
			setActivePage: replacementSetActivePage,
		};
		act(() => view.rerender({ hardware: false }));
		resolveCreate({});
		await tick();

		expect(setActivePage).not.toHaveBeenCalled();
		expect(replacementSetActivePage).not.toHaveBeenCalled();
	});

	it("does not continue Page creation after shortcut teardown", async () => {
		pages = [page(1, {}), page(2, { "1": 10 })];
		deskPage = 2;
		let resolveCreate: (value: object) => void = () => undefined;
		topologyActions.createPage = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveCreate = resolve;
				}),
		);
		const view = mount();
		press("PageUp");
		release("PageUp");
		await tick();

		view.unmount();
		resolveCreate({});
		await tick();

		expect(setActivePage).not.toHaveBeenCalled();
	});

	it("refuses to create a Page after an empty last Page", async () => {
		pages = [page(1, { "1": 10 }), page(2, {})];
		deskPage = 2;
		mount();

		press("PageUp");
		release("PageUp");
		await tick();

		expect(createPage).not.toHaveBeenCalled();
		expect(setActivePage).not.toHaveBeenCalled();
	});

	it("refuses to step below Page 1", () => {
		deskPage = 1;
		mount();

		press("PageDown");
		release("PageDown");

		expect(setActivePage).not.toHaveBeenCalled();
		expect(createPage).not.toHaveBeenCalled();
	});
});

describe("useCommandLineShortcuts authority gating", () => {
	it("consumes keys but sends nothing while the desk is loading", () => {
		deskPage = null;
		mount();

		const playbackKey = press("F1");
		const pageKey = press("PageUp");

		expect(playbackKey.defaultPrevented).toBe(true);
		expect(pageKey.defaultPrevented).toBe(true);
		expect(playbackAction).not.toHaveBeenCalled();
		expect(setActivePage).not.toHaveBeenCalled();
		expect(createPage).not.toHaveBeenCalled();
	});

	it("consumes keys but ignores a retained desk while runtime repairs", () => {
		runtimeStatus = "loading";
		deskPage = 2;
		mount();

		expect(press("F1").defaultPrevented).toBe(true);
		expect(press("PageUp").defaultPrevented).toBe(true);
		expect(playbackAction).not.toHaveBeenCalled();
		expect(setActivePage).not.toHaveBeenCalled();
		expect(createPage).not.toHaveBeenCalled();
	});

	it("consumes keys but sends nothing while definitions are loading", () => {
		collectionsReady = false;
		mount();

		expect(press("F1").defaultPrevented).toBe(true);
		expect(press("PageUp").defaultPrevented).toBe(true);
		expect(playbackAction).not.toHaveBeenCalled();
		expect(setActivePage).not.toHaveBeenCalled();
		expect(createPage).not.toHaveBeenCalled();
	});

	it("sends nothing when the runtime authority is absent", () => {
		runtimeActions = null;
		mount();

		expect(press("F1").defaultPrevented).toBe(true);
		expect(press("PageUp").defaultPrevented).toBe(true);
		expect(playbackAction).not.toHaveBeenCalled();
	});
});

describe("useCommandLineShortcuts dormancy", () => {
	it.each(["blur", "hardware", "unmount"])("cancels Record and Preload holds on %s without tapping", (mode) => {
		vi.useFakeTimers();
		const view = mount();
		press("End");
		press("Backquote");
		if (mode === "blur") {
			act(() => { window.dispatchEvent(new Event("blur")); });
		} else if (mode === "hardware") view.rerender({ hardware: true });
		else view.unmount();
		act(() => vi.advanceTimersByTime(2700));
		release("End");
		release("Backquote");
		expect(appDispatch).not.toHaveBeenCalled();
		expect(callbacks.inspectPreload).not.toHaveBeenCalled();
		expect(callbacks.advancePreload).not.toHaveBeenCalled();
		expect(callbacks.toggleRecord).not.toHaveBeenCalled();
		expect(callbacks.inspectRecord).not.toHaveBeenCalled();
		if (mode === "unmount") mount();
		else view.rerender({ hardware: false });
		press("End");
		release("End");
		press("Backquote");
		release("Backquote");
		expect(callbacks.toggleRecord).toHaveBeenCalledOnce();
		expect(callbacks.advancePreload).toHaveBeenCalledOnce();
	});

	it("captures Shift on Preload down and inspects a hold without clearing pending output", () => {
		vi.useFakeTimers();
		mount();
		press("Backquote", { shiftKey: true });
		expect(callbacks.advancePreload).not.toHaveBeenCalled();
		release("Backquote");
		expect(callbacks.advancePreload).toHaveBeenCalledWith(true);
		press("Backquote", { shiftKey: true });
		act(() => vi.advanceTimersByTime(650));
		release("Backquote");
		expect(callbacks.inspectPreload).toHaveBeenCalledOnce();
		expect(callbacks.advancePreload).toHaveBeenCalledOnce();
	});

	it("defers keyboard Preload until release and inspects it on hold", () => {
		vi.useFakeTimers();
		try {
			mount();
			press("`", { code: "Backquote" });
			expect(callbacks.advancePreload).not.toHaveBeenCalled();
			release("Backquote");
			expect(callbacks.advancePreload).toHaveBeenCalledOnce();

			press("`", { code: "Backquote" });
			act(() => vi.advanceTimersByTime(650));
			expect(callbacks.inspectPreload).toHaveBeenCalledOnce();
			expect(callbacks.advancePreload).toHaveBeenCalledOnce();
			release("Backquote");
			expect(callbacks.advancePreload).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps the documented Ctrl+Z programmer Undo shortcut", () => {
		mount();
		expect(press("z", { code: "KeyZ", ctrlKey: true }).defaultPrevented).toBe(
			true,
		);
		expect(callbacks.undo).toHaveBeenCalledOnce();
	});

	it("leaves focused text editors alone and resumes command input off-editor", () => {
		mount();
		const editor = document.createElement("textarea");
		document.body.append(editor);
		const typed = new KeyboardEvent("keydown", {
			key: "7",
			code: "Digit7",
			bubbles: true,
			cancelable: true,
		});
		editor.dispatchEvent(typed);
		expect(typed.defaultPrevented).toBe(false);
		expect(callbacks.replaceCommand).not.toHaveBeenCalled();

		const deskKey = press("7", { code: "Digit7" });
		expect(deskKey.defaultPrevented).toBe(true);
		expect(callbacks.replaceCommand).toHaveBeenCalled();
		editor.remove();
	});

	it("opens no subscription and consumes no keys in hardware mode", () => {
		mount(true);

		expect(kindsViewCalls.every((call) => !call.enabled)).toBe(true);
		expect(deskViewCalls.every((enabled) => !enabled)).toBe(true);
		expect(press("F1").defaultPrevented).toBe(false);
		expect(playbackAction).not.toHaveBeenCalled();
	});

	it("disables only regular number-row digits", () => {
		appState.regularNumberShortcuts = false;
		mount();

		expect(kindsViewCalls.some((call) => call.enabled)).toBe(true);
		expect(deskViewCalls.some((enabled) => enabled)).toBe(true);
		expect(press("7", { code: "Digit7" }).defaultPrevented).toBe(false);
		expect(press("7", { code: "Numpad7" }).defaultPrevented).toBe(true);
		expect(press("F1").defaultPrevented).toBe(true);
		expect(setActivePage).not.toHaveBeenCalled();
	});
});

function ModalKeyboardHarness({ open }: { open: boolean }) {
	useCommandLineShortcuts(false, callbacks);
	return open ? (
		<ModalFrame
			title="Keyboard owner"
			ariaLabel="Keyboard owner"
			onClose={() => undefined}
		>
			<button type="button">Dialog action</button>
		</ModalFrame>
	) : null;
}

it("defers all desk keydown shortcuts to registered dialogs and resumes after close", async () => {
	vi.useFakeTimers();
	const { rerender } = render(<ModalKeyboardHarness open />);
	for (const [key, code] of [
		["Enter", "Enter"],
		["1", "Digit1"],
		["Delete", "Delete"],
		["F1", "F1"],
		["PageUp", "PageUp"],
		["End", "End"],
		["`", "Backquote"],
		["Shift", "ShiftLeft"],
	]) {
		const event = press(key, { code });
		expect(event.defaultPrevented).toBe(false);
	}
	act(() => vi.advanceTimersByTime(700));
	expect(callbacks.execute).not.toHaveBeenCalled();
	expect(callbacks.replaceCommand).not.toHaveBeenCalled();
	expect(callbacks.clear).not.toHaveBeenCalled();
	expect(callbacks.toggleRecord).not.toHaveBeenCalled();
	expect(callbacks.inspectPreload).not.toHaveBeenCalled();
	expect(playbackAction).not.toHaveBeenCalled();
	expect(setActivePage).not.toHaveBeenCalled();
	expect(appDispatch).not.toHaveBeenCalled();
	rerender(<ModalKeyboardHarness open={false} />);
	press("Enter");
	expect(callbacks.execute).toHaveBeenCalledOnce();
	vi.useRealTimers();
});

it("releases Flash held before a registered dialog opens", async () => {
	const { rerender } = render(<ModalKeyboardHarness open={false} />);
	press("F8");
	await tick();
	await flush();
	expect(playbackAction).toHaveBeenCalledOnce();
	rerender(<ModalKeyboardHarness open />);
	release("Enter");
	await tick();
	expect(playbackAction).toHaveBeenCalledOnce();
	release("F8");
	await tick();
	expect(playbackAction).toHaveBeenLastCalledWith(
		{ page: 2, position: 8 },
		"flash",
		expect.objectContaining({ pressed: false }),
	);
});
