import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { ModalFrame } from "@tosklight/ui/modals";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HighlightState } from "../../api/types";
import { HighlightControls, highlightStatusLabel } from "./HighlightControls";

const offState: HighlightState = {
	active: false,
	mode: "selection",
	output_enabled: false,
	capture_only: false,
	remembered: [],
	active_index: null,
	active_fixture: null,
	can_previous: false,
	can_next: false,
};

const fixtures = [
	{ fixture_id: "fixture-a", number: 101, name: "Stage Left" },
	{ fixture_id: "fixture-b", number: 102, name: "Centre Spot" },
	{ fixture_id: "fixture-c", number: 103, name: "Stage Right" },
];

const server = {
	highlight: offState as HighlightState | null,
	highlightError: null as string | null,
	highlightAction: vi.fn().mockResolvedValue(true),
	dismissHighlightError: vi.fn(),
	selectedFixtures: [] as string[],
	patch: { fixtures: [] },
	session: { user: { id: "operator-a" } },
	shiftArmed: false,
	hardware: false,
	dispatch: vi.fn(),
};

vi.mock("../../api/ServerContext", () => ({ useServer: () => server }));
vi.mock("../../features/highlight/HighlightState", async (importOriginal) => ({
	...(await importOriginal<object>()),
	useHighlightSnapshot: () => server.highlight,
	useHighlightErrorMessage: () => server.highlightError,
	useHighlightActions: () => ({
		highlightAction: server.highlightAction,
		dismissHighlightError: server.dismissHighlightError,
	}),
}));
vi.mock("../../features/deskSnapshot/DeskSnapshotState", () => ({
	useSessionSnapshot: () => server.session,
	useHardwareConnected: () => server.hardware,
}));
vi.mock("../../state/AppContext", () => ({
	useOptionalApp: () => ({
		state: { shiftArmed: server.shiftArmed },
		dispatch: server.dispatch,
	}),
}));

afterEach(() => {
	cleanup();
	server.highlight = { ...offState, remembered: [] };
	server.highlightError = null;
	server.highlightAction.mockReset().mockResolvedValue(true);
	server.dismissHighlightError.mockReset();
	server.shiftArmed = false;
	server.hardware = false;
	server.dispatch.mockReset();
	server.selectedFixtures = [];
});

