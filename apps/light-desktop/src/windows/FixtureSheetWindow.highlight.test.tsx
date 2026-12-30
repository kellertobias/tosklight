import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	FixtureDefinition,
	HighlightState,
	PatchedFixture,
} from "../api/types";
import { FixtureSheetWindow } from "./FixtureSheetWindow";
import { installWindowTouchScrolling } from "../platform/windowTouchScrolling";

const parameter = (attribute: string, value = 0) => ({
	attribute,
	components: [],
	default: value,
	virtual_dimmer: false,
	capabilities: [],
});

function multiHeadFixture(): PatchedFixture {
	return {
		fixture_id: "master",
		fixture_number: 100,
		name: "Pixel Bar",
		universe: 1,
		address: 1,
		definition: {
			schema_version: 1,
			id: "definition",
			revision: 1,
			manufacturer: "Test",
			device_type: "pixel fixture",
			name: "Pixel Bar",
			model: "Pixel Bar",
			mode: "2 cells",
			footprint: 4,
			heads: [
				{
					index: 8,
					name: "Base",
					shared: true,
					parameters: [parameter("tilt", 0.5)],
				},
				{
					index: 2,
					name: "Left",
					shared: false,
					parameters: [parameter("intensity")],
				},
				{
					index: 7,
					name: "Right",
					shared: false,
					parameters: [parameter("intensity")],
				},
			],
			color_calibration: null,
			physical: {},
			icon_asset: "data:image/png;base64,fixture-icon",
			hazardous: false,
			direct_control_protocols: [],
			signal_loss_policy: { type: "hold_last" },
			safe_values: {},
		} as FixtureDefinition,
		logical_heads: [
			{ fixture_id: "right", head_index: 7 },
			{ fixture_id: "left", head_index: 2 },
		],
	};
}

const stepState = (active: boolean): HighlightState => ({
	active,
	mode: "step",
	output_enabled: active,
	capture_only: false,
	remembered: [
		{ fixture_id: "left", number: 100, name: "Pixel Bar · Left" },
		{ fixture_id: "right", number: 100, name: "Pixel Bar · Right" },
	],
	active_index: 0,
	active_fixture: { fixture_id: "left", number: 100, name: "Pixel Bar · Left" },
	can_previous: true,
	can_next: true,
});

const patchFixtures = vi.hoisted(() => ({
	current: [] as ReturnType<typeof multiHeadFixture>[],
}));
vi.mock("../features/patch/PatchState", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	usePatchedFixturesView: (enabled = true) =>
		enabled ? patchFixtures.current : [],
}));

patchFixtures.current = [multiHeadFixture()];
const server = {
	bootstrap: { active_programmers: [] },
	session: { session_id: "session-a" },
	patch: {
		get fixtures() {
			return patchFixtures.current;
		},
		set fixtures(value: ReturnType<typeof multiHeadFixture>[]) {
			patchFixtures.current = value;
		},
	},
	groups: [],
	get playbacks(): never {
		throw new Error("Fixture Sheet must not read broad playbacks");
	},
	selectedFixtures: ["left"],
	highlight: stepState(false),
	readVisualization: vi.fn().mockResolvedValue({ values: [] }),
	selectionGesture: vi.fn().mockResolvedValue(undefined),
	selectionReplace: vi.fn().mockResolvedValue(undefined),
};
const state = {
	fixtureGroupsVisible: false,
	fixtureSheetOrder: "fixture-id" as const,
	fixtureSheetActiveOnly: false,
	fixtureSheetCueListId: "",
	fixtureSheetColumns: [
		"id",
		"icon",
		"name",
		"intensity",
		"color",
		"position",
		"beam",
		"focus",
	] as (
		| "id"
		| "icon"
		| "name"
		| "patch"
		| "intensity"
		| "color"
		| "position"
		| "beam"
		| "focus"
	)[],
	fixtureSheetShowType: true,
	fixtureSheetIncludedHeads: "all" as
		| "all"
		| "no-sub-heads"
		| "no-master-heads",
};
const dispatch = vi.fn();

