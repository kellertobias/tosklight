import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { OutputRoute, PatchedFixture, VersionedObject } from "../../api/types";
import { ShowLifecycleProvider } from "../../features/showLifecycle/ShowLifecycleContext";
import { ShellStatusStateProvider } from "../../features/shellStatus/ShellStatusState";
import { ShellStatusStore } from "../../features/shellStatus/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerController } from "../../features/server/model";
import { createShowLifecycleActions } from "../../features/server/showLifecycle";
import { createShowRevisionActions } from "../../features/server/showRevisions";
import type { SetupWindowController } from "../../windows/setupWindow/controller";
import { ShowsRecoverySection } from "../../windows/setupWindow/GeneralSections";
import { useCommandLineShortcuts } from "../control/commandLine/useCommandLineShortcuts";
import { QuickSetupModal } from "./QuickSetupModal";

vi.mock("../../features/deskLock/DeskLockActionsProvider", () => ({
  useDeskLockActions: () => ({ lockDesk: mocks.lockDesk }),
}));

const mocks = vi.hoisted(() => ({
  lifecycleAvailable: true,
  realLifecycleProvider: false,
  setupOpen: true,
  colorModel: "intent" as "intent" | "direct",
  fixtures: [] as PatchedFixture[],
  outputRoutes: [] as VersionedObject<OutputRoute>[],
  desktopAvailable: false,
  updatePlaybackSurface: vi.fn(),
  screensSnapshot: null as any,
  surfaces: { playback_surfaces: {} } as any,
  lockDesk: vi.fn(),
  dispatch: vi.fn(),
  fileContent: vi.fn(),
  openFileManagerPicker: vi.fn(),
  files: {
    fileContent: vi.fn(),
    fileRoots: vi.fn().mockResolvedValue([{id:"shows",label:"Shows",writable:true,removable:false}]),
    fileEntries: vi.fn().mockResolvedValue({entries:[{name:"tour.show",path:"tour.show",kind:"file",modified_millis:0},{name:"festival.show",path:"festival.show",kind:"file",modified_millis:0}]}),
    fileOperation: vi.fn(),
  },
  server: {
    status: "connected" as const,
    setShowDescription: vi.fn(),
    openCleanDefaultShow: vi.fn(),
    bootstrap: {
      active_show: {
        id: "copy",
        name: "Tour-rev-3-2026-07-17",
        revision: 1,
        updated_at: "2026-07-17T12:00:00Z",
        created_at: "2026-07-01T10:00:00Z",
        last_loaded_at: "2026-07-16T09:00:00Z",
        path: "copy.show",
        revision_copy: {
          show_id: "original",
          show_name: "Tour",
          revision: 3,
          revision_name: "Approved focus",
          copied_at: "2026-07-17T11:30:00Z",
        },
      },
      users: [{ id: "operator", name: "Operator", enabled: true }],
    } as any,
    session: { user: { id: "operator", name: "Operator" } },
    shows: [
      { id: "original", name: "Tour", revision: 4, updated_at: "", path: "tour.show" },
      { id: "copy", name: "Tour-rev-3-2026-07-17", revision: 1, updated_at: "", path: "copy.show" },
      { id: "other", name: "Festival", revision: 2, updated_at: "", path: "festival.show" },
    ] as any[],
    error: null as string | null,
    listShowRevisions: vi.fn(),
    openShowRevision: vi.fn(),
    overwriteShow: vi.fn(),
    saveShowRevision: vi.fn(),
    saveShowAs: vi.fn(),
    takeOfflineCopy: vi.fn(),
    saveShowCopy: vi.fn(),
    exportMvrFile: vi.fn(),
    networkSaveFolders: vi.fn(),
    openShow: vi.fn().mockResolvedValue(true),
    networkShows: vi.fn().mockResolvedValue({peers:[]}),
    iphoneRemotes: { snapshot: vi.fn(), update: vi.fn() },
    networkShowMenu: {
      announce: vi.fn().mockResolvedValue([]),
      wait: vi.fn().mockImplementation(() => new Promise(() => {})),
      answer: vi.fn().mockResolvedValue([]),
    },
    prepareShowRevision: vi.fn(),
    prepareShowFile: vi.fn(),
    importRemoteShow: vi.fn(),
    openShowFile: vi.fn(),
    uploadShow: vi.fn(),
    discoveredVisualizers: vi.fn(),
    loadFromVisualizer: vi.fn(),
    initializeEmptyShow: vi.fn(),
    saveScreen: vi.fn(),
    changeUser: vi.fn(),
    shutdownServer: vi.fn(),
    previewMvr: vi.fn(),
    applyMvr: vi.fn(),
    downloadShow: vi.fn(),
	selectiveImportCatalog: vi.fn(),
	previewSelectiveImport: vi.fn(),
	applySelectiveImport: vi.fn(),
  },
}));



vi.mock("../../api/ServerContext", () => ({ useServer: () => mocks.server }));
vi.mock("../../features/deskSnapshot/DeskSnapshotState", async (importOriginal) => ({
	...(await importOriginal<object>()),
	useBootstrapSnapshot: () => mocks.server.bootstrap,
	useSessionSnapshot: () => mocks.server.session ?? null,
	useColorModel: () => mocks.colorModel,
	useAttributeRegistry: () => [{ retired: false }, { retired: true }],
}));
vi.mock("../../features/patch/PatchState", async (importOriginal) => ({
	...(await importOriginal<object>()),
	usePatchedFixturesView: () => mocks.fixtures,
	usePatchStatus: () => ({ status: "ready", error: null }),
}));
vi.mock("../../features/dmxDiagnostics/DmxDiagnosticsContext", async (importOriginal) => ({
	...(await importOriginal<object>()),
	useDmxDiagnostics: () => ({ outputRoutes: mocks.outputRoutes }),
}));
vi.mock(
	"../../features/showLifecycle/ShowLifecycleContext",
    async (importOriginal) => {
        const actual = await importOriginal<typeof import("../../features/showLifecycle/ShowLifecycleContext")>();
        return {
            ...actual,
            useShowLifecycle: () => {
                const context = actual.useShowLifecycle();
                return mocks.realLifecycleProvider ? context : mocks.lifecycleAvailable ? mocks.server : null;
            },
        };
    },
);
vi.mock("../../features/selectiveImport/SelectiveImportContext", () => ({
	useSelectiveImport: () => ({
		takeOfflineCopy: mocks.server.takeOfflineCopy,
		catalog: mocks.server.selectiveImportCatalog,
		preview: mocks.server.previewSelectiveImport,
		apply: mocks.server.applySelectiveImport,
	}),
}));
vi.mock("../../platform/desktop", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDesktopBridge: () => ({ available: mocks.desktopAvailable }),
}));
vi.mock("../../features/screens/ScreensContext", () => ({
	useScreens: () => ({
		screens: mocks.screensSnapshot,
		surfaces: mocks.surfaces,
		updatePlaybackSurface: mocks.updatePlaybackSurface,
		saveScreen: mocks.server.saveScreen,
	}),
}));
vi.mock("../../features/files/FilesContext", () => ({
  useFiles: () => mocks.files,
}));
vi.mock("../../windows/FileManagerPickerHost", () => ({
	openFileManagerPicker: mocks.openFileManagerPicker,
}));
vi.mock("../../state/AppContext", () => ({
  useApp: () => ({
    state: { setupOpen: mocks.setupOpen, desks: [], activeDeskId: "" },
    dispatch: mocks.dispatch,
  }),
}));