describe("HighlightControls keypad actions", () => {
	it("renders only the four corrected keypad labels and routes active ALL to restoration", async () => {
		server.highlight = {
			...offState,
			active: true,
			remembered: fixtures,
			can_previous: true,
			can_next: true,
		};
		render(<HighlightControls />);

		const controls = screen.getByRole("region", {
			name: "Highlight and selection stepping",
		});
		expect(
			[...controls.querySelectorAll("button")].map(
				(button) => button.textContent,
			),
		).toEqual(["HIGH", "PREV", "NEXT", "ALL"]);
		expect(
			[...controls.querySelectorAll("[data-keypad-key]")].map((button) =>
				button.getAttribute("data-keypad-key"),
			),
		).toEqual(["HIGH", "PREV", "NEXT", "ALL"]);
		expect(
			screen.getByRole("button", { name: "Turn Highlight off" }),
		).toHaveTextContent(/^HIGH$/);
		expect(screen.queryByText(/capture/i)).not.toBeInTheDocument();

		fireEvent.click(
			screen.getByRole("button", { name: "Restore complete selection" }),
		);
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenCalledWith("all"),
		);
	});

	it("sends explicit On and Off actions and lights HIGH from active state alone", async () => {
		const { rerender } = render(<HighlightControls />);
		const high = () => screen.getByRole("button", { name: /Turn Highlight/ });
		expect(high()).toHaveClass("highlight-off");
		expect(high()).not.toHaveClass("highlight-armed");

		fireEvent.click(high());
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenCalledWith("on"),
		);

		server.highlightAction.mockClear();
		server.highlight = {
			...offState,
			active: true,
			output_enabled: false,
			capture_only: true,
		};
		rerender(<HighlightControls />);
		expect(high()).toHaveClass("highlight-armed");
		expect(high()).toHaveTextContent(/^HIGH$/);
		expect(high()).not.toHaveTextContent(/suppressed|empty|selection/i);
		fireEvent.click(high());

		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenCalledWith("off"),
		);
	});

	it("keeps PREV and NEXT available at the ends so authoritative stepping can wrap", async () => {
		server.highlight = {
			...offState,
			active: true,
			mode: "step",
			remembered: fixtures,
			active_index: 2,
			active_fixture: fixtures[2],
			can_previous: true,
			can_next: true,
		};
		const { rerender } = render(<HighlightControls />);

		expect(
			screen.getByRole("button", { name: "Next selection item" }),
		).toBeEnabled();
		fireEvent.click(
			screen.getByRole("button", { name: "Next selection item" }),
		);
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenCalledWith("next"),
		);

		server.highlightAction.mockClear();
		server.highlight = {
			...server.highlight,
			active_index: 0,
			active_fixture: fixtures[0],
		};
		rerender(<HighlightControls />);
		expect(
			screen.getByRole("button", { name: "Previous selection item" }),
		).toBeEnabled();
		fireEvent.click(
			screen.getByRole("button", { name: "Previous selection item" }),
		);
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenCalledWith("previous"),
		);
	});

	it("steps and restores the selection without turning on HIGH", async () => {
		server.highlight = {
			...offState,
			remembered: fixtures,
			can_previous: true,
			can_next: true,
		};
		const { rerender } = render(<HighlightControls />);
		fireEvent.click(screen.getByRole("button", { name: "Next selection item" }));
		await waitFor(() => expect(server.highlightAction).toHaveBeenCalledWith("next"));

		server.highlight = {
			...server.highlight,
			mode: "step",
			active_index: 0,
			active_fixture: fixtures[0],
		};
		rerender(<HighlightControls />);
		fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
		await waitFor(() => expect(server.highlightAction).toHaveBeenCalledWith("previous"));
		fireEvent.click(screen.getByRole("button", { name: "Restore complete selection" }));
		await waitFor(() => expect(server.highlightAction.mock.calls).toEqual([
			["next"], ["previous"], ["all"],
		]));
		expect(screen.getByRole("button", { name: "Turn Highlight on" })).toHaveAttribute(
			"aria-pressed", "false",
		);
	});

	it("keeps selection keys disabled without a step source", () => {
		server.highlight = offState;
		render(<HighlightControls />);

		for (const name of [
			"Previous selection item",
			"Next selection item",
			"Restore complete selection",
		]) {
			expect(screen.getByRole("button", { name })).toBeDisabled();
		}
	});
});

describe("HighlightControls shortcuts", () => {
	it("binds Alt+H, Alt+A, and Alt+Left/Right while removing Alt+C", async () => {
		server.highlight = {
			...offState,
			active: true,
			remembered: fixtures,
			can_previous: true,
			can_next: true,
		};
		render(<HighlightControls />);

		fireEvent.keyDown(window, { key: "a", altKey: true });
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenLastCalledWith("all"),
		);
		server.highlightAction.mockClear();

		fireEvent.keyDown(window, { key: "c", altKey: true });
		expect(server.highlightAction).not.toHaveBeenCalled();

		fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenLastCalledWith("next"),
		);
		server.highlightAction.mockClear();

		fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenLastCalledWith("previous"),
		);
		server.highlightAction.mockClear();

		fireEvent.keyDown(window, { key: "h", altKey: true });
		await waitFor(() =>
			expect(server.highlightAction).toHaveBeenLastCalledWith("toggle"),
		);
		server.highlightAction.mockClear();
		fireEvent.keyDown(window, {
			key: "ArrowRight",
			altKey: true,
			repeat: true,
		});
		expect(server.highlightAction).not.toHaveBeenCalled();
	});

	it("keeps ownership errors outside the lit HIGH key", () => {
		server.highlight = {
			...offState,
			active: true,
			mode: "step",
			output_enabled: false,
			capture_only: true,
			remembered: fixtures,
			active_index: 0,
			active_fixture: fixtures[0],
			can_previous: true,
			can_next: true,
			message: "Blind mode",
		};
		server.highlightError = "Highlight is controlled by Focus operator.";
		const { container } = render(<HighlightControls />);

		const high = screen.getByRole("button", { name: "Turn Highlight off" });
		expect(high).toHaveClass("highlight-armed");
		expect(high).toHaveTextContent(/^HIGH$/);
		const alert = screen.getByRole("alert");
		expect(alert).toHaveAttribute("data-highlight-error-alert");
		expect(alert).toHaveTextContent(
			"Highlight is controlled by Focus operator",
		);
		expect(alert.parentElement).toBe(document.body);
		expect(container.contains(alert)).toBe(false);
		expect(screen.queryByLabelText("Highlight status")).not.toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("button", { name: "Dismiss Highlight error" }),
		);
		expect(server.dismissHighlightError).toHaveBeenCalledOnce();
	});
});

