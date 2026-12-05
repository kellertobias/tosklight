import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HelpCatalogEntry } from "../api/types";
import {
	HelpMarkdown,
	HelpNavigation,
	HelpWindow,
	HelpWindowView,
} from "./HelpWindow";

const helpClient = vi.hoisted(() => ({
	helpCatalog: vi.fn(),
	helpTopic: vi.fn(),
	helpSearch: vi.fn(),
	helpAssetUrl: vi.fn((path: string) => `http://127.0.0.1:5004${path}`),
}));
vi.mock("../api/client/api", () => ({
	createLightApi: () => ({ help: helpClient }),
}));

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.clearAllMocks();
});

describe("help key rendering", () => {
	it("resolves screenshots relative to the selected help topic", () => {
		render(
			<HelpMarkdown
				markdown="![Stage](../../assets/screenshots/stage.png)"
				topicId="30-Programmer/02-stage/details.md"
			/>,
		);
		expect(screen.getByRole("img", { name: "Stage" })).toHaveAttribute(
			"src",
			"/api/v2/help/assets/assets/screenshots/stage.png",
		);
	});

	it("opens relative Help links through the topic navigator", () => {
		const onSelectTopic = vi.fn();
		render(
			<HelpMarkdown
				markdown="[Command Line](../20-Programmer-and-Cues/01-command-line.md)"
				topicId="20-ToskLight-Control/30-Windows/index.md"
				onSelectTopic={onSelectTopic}
			/>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Command Line" }));
		expect(onSelectTopic).toHaveBeenCalledWith(
			"20-ToskLight-Control/20-Programmer-and-Cues/01-command-line.md",
		);
	});

	it("renders normal and numeric-range keys as keycaps", () => {
		const { container } = render(
			<HelpMarkdown
				markdown={"[AT] [+] [0-9] [.] [CLR] [REC] [PRELD] [^GRP]"}
			/>,
		);
		expect(screen.getByText("AT", { selector: "kbd" })).toBeInTheDocument();
		expect(screen.getByText("+", { selector: "kbd" })).toBeInTheDocument();
		expect(screen.getByText("0-9", { selector: "kbd" })).toBeInTheDocument();
		expect(container.querySelectorAll(".desk-key-number")).toHaveLength(2);
		expect(container.querySelector(".desk-key-clear kbd")).toHaveTextContent(
			"CLR",
		);
		expect(container.querySelector(".desk-key-record kbd")).toHaveTextContent(
			"REC",
		);
		expect(container.querySelector(".desk-key-preload kbd")).toHaveTextContent(
			"PRELD",
		);
		expect(container.querySelector(".desk-key-shift kbd")).toHaveTextContent(
			"Shift",
		);
		expect(container.querySelector(".help-key-sequence")).toHaveTextContent(
			"Shift+GRP",
		);
		expect(container.querySelector(".desk-key-command kbd")).toHaveTextContent(
			"AT",
		);
	});

	it("labels held and optional keycaps", () => {
		const { container } = render(<HelpMarkdown markdown={"[CLR+] [GRP*]"} />);
		const held = container.querySelector(".help-key.held") as HTMLElement;
		const optional = container.querySelector(
			".help-key.optional",
		) as HTMLElement;
		expect(
			within(held).getByText("CLR", { selector: "kbd" }),
		).toBeInTheDocument();
		expect(within(held).getByText("hold")).toBeInTheDocument();
		expect(
			within(optional).getByText("GRP", { selector: "kbd" }),
		).toBeInTheDocument();
		expect(within(optional).getByText("optional")).toBeInTheDocument();
	});

	it("visually distinguishes computer keyboard keys", () => {
		const { container } = render(
			<HelpMarkdown markdown={"[KBD:ENTER] presses [ENT]"} />,
		);
		const keyboard = container.querySelector(
			".help-key.keyboard-key",
		) as HTMLElement;
		expect(within(keyboard).getByText("keyboard")).toBeInTheDocument();
		expect(
			within(keyboard).getByText("ENTER", { selector: "kbd" }),
		).toBeInTheDocument();
		expect(screen.getByText("ENT", { selector: "kbd" })).toBeInTheDocument();
	});

	it("renders Obsidian warning blocks as labelled callouts", () => {
		const { container } = render(
			<HelpMarkdown
				markdown={
					"> [!warning] Missing graphic\n> Add an ownership diagram with **labels**."
				}
			/>,
		);
		const callout = container.querySelector(
			"aside.help-callout-warning",
		) as HTMLElement;
		expect(callout).toHaveAttribute("data-callout", "warning");
		expect(
			within(callout).getByText("Missing graphic", { selector: "strong" }),
		).toBeInTheDocument();
		expect(
			within(callout).getByText(/Add an ownership diagram with/),
		).toBeInTheDocument();
		expect(callout).not.toHaveTextContent("[!warning]");
	});
});

describe("help navigation", () => {
	const entries: HelpCatalogEntry[] = [
		{
			id: "00-quickstart.markdown",
			title: "Quickstart",
			kind: "topic",
			children: [],
		},
		{
			id: "01-Show-Setup/index.md",
			title: "Show Setup",
			kind: "folder",
			children: [
				{
					id: "01-Show-Setup/01-fixtures-patch.md",
					title: "Fixtures & Patch",
					kind: "topic",
					children: [],
				},
			],
		},
	];

	it("opens a folder index from its title and expands only from its chevron", () => {
		const onSelect = vi.fn();
		const { rerender } = render(
			<nav>
				<HelpNavigation
					entries={entries}
					expanded={new Set()}
					selected={null}
					onSelect={onSelect}
					onToggle={vi.fn()}
				/>
			</nav>,
		);

		expect(
			screen.queryByRole("button", { name: "Expand Quickstart" }),
		).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Show Setup" }));
		expect(onSelect).toHaveBeenCalledWith("01-Show-Setup/index.md");
		expect(
			screen.queryByRole("button", { name: "Fixtures & Patch" }),
		).not.toBeInTheDocument();

		const onToggle = vi.fn();
		fireEvent.click(screen.getByRole("button", { name: "Expand Show Setup" }));
		rerender(
			<nav>
				<HelpNavigation
					entries={entries}
					expanded={new Set(["01-Show-Setup/index.md"])}
					selected={null}
					onSelect={onSelect}
					onToggle={onToggle}
				/>
			</nav>,
		);

		expect(
			screen.getByRole("button", { name: "Collapse Show Setup" }),
		).toHaveAttribute("aria-expanded", "true");
		const child = screen.getByRole("button", { name: "Fixtures & Patch" });
		expect(child.closest(".help-nav-row")).toHaveStyle({ paddingLeft: "28px" });
	});

	it("lists content matches and opens the exact passage in its article", async () => {
		vi.useFakeTimers();
		const id = entries[1].children[0].id!;
		const result = {
			id, title: "Fixtures & Patch", heading: "Tracker source", line: 7, column: 1,
			snippet: "Enter the server port here.",
		};
		helpClient.helpCatalog.mockResolvedValue({ topics: entries, errors: [], live: false });
		helpClient.helpTopic.mockImplementation(async (topicId) => topicId === id
			? { id, title: result.title, markdown: "# Fixtures & Patch\n\nKeep this intro.\n\n## Tracker source\n\nEnter the **server port** here.\n\nChoose Test connection.", live: false }
			: { id: topicId, title: "Quickstart", markdown: "# Quickstart", live: false });
		helpClient.helpSearch.mockImplementation(async (query) => ({
			results: query === "server port" ? [result] : [], truncated: false,
		}));
		render(<HelpWindow />);
		await act(async () => undefined);
		const input = screen.getByRole("textbox", { name: "Search Help" });
		fireEvent.change(input, { target: { value: "server port" } });
		await act(() => vi.advanceTimersByTimeAsync(180));
		const results = screen.getByRole("navigation", { name: "Help search results" });
		expect(within(results).getByRole("list")).toBeInTheDocument();
		fireEvent.click(within(results).getByRole("button", { name: /Fixtures & Patch, Tracker source, Enter the server port here/ }));
		await act(async () => undefined);
		const matches = document.querySelectorAll("[data-help-match]");
		expect(matches).toHaveLength(1);
		expect(matches[0]).toHaveTextContent("Enter the server port here.");
		expect(matches[0]).toHaveAttribute("data-help-line", "7");

		fireEvent.change(input, { target: { value: "No such passage" } });
		await act(() => vi.advanceTimersByTimeAsync(180));
		expect(screen.getByText("No matching help passages.")).toBeInTheDocument();
		fireEvent.change(input, { target: { value: "" } });
		expect(screen.getByRole("navigation", { name: "Help topics" })).toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Fixtures & Patch" })).toBeInTheDocument();
	});

	it("centers illustrated loading and empty states in the topic pane", () => {
		const props = {
			onQueryChange: vi.fn(),
			onSelect: vi.fn(),
			query: "",
			selected: null,
			topic: null,
		};
		const { container, rerender } = render(
			<HelpWindowView {...props} catalog={null} loading />,
		);
		expect(screen.getByRole("status")).toHaveTextContent("Loading help");
		expect(container.querySelector(".help-state-icon")).toBeInTheDocument();
		expect(
			container.querySelector(".help-topic-pane.empty"),
		).toBeInTheDocument();

		rerender(
			<HelpWindowView
				{...props}
				catalog={{ topics: [], errors: [], live: false }}
			/>,
		);
		expect(screen.getByRole("status")).toHaveTextContent(
			"No help topics found",
		);
		expect(container.querySelector(".help-state-icon")).toBeInTheDocument();
	});

	it("renders catalog warnings as illustrated warning cards", () => {
		const { container } = render(
			<HelpWindowView
				catalog={{
					topics: entries,
					errors: ["One optional topic could not be indexed."],
					live: false,
				}}
				onQueryChange={vi.fn()}
				onSelect={vi.fn()}
				query=""
				selected={null}
				topic={null}
			/>,
		);
		const warning = screen.getByRole("alert");
		expect(warning).toHaveClass("help-catalog-warning");
		expect(warning).toHaveTextContent("Help catalog warning");
		expect(warning).toHaveTextContent(
			"One optional topic could not be indexed.",
		);
		expect(
			container.querySelector(".help-catalog-warning > svg"),
		).toBeInTheDocument();
	});
});

describe("live Help adapter", () => {
	it("loads the catalog and selected topic, then refreshes live documentation", async () => {
		vi.useFakeTimers();
		const catalog = {
			topics: [
				{
					id: "00-quickstart.md",
					title: "Quickstart",
					kind: "topic" as const,
					children: [],
				},
			],
			errors: [],
			live: true,
		};
		helpClient.helpCatalog.mockResolvedValue(catalog);
		helpClient.helpTopic.mockResolvedValue({
			id: "00-quickstart.md",
			title: "Quickstart",
			markdown: "# Quickstart\n\n![Desk overview](assets/screenshots/default-desk-overview.png)",
			live: true,
		});

		render(<HelpWindow />);
		await act(async () => undefined);
		await act(async () => undefined);
		expect(helpClient.helpCatalog).toHaveBeenCalledOnce();
		expect(helpClient.helpTopic).toHaveBeenCalledWith("00-quickstart.md");
		expect(screen.getByRole("img", { name: "Desk overview" })).toHaveAttribute(
			"src",
			"http://127.0.0.1:5004/api/v2/help/assets/assets/screenshots/default-desk-overview.png",
		);
		expect(
			screen.getByRole("heading", { name: "Quickstart" }),
		).toBeInTheDocument();

		await act(() => vi.advanceTimersByTimeAsync(1_000));
		await act(async () => undefined);
		expect(helpClient.helpCatalog).toHaveBeenCalledTimes(2);
		expect(helpClient.helpTopic).toHaveBeenCalledTimes(2);
	});
});
