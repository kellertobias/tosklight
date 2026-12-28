import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeskLockState } from "../../api/types/desk";
import { equalDeskLock } from "../../features/deskLock/store";
import { DeskLockOverlay } from "./DeskLockOverlay";

const mocks = vi.hoisted(() => ({
	unlockDesk: vi.fn(),
	deskLock: {} as DeskLockState,
}));
vi.mock("../../features/deskLock/DeskLockState", () => ({
	useDeskLock: () => mocks.deskLock,
}));
vi.mock("../../features/deskLock/DeskLockActionsProvider", () => ({
	useDeskLockActions: () => ({ unlockDesk: mocks.unlockDesk }),
}));

const type = (value: string) => fireEvent.change(screen.getByLabelText("PIN"), { target: { value } });
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("DeskLockOverlay", () => {
	afterEach(cleanup);
	beforeEach(() => {
		mocks.unlockDesk.mockReset().mockResolvedValue(false);
		mocks.deskLock = { locked: true, message: "Call the operator", wallpaper: null, unlock_mode: "pin", pin_length: 4 };
	});

	it("focuses a masked field, checks once on the final digit and resets on failure", async () => {
		render(<DeskLockOverlay />);
		expect(screen.getByRole("dialog", { name: "Desk locked" })).toHaveTextContent("Call the operator");
		const field = screen.getByLabelText("PIN");
		expect(field).toHaveFocus();
		expect(field).toHaveAttribute("type", "password");
		type("12ab3");
		fireEvent.keyDown(field, { key: "Enter" });
		expect(mocks.unlockDesk).not.toHaveBeenCalled();
		type("1234");
		fireEvent.keyDown(field, { key: "Enter" });
		tap("5");
		expect(mocks.unlockDesk).toHaveBeenCalledExactlyOnceWith("1234");
		expect(await screen.findByText("Incorrect PIN")).toBeInTheDocument();
		expect(field).toHaveValue("");
		expect(field).toHaveFocus();
	});

	it("uses the configured length and preserves leading zeroes on the visible keypad", async () => {
		const next = { ...mocks.deskLock, pin_length: 6 };
		expect(equalDeskLock(mocks.deskLock, next)).toBe(false);
		mocks.deskLock = next;
		mocks.unlockDesk.mockResolvedValue(true);
		render(<DeskLockOverlay />);
		tap("3");
		tap("Clear");
		for (const key of "00129") tap(key);
		tap("Backspace");
		tap("3");
		expect(mocks.unlockDesk).not.toHaveBeenCalled();
		tap("4");
		expect(mocks.unlockDesk).toHaveBeenCalledExactlyOnceWith("001234");
		await waitFor(() => expect(screen.getByLabelText("PIN")).toHaveValue(""));
	});

	it("drops partial input on another screen's unlock", () => {
		const { rerender } = render(<DeskLockOverlay />);
		type("123");
		mocks.deskLock.locked = false;
		rerender(<DeskLockOverlay />);
		mocks.deskLock.locked = true;
		rerender(<DeskLockOverlay />);
		expect(screen.getByLabelText("PIN")).toHaveValue("");
	});

	it("supports a legacy PIN of unknown length without guessing shorter prefixes", async () => {
		delete mocks.deskLock.pin_length;
		render(<DeskLockOverlay />);
		type("012345");
		expect(mocks.unlockDesk).not.toHaveBeenCalled();
		tap("Unlock Desk");
		expect(mocks.unlockDesk).toHaveBeenCalledExactlyOnceWith("012345");
		await screen.findByText("Incorrect PIN");
	});

	it("keeps the single button for desks without a PIN", () => {
		mocks.deskLock.unlock_mode = "button";
		render(<DeskLockOverlay />);
		expect(screen.queryByLabelText("PIN")).toBeNull();
		tap("Unlock Desk");
		expect(mocks.unlockDesk).toHaveBeenCalledExactlyOnceWith();
	});
});
