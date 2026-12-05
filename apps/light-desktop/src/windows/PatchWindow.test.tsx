import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PatchWindow } from "./PatchWindow";

const desktop = vi.hoisted(() => ({
	available: true,
	openVisualizer: vi.fn(),
}));

vi.mock("@tosklight/patch/paperwork", () => ({
	PaperworkDialog: () => <div role="dialog" aria-label="Paperwork" />,
}));

vi.mock("../components/setup/FixturePatchSetup", () => ({
	FixturePatchSetupContent: ({
		active,
		csvImportRequest,
		onView,
	}: {
		active?: boolean;
		csvImportRequest?: number;
		onView?: (view: string) => void;
	}) => (
		<div
			data-testid="patch-content"
			data-active={String(active)}
			data-csv-import-request={String(csvImportRequest)}
		>
			<button type="button" onClick={() => onView?.("media")}>
				Media Servers
			</button>
		</div>
	),
}));

vi.mock("../features/patch/PatchFeatureBoundary", () => ({
	PatchFeatureBoundary: ({ children }: { children: ReactNode }) => (
		<div data-testid="patch-boundary">{children}</div>
	),
}));

vi.mock("../components/setup/MediaServerSetup", () => ({
	MediaServerSetup: () => <div>Media setup</div>,
}));

vi.mock("../components/setup/PsnSetup", () => ({
	PsnSetup: ({ pointManagement }: { pointManagement: { points: unknown[] } }) => (
		<div>Tracking setup<span>{pointManagement.points.length} points</span></div>
	),
}));

const pointManagement = vi.hoisted(() => ({
	create: vi.fn(async () => "point-1"),
	canCreate: true,
}));

vi.mock("../components/setup/points/usePointManagement", async (original) => {
	const actual =
		await original<typeof import("../components/setup/points/usePointManagement")>();
	return {
		...actual,
		usePointManagement: () => ({
			points: [],
			createdId: null,
			busy: false,
			message: null,
			error: false,
			canCreate: pointManagement.canCreate,
			create: pointManagement.create,
			rename: vi.fn(),
			move: vi.fn(),
			remove: vi.fn(),
		}),
	};
});

vi.mock("../components/setup/fixturePatch/ShowPatchSettings", () => ({
	PATCH_IMPORT_CSV_EVENT: "light:patch-import-csv",
	PATCH_PANE_ACTION_EVENT: "light:patch-pane-action",
	ShowPatchSettings: ({
		initialTab,
		onImportCsv,
		onOpenPaperwork,
		onOpenStageWindow,
	}: {
		initialTab?: string;
		onImportCsv?: () => void;
		onOpenPaperwork?: () => void;
		onOpenStageWindow?: () => void;
	}) => (
		<div role="dialog" aria-label="Show Patch">
			{`Settings on ${initialTab}`}
			{onImportCsv && (
				<button type="button" onClick={onImportCsv}>
					Import CSV
				</button>
			)}
			<button type="button" onClick={onOpenPaperwork}>Paperwork</button>
			<button type="button" onClick={onOpenStageWindow}>Open Stage Renderer</button>
		</div>
	),
}));

const discovery = vi.hoisted(() => ({
	discoverMediaServers: vi.fn(),
}));

vi.mock("../features/mediaServers/MediaServersContext", () => ({
	useMediaServers: () => discovery,
}));

vi.mock("../platform/desktop", () => ({
	useDesktopBridge: () => desktop,
}));

beforeAll(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
});

afterEach(cleanup);