beforeEach(() => {
    mocks.lifecycleAvailable = true;
    mocks.realLifecycleProvider = false;
    mocks.setupOpen = true;
    mocks.colorModel = "intent";
    mocks.fixtures = [];
    mocks.outputRoutes = [];
    mocks.desktopAvailable = false;
    mocks.screensSnapshot = null;
    mocks.surfaces = { playback_surfaces: {} };
    mocks.updatePlaybackSurface.mockReset().mockResolvedValue(undefined);
    mocks.server.saveScreen.mockReset().mockResolvedValue(undefined);
    mocks.server.bootstrap.active_show.id = "copy";
    mocks.server.bootstrap.active_show.name = "Tour-rev-3-2026-07-17";
    mocks.server.bootstrap.active_show.revision_copy = {
      show_id: "original",
      show_name: "Tour",
      revision: 3,
      revision_name: "Approved focus",
      copied_at: "2026-07-17T11:30:00Z",
    };
    mocks.server.shows = [
      { id: "original", name: "Tour", revision: 4, updated_at: "", path: "tour.show" },
      { id: "copy", name: "Tour-rev-3-2026-07-17", revision: 1, updated_at: "", path: "copy.show" },
      { id: "other", name: "Festival", revision: 2, updated_at: "", path: "festival.show" },
    ];
    mocks.files.fileRoots.mockReset().mockResolvedValue([{id:"shows",label:"Shows",writable:true,removable:false}]);
    mocks.files.fileEntries.mockReset().mockResolvedValue({entries:[{name:"tour.show",path:"tour.show",kind:"file",modified_millis:0},{name:"festival.show",path:"festival.show",kind:"file",modified_millis:0}]});
    mocks.server.networkShows.mockReset().mockResolvedValue({peers:[]});
    mocks.server.saveShowCopy.mockReset().mockResolvedValue({name:"Folder copy"});
    mocks.server.exportMvrFile.mockReset().mockResolvedValue({root_id:"shows",path:"Folder copy.mvr",summary:{fixtures:0,scenery:0,embedded_profiles:0,missing_profiles:[],omitted:[],warnings:[]}});
    mocks.server.networkSaveFolders.mockReset().mockResolvedValue({root_id:"shows",roots:[{id:"shows",label:"Desk shows",writable:true,removable:false}],entries:[]});
    mocks.server.listShowRevisions.mockReset().mockImplementation(async (id: string) => id === "original" ? [{ show_id: id, revision: 3, name: "Approved focus", created_at: "2026-07-16T10:00:00Z" }] : []);
    mocks.server.openShowRevision.mockReset().mockResolvedValue(true);
    mocks.server.overwriteShow.mockReset().mockResolvedValue(true);
    mocks.server.saveShowAs.mockReset().mockResolvedValue(true);
    mocks.server.discoveredVisualizers.mockReset().mockResolvedValue([]);
    mocks.server.loadFromVisualizer.mockReset().mockResolvedValue(true);
	mocks.openFileManagerPicker.mockReset().mockResolvedValue(null);
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("QuickSetupModal show workflows", () => {
	it("requires an explicit iPhone pairing action and keeps Show open when Escape cancels the invitation", async () => {
		const remote = mocks.server.iphoneRemotes;
		const empty = { devices: [], qr: null, invitationId: null, expiresAt: null };
		remote.snapshot.mockResolvedValueOnce(empty).mockImplementation(() => new Promise(() => {}));
		remote.update.mockImplementation(async (action, id) => action.type === "open"
			? { ...empty, invitationId: id, qr: "private-invitation", expiresAt: Date.now() + 120000 } : empty);
		const view = render(<QuickSetupModal />);
		expect(remote.snapshot).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Connect Remote" }));
		const pair = await screen.findByRole("button", { name: "Pair Remote" });
		expect(remote.update).not.toHaveBeenCalled();
		fireEvent.click(pair);
		expect(await screen.findByRole("img", { name: "Remote pairing code" })).toBeVisible();
		const id = remote.update.mock.calls[0][1];
		expect(remote.update).toHaveBeenCalledWith({ type: "open" }, id);
		expect(document.body.innerHTML).not.toContain("private-invitation");
		const [signal, watchedId] = remote.snapshot.mock.calls[1];
		expect(watchedId).toBe(id);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(signal.aborted).toBe(true);
		await waitFor(() => expect(remote.update).toHaveBeenLastCalledWith({ type: "cancel", id }));
		expect(screen.queryByRole("dialog", { name: "Connect Remote" })).toBeNull();
		expect(screen.getByRole("dialog", { name: "Show" })).toBeVisible();
		view.unmount();
		await waitFor(() => expect(mocks.server.networkShowMenu.announce).toHaveBeenLastCalledWith(expect.any(String), false));
	});

	it("renews one menu lease and closes it after an in-flight renewal", async () => {
		vi.useFakeTimers();
		try {
			const menu = mocks.server.networkShowMenu;
			const renew = loadDeferred<never[]>();
			const view = render(<QuickSetupModal />);
			await act(async () => { await vi.advanceTimersByTimeAsync(0); });
			const id = menu.announce.mock.calls[0][0];
			menu.announce.mockReturnValueOnce(renew.promise);
			await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
			expect(menu.announce.mock.calls).toEqual([[id, true], [id, true]]);
			view.unmount();
			expect(menu.wait.mock.calls[0][1].aborted).toBe(true);
			await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
			expect(menu.announce).toHaveBeenCalledTimes(2);
			await act(async () => renew.resolve([]));
			expect(menu.announce).toHaveBeenLastCalledWith(id, false);
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([["Send copy", true], ["Decline", false]] as const)(
		"only shares the named show with the named requester on an explicit response (%s)",
		async (button, approve) => {
			const menu = mocks.server.networkShowMenu;
			menu.wait.mockResolvedValueOnce([{ request_id: "r1", requester: "Windows desk", address: "10.0.0.2", show: "Club" }]);
			const view = render(<QuickSetupModal />);
			const prompt = await screen.findByRole("dialog", { name: "Network show request" });
			const id = menu.announce.mock.calls[0][0];
			expect(menu.announce).toHaveBeenCalledWith(id, true);
			expect(prompt).toHaveTextContent("Windows desk (10.0.0.2) wants a copy of Club");
			expect(menu.answer).not.toHaveBeenCalled();
			fireEvent.click(within(prompt).getByRole("button", { name: button }));
			await waitFor(() => expect(prompt).not.toBeInTheDocument());
			expect(menu.answer).toHaveBeenCalledExactlyOnceWith(id, "r1", approve);
			await waitFor(() => expect(menu.wait).toHaveBeenCalledTimes(2));
			const signal = menu.wait.mock.calls[1][1];
			mocks.setupOpen = false;
			view.rerender(<QuickSetupModal />);
			expect(signal.aborted).toBe(true);
			await waitFor(() => expect(menu.announce).toHaveBeenLastCalledWith(id, false));
		},
	);

	it("refreshes Network and preserves a source desk refusal in the receiving Load dialog", async () => {
		mocks.realLifecycleProvider = true;
		const networkShows = vi.fn().mockResolvedValueOnce({ browsing: true, peers: [] }).mockResolvedValue({
			browsing: true, peers: [{ instance: "mac", name: "MacBook", role: "desk", address: "10.0.0.3", shows: [
				{ id: "club", name: "Club", updated_at: null, revisions: [] },
			] }],
		});
		const transfer = loadDeferred<never>();
		const importRemoteShow = vi.fn(() => transfer.promise);
		const actions = createShowLifecycleActions({
			api: { shows: { networkShows, importRemoteShow, networkShowMenu: mocks.server.networkShowMenu } },
		} as unknown as ServerController);
		render(<ShowLifecycleProvider lifecycle={{ ...mocks.server, ...actions }}><QuickSetupModal /></ShowLifecycleProvider>);
		expect(screen.queryByText(/Network show requests require/)).toBeNull();
		expect(screen.queryByText(/Open the Show menu on the desk/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		const browser = within(screen.getByRole("dialog", { name: "Load show" }));
		const source = browser.getByRole("button", { name: "Source: Internal" });
		await waitFor(() => expect(source).toBeEnabled());
		fireEvent.click(source);
		fireEvent.click(screen.getByRole("menuitem", { name: "Network" }));
		expect(browser.getByText("Open the Show menu on the desk you want to load the show from. Approve the request there.")).toBeVisible();
		await browser.findByText("No shows available in this source.");
		fireEvent.click(browser.getByRole("button", { name: "Refresh" }));
		fireEvent.click(await browser.findByRole("button", { name: "Load Latest" }));
		expect(importRemoteShow).toHaveBeenCalledExactlyOnceWith("mac", "club", null, true);
		expect(screen.getByText(/within 60 seconds/)).toBeVisible();
		expect(browser.getByRole("button", { name: "Close Load Show" })).toBeDisabled();
		await act(async () => transfer.reject(new Error("MacBook declined the transfer.")));
		expect(await browser.findByRole("alert")).toHaveTextContent("MacBook declined the transfer.");
	});

	it("shows pending revision metadata until the cold read resolves the saved revision", async () => {
		const pending = loadDeferred<any[]>();
		mocks.server.listShowRevisions.mockReturnValue(pending.promise);
		render(<QuickSetupModal />);
		expect(screen.getByText("Last named revision: Loading…")).toBeVisible();
		expect(screen.queryByText("Last named revision: None")).toBeNull();
		await act(async () => pending.resolve([{
			show_id: "copy", revision: 1, name: "Five Basic Colors", created_at: "2026-10-16T10:00:00Z",
		}]));
		expect(screen.getByText(/Last named revision: Five Basic Colors/)).toBeVisible();
		expect(mocks.server.openShow).not.toHaveBeenCalled();
		expect(mocks.server.saveShowRevision).not.toHaveBeenCalled();
	});

	it("shows None only after a successful empty revision read", async () => {
		render(<QuickSetupModal />);
		expect(await screen.findByText("Last named revision: None")).toBeVisible();
	});

	it("distinguishes a failed production revision read and retries on reopening Show", async () => {
		mocks.realLifecycleProvider = true;
		const apiRead = vi.fn().mockRejectedValueOnce(new Error("Revision read unavailable")).mockResolvedValue({ show: null, revisions: [] });
		const setError = vi.fn();
		const actions = createShowRevisionActions({ api: { shows: { showRevisions: apiRead } }, setError } as unknown as ServerController);
		const view = render(<ShowLifecycleProvider lifecycle={{ ...mocks.server, ...actions }}><QuickSetupModal /></ShowLifecycleProvider>);
		expect(await screen.findByText("Last named revision: Unavailable — reopen Show to retry")).toBeVisible();
		expect(screen.queryByText("Last named revision: None")).toBeNull();
		expect(setError).toHaveBeenCalledWith(expect.stringContaining("Revision read unavailable"));
		mocks.setupOpen = false;
		view.rerender(<ShowLifecycleProvider lifecycle={{ ...mocks.server, ...actions }}><QuickSetupModal /></ShowLifecycleProvider>);
		mocks.setupOpen = true;
		view.rerender(<ShowLifecycleProvider lifecycle={{ ...mocks.server, ...actions }}><QuickSetupModal /></ShowLifecycleProvider>);
		expect(await screen.findByText("Last named revision: None")).toBeVisible();
		expect(apiRead).toHaveBeenCalledTimes(2);
	});

	it("ignores a previous Show-menu read after closing and reopening", async () => {
		const oldRead = loadDeferred<any[]>();
		const freshRead = loadDeferred<any[]>();
		mocks.server.listShowRevisions.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(freshRead.promise);
		const view = render(<QuickSetupModal />);
		mocks.setupOpen = false;
		view.rerender(<QuickSetupModal />);
		mocks.setupOpen = true;
		view.rerender(<QuickSetupModal />);
		await act(async () => oldRead.resolve([]));
		expect(screen.getByText("Last named revision: Loading…")).toBeVisible();
		await act(async () => freshRead.resolve([{ show_id: "copy", revision: 2, name: "Current revision", created_at: "" }]));
		expect(screen.getByText(/Last named revision: Current revision/)).toBeVisible();
	});

	it("keeps the revision just saved when an older metadata read completes", async () => {
		const pending = loadDeferred<any[]>();
		mocks.server.listShowRevisions.mockReturnValue(pending.promise);
		mocks.server.saveShowRevision.mockResolvedValue({ show_id: "copy", revision: 1, name: "Fresh focus", created_at: "" });
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		const dialog = screen.getByRole("dialog", { name: "Save show" });
		fireEvent.change(within(dialog).getByRole("textbox", { name: "Revision name" }), { target: { value: "Fresh focus" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(await screen.findByText(/Last named revision: Fresh focus/)).toBeVisible();
		await act(async () => pending.resolve([]));
		expect(screen.getByText(/Last named revision: Fresh focus/)).toBeVisible();
	});

	it("does not let a previous show's late save invalidate the current metadata read", async () => {
		const save = loadDeferred<any>();
		const read = loadDeferred<any[]>();
		mocks.server.listShowRevisions.mockResolvedValueOnce([]).mockReturnValueOnce(read.promise);
		mocks.server.saveShowRevision.mockReturnValue(save.promise);
		const view = render(<QuickSetupModal />);
		await screen.findByText("Last named revision: None");
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		const dialog = screen.getByRole("dialog", { name: "Save show" });
		fireEvent.change(within(dialog).getByRole("textbox", { name: "Revision name" }), { target: { value: "Old show focus" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		mocks.server.bootstrap = { ...mocks.server.bootstrap, active_show: { ...mocks.server.bootstrap.active_show, id: "other" } };
		view.rerender(<QuickSetupModal />);
		await act(async () => save.resolve({ show_id: "copy", revision: 1, name: "Old show focus", created_at: "" }));
		await act(async () => read.resolve([{ show_id: "other", revision: 2, name: "Festival focus", created_at: "" }]));
		expect(screen.getByText(/Last named revision: Festival focus/)).toBeVisible();
	});

	it("registers the new Show-menu Playback surface before opening its screen", async () => {
		mocks.desktopAvailable = true;
		let registered!: () => void;
		mocks.updatePlaybackSurface.mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					registered = resolve;
				}),
		);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: "Add Screen" }));
		expect(mocks.server.saveScreen).not.toHaveBeenCalled();
		expect(screen.getByRole("button", { name: "Add Screen" })).toBeDisabled();
		fireEvent.click(screen.getByRole("button", { name: "Add Screen" }));
		await waitFor(() =>
			expect(mocks.updatePlaybackSurface).toHaveBeenCalledOnce(),
		);
		const [surfaceId, config] = mocks.updatePlaybackSurface.mock.calls[0];
		expect(surfaceId).toMatch(/^screen:/);
		expect(config.page_source).toEqual({ type: "follow", surface_id: "main" });
		expect(config.layout.rows).toHaveLength(6);
		await act(async () => registered());
		await waitFor(() =>
			expect(mocks.server.saveScreen).toHaveBeenCalledWith(
				expect.objectContaining({ surface_id: surfaceId, desired_open: true }),
				{ throwOnError: true },
			),
		);
		expect(mocks.dispatch).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "SET_MODAL",
				modal: "setupOpen",
				value: false,
			}),
		);
	});
	it("keeps Show open and does not save a screen when surface registration fails", async () => {
		mocks.desktopAvailable = true;
		mocks.updatePlaybackSurface.mockRejectedValue(
			new Error("Surface could not be saved"),
		);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: "Add Screen" }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				"Surface could not be saved",
			),
		);
		expect(mocks.server.saveScreen).not.toHaveBeenCalled();
		expect(mocks.dispatch).not.toHaveBeenCalledWith(
			expect.objectContaining({ modal: "setupOpen", value: false }),
		);
	});

  it("retries a failed screen save with the same draft and registered surface", async () => {
    mocks.desktopAvailable = true;
    mocks.server.saveScreen.mockRejectedValueOnce(new Error("Screen save refused"));
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Add Screen" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Screen save refused"));
    const draft = mocks.server.saveScreen.mock.calls[0][0];
    expect(mocks.updatePlaybackSurface).toHaveBeenCalledOnce();
    expect(mocks.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ modal: "setupOpen", value: false }));
    fireEvent.click(screen.getByRole("button", { name: "Add Screen" }));
    await waitFor(() => expect(mocks.server.saveScreen).toHaveBeenCalledTimes(2));
    expect(mocks.server.saveScreen.mock.calls[1][0]).toBe(draft);
    expect(mocks.updatePlaybackSurface).toHaveBeenCalledOnce();
    await waitFor(() => expect(mocks.dispatch).toHaveBeenCalledWith(expect.objectContaining({ modal: "setupOpen", value: false })));
  });
  it("reopens a configured screen without rewriting its saved surface", async () => {
    mocks.desktopAvailable = true;
    const configured = { id: "existing", name: "Stage manager", surface_id: "screen:existing", desired_open: false };
    mocks.screensSnapshot = { screens: [configured] };
    mocks.surfaces = { playback_surfaces: { "screen:existing": { name: "Custom", page_source: { type: "pinned", page: 9 }, layout: { rows: [] } } } };
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Add Screen" }));
    await waitFor(() => expect(mocks.server.saveScreen).toHaveBeenCalledWith({ ...configured, desired_open: true }, { throwOnError: true }));
    expect(mocks.updatePlaybackSurface).not.toHaveBeenCalled();
  });

  it("keeps the desk visible and marks missing version history on an older server", () => {
    render(<QuickSetupModal />);
    const menu = screen.getByRole("dialog", { name: "Show" });
    expect(menu).toHaveTextContent("Current show: Tour-rev-3-2026-07-17");
    expect(menu).toHaveTextContent("Created:");
    expect(menu).toHaveTextContent("Previously loaded:");
    expect(menu).toHaveTextContent("Last saved:");
    expect(menu).toHaveTextContent("Last named revision:");
    expect(menu).toHaveTextContent("Created with: Not recorded");
    expect(menu).toHaveTextContent("Show file version: Not recorded");
    expect(menu).toHaveTextContent("File revision: Not recorded");
    const desk = within(menu).getByRole("group", { name: "Current desk" });
    expect(desk).toHaveTextContent("Server connecting · Hardware disconnected");
    expect(desk).toHaveTextContent("DMX universes 0");
    expect(desk).toHaveTextContent("IP address localhost");
    expect(desk).toHaveTextContent("Parameters sent 0");
    expect(desk).toHaveTextContent("Software version Unknown");
    expect(desk).toHaveTextContent("Software build Unknown");
  });
	it("keeps show provenance separate from the current desk release and connection", async () => {
		const previous = mocks.server.bootstrap;
		const store = new ShellStatusStore();
		store.install("connected", null);
		mocks.server.bootstrap = {
			...previous,
			desk: { name: "FOH" },
			desk_ip: "192.168.10.15",
			software_version: "1.22.0",
			software_build: "b636195b1",
			hardware_connected: true,
			active_show: {
				...previous.active_show,
				revision: 987,
				file_revision: 42,
				version_history: {
					created_with: "1.4.0", file_version: "1.17.1", last_saved_with: "1.18.2",
					saved_with: ["1.4.0", "1.5.0", "1.17.1", "1.18.2"],
				},
			},
		};
		mocks.server.listShowRevisions.mockResolvedValueOnce([
			{ show_id: "copy", revision: 6, name: "Rehearsal", created_at: "2026-07-17T11:00:00Z" },
		]);
		try {
			render(<ShellStatusStateProvider store={store}><QuickSetupModal /></ShellStatusStateProvider>);
			const show = screen.getByRole("button", { name: /^Current show:/ });
			await within(show).findByText(/Last named revision: Rehearsal · #6/);
			expect(show).toHaveTextContent("File revision: 42");
			expect(show).toHaveTextContent("Created with: 1.4.0");
			expect(show).toHaveTextContent("Show file version: 1.17.1");
			expect(show).toHaveTextContent("Last saved with: 1.18.2");
			const desk = screen.getByRole("group", { name: "Current desk" });
			expect(desk).toHaveTextContent("Current desk: FOH");
			expect(desk).toHaveTextContent("Server connected · Hardware connected");
			expect(desk).toHaveTextContent("IP address 192.168.10.15");
			expect(desk).toHaveTextContent("Software version 1.22.0");
			expect(desk).toHaveTextContent("Software build b636195b1");
			act(() => store.install("offline", null));
			expect(desk).toHaveTextContent("Server disconnected");
			fireEvent.click(show);
			const dialog = within(screen.getByRole("dialog", { name: "Show Information" }));
			const fact = (name: string) => dialog.getByText(name, { selector: "dt" }).nextElementSibling;
			expect(fact("Last named revision")).toHaveTextContent("Rehearsal · #6");
			expect(fact("File revision")).toHaveTextContent(/^42$/);
			expect(fact("Saved with")).toHaveTextContent("1.4.0, 1.5.0, 1.17.1, 1.18.2");
			expect(fact("Software version")).toHaveTextContent("1.22.0");
			expect(fact("Software build")).toHaveTextContent("b636195b1");
		} finally {
			mocks.server.bootstrap = previous;
		}
	});
  it("identifies the active copy and requires confirmation before overwriting the original", async () => {
    render(<QuickSetupModal />);
    const menu = screen.getByRole("dialog", { name: "Show" });
    expect(menu).toHaveTextContent("Separate revision copy");
    expect(menu).toHaveTextContent("Tour, Revision 3 · Approved focus");
    expect(menu).toHaveTextContent("Current changes are autosaved to this copy, not to Tour");

    fireEvent.click(within(menu).getByRole("button", { name: "Save" }));
    const save = screen.getByRole("dialog", { name: "Save show" });
    expect(within(save).getByLabelText("Show name")).toHaveValue("Tour-rev-3-2026-07-17");
    fireEvent.click(within(save).getByRole("button", { name: "Overwrite Original Show" }));

    const confirmation = screen.getByRole("alertdialog", { name: "Confirm overwrite Tour" });
    expect(confirmation).toHaveTextContent("identity and named revisions are preserved");
    expect(mocks.server.overwriteShow).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Replace Tour Latest Autosave" }));
    await waitFor(() => expect(mocks.server.overwriteShow).toHaveBeenCalledWith("original"));
  });

  it("offers a new revision without listing old revisions in Save", async () => {
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const dialog = screen.getByRole("dialog", { name: "Save show" });
    expect(dialog).not.toHaveTextContent("Latest Autosave");
    expect(dialog).not.toHaveTextContent("Original show");
    expect(dialog).not.toHaveTextContent("Approved focus");
    expect(within(dialog).getByRole("switch", {name: "Save as Template"})).not.toBeChecked();
  });

  it("saves a timestamped revision for an unchanged name even when its own file is listed", async () => {
    const name = mocks.server.bootstrap.active_show.name;
    mocks.files.fileEntries.mockResolvedValue({ entries: [{ kind: "file", name: name + ".show" }] });
    mocks.server.saveShowRevision.mockResolvedValue({ name: "Saved", revision: 1, created_at: "" });
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const dialog = within(screen.getByRole("dialog", { name: "Save show" }));
    fireEvent.click(await dialog.findByRole("button", {name:/Location: Shows/}));
    await dialog.findByRole("button", {name: "Use name " + name});
    fireEvent.keyDown(dialog.getByLabelText("Revision name"), { key: "Enter" });
    await waitFor(() => expect(mocks.server.saveShowRevision).toHaveBeenCalledWith(expect.stringMatching(/\d/)));
    expect(mocks.server.saveShowAs).not.toHaveBeenCalled();
    expect(mocks.server.saveShowCopy).not.toHaveBeenCalled();
  });

  it("suggests an offline name and restores the original revision draft when cancelled", async () => {
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const dialog = within(screen.getByRole("dialog", { name: "Save show" }));
    const offline = dialog.getByRole("switch", { name: "Take Offline Copy" });
    await waitFor(() => expect(offline).toBeEnabled());
    fireEvent.change(dialog.getByLabelText("Revision name"), { target: {value:"Draft"} });
    fireEvent.click(offline);
    const name = mocks.server.bootstrap.active_show.name;
    expect(dialog.getByLabelText("Show name")).toHaveValue(name + " - offline");
    expect(dialog.getByLabelText("Revision name")).toHaveValue("Offline copy: " + name + " - offline");
    expect(dialog.getByRole("switch", {name:"Save as Template"})).toBeDisabled();
    fireEvent.click(offline);
    expect(dialog.getByLabelText("Show name")).toHaveValue(name);
    expect(dialog.getByLabelText("Revision name")).toHaveValue("Draft");
    expect(dialog.getByRole("button", {name:"Save"})).toBeEnabled();
  });

  it("sends an optional revision name with the new show", async () => {
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const dialog = within(screen.getByRole("dialog", { name: "Save show" }));
    fireEvent.change(dialog.getByLabelText("Show name"), { target: {value:"Tour B"} });
    fireEvent.change(dialog.getByLabelText("Revision name"), { target: {value:" Snapshot "} });
    const create = dialog.getByRole("button", {name:"Save as New Show"});
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(mocks.server.saveShowAs).toHaveBeenCalledWith("Tour B", {baseShow:false, latest:false, revisionName:"Snapshot"}));
    expect(mocks.server.saveShowRevision).not.toHaveBeenCalled();
  });

  it("initializes the save designation from an existing base", async () => {
    mocks.server.bootstrap.active_show.is_base_show = true;
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name: "Save"}));
    await waitFor(() => expect(screen.getByRole("switch", {name: "Save as Template"})).toBeChecked());
    delete mocks.server.bootstrap.active_show.is_base_show;
  });

  it("saves and exports into the selected folder with Source in the title", async () => {
    mocks.files.fileEntries.mockImplementation(async (_root: string, path: string) => ({entries:path ? [] : [{kind:"folder",name:"Tour folder",path:"Tour folder"}]}));
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:"Save"}));
    const dialog = screen.getByRole("dialog", {name:"Save show"});
    const source = within(dialog).getByRole("button", {name:"Source: Internal"});
    expect(source.closest(".ui-title-chrome")).not.toBeNull();
    expect(within(dialog).getByRole("switch", {name:"Save as Template"})).not.toBeChecked();
    const location = await within(dialog).findByRole("button", {name:/Location: Shows/});
    expect(within(dialog).getByRole("textbox", {name:"Show name"})).toHaveValue(mocks.server.bootstrap.active_show.name);
    expect(mocks.files.fileEntries).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", {name:"Export MVR"}).closest(".ui-title-chrome")).not.toBeNull();
    expect(location).toHaveAttribute("aria-expanded", "false");
    expect(within(dialog).queryByRole("table")).not.toBeInTheDocument();
    fireEvent.click(location);
    fireEvent.click(await within(dialog).findByRole("button", {name:"Tour folder"}));
    await waitFor(() => expect(location).toHaveTextContent("Shows / Tour folder"));
    fireEvent.click(within(dialog).getByRole("button", {name:"Up one folder"}));
    await waitFor(() => expect(location).toHaveTextContent("Shows /"));
    expect(mocks.files.fileEntries).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByRole("button", {name:"Up one folder"})).toBeDisabled();
    fireEvent.click(await within(dialog).findByRole("button", {name:"Tour folder"}));
    fireEvent.change(within(dialog).getByRole("textbox",{name:"Show name"}),{target:{value:"Folder copy"}});
    await waitFor(() => expect(within(dialog).getByRole("button", {name:"Save as New Show"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("switch",{name:"Save as Template"}));
    expect(within(dialog).getByRole("switch",{name:"Save as Template"})).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button",{name:"Save as New Show"}));
    await waitFor(() => expect(mocks.server.saveShowCopy).toHaveBeenCalledWith("Folder copy",{rootId:"shows",path:"Tour folder"},true,false));
    await waitFor(() => expect(within(dialog).getByRole("button",{name:"Export MVR"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button",{name:"Export MVR"}));
    await waitFor(() => expect(mocks.server.exportMvrFile).toHaveBeenCalledWith("Folder copy",{rootId:"shows",path:"Tour folder"}));
    expect(mocks.server.saveShowAs).not.toHaveBeenCalled();
  });

  it("creates a folder from Save As, saves into it, and replaces an existing show only after confirmation", async () => {
    const listing: Record<string, unknown[]> = {"": [{kind:"file",name:"Encore.show",path:"Encore.show",modified_millis:0}]};
    mocks.files.fileEntries.mockImplementation(async (_root: string, path: string) => ({entries:listing[path] ?? []}));
    mocks.files.fileOperation.mockReset().mockImplementation(async (_root: string, input: {name: string}) => {
      listing[""].push({kind:"folder",name:input.name,path:input.name,modified_millis:0});
      listing[input.name] = [];
      return {paths:[input.name],complete:true,items:[]};
    });
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:"Save"}));
    const dialog = screen.getByRole("dialog", {name:"Save show"});
    fireEvent.click(await within(dialog).findByRole("button", {name:/Location: Shows/}));

    // An existing show is listed; choosing it names the save and marks it as the replace target.
    fireEvent.click(await within(dialog).findByRole("button", {name:"Use name Encore"}));
    expect(within(dialog).getByRole("textbox",{name:"Show name"})).toHaveValue("Encore");
    expect(within(dialog).getByRole("note")).toHaveTextContent("Encore.show already exists here");
    fireEvent.click(within(dialog).getByRole("button",{name:"Replace Show"}));
    let confirm = await screen.findByRole("dialog",{name:"Confirm replace show"});
    expect(confirm).toHaveTextContent("Encore.show in Shows /");
    fireEvent.click(within(confirm).getByRole("button",{name:"Cancel"}));
    await waitFor(() => expect(screen.queryByRole("dialog",{name:"Confirm replace show"})).not.toBeInTheDocument());
    expect(mocks.server.saveShowCopy).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("textbox",{name:"Show name"})).toHaveValue("Encore");
    fireEvent.click(within(dialog).getByRole("button",{name:"Replace Show"}));
    confirm = await screen.findByRole("dialog",{name:"Confirm replace show"});
    fireEvent.click(within(confirm).getByRole("button",{name:"Replace Show"}));
    await waitFor(() => expect(mocks.server.saveShowCopy).toHaveBeenCalledWith("Encore",{rootId:"shows",path:""},false,true));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Replaced Folder copy in Shows /");

    // New Folder creates the folder where the operator is and moves the destination into it.
    fireEvent.click(within(dialog).getByRole("button",{name:"New Folder"}));
    fireEvent.change(within(dialog).getByRole("textbox",{name:"New folder name"}),{target:{value:"Encores"}});
    fireEvent.click(within(dialog).getByRole("button",{name:"Create Folder"}));
    await waitFor(() => expect(mocks.files.fileOperation).toHaveBeenCalledWith("shows",{operation:"create_folder",destination:"",name:"Encores"}));
    const location = within(dialog).getByRole("button",{name:/Location: Shows/});
    await waitFor(() => expect(location).toHaveTextContent("Shows / Encores"));
    expect(within(dialog).getByRole("status")).toHaveTextContent("Created folder Encores");
    fireEvent.change(within(dialog).getByRole("textbox",{name:"Show name"}),{target:{value:"Late set"}});
    fireEvent.click(within(dialog).getByRole("button",{name:"Save as New Show"}));
    await waitFor(() => expect(mocks.server.saveShowCopy).toHaveBeenLastCalledWith("Late set",{rootId:"shows",path:"Encores"},false,false));
  });

  it("asks before replacing when the desk reports the show already exists", async () => {
    mocks.server.saveShowCopy.mockReset()
      .mockRejectedValueOnce(new Error("a file with that name already exists"))
      .mockResolvedValueOnce({name:"Encore"});
    const refresh = loadDeferred<{entries: never[]}>();
    let folderReads = 0;
    mocks.files.fileEntries.mockImplementation(async (_root: string, path: string) => {
      if (path === "Tour folder" && ++folderReads > 1) return refresh.promise;
      return {entries:path ? [] : [{kind:"folder",name:"Tour folder",path:"Tour folder"}]};
    });
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:"Save"}));
    const dialog = screen.getByRole("dialog", {name:"Save show"});
    fireEvent.click(await within(dialog).findByRole("button", {name:/Location: Shows/}));
    fireEvent.click(await within(dialog).findByRole("button", {name:"Tour folder"}));
    fireEvent.change(within(dialog).getByRole("textbox",{name:"Show name"}),{target:{value:"Encore"}});
    await waitFor(() => expect(within(dialog).getByRole("button", {name:"Save as New Show"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button",{name:"Save as New Show"}));
    const confirm = await screen.findByRole("dialog",{name:"Confirm replace show"});
    const replace = within(confirm).getByRole("button",{name:"Replace Show"});
    await waitFor(() => expect(folderReads).toBe(2));
    expect(replace).toBeDisabled();
    expect(within(confirm).getByRole("button",{name:"Cancel"})).toBeEnabled();
    expect(within(confirm).getByRole("status")).toHaveTextContent("Checking folder");
    fireEvent.click(replace);
    expect(mocks.server.saveShowCopy).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve({entries:[]}));
    await waitFor(() => expect(replace).toBeEnabled());
    fireEvent.click(replace);
    await waitFor(() => expect(mocks.server.saveShowCopy).toHaveBeenLastCalledWith("Encore",{rootId:"shows",path:"Tour folder"},false,true));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the server's export summary and every warning until dismissed or another action starts", async () => {
    mocks.server.exportMvrFile.mockResolvedValue({root_id:"shows",path:"Rig.mvr",summary:{fixtures:12,scenery:3,embedded_profiles:12,missing_profiles:["Acme · Spot (revision 2)"],
      omitted:["cues, presets, playbacks, users, and desk layouts"],
      warnings:["ToskLight generated GDTF files from the current fixture profiles","Acme · Spot (revision 2): GDTF could not be generated: curve. Export its native .toskfixture package to preserve the complete profile."]}});
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:"Save"}));
    const dialog = screen.getByRole("dialog", {name:"Save show"});
    await waitFor(() => expect(within(dialog).getByRole("button",{name:"Export MVR"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button",{name:"Export MVR"}));
    const summary = await within(dialog).findByRole("status",{name:"MVR export summary"});
    expect(summary).toHaveTextContent("Exported MVR to Shows / Rig.mvr");
    expect(summary).toHaveTextContent("12 fixtures · 3 scenery objects");
    expect(summary).toHaveTextContent("Not included: cues, presets, playbacks, users, and desk layouts");
    expect(summary).toHaveTextContent("2 export warnings");
    const warnings = within(summary).getAllByRole("listitem");
    expect(warnings.map(item => item.textContent)).toEqual([
      "ToskLight generated GDTF files from the current fixture profiles",
      "Acme · Spot (revision 2): GDTF could not be generated: curve. Export its native .toskfixture package to preserve the complete profile.",
    ]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {configurable:true,value:{writeText}});
    fireEvent.click(within(summary).getByRole("button",{name:"Copy warnings"}));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(warnings.map(item => item.textContent).join("\n")));
    expect(await within(summary).findByRole("button",{name:"Warnings copied"})).toBeInTheDocument();
    fireEvent.click(within(summary).getByRole("button",{name:"Dismiss"}));
    expect(within(dialog).queryByRole("status",{name:"MVR export summary"})).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button",{name:"Export MVR"}));
    await within(dialog).findByRole("status",{name:"MVR export summary"});
    fireEvent.change(within(dialog).getByLabelText("Show name"), { target: {value:"Export copy"} });
    fireEvent.click(within(dialog).getByRole("button",{name:"Save as New Show"}));
    await waitFor(() => expect(within(dialog).queryByRole("status",{name:"MVR export summary"})).not.toBeInTheDocument());
  });

  it("keeps a copyable error and no summary when the MVR export fails", async () => {
    mocks.server.exportMvrFile.mockRejectedValue(new Error("show not found"));
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:"Save"}));
    const dialog = screen.getByRole("dialog", {name:"Save show"});
    await waitFor(() => expect(within(dialog).getByRole("button",{name:"Export MVR"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button",{name:"Export MVR"}));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("show not found");
    expect(within(alert).getByRole("button",{name:"Copy error"})).toBeInTheDocument();
    expect(within(dialog).queryByRole("status",{name:"MVR export summary"})).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Exporting MVR…")).not.toBeInTheDocument();
  });

  it.each(["Load", "Save"])("lists each USB drive in the %s Source menu and replaces denied folders with an error", async (action) => {
    mocks.files.fileRoots.mockResolvedValue([
      {id:"shows",label:"Shows",writable:true,removable:false},
      {id:"usb-a",label:"Tour USB",writable:true,removable:true},
      {id:"usb-b",label:"Backup USB",writable:true,removable:true},
    ]);
    mocks.files.fileEntries.mockImplementation(async (root: string) => {
      if (root === "usb-b") throw new Error("Operation not permitted");
      return {entries:[]};
    });
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:action}));
    const dialog = screen.getByRole("dialog", {name:action === "Load" ? "Load show" : "Save show"});
    const source = within(dialog).getByRole("button", {name:"Source: Internal"});
    await waitFor(() => expect(source).toBeEnabled());
    fireEvent.click(source);
    expect(await screen.findByRole("menuitem", {name:"USB: Tour USB"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", {name:"USB: Backup USB"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Operation not permitted");
    expect(within(dialog).queryByRole("table")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", {name:"Source: USB: Backup USB"}));
    fireEvent.click(screen.getByRole("menuitem", {name:"USB: Tour USB"}));
    await waitFor(() => expect(within(dialog).getByRole("table")).toBeInTheDocument());
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers network shares and Control desks as save destinations", async () => {
    mocks.files.fileRoots.mockResolvedValue([{id:"shows",label:"Shows",writable:true,removable:false},{id:"share",label:"Show share",writable:true,removable:false,network:true}]);
    mocks.server.networkShows.mockResolvedValue({peers:[{instance:"desk-one",name:"Lighting desk",role:"desk",shows:[],error:null},{instance:"architect-one",name:"Architect",role:"architect",shows:[],error:null}]});
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button",{name:"Save"}));
    const dialog = screen.getByRole("dialog",{name:"Save show"});
    await waitFor(() => expect(within(dialog).getByRole("button",{name:"Source: Internal"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button",{name:"Source: Internal"}));
    fireEvent.click(screen.getByRole("menuitem",{name:"Network"}));
    await waitFor(() => expect(within(dialog).getByRole("button",{name:"Lighting desk"})).toBeEnabled());
    expect(within(dialog).getByRole("button",{name:"Show share"})).toBeInTheDocument();
    expect(within(dialog).getByRole("button",{name:"Architect"})).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button",{name:"Lighting desk"}));
    fireEvent.change(within(dialog).getByRole("textbox",{name:"Show name"}),{target:{value:"Tour-rev-3-2026-07-17"}});
    await waitFor(() => expect(within(dialog).getByRole("button",{name:"Save"})).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button",{name:"Save"}));
    await waitFor(() => expect(mocks.server.saveShowCopy).toHaveBeenCalledWith("Tour-rev-3-2026-07-17",{rootId:"shows",path:"",instance:"desk-one"},false,false));
  });

  it("offers saved bases through New Show without opening the original", async () => {
    mocks.server.shows[2].is_base_show = true;
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name: "New Show"}));
    const dialog = screen.getByRole("dialog", {name: "New show"});
    fireEvent.click(within(dialog).getByRole("button", {name: "Create show from Festival"}));
    await waitFor(() => expect(mocks.server.initializeEmptyShow).toHaveBeenCalledWith("other"));
    expect(mocks.server.openShow).not.toHaveBeenCalled();
    delete mocks.server.shows[2].is_base_show;
  });

  it("closes the top dialog on Escape before closing the Show menu", () => {
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Save show" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Show" })).toBeVisible();
    expect(mocks.dispatch).not.toHaveBeenCalledWith({
      type: "SET_MODAL",
      modal: "setupOpen",
      value: false,
    });
  });

  it("names an autosaved empty show by renaming the existing identity", async () => {
    mocks.server.bootstrap.active_show.id = "empty";
    mocks.server.bootstrap.active_show.name = "New Empty Show 2";
    mocks.server.bootstrap.active_show.revision_copy = undefined;
    mocks.server.shows = [
      { id: "empty", name: "New Empty Show 2", revision: 1, updated_at: "", path: "New Empty Show 2.show" },
      { id: "other", name: "Festival", revision: 2, updated_at: "", path: "festival.show" },
    ];
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const dialog = screen.getByRole("dialog", { name: "Save show" });
    expect(within(dialog).getByRole("heading", {name:"Name Empty Show"})).toBeInTheDocument();
    const titleBar = dialog.querySelector(".ui-modal-titlebar") as HTMLElement;
    expect(within(titleBar).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Rename Show" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Or replace an existing Latest Autosave")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Show name"), { target: { value: "Opening Night" } });
    await waitFor(() => expect(within(titleBar).getByRole("button", {name:"Name Empty Show"})).toBeEnabled());
    fireEvent.click(within(titleBar).getByRole("button", { name: "Name Empty Show" }));
    await waitFor(() => expect(mocks.server.saveShowAs).toHaveBeenCalledWith("Opening Night", {baseShow: false, latest: false}));
  });

  it("opens a separate revision chooser and loads named history as a copy", async () => {
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:/^Load$/}));
    fireEvent.click(await screen.findByRole("button", {name:"Revisions for Tour"}));
    const revisions = screen.getByRole("dialog", {name:"Revisions for Tour"});
    await waitFor(() => expect(within(revisions).getByRole("row", {name:/Approved focus/})).toBeInTheDocument());
    expect(revisions.querySelector("tbody tr:first-child")).toHaveTextContent("Latest Autosave");
    for (const row of revisions.querySelectorAll("tbody tr")) {
      expect(within(row as HTMLElement).getByRole("button", {name:/^Load$/})).toBeInTheDocument();
      expect(within(row as HTMLElement).getByRole("button", {name:"Partial Load"})).toBeInTheDocument();
    }
    fireEvent.click(within(within(revisions).getByRole("row", {name:/Approved focus/})).getByRole("button", {name:/^Load$/}));
    await waitFor(() => expect(mocks.server.openShowRevision).toHaveBeenCalledWith("original",3));
  });

  it("offers sources in the title without folder creation or MVR and keeps MVR in New Show", async () => {
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", {name:/^Load$/}));
    const browser = screen.getByRole("dialog", {name:"Load show"});
    await waitFor(() => expect(within(browser).getByRole("button", {name:"Source: Internal"})).toBeEnabled());
    expect(within(browser).getByRole("heading", {name:"Shows /"})).toBeInTheDocument();
    const source = within(browser).getByRole("button", {name:"Source: Internal"});
    expect(source.closest(".ui-title-chrome")).not.toBeNull();
    expect(within(browser).queryByRole("button", {name:"Create New Folder"})).not.toBeInTheDocument();
    fireEvent.click(source);
    for (const name of ["Internal", "USB (No drives connected)", "Network"]) expect(screen.getByRole("menuitem", {name})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", {name:"Internal"}));
    expect(within(browser).queryByRole("button",{name:/MVR/})).not.toBeInTheDocument();
    fireEvent.click(within(browser).getByRole("button", {name:"Close Load Show"}));
    fireEvent.click(screen.getByRole("button", {name:"New Show"}));
    expect(within(screen.getByRole("dialog",{name:"New show"})).getByRole("button",{name:"Load from MVR"})).toBeInTheDocument();
  });

  it("keeps an orphaned revision copy usable without an overwrite-original action", () => {
    mocks.server.shows = mocks.server.shows.filter((show) => show.id !== "original");
    render(<QuickSetupModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const save = screen.getByRole("dialog", { name: "Save show" });
    expect(save).toHaveTextContent("original show is no longer available");
    expect(within(save).queryByRole("button", { name: "Overwrite Original Show" })).not.toBeInTheDocument();
  });
});