vi.mock("../api/ServerContext", () => ({ useServer: () => server }));
vi.mock("../features/highlight/HighlightState", async (importOriginal) => ({
	...(await importOriginal<object>()),
	useHighlightSnapshot: () => server.highlight,
}));
vi.mock("../features/deskSnapshot/DeskSnapshotState", () => ({
	useBootstrapReady: () => true,
	useActiveShowId: () => null,
	useAttributeRegistry: () => [],
}));
vi.mock(
	"../features/programmingInteraction/ProgrammingInteractionView",
	() => ({
		useProgrammingSelectionView: (active = true) =>
			active ? { selected: server.selectedFixtures } : null,
		useProgrammingSelectionActions: (active = true) =>
			active ? { gesture: server.selectionGesture, replace: server.selectionReplace } : null,
	}),
);
vi.mock("../features/groupRuntime/groupRuntimeAuthority", () => ({
	useGroupRuntimeAuthority: () => ({
		ready: true,
		loading: false,
		canWrite: true,
		groups: server.groups,
		setMaster: vi.fn(),
		setFlash: vi.fn(),
	}),
}));
vi.mock(
	"../features/programmerPreloadLifecycle/ProgrammerPreloadLifecycleView",
	() => ({
		useProgrammerPreloadLifecycleView: () => ({
			ready: true,
			armed: false,
			active: false,
			pending: false,
			phase: "idle",
			error: null,
			actions: null,
		}),
	}),
);
vi.mock("./fixtureSheetCuelistAuthority", () => ({
	useFixtureSheetCuelistAuthority: () => ({
		ready: true,
		cueLists: [],
		selectedCueListId: "",
		selectedCueList: null,
	}),
}));
vi.mock("../state/AppContext", () => ({ useApp: () => ({ state, dispatch }) }));