describe("Patch window Stage renderer", () => {
	it("opens the dedicated Stage renderer and paperwork from settings on Tracking", async () => {
		render(<PatchWindow patchView="tracking" />);
		expect(screen.queryByRole("button", { name: "Open Stage Renderer" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Paperwork" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		fireEvent.click(
			screen.getByRole("button", { name: "Open Stage Renderer" }),
		);
		expect(desktop.openVisualizer).toHaveBeenCalledOnce();
		expect(screen.queryByText("Preview Stage")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Paperwork" }));
		expect(await screen.findByRole("dialog", { name: "Paperwork" })).toBeVisible();
	});

	it("keeps one Patch boundary across fixture and media views", () => {
		const { rerender } = render(<PatchWindow active={false} />);
		expect(screen.getByTestId("patch-boundary")).toBeInTheDocument();
		expect(screen.getByTestId("patch-content")).toHaveAttribute(
			"data-active",
			"false",
		);

		rerender(<PatchWindow active />);
		expect(screen.getByTestId("patch-content")).toHaveAttribute(
			"data-active",
			"true",
		);

		fireEvent.click(screen.getByRole("button", { name: "Media Servers" }));

		expect(screen.getByTestId("patch-boundary")).toBeInTheDocument();
		expect(screen.getByText("Media setup")).toBeInTheDocument();
	});
});

describe("Show Patch Media Servers and Tracking header", () => {
	const header = () =>
		screen.getByText("Show Patch").closest("header") as HTMLElement;
	const tabs = () =>
		[...header().querySelectorAll('[role="tab"]')].map((tab) => [
			tab.textContent,
			tab.getAttribute("aria-selected"),
		]);

	it("keeps the same tab strip and top-right Settings on both views", () => {
		render(<PatchWindow patchView="media" />);
		expect(tabs()).toEqual([
			["Fixtures", "false"],
			["Media Servers", "true"],
			["Tracking", "false"],
		]);
		expect(screen.getByRole("button", { name: "Settings" })).toBeEnabled();
		// The Settings button is the header's last control, after the tab strip.
		const controls = [...header().querySelectorAll("button")];
		expect(controls.at(-1)).toHaveAccessibleName("Settings");
		expect(screen.getByText("Media setup")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "Tracking" }));
		expect(tabs()).toEqual([
			["Fixtures", "false"],
			["Media Servers", "false"],
			["Tracking", "true"],
		]);
		expect(screen.getByText("Tracking setup")).toBeInTheDocument();
		expect(
			[...header().querySelectorAll("button")].at(-1),
		).toHaveAccessibleName("Settings");
	});

	it("opens each view's own Settings page", () => {
		render(<PatchWindow patchView="media" />);
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		expect(screen.getByRole("dialog")).toHaveTextContent("Settings on media");
		cleanup();
		render(<PatchWindow patchView="media" />);
		fireEvent.click(screen.getByRole("tab", { name: "Tracking" }));
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		expect(screen.getByRole("dialog")).toHaveTextContent(
			"Settings on tracking",
		);
	});

	it("puts Refresh Discovery in its own title group before the view switch, on Media Servers only", async () => {
		discovery.discoverMediaServers.mockReset();
		discovery.discoverMediaServers.mockResolvedValue({
			servers: [],
			discoveryError: null,
		});
		render(<PatchWindow patchView="media" />);
		const refresh = await screen.findByRole("button", {
			name: "Refresh Discovery",
		});
		const group = refresh.closest(".ui-title-chrome-group");
		expect(group).not.toBeNull();
		expect(group?.querySelectorAll("button")).toHaveLength(1);
		const controls = [...header().querySelectorAll("button, [role='tab']")];
		expect(controls.indexOf(refresh)).toBeLessThan(
			controls.indexOf(screen.getByRole("tab", { name: "Fixtures" })),
		);
		expect(discovery.discoverMediaServers).toHaveBeenCalledOnce();
		fireEvent.click(refresh);
		expect(discovery.discoverMediaServers).toHaveBeenCalledTimes(2);

		fireEvent.click(screen.getByRole("tab", { name: "Tracking" }));
		expect(
			screen.queryByRole("button", { name: /Refresh Discovery|Discovering/ }),
		).toBeNull();
	});

	it("scrolls the view in one area filling the window", () => {
		const { container } = render(<PatchWindow patchView="media" />);
		const window = container.querySelector(".patch-configuration-window");
		expect(
			window?.querySelector(
				":scope > .ui-window-scroll-area .patch-configuration-content",
			),
		).not.toBeNull();
	});

	it("opens Import CSV on Fixtures from the Settings of another view", () => {
		render(<PatchWindow patchView="media" />);
		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		fireEvent.click(screen.getByRole("button", { name: "Import CSV" }));
		expect(screen.getByTestId("patch-content")).toHaveAttribute(
			"data-csv-import-request",
			"1",
		);
		// Leaving Fixtures drops the request so coming back never reopens the import.
		fireEvent.click(screen.getByRole("button", { name: "Media Servers" }));
		fireEvent.click(screen.getByRole("tab", { name: "Fixtures" }));
		expect(screen.getByTestId("patch-content")).toHaveAttribute(
			"data-csv-import-request",
			"0",
		);
	});

	it("opens Import CSV when that pane's settings ask for it", () => {
		render(<PatchWindow patchView="media" compact paneId="pane-a" />);
		act(() => {
			window.dispatchEvent(
				new CustomEvent("light:patch-import-csv", {
					detail: { paneId: "pane-b" },
				}),
			);
		});
		expect(screen.queryByTestId("patch-content")).toBeNull();
		act(() => {
			window.dispatchEvent(
				new CustomEvent("light:patch-import-csv", {
					detail: { paneId: "pane-a" },
				}),
			);
		});
		expect(screen.getByTestId("patch-content")).toHaveAttribute(
			"data-csv-import-request",
			"1",
		);
	});

	it("leaves Settings to the pane when the Show Patch is a pane", () => {
		render(<PatchWindow patchView="media" compact />);
		expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
		expect(tabs()).toHaveLength(3);
	});

	it("opens paperwork only on the pane its settings targeted", () => {
		render(<PatchWindow patchView="tracking" compact paneId="pane-a" />);
		const launch = (paneId: string) => act(() => {
			window.dispatchEvent(new CustomEvent("light:patch-pane-action", {
				detail: { paneId, action: "paperwork" },
			}));
		});
		launch("pane-b");
		expect(screen.queryByRole("dialog", { name: "Paperwork" })).toBeNull();
		launch("pane-a");
		expect(screen.getByRole("dialog", { name: "Paperwork" })).toBeVisible();
	});
});

describe("Points in Show Patch Tracking", () => {
	it("shows Points with + Create Point beside the view switch", () => {
		pointManagement.create.mockClear();
		render(<PatchWindow patchView="tracking" />);
		expect(screen.getByRole("tab", { name: "Tracking" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(screen.getByText("0 points")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "+ Create Point" }));
		expect(pointManagement.create).toHaveBeenCalledOnce();
	});

	it("creates exactly one Point per Create Point request, even after leaving and returning", () => {
		pointManagement.create.mockClear();
		const { rerender } = render(<PatchWindow patchView="fixtures" />);
		rerender(
			<PatchWindow
				patchView="tracking"
				patchRequest={{ id: 1, kind: "create_point" }}
			/>,
		);
		expect(screen.getByRole("tab", { name: "Tracking" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(pointManagement.create).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByRole("tab", { name: "Fixtures" }));
		fireEvent.click(screen.getByRole("button", { name: "Media Servers" }));
		fireEvent.click(screen.getByRole("tab", { name: "Tracking" }));
		expect(pointManagement.create).toHaveBeenCalledOnce();
		rerender(
			<PatchWindow
				patchView="tracking"
				patchRequest={{ id: 2, kind: "create_point" }}
			/>,
		);
		expect(pointManagement.create).toHaveBeenCalledTimes(2);
	});
});