describe("QuickSetupModal operator actions", () => {
	it("opens the current show information and reflects live programming and patch changes", async () => {
		const fixture = {
			fixture_id: "wash-1",
			universe: 3,
			address: 20,
			definition: { manufacturer: "ToskLight", name: "Wash", footprint: 8 },
		} as PatchedFixture;
		mocks.fixtures = [fixture];
		mocks.outputRoutes = [
			{ body: { logical_universe: 3, enabled: true } },
			{ body: { logical_universe: 7, enabled: false } },
		] as VersionedObject<OutputRoute>[];
		const { rerender } = render(<QuickSetupModal />);
		const currentShow = screen.getByRole("button", { name: "Current show: Tour-rev-3-2026-07-17" });
		fireEvent.click(currentShow);
		const dialog = within(screen.getByRole("dialog", { name: "Show Information" }));
		const fact = (name: string) => dialog.getByText(name, { selector: "dt" }).nextElementSibling;
		expect(dialog.getByRole("heading", { name: "Tour-rev-3-2026-07-17" })).toBeVisible();
		expect(fact("Color programming model")).toHaveTextContent("Color Intent");
		expect(fact("Attributes")).toHaveTextContent(/^1$/);
		expect(fact("Patched DMX universes")).toHaveTextContent("1 (3)");
		expect(fact("Configured output universes")).toHaveTextContent("2 (3, 7)");
		expect(fact("Enabled output routes")).toHaveTextContent(/^1$/);
		expect(fact("Parameters sent")).toHaveTextContent(/^8$/);
		expect(fact("Fixture types")).toHaveTextContent(/^1$/);
		expect(dialog.getByRole("rowheader", { name: "ToskLight Wash" })).toBeVisible();

		mocks.colorModel = "direct";
		mocks.fixtures = [fixture, { ...fixture, fixture_id: "wash-2", universe: null, address: null }];
		rerender(<QuickSetupModal />);
		expect(fact("Color programming model")).toHaveTextContent("Direct Color");
		expect(fact("Fixtures")).toHaveTextContent(/^2$/);
		expect(fact("Unpatched fixtures")).toHaveTextContent(/^1$/);
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "Show Information" })).not.toBeInTheDocument();
		expect(screen.getByRole("dialog", { name: "Show" })).toBeVisible();
		expect(mocks.dispatch).not.toHaveBeenCalled();
		await waitFor(() => expect(currentShow).toBeVisible());
	});

  it("locks the desk directly from the Show menu and closes the menu", async () => {
    mocks.lockDesk.mockResolvedValue(undefined);
    render(<QuickSetupModal />);

    fireEvent.click(screen.getByRole("button", { name: "Lock Desk" }));

    await waitFor(() => expect(mocks.lockDesk).toHaveBeenCalledOnce());
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "SET_MODAL",
      modal: "setupOpen",
      value: false,
    });
  });

  it("opens the hidden DMX built-in from the Show menu", () => {
    render(<QuickSetupModal />);

    fireEvent.click(screen.getByRole("button", { name: "DMX" }));

    expect(mocks.dispatch).toHaveBeenCalledWith({ type: "OPEN_BUILTIN", kind: "dmx" });
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: "SET_MODAL", modal: "setupOpen", value: false });
  });

	it("separates Show Health and Connect Remote from the status cards and both action rows", () => {
		render(<QuickSetupModal />);
		const menu = screen.getByRole("dialog", { name: "Show" });
		const dividers = within(menu).getAllByRole("separator");
		expect(dividers).toHaveLength(2);
		const [above, below] = dividers;
		expect(above.parentElement).toBe(menu);
		const status = above.previousElementSibling;
		expect(status).toContainElement(within(menu).getByRole("button", { name: /^Current show:/ }));
		expect(status).toContainElement(within(menu).getByRole("group", { name: "Current desk" }));

		const tools = above.nextElementSibling;
		expect(tools).toContainElement(within(menu).getByRole("button", { name: /^Show Health/ }));
		expect(tools).toContainElement(within(menu).getByRole("button", { name: "Connect Remote" }));
		expect(tools?.nextElementSibling).toBe(below);
		const actions = below.nextElementSibling;
		for (const name of ["Save", "Load", "New Show", "Merge Show"]) {
			expect(actions).toContainElement(within(menu).getByRole("button", { name }));
		}
		expect(actions?.nextElementSibling).toContainElement(within(menu).getByRole("button", { name: "Show Patch" }));
	});

	it("keeps show navigation ordered as Patch, DMX, Scheduler, then Setup", () => {
		render(<QuickSetupModal />);
		const navigation = screen
			.getByRole("button", { name: "Show Patch" })
			.closest(".show-navigation-primary");
		expect(navigation).not.toBeNull();
		expect(
			within(navigation as HTMLElement)
				.getAllByRole("button")
				.map((button) => button.textContent?.trim()),
		).toEqual(["▦Show Patch", "◉DMX", "▣Scheduler", "⚙Enter Setup"]);

		fireEvent.click(screen.getByRole("button", { name: "Scheduler" }));
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "OPEN_BUILTIN",
			kind: "scheduler",
		});
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "setupOpen",
			value: false,
		});
	});
	it("defers outer Quick Setup Escape to the MVR read guard and keeps inspection cancellation real", async () => {
		let finishRead: (content: Blob) => void = () => {};
		let finishPreview: (value: unknown) => void = () => {};
		mocks.openFileManagerPicker.mockResolvedValue([
			{ rootId: "shows", entry: { name: "rig.mvr", path: "rig.mvr" } },
		]);
		mocks.files.fileContent.mockImplementation(
			() =>
				new Promise((resolve) => {
					finishRead = resolve;
				}),
		);
		mocks.server.previewMvr.mockImplementation(
			() =>
				new Promise((resolve) => {
					finishPreview = resolve;
				}),
		);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: "New Show" }));
		fireEvent.click(screen.getByRole("button", { name: "Load from MVR" }));
		const progress = await screen.findByRole("status", {
			name: "MVR operation progress",
		});
		expect(progress).toHaveTextContent("Loading selected MVR file…");
		fireEvent.keyDown(progress, { key: "Escape" });
		expect(
			screen.getByRole("dialog", { name: "MVR import" }),
		).toBeInTheDocument();
		expect(mocks.dispatch).not.toHaveBeenCalledWith({
			type: "SET_MODAL",
			modal: "setupOpen",
			value: false,
		});
		expect(mocks.server.previewMvr).not.toHaveBeenCalled();
		finishRead(new Blob(["archive"]));
		await waitFor(() => expect(mocks.server.previewMvr).toHaveBeenCalledOnce());
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Cancel inspection" }),
			).toBeVisible(),
		);
		const signal = mocks.server.previewMvr.mock.calls[0][2] as AbortSignal;
		fireEvent.keyDown(
			screen.getByRole("status", { name: "MVR operation progress" }),
			{ key: "Escape" },
		);
		expect(signal.aborted).toBe(true);
		expect(screen.queryByRole("dialog", { name: "MVR import" })).toBeNull();
		finishPreview({
			token: "late",
			fixtures: [],
			address_conflicts: [],
			missing_profiles: [],
			scenery: 0,
			warnings: [],
		});
	});

});

function loadDeferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

describe("Show Load waiting lifecycle", () => {
	it("cancels a deferred catalogue through actual outer Escape and ignores its late result", async () => {
		const pending = loadDeferred<{ entries: never[] }>();
		mocks.files.fileEntries.mockReturnValue(pending.promise);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		expect(
			screen.getByRole("status", { name: "Reading show catalogue" }),
		).toBeVisible();
		expect(
			screen.getByRole("progressbar", { name: "Reading show catalogue" }),
		).not.toHaveAttribute("value");
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull();
		await act(async () => pending.resolve({ entries: [] }));
		expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull();
		expect(mocks.server.openShow).not.toHaveBeenCalled();
	});
	it("protects one committing Load against actual outer Escape, title close and duplicate clicks", async () => {
		const pending = loadDeferred<boolean>();
		mocks.server.openShow.mockReset().mockReturnValue(pending.promise);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		const browser = screen.getByRole("dialog", { name: "Load show" });
		const load = await within(browser).findAllByRole("button", {
			name: "Load Latest",
		});
		fireEvent.click(load[0]);
		fireEvent.click(load[0]);
		expect(
			screen.getByRole("status", { name: "Loading selected show" }),
		).toBeVisible();
		expect(
			within(browser).getByRole("button", { name: "Close Load Show" }),
		).toBeDisabled();
		fireEvent.keyDown(document, { key: "Escape" });
		fireEvent.click(
			within(browser).getByRole("button", { name: "Close Load Show" }),
		);
		expect(browser).toBeInTheDocument();
		expect(mocks.server.openShow).toHaveBeenCalledOnce();
		await act(async () => pending.resolve(true));
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull(),
		);
	});
	it("offers local Retry for a failed load without changing the selected source", async () => {
		mocks.server.openShow
			.mockReset()
			.mockRejectedValueOnce(new Error("Selected show could not be read"))
			.mockResolvedValueOnce(true);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		const browser = screen.getByRole("dialog", { name: "Load show" });
		const load = await within(browser).findAllByRole("button", {
			name: "Load Latest",
		});
		fireEvent.click(load[0]);
		expect(await within(browser).findByRole("alert")).toHaveTextContent(
			"Selected show could not be read",
		);
		fireEvent.click(within(browser).getByRole("button", { name: "Retry" }));
		await waitFor(() => expect(mocks.server.openShow).toHaveBeenCalledTimes(2));
		expect(mocks.server.openShow.mock.calls[1]).toEqual(
			mocks.server.openShow.mock.calls[0],
		);
	});
});

