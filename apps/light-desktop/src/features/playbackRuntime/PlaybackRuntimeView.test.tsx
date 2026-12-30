import { act, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
	PlaybackRuntimeViewProvider,
	usePlaybackBankReadiness,
	usePlaybackDeskView,
	usePlaybackProjectionMap,
	usePlaybackRuntime,
	usePlaybackRuntimeActions,
	usePlaybackRuntimeStatus,
	usePlaybackSlotProjection,
} from "./PlaybackRuntimeView";
import { PlaybackRuntimeStore } from "./store";
import {
	cueProjection,
	CUE_LIST_ID,
	DESK_ID,
	playbackSnapshot,
	SHOW_ID,
} from "./testFixtures";
import { playbackTargetMatches } from "./topologyReconciliation";
import type {
	PlaybackEventObserver,
	PlaybackEventScope,
	PlaybackEventTransport,
} from "./transport";

class FakeTransport implements PlaybackEventTransport {
	readonly subscriptions: Array<{
		scope: PlaybackEventScope;
		observer: PlaybackEventObserver;
		close: ReturnType<typeof vi.fn>;
	}> = [];

	subscribe(
		_deskId: string,
		scope: PlaybackEventScope,
		_after: number | null,
		observer: PlaybackEventObserver,
	) {
		const close = vi.fn();
		this.subscriptions.push({ scope, observer, close });
		return { close, repair: vi.fn() };
	}
}

function RuntimeProbe({
	visible,
	onRender,
}: {
	visible: boolean;
	onRender: () => void;
}) {
	onRender();
	const runtime = usePlaybackRuntime(visible ? { page: 1, position: 1 } : null);
	return <span>{runtime ? `Cue ${runtime.cue_index + 1}` : "Hidden"}</span>;
}

function ActionProbe({
	capture,
}: {
	capture: (actions: ReturnType<typeof usePlaybackRuntimeActions>) => void;
}) {
	capture(usePlaybackRuntimeActions());
	return null;
}

function DormantProbe({ onRender }: { onRender: () => void }) {
	onRender();
	usePlaybackDeskView(false);
	usePlaybackProjectionMap([]);
	usePlaybackRuntimeStatus(false);
	return null;
}

