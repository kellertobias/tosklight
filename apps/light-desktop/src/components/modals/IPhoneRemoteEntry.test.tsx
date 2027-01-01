import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RemoteStatus } from "../../api/client/iphoneRemotes";
import { IPhoneRemoteEntry } from "./IPhoneRemoteEntry";

function deferred() {
	let resolve!: (value: RemoteStatus) => void;
	const promise = new Promise<RemoteStatus>((accept) => { resolve = accept; });
	return { promise, resolve };
}

const empty: RemoteStatus = { devices: [], invitationId: null, qr: null, expiresAt: null };
const paired = { ...empty, devices: [{ name: "Deck left", id: "phone" }] };
function pending(id: string) {
	return { ...empty, qr: "private-invitation", expiresAt: Date.now() + 120000, invitationId: id };
}
function desk() {
	const wait = deferred();
	const remote = {
		snapshot: vi.fn().mockResolvedValueOnce(empty).mockReturnValue(wait.promise),
		update: vi.fn(async (action, id) => action.type === "open" ? pending(id) : empty),
	};
	const view = render(<IPhoneRemoteEntry remote={remote} />);
	fireEvent.click(screen.getByRole("button", { name: "Connect Remote" }));
	return { wait, remote, view };
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("Connect Remote", () => {
	it("hides a consumed invitation, names the new device and requires confirmation to revoke", async () => {
		const { wait, remote, view } = desk();
		fireEvent.click(await screen.findByRole("button", { name: "Pair Remote" }));
		await screen.findByRole("img", { name: "Remote pairing code" });
		await act(async () => wait.resolve(paired));
		expect(screen.queryByRole("img")).toBeNull();
		expect(screen.getByText("Deck left paired.")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Revoke Deck left" }));
		expect(remote.update).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole("button", { name: "Revoke access" }));
		await screen.findByText("Access revoked.");
		expect(screen.queryByText("Deck left")).toBeNull();
		expect(remote.update).toHaveBeenLastCalledWith({ type: "revoke", id: "phone" }, expect.any(String));
		view.unmount();
		await act(async () => {});
		expect(remote.update).toHaveBeenCalledTimes(2);
	});

	it("cancels a late open by its original ID even if the dialog has already closed", async () => {
		const { remote } = desk();
		const open = deferred();
		remote.update.mockReturnValueOnce(open.promise);
		fireEvent.click(await screen.findByRole("button", { name: "Pair Remote" }));
		const id = remote.update.mock.calls[0][1];
		fireEvent.click(screen.getByRole("button", { name: "Close remote pairing" }));
		expect(remote.update).toHaveBeenCalledTimes(1);
		await act(async () => open.resolve(pending(id)));
		expect(remote.update).toHaveBeenLastCalledWith({ type: "cancel", id });
		expect(screen.queryByRole("img")).toBeNull();
	});

	it("removes the QR on expiry even if the long poll is interrupted", async () => {
		const { remote } = desk();
		remote.snapshot.mockRejectedValueOnce(new Error("Connection interrupted"));
		const pair = await screen.findByRole("button", { name: "Pair Remote" });
		vi.useFakeTimers();
		await act(async () => { fireEvent.click(pair); });
		expect(screen.getByRole("img", { name: "Remote pairing code" })).toBeVisible();
		expect(screen.getByRole("alert")).toHaveTextContent("Connection interrupted");
		await act(async () => { await vi.advanceTimersByTimeAsync(121000); });
		expect(screen.queryByRole("img")).toBeNull();
		expect(screen.getByText(/Code expired/)).toBeVisible();
	});
});