describe("Show Load read and preparation recovery", () => {
	it("recovers a failed catalogue locally without losing its source", async () => {
		mocks.files.fileRoots.mockRejectedValueOnce(
			new Error("Catalogue temporarily unavailable"),
		);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		const browser = screen.getByRole("dialog", { name: "Load show" });
		expect(await within(browser).findByRole("alert")).toHaveTextContent(
			"Catalogue temporarily unavailable",
		);
		expect(
			within(browser).getByRole("button", { name: "Source: Internal" }),
		).toBeEnabled();
		fireEvent.click(within(browser).getByRole("button", { name: "Retry" }));
		expect(
			await within(browser).findAllByRole("button", { name: "Load Latest" }),
		).toHaveLength(2);
	});
	it("reports an absent desk instead of leaving Network perpetually busy", async () => {
		mocks.lifecycleAvailable = false;
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		const browser = screen.getByRole("dialog", { name: "Load show" });
		await waitFor(() =>
			expect(
				within(browser).getByRole("button", { name: "Source: Internal" }),
			).toBeEnabled(),
		);
		fireEvent.click(
			within(browser).getByRole("button", { name: "Source: Internal" }),
		);
		fireEvent.click(screen.getByRole("menuitem", { name: "Network" }));
		expect(await within(browser).findByRole("alert")).toHaveTextContent(
			"Desk is disconnected",
		);
		expect(
			within(browser).getByRole("button", { name: "Retry" }),
		).toBeEnabled();
		expect(within(browser).queryByRole("progressbar")).toBeNull();
	});
	it("cancels revision reading and ignores the stale response", async () => {
		const pending =
			loadDeferred<
				Array<{
					revision: number;
					name: string;
					created_at: string;
					show_id: string;
				}>
			>();
		mocks.server.listShowRevisions.mockImplementation((id: string) => id === "original" ? pending.promise : Promise.resolve([]));
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		fireEvent.click(
			await screen.findByRole("button", { name: "Revisions for Tour" }),
		);
		expect(
			screen.getByRole("status", { name: "Reading named revisions" }),
		).toBeVisible();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(
			screen.queryByRole("dialog", { name: "Revisions for Tour" }),
		).toBeNull();
		await act(async () =>
			pending.resolve([
				{
					revision: 9,
					name: "Stale revision",
					created_at: "",
					show_id: "original",
				},
			]),
		);
		expect(
			within(screen.getByRole("dialog", { name: "Load show" })).queryByText(
				/Stale revision/,
			),
		).toBeNull();
		expect(
			screen.getByRole("dialog", { name: "Load show" }),
		).toBeInTheDocument();
	});
	it("guards Partial Load preparation and opens its preview once only after completion", async () => {
		const pending = loadDeferred<{ id: string; name: string; path: string }>();
		mocks.server.prepareShowRevision
			.mockReset()
			.mockReturnValue(pending.promise);
		render(<QuickSetupModal />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		fireEvent.click(
			await screen.findByRole("button", { name: "Revisions for Tour" }),
		);
		const revisions = screen.getByRole("dialog", {
			name: "Revisions for Tour",
		});
		const row = await within(revisions).findByRole("row", {
			name: /Approved focus/,
		});
		const partial = within(row).getByRole("button", { name: "Partial Load" });
		fireEvent.click(partial);
		fireEvent.click(partial);
		expect(
			screen.getByRole("status", { name: "Preparing selected show" }),
		).toBeVisible();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(revisions).toBeInTheDocument();
		expect(mocks.server.prepareShowRevision).toHaveBeenCalledOnce();
		await act(async () =>
			pending.resolve({
				id: "prepared-copy",
				name: "Prepared",
				path: "prepared.show",
			}),
		);
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull(),
		);
	});
});


