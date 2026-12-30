import { ModalProvider } from "@tosklight/ui/modals";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScreenConfiguration } from "./api/types";
import { ScreenApp } from "./ScreenApp";

const mocks = vi.hoisted(() => ({
	dispatch: vi.fn(),
	withholdRuntime: false,
	quitRequested: undefined as (() => void) | undefined,
	cancelQuit: vi.fn(async () => undefined),
	setCurrentWindowFullscreen: vi.fn(async () => undefined),
	quitUnsubscribe: vi.fn(),
	saveScreen: vi.fn(async () => undefined),
	screens: null as {
		screens: ScreenConfiguration[];
		programmer_control_surface: {
			owner_screen_id: string | null;
			visible_encoders: 4 | 6;
		};
	} | null,
}));

vi.mock("./api/ServerRuntime", () => ({
	ServerRuntime: ({ children }: PropsWithChildren) => (
		<div data-testid="server-runtime">
			{mocks.withholdRuntime ? null : children}
		</div>
	),
}));
vi.mock("./state/AppContext", () => ({
	AppProvider: ({ children }: PropsWithChildren) => children,
	useApp: () => ({
		state: { desks: [], activeDeskId: "" },
		dispatch: mocks.dispatch,
	}),
}));
vi.mock("./features/patch/PatchFeatureBoundary", () => ({
	PatchFeatureBoundary: ({ children }: PropsWithChildren) => (
		<div data-testid="patch-authority">{children}</div>
	),
}));
vi.mock("./features/screens/ScreensContext", () => ({
	useScreensOptional: () => ({ screens: mocks.screens, saveScreen: mocks.saveScreen }),
	useScreens: () => ({
		screens: mocks.screens,
		saveScreen: mocks.saveScreen,
	}),
}));
vi.mock("./platform/desktop", () => ({
	useScreenWindowPersistence: () => ({ current: false }),
	useDesktopBridge: () => desktop,
}));
const desktop = {
	available: true,
	currentWindowFullscreen: async () => true,
	onCurrentWindowResized: async () => () => undefined,
	setCurrentWindowFullscreen: mocks.setCurrentWindowFullscreen,
	cancelQuit: mocks.cancelQuit,
	onQuitCancelled: async () => () => undefined,
	onQuitRequested: async (handler: () => void) => {
		mocks.quitRequested = handler;
		return mocks.quitUnsubscribe;
	},
};
vi.mock("./components/common/LoadingSurface", () => ({
	LoadingSurface: () => <div data-testid="screen-surface" />,
}));
vi.mock("./components/shell/ConnectionState", () => ({
	ConnectionState: () => <div data-testid="connection-state" />,
}));
vi.mock("./components/shell/DeskLoadingOverlay", () => ({
	DeskLoadingOverlay: () => <div data-testid="desk-loading" />,
}));
vi.mock("./components/modals/DeskLockOverlay", () => ({
	DeskLockOverlay: () => <div data-testid="desk-lock" />,
}));
vi.mock("./components/shell/DeskModalHost", () => ({
	DeskModalHost: () => null,
}));
vi.mock("./components/shell/LeftDock", () => ({
	LeftDock: () => <div data-testid="left-dock" />,
}));
vi.mock("./components/shell/WorkspaceView", () => ({
	WorkspaceView: () => <div data-testid="workspace" />,
}));
vi.mock("./features/screens/ScreenPlaybackSection", () => ({
	ScreenPlaybackSection: () => <div data-testid="screen-playbacks" />,
}));
vi.mock("./features/screens/FixedScreenPane", () => ({
	FixedScreenPane: ({ pane }: { pane: { type: string } }) => (
		<div data-testid="fixed-pane" data-pane-type={pane.type} />
	),
}));
vi.mock("./components/control/ParameterControls", () => ({
	useProgrammerEncoderContext: () => true,
}));
vi.mock("./components/control/parameterControls/useParameterController", () => ({
	useParameterController: () => ({ id: "screen-programmer-controller" }),
}));
vi.mock("./features/deskSnapshot/DeskSnapshotState", () => ({
	useHardwareConnected: () => false,
}));
vi.mock("./features/screens/ProgrammerControlSurfaceRegion", () => ({
	ProgrammerControlSurfaceRegion: () => (
		<div data-testid="programmer-controls" />
	),
}));

function configuredScreen(
	overrides: Partial<ScreenConfiguration> = {},
): ScreenConfiguration {
	return {
		id: "screen-1",
		name: "Output",
		layout: { desks: [], activeDeskId: "desk" },
		content: {
			type: "fixed_pane",
			pane: {
				type: "stage_2d",
				follow_preload: false,
				show_floor_grid: true,
			},
		},
		show_dock: false,
		show_playbacks: true,
		surface_id: "screen:test",

		show_page_controls: true,
		show_programmer: false,
		not_editable: false,
		desired_open: true,
		display_id: null,
		bounds: null,
		fullscreen: false,

		...overrides,
	};
}

