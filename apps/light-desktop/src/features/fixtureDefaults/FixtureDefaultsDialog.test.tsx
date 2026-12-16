import "@testing-library/jest-dom/vitest";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModalProvider } from "@tosklight/ui/modals";
import { FixtureDefaultsDialog } from "./FixtureDefaultsDialog";
import { useFixtureDefaults } from "./useFixtureDefaults";

const mocks = vi.hoisted(() => ({
	dispatch: vi.fn(),
	replace: vi.fn().mockResolvedValue(true),
	reset: vi.fn(),
	preview: vi.fn(),
	update: vi.fn().mockResolvedValue(undefined),
	clear: vi.fn(),
}));
vi.mock("../../state/AppContext", () => ({
	useApp: () => ({ dispatch: mocks.dispatch }),
}));
vi.mock("../programmerActions/ProgrammerActionsContext", () => ({
	useProgrammerActions: () => ({
		previewFixtureDefaults: mocks.preview,
		updateFixtureDefaults: mocks.update,
		clearProgrammer: mocks.clear,
	}),
}));
vi.mock("../programmingInteraction/ProgrammingInteractionView", () => ({
	useProgrammingCommandLineActions: () => ({
		replace: mocks.replace,
		reset: mocks.reset,
	}),
}));
function Harness() {
	const c = useFixtureDefaults();
	return (
		<>
			<button onClick={() => void c.open("Position")}>Record Position</button>
			<button onClick={() => void c.open("Color")}>Record Color</button>
			<FixtureDefaultsDialog controller={c} />
		</>
	);
}
const capture = (family: string, value_count = 2) => ({
	capture_id: `${family}-capture`,
	family,
	head_count: 2,
	value_count,
	default_count: 0,
	show_id: "show-1",
});
beforeEach(() => {
	vi.clearAllMocks();
	mocks.preview.mockImplementation(async (family: string) => capture(family));
	mocks.update.mockResolvedValue(undefined);
});
afterEach(cleanup);
function renderDialog() {
	render(<Harness />, { wrapper: ModalProvider });
}

describe("record selected head defaults", () => {
	it("records Position then Color from one Programmer without clearing values or selection", async () => {
		renderDialog();
		for (const family of ["Position", "Color"]) {
			fireEvent.click(screen.getByText(`Record ${family}`));
			await screen.findByText("Apply to 2 selected heads.");
			fireEvent.click(
				screen.getByRole("button", { name: "Overwrite Default" }),
			);
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(mocks.update).toHaveBeenLastCalledWith(
				capture(family),
				"overwrite",
			);
		}
		expect(mocks.clear).not.toHaveBeenCalled();
		expect(mocks.dispatch.mock.calls).toEqual([
			[{ type: "SET_STORE_ARMED", value: false }],
			[{ type: "SET_STORE_ARMED", value: false }],
		]);
		expect(mocks.replace).toHaveBeenNthCalledWith(1, "RECORD DEFAULT POSITION");
		expect(mocks.replace).toHaveBeenNthCalledWith(2, "RECORD DEFAULT COLOR");
	});
	it("can reset with no programmed values and keeps Cancel mutation free", async () => {
		mocks.preview.mockImplementation(async (family: string) =>
			capture(family, 0),
		);
		renderDialog();
		fireEvent.click(screen.getByText("Record Position"));
		await screen.findByText("No programmed Position values to store.");
		expect(
			screen.getByRole("button", { name: "Overwrite Default" }),
		).toBeDisabled();
		fireEvent.click(
			screen.getByRole("button", { name: "Reset to Built-in Default" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(mocks.update).toHaveBeenCalledWith(capture("Position", 0), "reset");
		fireEvent.click(screen.getByText("Record Color"));
		await screen.findByText("No programmed Color values to store.");
		fireEvent.click(
			screen.getByRole("button", { name: "Cancel" }),
		);
		expect(mocks.update).toHaveBeenCalledTimes(1);
		expect(mocks.clear).not.toHaveBeenCalled();
	});
	it("shows a failed confirmation and preserves the captured scope for retry", async () => {
		mocks.update.mockRejectedValueOnce(new Error("The active show changed"));
		renderDialog();
		fireEvent.click(screen.getByText("Record Position"));
		await screen.findByText("Apply to 2 selected heads.");
		fireEvent.click(screen.getByRole("button", { name: "Overwrite Default" }));
		await screen.findByRole("alert");
		expect(
			screen.getByRole("dialog", { name: "Position defaults" }),
		).toBeVisible();
		expect(mocks.clear).not.toHaveBeenCalled();
	});
});