describe("Setup show-load shortcut", () => {
	beforeEach(() => {
		mocks.setupOpen = false;
		mocks.server.openShow.mockReset().mockResolvedValue(true);
	});
	it("opens the actual load browser and loads the selected library show", async () => {
		const apiOpen = vi.fn().mockResolvedValue(undefined);
		const refresh = vi.fn().mockResolvedValue(undefined);
		const model = {
			api: { shows: { openShow: apiOpen } },
			shows: mocks.server.shows,
			refresh,
			setError: vi.fn(),
			beginDeskLoading: vi.fn().mockReturnValue(1),
			finishDeskLoading: vi.fn(),
		} as unknown as ServerController;
		mocks.server.openShow.mockImplementation(
			createShowLifecycleActions(model).openShow,
		);
		render(
			<>
				<ShowsRecoverySection
					controller={{ draft: null } as unknown as SetupWindowController}
				/>
				<QuickSetupModal />
			</>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Open show" }));
		const browser = await screen.findByRole("dialog", { name: "Load show" });
		expect(screen.queryByRole("dialog", { name: "Show" })).toBeNull();
		const row = await within(browser).findByRole("row", { name: /Festival/ });
		fireEvent.click(within(row).getByRole("button", { name: "Load Latest" }));
		await waitFor(() =>
			expect(apiOpen).toHaveBeenCalledWith("other", "safe_blackout"),
		);
		await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull(),
		);
		expect(mocks.dispatch).not.toHaveBeenCalledWith({
			type: "OPEN_BUILTIN",
			kind: "file_manager",
		});
	});
	it("cancels without loading and leaves separate File Manager available", async () => {
		render(
			<>
				<ShowsRecoverySection
					controller={{ draft: null } as unknown as SetupWindowController}
				/>
				<QuickSetupModal />
			</>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Open show" }));
		const browser = await screen.findByRole("dialog", { name: "Load show" });
		expect(screen.queryByRole("dialog", { name: "Show" })).toBeNull();
		fireEvent.click(
			within(browser).getByRole("button", { name: "Close Load Show" }),
		);
		expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull();
		expect(mocks.server.openShow).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Open File Manager" }));
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "OPEN_BUILTIN",
			kind: "file_manager",
		});
	});
});