describe("HighlightControls shifted retired combinations", () => {
	it("leaves physical Shift+ALL/PREV/NEXT unassigned", () => {
		server.highlight = {
			...offState,
			active: true,
			remembered: fixtures,
			can_previous: true,
			can_next: true,
		};
		render(<HighlightControls />);

		for (const key of ["a", "ArrowLeft", "ArrowRight"]) {
			fireEvent.keyDown(window, { key, altKey: true, shiftKey: true });
		}
		expect(server.highlightAction).not.toHaveBeenCalled();
	});

	it("consumes latched Shift on ALL/PREV/NEXT without invoking Highlight", () => {
		server.shiftArmed = true;
		server.highlight = {
			...offState,
			active: true,
			remembered: fixtures,
			can_previous: true,
			can_next: true,
		};
		render(<HighlightControls />);

		for (const name of [
			"Restore complete selection",
			"Previous selection item",
			"Next selection item",
		]) {
			fireEvent.click(screen.getByRole("button", { name }));
		}
		expect(server.highlightAction).not.toHaveBeenCalled();
		expect(server.dispatch).toHaveBeenCalledWith({
			type: "SET_SHIFT_ARMED",
			value: false,
		});
	});
});

describe("highlightStatusLabel", () => {
	it("uses a zero-based server index only for display conversion", () => {
		expect(
			highlightStatusLabel({
				...offState,
				mode: "step",
				remembered: fixtures,
				active_index: 0,
				active_fixture: fixtures[0],
				can_next: true,
			}),
		).toBe("STEP 1/3 · Fixture 101 · Stage Left");
	});

	it("reports complete selection independently of HIGH state", () => {
		expect(highlightStatusLabel({ ...offState, remembered: fixtures })).toBe(
			"ALL · 3 selected",
		);
	});
});

it("keeps live Highlight shortcuts out of dialogs and external text editors", () => {
	server.highlight = { ...offState, active: true, can_next: true, can_previous: true };
	const { rerender } = render(
		<>
			<HighlightControls />
			<ModalFrame title="Edit" ariaLabel="Edit" onClose={() => undefined}>
				<input aria-label="name" />
			</ModalFrame>
		</>,
	);
	const editor = screen.getByRole("textbox");
	editor.focus();
	for (const key of ["h", "a", "ArrowLeft", "ArrowRight"]) {
		fireEvent.keyDown(editor, { key, altKey: true });
		fireEvent.keyDown(window, { key, altKey: true });
	}
	rerender(<><HighlightControls /><textarea /></>);
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "h", altKey: true });
	expect(server.highlightAction).not.toHaveBeenCalled();
	fireEvent.keyDown(window, { key: "h", altKey: true });
	expect(server.highlightAction).toHaveBeenCalledWith("toggle");
});

it("disables keyboard Highlight while hardware is attached", () => {
	server.hardware = true;
	render(<HighlightControls />);
	fireEvent.keyDown(window, { key: "h", altKey: true });
	expect(server.highlightAction).not.toHaveBeenCalled();
});