describe("PlaybackRuntimeViewProvider", () => {
	it("keeps the bank and adjacent slots still during sweeps and paints the latest position", async () => {
		const store = new PlaybackRuntimeStore();
		const assignments = [1, 2].map(position => ({
			address: {page: 1, position},
			target: {type: "cue_list" as const, cue_list_id: CUE_LIST_ID},
		}));
		const bankRender = vi.fn();
		const slotRender = [vi.fn(), vi.fn()];
		function Slot({ index }: { index: number }) {
			const projection = usePlaybackSlotProjection(assignments[index].address);
			const value = projection?.target === "cue_list" ? projection.runtime?.fader_position : null;
			slotRender[index](value);
			return <span data-testid={`position-${index}`}>{value}</span>;
		}
		function Bank() {
			const readiness = usePlaybackBankReadiness(assignments, playbackTargetMatches);
			bankRender(readiness);
			return readiness === "ready" ? <><Slot index={0} /><Slot index={1} /></> : <span>{readiness}</span>;
		}
		const loadSnapshot = vi.fn(async identities => playbackSnapshot(identities));
		const view = render(
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey="desk"
				store={store}
				transport={null}
				loadSnapshot={loadSnapshot}
			>
				<Bank />
			</PlaybackRuntimeViewProvider>,
		);
		await waitFor(() => expect(screen.getByTestId("position-0")).toHaveTextContent("1"));
		expect(loadSnapshot).toHaveBeenCalledOnce();
		bankRender.mockClear();
		for (const fn of slotRender) fn.mockClear();
		let sequence = 10;
		function move(value: number, flash = false) {
			const projection = cueProjection();
			if (projection.target !== "cue_list" || !projection.runtime) throw Error("missing fixture");
			projection.runtime = {...projection.runtime, fader_position: value, master: value, flash};
			act(() => { store.applyProjection(projection, ++sequence); });
		}
		vi.useFakeTimers();
		try {
			for (let i = 45; i > 0; --i) move(i / 46);
			expect(store.getSnapshot().eventSequence).toBe(55);
			expect(slotRender[0]).not.toHaveBeenCalled();
			move(0);
			expect(slotRender[0].mock.calls).toEqual([[0]]);
			move(0.25);
			move(0.7);
			move(0.5);
			act(() => vi.advanceTimersToNextFrame());
			expect(slotRender[0].mock.calls).toEqual([[0], [0.5]]);
			move(0.5, true);
			expect(slotRender[0]).toHaveBeenCalledTimes(3);
			move(0.95);
			move(1);
			act(() => vi.advanceTimersToNextFrame());
			expect(slotRender[0].mock.calls).toEqual([[0], [0.5], [0.5], [1]]);
			expect(slotRender[1]).not.toHaveBeenCalled();
			expect(bankRender).not.toHaveBeenCalled();
			move(0.5);
			const changed = cueProjection();
			if (changed.target !== "cue_list") throw Error("missing fixture");
			act(() => {store.applyProjection({...changed, cue_list_id: "another"}, ++sequence);});
			expect(screen.getByText("mismatch")).toBeInTheDocument();
			view.unmount();
			act(() => vi.advanceTimersToNextFrame());
			expect(slotRender[0]).toHaveBeenCalledTimes(4);
		} finally {
			vi.useRealTimers();
		}
	});

	it("does not rerender dormant runtime selectors for store changes", () => {
		const store = new PlaybackRuntimeStore();
		store.reset(SHOW_ID, DESK_ID, "authority-a");
		const onRender = vi.fn();
		render(
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey="authority-a"
				store={store}
				transport={null}
				loadSnapshot={vi.fn()}
			>
				<DormantProbe onRender={onRender} />
			</PlaybackRuntimeViewProvider>,
		);
		expect(onRender).toHaveBeenCalledOnce();
		act(() => store.reset(SHOW_ID, DESK_ID, "authority-b"));
		expect(onRender).toHaveBeenCalledOnce();
	});

	it("keeps a dormant action layer live through StrictMode replay", async () => {
		const store = new PlaybackRuntimeStore();
		const transport = new FakeTransport();
		const loadSnapshot = vi.fn(async (identities) =>
			playbackSnapshot(identities),
		);
		const applyAction = vi.fn(async (_showId, _deskId, request) => ({
			correlation_id: "55555555-5555-4555-8555-555555555555",
			requested: request.address,
			resolved: {
				kind: "playback" as const,
				page: 1,
				position: 1,
			},
			outcome: { status: "applied" as const },
			durability: "durable" as const,
			projection: cueProjection(),
			related: [],
			desk: null,
			event_sequence: 12,
			desk_event_sequence: null,
		}));
		let actions: ReturnType<typeof usePlaybackRuntimeActions> = null;
		render(
			<StrictMode>
				<PlaybackRuntimeViewProvider
					showId={SHOW_ID}
					deskId={DESK_ID}
					authorityKey="authority-a"
					store={store}
					transport={transport}
					loadSnapshot={loadSnapshot}
					applyAction={applyAction}
				>
					<ActionProbe capture={(value) => (actions = value)} />
				</PlaybackRuntimeViewProvider>
			</StrictMode>,
		);

		expect(actions).not.toBeNull();
		expect(loadSnapshot).not.toHaveBeenCalled();
		expect(transport.subscriptions).toHaveLength(0);
		expect(applyAction).not.toHaveBeenCalled();

		let outcome: unknown = null;
		await act(async () => {
			outcome = await actions?.playbackAction(
				{ page: 1, position: 1 },
				"button",
				{
					button: 1,
					pressed: true,
					control_source: { surface_id: "pane", control_id: 11 },
				},
			);
		});
		expect(outcome).not.toBeNull();
		expect(applyAction).toHaveBeenCalledOnce();
		expect(loadSnapshot).not.toHaveBeenCalled();
		expect(transport.subscriptions).toHaveLength(0);
	});

	it("reports scoped action failures through the provider error channel", async () => {
		const store = new PlaybackRuntimeStore();
		const transport = new FakeTransport();
		const loadSnapshot = vi.fn(async (identities) =>
			playbackSnapshot(identities),
		);
		const applyAction = vi.fn().mockRejectedValue(new Error("action failed"));
		const onError = vi.fn();
		let actions: ReturnType<typeof usePlaybackRuntimeActions> = null;
		const { unmount } = render(
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey="authority-a"
				store={store}
				transport={transport}
				loadSnapshot={loadSnapshot}
				applyAction={applyAction}
				onError={onError}
			>
				<ActionProbe capture={(value) => (actions = value)} />
				<RuntimeProbe visible onRender={vi.fn()} />
			</PlaybackRuntimeViewProvider>,
		);
		await waitFor(() => expect(loadSnapshot).toHaveBeenCalledOnce());

		await act(async () => {
			await actions?.playbackAction({ page: 1, position: 1 }, "button", {
				button: 1,
				pressed: true,
				control_source: { surface_id: "pane", control_id: 11 },
			});
		});

		expect(applyAction).toHaveBeenCalledOnce();
		expect(loadSnapshot).toHaveBeenCalledTimes(2);
		expect(store.getSnapshot().error).toBeNull();
		expect(onError).toHaveBeenCalledWith(
			expect.objectContaining({ message: "action failed" }),
		);
		expect(onError).toHaveBeenLastCalledWith(null);
		unmount();
	});

	it("does not fetch or subscribe a hidden view and isolates irrelevant events", async () => {
		const store = new PlaybackRuntimeStore();
		const transport = new FakeTransport();
		const loadSnapshot = vi.fn(async (identities) =>
			playbackSnapshot(identities),
		);
		const onRender = vi.fn();
		const view = (visible: boolean) => (
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey="authority-a"
				store={store}
				transport={transport}
				loadSnapshot={loadSnapshot}
			>
				<RuntimeProbe visible={visible} onRender={onRender} />
			</PlaybackRuntimeViewProvider>
		);
		const rendered = render(view(false));
		expect(screen.getByText("Hidden")).toBeInTheDocument();
		expect(loadSnapshot).not.toHaveBeenCalled();
		expect(transport.subscriptions).toHaveLength(0);

		rendered.rerender(view(true));
		await waitFor(() => expect(transport.subscriptions).toHaveLength(1));
		expect(loadSnapshot).toHaveBeenCalledWith([
			{ kind: "playback", page: 1, position: 1 },
		]);
		expect(transport.subscriptions[0].scope).toEqual({
			identities: [{ kind: "playback", page: 1, position: 1 }],
			desk: false,
		});
		await waitFor(() => expect(screen.getByText("Cue 1")).toBeInTheDocument());
		const beforeIrrelevant = onRender.mock.calls.length;
		act(() =>
			transport.subscriptions[0].observer.message({
				type: "event",
				sequence: 11,
				payload: { type: "runtime", projection: cueProjection(2, 3) },
			}),
		);
		expect(onRender).toHaveBeenCalledTimes(beforeIrrelevant);

		act(() =>
			transport.subscriptions[0].observer.message({
				type: "event",
				sequence: 12,
				payload: { type: "runtime", projection: cueProjection(1, 3, 2) },
			}),
		);
		expect(onRender).toHaveBeenCalledTimes(beforeIrrelevant);
		act(() =>
			transport.subscriptions[0].observer.message({
				type: "event",
				sequence: 13,
				payload: { type: "runtime", projection: cueProjection(1, 2) },
			}),
		);
		await waitFor(() => expect(screen.getByText("Cue 3")).toBeInTheDocument());

		rendered.rerender(view(false));
		await waitFor(() =>
			expect(transport.subscriptions[0].close).toHaveBeenCalledOnce(),
		);
		expect(screen.getByText("Hidden")).toBeInTheDocument();
	});

	it("hydrates a visible runtime over REST without opening a socket", async () => {
		const store = new PlaybackRuntimeStore();
		const loadSnapshot = vi.fn(async (identities) =>
			playbackSnapshot(identities),
		);
		render(
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey="authority-a"
				store={store}
				transport={null}
				loadSnapshot={loadSnapshot}
			>
				<RuntimeProbe visible onRender={() => undefined} />
			</PlaybackRuntimeViewProvider>,
		);
		await waitFor(() => expect(screen.getByText("Cue 1")).toBeInTheDocument());
		expect(loadSnapshot).toHaveBeenCalledOnce();
	});

	it("replaces a same-show and same-desk session when authority changes", async () => {
		const store = new PlaybackRuntimeStore();
		const transport = new FakeTransport();
		const loadSnapshot = vi.fn(async (identities) =>
			playbackSnapshot(identities),
		);
		const view = (authorityKey: string) => (
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey={authorityKey}
				store={store}
				transport={transport}
				loadSnapshot={loadSnapshot}
			>
				<RuntimeProbe visible onRender={() => undefined} />
			</PlaybackRuntimeViewProvider>
		);
		const rendered = render(view("authority-a"));
		await waitFor(() => expect(transport.subscriptions).toHaveLength(1));

		rendered.rerender(view("authority-b"));

		await waitFor(() => expect(transport.subscriptions).toHaveLength(2));
		expect(transport.subscriptions[0].close).toHaveBeenCalledOnce();
		expect(loadSnapshot).toHaveBeenCalledTimes(2);
		expect(store.getSnapshot().status).toBe("ready");
	});

	it("retains a ready runtime when only the same-authority transport is replaced", async () => {
		const store = new PlaybackRuntimeStore();
		const firstTransport = new FakeTransport();
		const secondTransport = new FakeTransport();
		const loadSnapshot = vi.fn(async (identities) =>
			playbackSnapshot(identities),
		);
		const view = (transport: FakeTransport) => (
			<PlaybackRuntimeViewProvider
				showId={SHOW_ID}
				deskId={DESK_ID}
				authorityKey="authority-a"
				store={store}
				transport={transport}
				loadSnapshot={loadSnapshot}
			>
				<RuntimeProbe visible onRender={() => undefined} />
			</PlaybackRuntimeViewProvider>
		);
		const rendered = render(view(firstTransport));
		await waitFor(() => expect(loadSnapshot).toHaveBeenCalledOnce());

		rendered.rerender(view(secondTransport));
		await waitFor(() => expect(secondTransport.subscriptions).toHaveLength(1));
		expect(firstTransport.subscriptions[0].close).toHaveBeenCalledOnce();
		expect(loadSnapshot).toHaveBeenCalledOnce();
		expect(rendered.container).toHaveTextContent("Cue 1");
	});
});