vi.mock("../control/commandLine/playbackShortcutAuthority", () => ({
	usePlaybackShortcutAuthority: () => ({
		ready: false,
		activePage: null,
		pages: [],
		surfaceId: "main",
		slotPlayback: () => null,
		playbackIdentity: () => null,
	}),
}));

it("keyboard-activates actual Load Latest without executing a retained desk command", async () => {
	const execute = vi.fn(async () => undefined);
	const replaceCommand = vi.fn();
	function DeskKeyboard() {
		useCommandLineShortcuts(false, {
			completed: false,
			commandLine: "F1 AT POSITION X DIV 30",
			commandTargetMode: "FIXTURE",
			commandLinePristine: false,
			execute,
			replaceCommand,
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
		});
		return null;
	}
	const apiOpen = vi
		.fn()
		.mockRejectedValue(new Error("Unsupported Playback identity"));
	const refresh = vi.fn();
	const model = {
		api: { shows: { openShow: apiOpen } },
		shows: mocks.server.shows,
		refresh,
		setError: vi.fn(),
		beginDeskLoading: vi.fn().mockReturnValue(1),
		finishDeskLoading: vi.fn(),
	} as unknown as ServerController;
	mocks.server.openShow.mockImplementation(
		createShowLifecycleActions(model).openShow,
	);
	render(
		<>
			<DeskKeyboard />
			<ShowsRecoverySection
				controller={{ draft: null } as unknown as SetupWindowController}
			/>
			<QuickSetupModal />
		</>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Open show" }));
	const browser = await screen.findByRole("dialog", { name: "Load show" });
	const row = await within(browser).findByRole("row", { name: /Festival/ });
	const button = within(row).getByRole("button", { name: "Load Latest" });
    // Wait for the real initial modal-focus lifecycle before choosing the operator's control.
    await waitFor(() => expect(browser).toContainElement(document.activeElement as HTMLElement));
	button.focus();
	expect(button).toHaveFocus();
	await userEvent.keyboard("{Enter}");
	expect(execute).not.toHaveBeenCalled();
	expect(replaceCommand).not.toHaveBeenCalled();
	await waitFor(() => expect(apiOpen).toHaveBeenCalledOnce());
	expect(apiOpen).toHaveBeenCalledWith("other", "safe_blackout");
	expect(refresh).not.toHaveBeenCalled();
});


describe("Show catalogue production lifecycle provider churn", () => {
	it("keeps catalogue nodes and focus across fresh production action closures", async () => {
		mocks.realLifecycleProvider = true;
		const apiOpen = vi.fn().mockResolvedValue(undefined);
		const model = {
			api: { shows: { openShow: apiOpen } },
			shows: mocks.server.shows,
			refresh: vi.fn().mockResolvedValue(undefined),
			setError: vi.fn(),
			beginDeskLoading: vi.fn().mockReturnValue(1),
			finishDeskLoading: vi.fn(),
		} as unknown as ServerController;
		function Provider({ previewRevision }: { previewRevision: number }) {
			// ServerRuntime recreates these real production actions when a Media preview URL changes.
			const lifecycle = {
				...mocks.server,
				...createShowLifecycleActions(model),
			};
			return (
				<ShowLifecycleProvider lifecycle={lifecycle}>
					<span>{previewRevision}</span>
					<QuickSetupModal />
				</ShowLifecycleProvider>
			);
		}
		const view = render(<Provider previewRevision={0} />);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		const browser = screen.getByRole("dialog", { name: "Load show" });
		const buttons = await within(browser).findAllByRole("button", {
			name: "Load Latest",
		});
		expect(buttons.length).toBeGreaterThan(0);
		const tourRow = within(browser)
			.getByText("Tour", { exact: true })
			.closest("tr")!;
		const first = within(tourRow).getByRole("button", { name: "Load Latest" });
        await waitFor(() => expect(browser).toContainElement(document.activeElement as HTMLElement));
		first.focus();
		const rootsBefore = mocks.files.fileRoots.mock.calls.length;
		const entriesBefore = mocks.files.fileEntries.mock.calls.length;
		for (let revision = 1; revision <= 3; revision++) {
			await act(async () =>
				view.rerender(<Provider previewRevision={revision} />),
			);
		}
		expect(mocks.files.fileRoots).toHaveBeenCalledTimes(rootsBefore);
		expect(mocks.files.fileEntries).toHaveBeenCalledTimes(entriesBefore);
		expect(first.isConnected).toBe(true);
		expect(first).toHaveFocus();
		expect(
			within(
				within(browser).getByText("Tour", { exact: true }).closest("tr")!,
			).getByRole("button", { name: "Load Latest" }),
		).toBe(first);
		fireEvent.click(first);
		await waitFor(() =>
			expect(apiOpen).toHaveBeenCalledWith("original", "safe_blackout"),
		);
		expect(apiOpen).toHaveBeenCalledOnce();
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull(),
		);
		fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
		await screen.findByRole("button", { name: "Revisions for Tour" });
		expect(mocks.files.fileEntries).toHaveBeenCalledTimes(entriesBefore + 1);
	});
});

