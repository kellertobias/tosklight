import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	PoolPresentationConfiguration,
	StoredGroup,
} from "../../api/types";
import {
	defaultPoolPresentation,
	poolSurfaceKey,
} from "../../features/poolPresentation/poolPresentation";
import { GroupStrip } from "./GroupStrip";

let body: StoredGroup;
let occupied: boolean;
let configuration: PoolPresentationConfiguration;

vi.mock("../../features/deskSnapshot/DeskSnapshotState", () => ({
	useBootstrapReady: () => true,
	useActiveShowId: () => "show",
}));
vi.mock("../../features/configuration/ConfigurationState", () => ({
	useDeskConfiguration: () => ({ pool_presentation: configuration }),
}));
vi.mock("../../features/showObjects/ShowObjectsState", () => ({
	usePortableGroups: () => (occupied ? [{ id: "1", revision: 1, body }] : []),
}));
vi.mock("../control/commandLine/useCommandLineSurface", () => ({
	useCommandLineSurface: () => ({ text: "", selectedGroupIds: ["1"] }),
}));
vi.mock("../../features/groupSelection/useGroupSelectionActions", () => ({
	useGroupSelectionActions: () => ({}),
}));
vi.mock("../../features/groupRecording/GroupRecordingProvider", () => ({
	useGroupRecording: () => null,
}));
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ state: { storeArmed: false, updateArmed: false } }),
}));

beforeEach(() => {
	occupied = true;
	body = { name: "Wash", fixtures: ["a", "b"], color: "#cc2255" };
	configuration = defaultPoolPresentation();
	configuration.modes[poolSurfaceKey("show", "group")] = "individual";
});
afterEach(cleanup);

function shortcut() {
	return screen.getByRole("button", { name: /Wash/ });
}

describe("Group shortcut presentation", () => {
	it("renders catalog artwork in the same PoolCard as the Group Pool", () => {
		body.icon = "icon:fixture-type/blinder";
		render(<GroupStrip />);
		const card = shortcut();
		expect(card).toHaveClass(
			"group-card",
			"pool-card",
			"selected",
			"pool-color-mode-individual",
		);
		expect(card).toHaveAttribute("aria-pressed", "true");
		expect(card).toHaveStyle({
			"--pool-card-color": "#cc2255",
			"--pool-card-icon-color": "#cc2255",
		});
		const image = card.querySelector(".pool-card-icon-image");
		expect(image).toHaveAttribute("data-icon-value", body.icon);
		expect(image).toHaveAttribute("src");
		expect(card).not.toHaveTextContent(body.icon);
		expect(card.querySelector(".number")).toHaveTextContent("1");
		expect(
			card.querySelector(".pool-card-information small"),
		).toHaveTextContent("2");
	});

	it("updates a glyph and its color while retaining the configured Group type color", () => {
		configuration.modes[poolSurfaceKey("show", "group")] = "type";
		configuration.palette.group = "#228877";
		body.icon = "★";
		const view = render(<GroupStrip />);
		expect(shortcut().querySelector(".pool-card-icon")).toHaveTextContent("★");
		body = { ...body, color: "#77ddff", icon: "◆" };
		view.rerender(<GroupStrip />);
		expect(shortcut().querySelector(".pool-card-icon")).toHaveTextContent("◆");
		expect(shortcut()).toHaveStyle({
			"--pool-card-color": "#228877",
			"--pool-card-icon-color": "#77ddff",
		});
	});

	it("keeps a color-only stored empty Group distinct from an unused slot", () => {
		body = { ...body, fixtures: [] };
		const view = render(<GroupStrip viewOnly />);
		expect(shortcut()).toBeDisabled();
		expect(shortcut()).not.toHaveClass("empty");
		expect(shortcut()).toHaveTextContent("Group is empty");
		expect(shortcut().querySelector(".pool-card-color")).toHaveStyle({
			background: "#cc2255",
		});
		occupied = false;
		view.rerender(<GroupStrip viewOnly />);
		const unused = screen.getByRole("button", { name: /Empty/ });
		expect(unused).toHaveClass("empty");
		expect(unused.querySelector(".pool-card-media")).toBeNull();
		expect(unused.style.getPropertyValue("--pool-card-color")).toBe("");
	});

	it("leaves uncolored groups neutral in Individual mode and keeps the count visible", () => {
		body = { name: "Wash", fixtures: ["a", "b"] };
		render(<GroupStrip />);
		expect(shortcut().querySelector(".pool-card-media")).toBeNull();
		expect(shortcut()).toHaveStyle({ "--pool-card-color": "#89939e" });
		expect(shortcut()).toHaveTextContent("2 fixtures");
	});
});