describe("ScreenApp", () => {
	beforeEach(() => {
		mocks.dispatch.mockReset();
		mocks.withholdRuntime = false;
		mocks.quitRequested = undefined;
		mocks.cancelQuit.mockClear();
		mocks.setCurrentWindowFullscreen.mockClear();
		mocks.quitUnsubscribe.mockClear();
		mocks.saveScreen.mockClear();
		mocks.screens = null;
	});
	afterEach(cleanup);

	it("shows and dismisses native quit confirmation before Screen bootstrap succeeds", async () => {
		mocks.withholdRuntime = true;
		const view = render(
			<ModalProvider>
				<ScreenApp id="screen-1" />
			</ModalProvider>,
		);
		await act(async () => {});
		expect(screen.queryByTestId("screen-surface")).not.toBeInTheDocument();
		expect(mocks.quitRequested).toBeTypeOf("function");
		act(() => mocks.quitRequested?.());
		expect(screen.getByRole("heading", { name: "Really quit?" })).toBeVisible();
		expect(screen.getByText(/again to quit ToskLight/)).toHaveTextContent(
			"Press ⌘Q again to quit ToskLight.",
		);
		fireEvent.pointerDown(
			screen.getByRole("heading", { name: "Really quit?" }),
		);
		expect(mocks.cancelQuit).toHaveBeenCalledOnce();
		expect(
			screen.queryByRole("heading", { name: "Really quit?" }),
		).not.toBeInTheDocument();
		view.unmount();
		expect(mocks.quitUnsubscribe).toHaveBeenCalledOnce();
	});

	it("provides Patch authority to console-screen panes", () => {
		render(<ScreenApp id="screen-1" />);

		const authority = screen.getByTestId("patch-authority");
		expect(authority).toContainElement(screen.getByTestId("screen-surface"));
		expect(authority).toContainElement(screen.getByTestId("connection-state"));
		expect(authority).toContainElement(screen.getByTestId("desk-loading"));
		expect(authority).not.toContainElement(screen.getByTestId("desk-lock"));
	});

	it("shows a terminal state when the requested screen was removed or is unavailable", () => {
		mocks.screens = {
			screens: [],
			programmer_control_surface: { owner_screen_id: null, visible_encoders: 6 },
		};

		render(<ScreenApp id="removed-screen" />);

		expect(screen.getByRole("alert")).toHaveTextContent("Screen unavailable");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"removed or this browser link is not authorized",
		);
		expect(screen.queryByTestId("screen-surface")).not.toBeInTheDocument();
	});

	it.each([true, false])("places fullscreen exit with the dock when show_dock=%s", async (showDock) => {
		mocks.screens = {
			screens: [configuredScreen({ content: { type: "desktop" }, show_dock: showDock })],
			programmer_control_surface: { owner_screen_id: null, visible_encoders: 6 },
		};
		const { container, rerender } = render(<ScreenApp id="screen-1" />);
		const exit = await screen.findByRole("button", { name: "Exit fullscreen" });
		const strip = container.querySelector(".native-drag-strip")!;
		expect(strip.classList.contains("native-drag-strip-compact-fullscreen")).toBe(!showDock);
		expect(exit.textContent).toBe(showDock ? "Exit fullscreen" : "");
		expect(!!screen.queryByTestId("left-dock")).toBe(showDock);
		expect(screen.getAllByRole("button", { name: "Exit fullscreen" })).toHaveLength(1);
		mocks.screens.screens[0] = { ...mocks.screens.screens[0], show_dock: !showDock };
		rerender(<ScreenApp id="screen-1" />);
		expect(strip.classList.contains("native-drag-strip-compact-fullscreen")).toBe(showDock);
		expect(exit.textContent).toBe(showDock ? "" : "Exit fullscreen");
		expect(mocks.setCurrentWindowFullscreen).not.toHaveBeenCalled();
		fireEvent.click(exit);
		expect(mocks.setCurrentWindowFullscreen).toHaveBeenCalledWith(false);
		await screen.findByRole("button", { name: "Enter fullscreen" });
		// Changing dock visibility must preserve the current native window state.
		mocks.screens.screens[0] = { ...mocks.screens.screens[0], show_dock: !showDock };
		rerender(<ScreenApp id="screen-1" />);
		expect(screen.getByRole("button", { name: "Move window" })).toBeVisible();
		expect(mocks.setCurrentWindowFullscreen).toHaveBeenCalledTimes(1);
	});

	it("applies a new desktop assignment live without saving it back or resetting on dock updates", () => {
		vi.useFakeTimers();
		try {
			const desks = ["programming", "groups"].map((id) => ({ id, name: id, panes: [] }));
			const output = configuredScreen({
				content: { type: "desktop" },
				layout: { desks, activeDeskId: "programming" },
			});
			mocks.screens = {
				screens: [output],
				programmer_control_surface: { owner_screen_id: null, visible_encoders: 6 },
			};
			const { rerender } = render(<ScreenApp id="screen-1" />);
			expect(mocks.dispatch).toHaveBeenLastCalledWith({ type: "OPEN_DESK", id: "programming" });
			mocks.dispatch.mockClear();
			mocks.screens.screens[0] = { ...structuredClone(output), show_dock: true };
			rerender(<ScreenApp id="screen-1" />);
			expect(mocks.dispatch).not.toHaveBeenCalled();
			mocks.screens.screens[0] = { ...output, layout: { desks, activeDeskId: "groups" } };
			rerender(<ScreenApp id="screen-1" />);
			expect(mocks.dispatch).toHaveBeenCalledWith({ type: "HYDRATE_LAYOUT", desks, activeDeskId: "groups" });
			act(() => vi.advanceTimersByTime(700));
			expect(mocks.saveScreen).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it("renders fixed content without hydrating a Desktop or exposing Desktop chrome", () => {
		mocks.screens = {
			screens: [configuredScreen()],
			programmer_control_surface: { owner_screen_id: null, visible_encoders: 6 },
		};

		render(<ScreenApp id="screen-1" />);

		expect(screen.getByTestId("fixed-pane")).toHaveAttribute(
			"data-pane-type",
			"stage_2d",
		);
		expect(screen.queryByTestId("workspace")).not.toBeInTheDocument();
		expect(screen.queryByTestId("left-dock")).not.toBeInTheDocument();
		expect(mocks.dispatch).not.toHaveBeenCalledWith(
			expect.objectContaining({ type: "HYDRATE_LAYOUT" }),
		);
		expect(screen.getByTestId("screen-playbacks")).toBeInTheDocument();
	});

	it("reserves no control region for stored Page Controls without Playbacks", () => {
		mocks.screens = {
			screens: [
				configuredScreen({
					show_playbacks: false,
					show_page_controls: true,
				}),
			],
			programmer_control_surface: { owner_screen_id: null, visible_encoders: 6 },
		};

		render(<ScreenApp id="screen-1" />);

		expect(screen.queryByTestId("screen-playbacks")).not.toBeInTheDocument();
	});

	it("gives a fixed side pane the full height beside the control region", () => {
		mocks.screens = {
			screens: [
				configuredScreen({
					content: {
						type: "fixed_side_pane",
						side: "right",
						width_percent: 25,
						pane: {
							type: "stage_2d",
							follow_preload: false,
							show_floor_grid: true,
						},
					},
				}),
			],
			programmer_control_surface: { owner_screen_id: null, visible_encoders: 6 },
		};

		const { container } = render(<ScreenApp id="screen-1" />);

		const shell = container.querySelector(".screen-shell");
		expect(shell).toHaveClass("side-content", "fixed-right");
		expect(shell).toHaveStyle({ "--fixed-side-pane-width": "25%" });
		expect(shell).toContainElement(screen.getByTestId("fixed-pane"));
		expect(shell).toContainElement(screen.getByTestId("screen-playbacks"));
		expect(screen.queryByTestId("workspace")).not.toBeInTheDocument();
		expect(mocks.dispatch).not.toHaveBeenCalledWith(
			expect.objectContaining({ type: "HYDRATE_LAYOUT" }),
		);
	});

	it("puts the encoders beside a fixed side pane over the full height", () => {
		mocks.screens = {
			screens: [
				configuredScreen({
					show_playbacks: false,
					show_page_controls: false,
					content: {
						type: "fixed_side_pane",
						side: "left",
						width_percent: 20,
						pane: {
							type: "stage_2d",
							follow_preload: false,
							show_floor_grid: true,
						},
					},
				}),
			],
			programmer_control_surface: {
				owner_screen_id: "screen-1",
				visible_encoders: 4,
			},
		};

		const { container } = render(<ScreenApp id="screen-1" />);

		const base = container.querySelector(".screen-side-base");
		expect(base).toContainElement(screen.getByTestId("programmer-controls"));
		expect(container.querySelector(".screen-shell")).toContainElement(
			screen.getByTestId("fixed-pane"),
		);
		expect(screen.queryByTestId("workspace")).not.toBeInTheDocument();
		expect(mocks.dispatch).not.toHaveBeenCalledWith(
			expect.objectContaining({ type: "HYDRATE_LAYOUT" }),
		);
	});

	it("renders an assigned control-only screen without hydrating Desktop", () => {
		mocks.screens = {
			screens: [configuredScreen({ content: { type: "control_surface" } })],
			programmer_control_surface: {
				owner_screen_id: "screen-1",
				visible_encoders: 4,
			},
		};

		render(<ScreenApp id="screen-1" />);

		expect(screen.getByTestId("programmer-controls")).toBeInTheDocument();
		expect(screen.queryByTestId("workspace")).not.toBeInTheDocument();
		expect(screen.queryByTestId("screen-playbacks")).not.toBeInTheDocument();
		expect(mocks.dispatch).not.toHaveBeenCalledWith(
			expect.objectContaining({ type: "HYDRATE_LAYOUT" }),
		);
	});
});