it.each([
	"active show",
	"desk session",
	"active revision",
	"catalogue revision",
])("invalidates named revisions across %s changes and ignores their late response", async (change) => {
	mocks.realLifecycleProvider = true;
	const pending = loadDeferred<any[]>();
	mocks.server.listShowRevisions.mockImplementation((id: string) =>
		id === "original" ? pending.promise : Promise.resolve([]),
	);
	const model = {
		api: { shows: {} },
		shows: mocks.server.shows,
	} as unknown as ServerController;
	function Provider({ revision }: { revision: number }) {
		return (
			<ShowLifecycleProvider
				lifecycle={{ ...mocks.server, ...createShowLifecycleActions(model) }}
			>
				<span>{revision}</span>
				<QuickSetupModal />
			</ShowLifecycleProvider>
		);
	}
	const view = render(<Provider revision={0} />);
	fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
	const revisions = await screen.findByRole("button", {
		name: "Revisions for Tour",
	});
	fireEvent.click(revisions);
	expect(
		screen.getByRole("status", { name: "Reading named revisions" }),
	).toBeVisible();
	if (change === "desk session") {
		mocks.server.session = {
			...mocks.server.session,
			session_id: "new-session",
			desk: { id: "new-desk" },
		} as any;
	} else if (change === "catalogue revision") {
		mocks.server.shows = mocks.server.shows.map((show) =>
			show.id === "original" ? { ...show, revision: show.revision + 1 } : show,
		);
	} else {
		mocks.server.bootstrap = {
			...mocks.server.bootstrap,
			active_show: {
				...mocks.server.bootstrap.active_show,
				id:
					change === "active show"
						? "changed-active-show"
						: mocks.server.bootstrap.active_show.id,
				revision: mocks.server.bootstrap.active_show.revision + 1,
			},
		};
	}
	await act(async () => view.rerender(<Provider revision={1} />));
	await act(async () =>
		pending.resolve([
			{ revision: 999, name: "Stale response", created_at: "" },
		]),
	);
	await waitFor(() =>
		expect(
			screen.queryByRole("status", { name: "Reading show catalogue" }),
		).toBeNull(),
	);
	expect(screen.queryByText(/Stale response/)).toBeNull();
	expect(
		screen.queryByRole("dialog", { name: "Revisions for Tour" }),
	).toBeNull();
	expect(mocks.server.openShow).not.toHaveBeenCalled();
	expect(mocks.server.openShowRevision).not.toHaveBeenCalled();
	expect(mocks.files.fileEntries).toHaveBeenCalledTimes(2);
});

it("reads deliberate Load folder navigation and a fresh catalogue on reopening", async () => {
	mocks.files.fileEntries.mockImplementation(
		async (_root: string, path: string) => ({
			entries: path
				? []
				: [{ kind: "folder", name: "Tour folder", path: "Tour folder" }],
		}),
	);
	render(<QuickSetupModal />);
	fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Tour folder" }),
	);
	await waitFor(() =>
		expect(mocks.files.fileEntries).toHaveBeenLastCalledWith(
			"shows",
			"Tour folder",
		),
	);
	await waitFor(() =>
		expect(screen.getByRole("button", { name: "Up one folder" })).toBeEnabled(),
	);
	fireEvent.click(screen.getByRole("button", { name: "Up one folder" }));
	await screen.findByRole("button", { name: "Tour folder" });
	expect(mocks.files.fileEntries).toHaveBeenCalledTimes(3);
	fireEvent.click(screen.getByRole("button", { name: "Close Load Show" }));
	fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
	await screen.findByRole("button", { name: "Tour folder" });
	expect(mocks.files.fileEntries).toHaveBeenCalledTimes(4);
	expect(mocks.server.openShow).not.toHaveBeenCalled();
});


it("recovers a failed protected load after a scope change by rereading before reselecting", async () => {
	const pending = loadDeferred<boolean>();
	mocks.server.openShow
		.mockReset()
		.mockReturnValueOnce(pending.promise)
		.mockResolvedValue(true);
	const view = render(<QuickSetupModal />);
	fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
	const browser = screen.getByRole("dialog", { name: "Load show" });
	const row = (
		await within(browser).findByText("Tour", { exact: true })
	).closest("tr")!;
	fireEvent.click(within(row).getByRole("button", { name: "Load Latest" }));
	expect(
		screen.getByRole("status", { name: "Loading selected show" }),
	).toBeVisible();
	mocks.server.bootstrap = {
		...mocks.server.bootstrap,
		active_show: {
			...mocks.server.bootstrap.active_show,
			revision: mocks.server.bootstrap.active_show.revision + 1,
		},
	};
	view.rerender(<QuickSetupModal />);
	expect(
		screen.getByRole("button", { name: "Close Load Show" }),
	).toBeDisabled();
	await act(async () =>
		pending.reject(new Error("Selected show refused after scope changed")),
	);
	expect(await within(browser).findByRole("alert")).toHaveTextContent(
		"Selected show refused after scope changed",
	);
	expect(mocks.files.fileEntries).toHaveBeenCalledTimes(1);
	fireEvent.click(within(browser).getByRole("button", { name: "Retry" }));
	await waitFor(() => expect(mocks.files.fileEntries).toHaveBeenCalledTimes(2));
	expect(mocks.server.openShow).toHaveBeenCalledTimes(1);
	const refreshed = (
		await within(browser).findByText("Tour", { exact: true })
	).closest("tr")!;
	fireEvent.click(
		within(refreshed).getByRole("button", { name: "Load Latest" }),
	);
	await waitFor(() =>
		expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull(),
	);
	expect(mocks.server.openShow).toHaveBeenCalledTimes(2);
});


it.each([
	"destination changed",
	"session changed",
	"library addition only",
])("guards successful file preparation when %s", async (change) => {
	mocks.realLifecycleProvider = true;
	const pending = loadDeferred<any>();
	const prepared = {
		id: "incoming-copy",
		name: "Incoming",
		path: "incoming-copy.show",
		revision: 1,
		updated_at: "",
	};
	mocks.files.fileEntries.mockResolvedValue({
		entries: [
			{
				name: "incoming.show",
				path: "incoming.show",
				kind: "file",
				modified_millis: 0,
			},
		],
	});
	const apiCreate = vi.fn().mockReturnValue(pending.promise);
	function Provider({ revision }: { revision: number }) {
		const [shows, setShows] = useState(mocks.server.shows);
		const model = {
			api: {
				files: {
					fileContent: vi
						.fn()
						.mockResolvedValue({
							arrayBuffer: async () => new Uint8Array([1]).buffer,
						}),
				},
				shows: {
					createShow: apiCreate,
					shows: async () => [...mocks.server.shows, prepared],
				},
			},
			shows,
			setShows,
			setError: vi.fn(),
		} as unknown as ServerController;
		const lifecycle = {
			...mocks.server,
			shows,
			...createShowLifecycleActions(model),
		};
		return (
			<ShowLifecycleProvider lifecycle={lifecycle}>
				<span>{revision}</span>
				<QuickSetupModal />
			</ShowLifecycleProvider>
		);
	}
	const view = render(<Provider revision={0} />);
	fireEvent.click(screen.getByRole("button", { name: /^Load$/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Revisions for incoming" }),
	);
	const revisions = screen.getByRole("dialog", {
		name: "Revisions for incoming",
	});
	fireEvent.click(
		await within(revisions).findByRole("button", { name: "Partial Load" }),
	);
	await waitFor(() => expect(apiCreate).toHaveBeenCalledOnce());
	if (change === "destination changed") {
		mocks.server.bootstrap = {
			...mocks.server.bootstrap,
			active_show: {
				...mocks.server.bootstrap.active_show,
				id: "another-destination",
			},
		};
	} else if (change === "session changed") {
		mocks.server.session = {
			...mocks.server.session,
			session_id: "prepare-new-session",
			desk: { id: "prepare-new-desk" },
		} as any;
	}
	await act(async () => view.rerender(<Provider revision={1} />));
	await act(async () => pending.resolve(prepared));
	if (change === "library addition only") {
		expect(
			await screen.findByRole("dialog", { name: "Partial Show Load" }),
		).toBeInTheDocument();
		expect(screen.queryByRole("dialog", { name: "Load show" })).toBeNull();
	} else {
		expect(
			screen.queryByRole("dialog", { name: "Partial Show Load" }),
		).toBeNull();
		expect(await screen.findByRole("alert")).toHaveTextContent(/changed/i);
		expect(
			screen.getByRole("dialog", { name: "Load show" }),
		).toBeInTheDocument();
	}
});