beforeEach(() => {
	server.patch.fixtures = [multiHeadFixture()];
	server.selectedFixtures = ["left"];
	server.highlight = stepState(false);
	server.readVisualization.mockClear().mockResolvedValue({ values: [] });
	server.selectionGesture.mockClear();
	server.selectionReplace.mockClear();
	state.fixtureSheetColumns = [
		"id",
		"icon",
		"name",
		"intensity",
		"color",
		"position",
		"beam",
		"focus",
	];
	state.fixtureSheetShowType = true;
	state.fixtureSheetIncludedHeads = "all";
	dispatch.mockClear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("Fixture Sheet Highlight stepping visualization", () => {
	it("reveals a virtualized step once with HIGH off, leaving focus and later manual scrolling alone", async () => {
		server.patch.fixtures = Array.from({ length: 120 }, (_, index) => {
			const fixture = multiHeadFixture();
			return {
				...fixture,
				fixture_id: `fixture-${index + 1}`,
				fixture_number: index + 1,
				logical_heads: [],
				definition: { ...fixture.definition, heads: [fixture.definition.heads[0]] },
			};
		});
		const sheet = () => (
			<>
				<button type="button">Step control</button>
				<FixtureSheetWindow compact fixtureSheetCompactMode="text-only" />
			</>
		);
		const { container, rerender } = render(sheet());
		const viewport = container.querySelector<HTMLElement>(".fixture-table .ui-window-scroller")!;
		const header = viewport.querySelector(".ui-data-table-row.header")!;
		Object.defineProperty(viewport, "clientHeight", { value: 26 + 3 * 32 });
		Object.defineProperty(header, "offsetHeight", { value: 26 });
		const control = screen.getByRole("button", { name: "Step control" });
		control.focus();
		expect(container.querySelector('[data-fixture-id="fixture-120"]')).toBeNull();
		const last = { fixture_id: "fixture-120", number: 120, name: "Last fixture" };
		server.highlight = {
			...stepState(false),
			active_fixture: last,
			remembered: [last],
		};
		rerender(sheet());
		expect(viewport.scrollTop).toBe(117 * 32);
		fireEvent.scroll(viewport);
		await waitFor(() => expect(
			container.querySelector('[data-fixture-id="fixture-120"]'),
		).toHaveAttribute("data-step-selection", "active"));
		expect(control).toHaveFocus();
		viewport.scrollTop = 320;
		fireEvent.scroll(viewport);
		server.highlight = { ...server.highlight, active: true };
		rerender(sheet());
		expect(viewport.scrollTop).toBe(320);
	});

	it("reveals the parent when the stepped head is hidden and the subhead when it is visible", () => {
		const { container, rerender } = render(<FixtureSheetWindow compact />);
		const viewport = container.querySelector<HTMLElement>(".fixture-table .ui-window-scroller")!;
		Object.defineProperty(viewport, "clientHeight", { value: 40 + 43 });
		Object.defineProperty(viewport.querySelector(".ui-data-table-row.header")!, "offsetHeight", { value: 40 });
		server.highlight = { ...stepState(false), active_index: 1, active_fixture: null };
		rerender(<FixtureSheetWindow compact />);
		expect(viewport.scrollTop).toBe(2 * 43);
		server.highlight = stepState(false);
		rerender(<FixtureSheetWindow compact fixtureSheetIncludedHeads="no-sub-heads" />);
		expect(viewport.scrollTop).toBe(0);
		expect(container.querySelector('[data-fixture-id="master"]')).toHaveAttribute("data-step-contained", "active");
	});

	it("does not poll visualization while its pane is covered", async () => {
		vi.useFakeTimers();
		render(<FixtureSheetWindow active={false} compact />);

		await act(() => vi.advanceTimersByTimeAsync(1_000));

		expect(server.readVisualization).not.toHaveBeenCalled();
	});

	it("keeps every fixture row available in a compact scrollable pane", async () => {
		server.patch.fixtures = Array.from({ length: 13 }, (_, index) => {
			const fixture = multiHeadFixture();
			return {
				...fixture,
				fixture_id: `fixture-${index + 1}`,
				fixture_number: index + 1,
				name: `Fixture ${index + 1}`,
				logical_heads: [],
				definition: {
					...fixture.definition,
					heads: [fixture.definition.heads[0]],
				},
			};
		});
		const { container } = render(<FixtureSheetWindow compact />);
		await waitFor(() =>
			expect(
				container.querySelector('[data-fixture-id="fixture-13"]'),
			).toBeInTheDocument(),
		);
		expect(
			container.querySelectorAll(".ui-data-table-row:not(.header)"),
		).toHaveLength(13);
	});

	it("routes logical-head rows through the scoped fixture gesture", async () => {
		const { container } = render(<FixtureSheetWindow compact />);
		const left = await waitFor(() => {
			const row = container.querySelector<HTMLElement>(
				'[data-fixture-id="left"]',
			);
			expect(row).toBeInTheDocument();
			if (!row) throw new Error("Missing left fixture row");
			return row;
		});

		fireEvent.click(left);

		expect(server.selectionGesture).toHaveBeenCalledWith({
			source: { type: "fixture", fixtureId: "left" },
			resolvedFixtures: ["left"],
		});
	});

	it("keeps the remembered heads subdued, marks the actual step prominently, and survives HIGH toggles", async () => {
		const { container, rerender } = render(<FixtureSheetWindow compact />);
		await waitFor(() =>
			expect(
				container.querySelector('[data-fixture-id="left"]'),
			).toBeInTheDocument(),
		);

		const row = (fixtureId: string) =>
			container.querySelector<HTMLElement>(`[data-fixture-id="${fixtureId}"]`);
		expect(row("left")).toHaveAttribute("data-step-selection", "active");
		expect(row("left")).toHaveClass(
			"fixture-step-current",
			"fixture-step-base",
			"selected",
		);
		expect(row("left")).toHaveTextContent("STEP");
		expect(row("right")).toHaveAttribute("data-step-selection", "base");
		expect(row("right")).toHaveClass("fixture-step-base");
		expect(row("right")).not.toHaveClass("selected");
		expect(row("right")).toHaveTextContent("BASE");
		expect(row("master")).toHaveAttribute("data-step-contained", "active");
		expect(row("master")).toHaveTextContent("STEP INSIDE");

		server.highlight = stepState(true);
		rerender(<FixtureSheetWindow compact />);
		expect(row("left")).toHaveAttribute("data-step-selection", "active");
		expect(row("right")).toHaveAttribute("data-step-selection", "base");
		expect(row("master")).toHaveAttribute("data-step-contained", "active");
	});

	it("uses settings instead of row buttons to show masters, subheads, or both", async () => {
		const { container, rerender } = render(<FixtureSheetWindow />);
		await waitFor(() =>
			expect(
				container.querySelector('[data-fixture-id="master"]'),
			).toBeInTheDocument(),
		);

		expect(
			screen.queryByRole("button", { name: /fixture 100\.0 heads/i }),
		).not.toBeInTheDocument();
		expect(container.querySelector('[data-fixture-id="left"]')).toHaveClass(
			"fixture-head-row",
		);
		expect(
			container.querySelector('[data-fixture-id="left"] .fixture-sheet-id'),
		).toBeInTheDocument();
		expect(
			container.querySelector('[data-fixture-id="left"] .fixture-name'),
		).toBeInTheDocument();

		state.fixtureSheetIncludedHeads = "no-sub-heads";
		rerender(<FixtureSheetWindow />);
		expect(
			container.querySelector('[data-fixture-id="master"]'),
		).toHaveTextContent(/^100/);
		expect(
			container.querySelector('[data-fixture-id="master"]'),
		).not.toHaveTextContent("100.0");
		expect(
			container.querySelector('[data-fixture-id="left"]'),
		).not.toBeInTheDocument();
		expect(
			container.querySelector('[data-fixture-id="right"]'),
		).not.toBeInTheDocument();

		state.fixtureSheetIncludedHeads = "no-master-heads";
		rerender(<FixtureSheetWindow />);
		expect(
			container.querySelector('[data-fixture-id="master"]'),
		).not.toBeInTheDocument();
		expect(
			container.querySelector('[data-fixture-id="left"]'),
		).toBeInTheDocument();
		expect(
			container.querySelector('[data-fixture-id="right"]'),
		).toBeInTheDocument();
		expect(container.querySelector('[data-fixture-id="left"]')).not.toHaveClass(
			"fixture-head-indented-row",
		);
		expect(
			container.querySelector('[data-fixture-id="right"]'),
		).not.toHaveClass("fixture-head-indented-row");

		state.fixtureSheetIncludedHeads = "all";
		server.highlight = {
			...stepState(false),
			mode: "selection",
			active_index: null,
			active_fixture: null,
		};
		server.selectedFixtures = ["left", "right"];
		rerender(<FixtureSheetWindow />);

		const left = container.querySelector<HTMLElement>(
			'[data-fixture-id="left"]',
		);
		const right = container.querySelector<HTMLElement>(
			'[data-fixture-id="right"]',
		);
		expect(left).not.toHaveAttribute("data-step-selection");
		expect(right).not.toHaveAttribute("data-step-selection");
		expect(left).toHaveClass("selected");
		expect(right).toHaveClass("selected");
		expect(
			container.querySelector('[data-fixture-id="master"]'),
		).not.toHaveAttribute("data-step-contained");
	});

	it("uses a compact View tab, exposes column controls, and hides optional name details", async () => {
		state.fixtureSheetColumns = ["id", "name", "intensity"];
		state.fixtureSheetShowType = false;
		render(<FixtureSheetWindow />);

		expect(
			screen.getByText("Name", { selector: ".ui-data-table-row.header span" }),
		).toBeInTheDocument();
		expect(
			screen.queryByText("Beam", {
				selector: ".ui-data-table-row.header span",
			}),
		).not.toBeInTheDocument();
		expect(screen.queryByText(/Test · 2 cells/)).not.toBeInTheDocument();
		expect(screen.queryByText(/U1\.1/)).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "Settings" }));
		const settings = screen.getByRole("dialog", { name: "Fixture Sheet" });
		expect(settings).toBeVisible();
		expect(screen.getByRole("tab", { name: "View" })).toBeVisible();
		expect(
			screen.queryByRole("tab", { name: "Ordering" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("tab", { name: "Filters" }),
		).not.toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Ordering" })).toBeVisible();
		expect(screen.getByRole("heading", { name: "Filters" })).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Off" }));
		for (const mode of ["Off", "Icon only", "Text only"])
			expect(screen.getByRole("option", { name: mode })).toBeVisible();
		fireEvent.click(screen.getByRole("option", { name: "Text only" }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_FIXTURE_SHEET_OPTIONS",
			compactMode: "text-only",
		});
		const includedHeads = screen.getByRole("button", { name: /^All$/ });
		fireEvent.click(includedHeads);
		fireEvent.click(screen.getByRole("option", { name: "No master heads" }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_FIXTURE_SHEET_OPTIONS",
			includedHeads: "no-master-heads",
		});

		fireEvent.click(screen.getByRole("tab", { name: "Columns" }));
		expect(screen.getByRole("switch", { name: "Fixture ID" })).toBeChecked();
		expect(screen.getByRole("switch", { name: "Icon" })).not.toBeChecked();
		expect(
			screen.getByRole("switch", { name: "Patch address" }),
		).not.toBeChecked();
		expect(screen.getByRole("switch", { name: "Beam" })).not.toBeChecked();
		expect(screen.getByRole("switch", { name: "Shapers" })).not.toBeChecked();
		expect(screen.getByRole("switch", { name: "Control" })).not.toBeChecked();
		expect(screen.getByRole("switch", { name: "Media" })).not.toBeChecked();
		expect(
			screen.getByRole("switch", { name: "Show fixture type" }),
		).not.toBeChecked();
		fireEvent.click(screen.getByRole("switch", { name: "Patch address" }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "SET_FIXTURE_SHEET_OPTIONS",
			columns: ["id", "name", "intensity", "patch"],
		});
	});

	it("keeps fixture type aligned with the name and renders icon and patch as dedicated columns", async () => {
		state.fixtureSheetColumns = ["id", "icon", "name", "patch"];
		render(<FixtureSheetWindow />);

		const master = await screen.findByRole("row", {
			name: /100\.0.*Pixel Bar · Master.*Test · 2 cells.*U1\.1/,
		});
		const name = master.querySelector<HTMLElement>(".fixture-name");
		expect(name).toHaveTextContent("Pixel Bar · MasterTest · 2 cells");
		expect(name).not.toHaveTextContent("U1.1");
		expect(name?.querySelector(".fixture-type")).toBeInTheDocument();
		expect(
			master.querySelector(
				'.fixture-sheet-icon img[src="data:image/png;base64,fixture-icon"]',
			),
		).toBeInTheDocument();
		expect(master.querySelector(".fixture-sheet-patch")).toHaveTextContent(
			"U1.1",
		);

		const headers = screen
			.getAllByRole("columnheader")
			.map((header) => header.textContent);
		expect(headers).toEqual(["ID", "Icon", "Name / type", "Patch"]);
	});

	it("falls back to SVG fixture-type icons without classifying by the fixture name", async () => {
		const acl = multiHeadFixture();
		acl.fixture_id = "acl";
		acl.fixture_number = 28;
		acl.name = "one truss lamp";
		acl.logical_heads = [];
		acl.definition = {
			...acl.definition,
			icon_asset: null,
			device_type: "par",
			name: "ACL Long-nose PAR Set",
			model: "ACL Long-nose PAR Set",
		};
		const profile = multiHeadFixture();
		profile.fixture_id = "profile";
		profile.fixture_number = 29;
		profile.name = "Front truss lamp";
		profile.logical_heads = [];
		profile.definition = {
			...profile.definition,
			icon_asset: "",
			device_type: "profile",
			name: "Generic Profile",
			model: "Generic Profile",
		};
		server.patch.fixtures = [acl, profile];
		state.fixtureSheetColumns = ["id", "icon", "name"];

		render(<FixtureSheetWindow />);

		const aclRow = await screen.findByRole("row", { name: /28.*one truss lamp/i });
		const aclSource = decodeURIComponent(
			aclRow.querySelector(".fixture-sheet-icon img")?.getAttribute("src") ?? "",
		);
		expect(aclSource).toContain("fixture type acl set");

		const profileRow = screen.getByRole("row", { name: /29.*Front truss lamp/i });
		const profileSource = decodeURIComponent(
			profileRow.querySelector(".fixture-sheet-icon img")?.getAttribute("src") ?? "",
		);
		expect(profileSource).toContain("fixture type profile dimmer lamp");
	});
});

describe("Fixture Sheet marquee", () => {
	const start = { pointerId: 4, button: 0, pointerType: "mouse", clientX: 180, clientY: 165 };
	const end = { ...start, clientX: 20, clientY: 110 };

	async function mountSheet(viewOnly = false) {
		const { container, unmount } = render(<FixtureSheetWindow compact viewOnly={viewOnly} />);
		await waitFor(() =>
			expect(container.querySelector('[data-fixture-id="right"]')).toBeInTheDocument(),
		);
		const viewport = container.querySelector<HTMLElement>(".fixture-table .ui-window-scroller")!;
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 280, 168));
		const header = viewport.querySelector(".ui-data-table-row.header")!;
		vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 280, 40));
		const rows = viewport.querySelectorAll<HTMLElement>("[data-fixture-id]");
		rows.forEach((row, i) => {
			vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60 + i * 40, 280, 40));
		});
		return { viewport, right: viewport.querySelector<HTMLElement>('[data-fixture-id="right"]')!, unmount };
	}

	it("draws backwards and selects the intersecting heads once in display order", async () => {
		const { right } = await mountSheet();
		fireEvent.pointerDown(right, start);
		fireEvent.pointerMove(window, end);
		expect(document.querySelector(".fixture-marquee")).toHaveStyle({
			top: "110px", left: "20px", width: "160px", height: "55px",
		});
		expect(server.selectionReplace).not.toHaveBeenCalled();
		fireEvent.pointerUp(window, end);
		fireEvent.click(right, { detail: 1 });
		expect(document.querySelector(".fixture-marquee")).toBeNull();
		expect(server.selectionReplace).toHaveBeenCalledExactlyOnceWith({ resolvedFixtures: ["left", "right"] });
		expect(server.selectionGesture).not.toHaveBeenCalled();

		fireEvent.pointerDown(right, start);
		fireEvent.pointerMove(window, { ...start, clientY: 162 });
		fireEvent.pointerUp(window, start);
		fireEvent.click(right, { detail: 1 });
		expect(server.selectionGesture).toHaveBeenCalledOnce();
	});

	it("clips pen drags to visible rows and omits the row behind the sticky header", async () => {
		server.selectedFixtures = ["elsewhere", "left"];
		const { viewport } = await mountSheet();
		const rows = viewport.querySelectorAll<HTMLElement>("[data-fixture-id]");
		rows.forEach((row, i) => {
			vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20 + i * 40, 280, 40));
		});
		const pen = { ...start, pointerType: "pen", clientY: 115, metaKey: true };
		const outside = { ...pen, clientX: -50, clientY: -10 };
		fireEvent.pointerDown(rows[2], pen);
		fireEvent.pointerMove(window, outside);
		fireEvent.lostPointerCapture(rows[2], pen);
		expect(document.querySelector(".fixture-marquee")).toHaveStyle({ top: "20px", left: "10px" });
		fireEvent.pointerUp(window, outside);
		expect(server.selectionReplace).toHaveBeenCalledExactlyOnceWith({
			resolvedFixtures: ["elsewhere", "left", "right"],
		});
	});

	it("cancels the drag on Escape, scroll, blur, pointer cancellation or unmount", async () => {
		const { right, viewport, unmount } = await mountSheet();
		for (const cancel of [
			() => fireEvent.keyDown(window, { key: "Escape" }),
			() => fireEvent.scroll(viewport),
			() => fireEvent.blur(window),
			() => fireEvent.pointerCancel(window, end),
			unmount,
		]) {
			fireEvent.pointerDown(right, start);
			fireEvent.pointerMove(window, end);
			expect(document.querySelector(".fixture-marquee")).toBeInTheDocument();
			cancel();
			fireEvent.pointerUp(window, end);
			expect(document.querySelector(".fixture-marquee")).toBeNull();
		}
		expect(server.selectionReplace).not.toHaveBeenCalled();
	});

	it("selects with one finger and cancels the marquee when the second finger starts scrolling", async () => {
		const uninstall = installWindowTouchScrolling(document);
		try {
			const { right, viewport } = await mountSheet();
			Object.defineProperty(viewport, "scrollHeight", { value: 400 });
			const first = { ...start, pointerType: "touch" };
			const drag = { ...end, pointerType: "touch" };
			fireEvent.pointerDown(right, first);
			fireEvent.pointerMove(right, drag);
			fireEvent.pointerUp(right, drag);
			expect(server.selectionReplace).toHaveBeenCalledExactlyOnceWith({ resolvedFixtures: ["left", "right"] });
			fireEvent.pointerDown(right, first);
			fireEvent.pointerMove(right, drag);
			expect(document.querySelector(".fixture-marquee")).toBeInTheDocument();
			const second = { ...drag, pointerId: 5, clientX: 90 };
			fireEvent.pointerDown(right, second);
			expect(document.querySelector(".fixture-marquee")).toBeNull();
			fireEvent.pointerMove(viewport, { ...drag, clientY: 80 });
			fireEvent.pointerMove(viewport, { ...second, clientY: 80 });
			fireEvent.pointerUp(viewport, second);
			fireEvent.pointerUp(viewport, drag);
			expect(viewport.scrollTop).toBe(30);
			expect(server.selectionReplace).toHaveBeenCalledOnce();
		} finally {
			uninstall();
		}
	});

	it.each(["mouse", "touch"])("preserves view-only mode for %s", async (pointerType) => {
		const { right } = await mountSheet(true);
		expect(screen.queryByRole("button", { name: "Value sources" })).toBeNull();
		fireEvent.pointerDown(right, { ...start, pointerType });
		fireEvent.pointerMove(window, end);
		expect(document.querySelector(".fixture-marquee")).toBeNull();
		fireEvent.pointerUp(window, end);
		expect(server.selectionReplace).not.toHaveBeenCalled();
	});
});
