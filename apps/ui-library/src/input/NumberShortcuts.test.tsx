import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InputModal } from "../common/controls/InputModal";
import { ModalProvider } from "../modals/ModalStack";
import { ModalNumberEditor } from "./ModalNumberEditor";

afterEach(cleanup);

function shortcutsButton() {
	return screen.getByRole("button", { name: "Shortcuts" });
}

function shortcutList() {
	return within(screen.getByRole("dialog", { name: "Keyboard shortcuts" }));
}

function location() {
	const onSubmit = vi.fn();
	const onClose = vi.fn();
	function Location() {
		const [value, setValue] = useState("13");
		return (
			<ModalNumberEditor
				title="Location X (meter)"
				ariaLabel="Location X"
				value={value}
				onChange={setValue}
				onSubmit={onSubmit}
				onClose={onClose}
				allowThrough
				beforeTitle={<button type="button">Grid</button>}
			/>
		);
	}
	render(<Location />, { wrapper: ModalProvider });
	return { onClose, onSubmit };
}

describe("numeric editor shortcuts", () => {
	it("reflects the active keypad, cursor controls and custom title actions", () => {
		location();
		expect(shortcutsButton().closest("header")).toBeTruthy();
		fireEvent.click(shortcutsButton());
		const list = shortcutList();
		for (const [label, shortcut] of [
			["ESC", "Escape"],
			["ENTER", "Enter"],
			["⌫", "Backspace"],
			["THRU", "ß"],
			["−", "-"],
			["+", "+"],
			[".", "."],
			["Move cursor left", "ArrowLeft"],
			["Move cursor right", "ArrowRight"],
			["Grid", "No shortcut"],
			["DIV", "No shortcut"],
			["AT", "No shortcut"],
			["Close", "Escape"],
			["0–9", "0–9"],
		]) {
			expect(
				list.getByText(label, { selector: "dt" }).nextElementSibling,
			).toHaveTextContent(shortcut);
		}
	});

	it("preserves the draft, caret and selection while help owns the keyboard", async () => {
		const user = userEvent.setup();
		const { onClose, onSubmit } = location();
		const value = screen.getByRole("textbox");
		await waitFor(() => expect(value).toHaveFocus());
		await user.keyboard("45{ArrowLeft}");
		await user.tab({ shift: true });
		await user.tab({ shift: true });
		expect(shortcutsButton()).toHaveFocus();
		await user.keyboard("{Enter}");
		expect(shortcutList().getByText("THRU")).toBeVisible();
		const shortcut = vi.fn();
		document.addEventListener("keydown", shortcut);
		try {
			await user.keyboard("9ß{ArrowLeft}{Backspace}{Enter}{Escape}");
			expect(shortcut).not.toHaveBeenCalled();
		} finally {
			document.removeEventListener("keydown", shortcut);
		}
		expect(
			screen.queryByRole("dialog", { name: "Keyboard shortcuts" }),
		).toBeNull();
		expect(onSubmit).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		expect(value).toHaveTextContent("45");
		await waitFor(() => expect(value).toHaveFocus());
		await user.keyboard("2{ArrowRight}ß6{Enter}");
		expect(onSubmit).toHaveBeenCalledExactlyOnceWith("425 THRU 6");
	});

	it("allows Space to open help and keeps Tab and a held Escape within the dialog", async () => {
		const user = userEvent.setup();
		const onClose = vi.fn();
		render(
			<ModalNumberEditor
				title="Zoom"
				ariaLabel="Zoom"
				value="10"
				onChange={vi.fn()}
				onSubmit={vi.fn()}
				onClose={onClose}
				onRelease={vi.fn()}
				beforeTitle={
					<button type="button" disabled>
						Extra
					</button>
				}
			/>,
			{ wrapper: ModalProvider },
		);
		shortcutsButton().focus();
		await user.keyboard(" ");
		const list = shortcutList();
		expect(list.getByText("Extra").nextElementSibling).toHaveTextContent(
			"Unavailable",
		);
		expect(list.getByText("Release").nextElementSibling).toHaveTextContent(
			"No shortcut",
		);
		const shortcuts = list.getByText("ESC").closest("dl");
		await waitFor(() => expect(shortcuts).toHaveFocus());
		await user.tab();
		expect(
			list.getByRole("button", { name: "Close keyboard shortcuts" }),
		).toHaveFocus();
		await user.tab({ shift: true });
		expect(shortcuts).toHaveFocus();
		await user.keyboard("{Escape}");
		fireEvent.keyDown(window, { key: "Escape", repeat: true });
		expect(onClose).not.toHaveBeenCalled();
		await user.keyboard("{Escape}");
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("hides unavailable numeric keys and restores the pending field after a touch", async () => {
		const user = userEvent.setup();
		const onCommit = vi.fn();
		const onCancel = vi.fn();
		render(
			<InputModal
				kind="number"
				label="Fixture ID"
				value="12"
				initialCaret={1}
				onCommit={onCommit}
				onCancel={onCancel}
			/>,
			{ wrapper: ModalProvider },
		);
		await user.pointer({ target: shortcutsButton(), keys: "[TouchA]" });
		const list = shortcutList();
		expect(list.queryByText("THRU")).toBeNull();
		expect(list.queryByText(".")).toBeNull();
		await user.click(
			list.getByRole("button", { name: "Close keyboard shortcuts" }),
		);
		expect(onCancel).not.toHaveBeenCalled();
		expect(onCommit).not.toHaveBeenCalled();
		await user.keyboard("3{Enter}");
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("132");
	});
});
