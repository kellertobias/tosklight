import { describe, expect, it, vi } from "vitest";
import { createIPhoneRemotesClient } from "./iphoneRemotes";
import type { ClientTransport } from "./transport";

describe("Control iPhone pairing", () => {
	it("encodes the invitation only in the QR and scopes long polls and cancellation to its identity", async () => {
		const id = crypto.randomUUID();
		const snapshot = {
			desk_id: crypto.randomUUID(), port: 25000, addresses: ["192.168.10.2", "10.0.0.2"],
			fingerprint: "f".repeat(64), invitation: "one-use", invitation_id: id,
			expires_at: 1850000000, devices: [{ id: "1", name: "Operator" }],
		};
		const request = vi.fn().mockResolvedValueOnce(snapshot).mockResolvedValue({ ...snapshot, invitation: null });
		const remote = createIPhoneRemotesClient({ request } as unknown as ClientTransport);
		const opened = await remote.update({ type: "open" }, id);
		expect(JSON.parse(opened.qr!)).toEqual({
			version: 1, desk_id: snapshot.desk_id, port: 25000, addresses: snapshot.addresses,
			fingerprint: snapshot.fingerprint, invitation: "one-use",
		});
		expect(opened.expiresAt).toBe(1850000000000);
		const { signal } = new AbortController();
		expect((await remote.snapshot(signal, id)).qr).toBeNull();
		expect(request.mock.calls[1]).toEqual([
			"/api/v2/iphone-remotes?wait_for=" + id, { signal, cache: "no-store" },
		]);
		await remote.update({ type: "cancel", id });
		await remote.update({ type: "revoke", id: "1" });
		const bodies = request.mock.calls.filter(([url]) => url.endsWith("/update")).map(([url, init]) => {
			expect(url).toBe("/api/v2/iphone-remotes/update");
			expect(init.method).toBe("POST");
			expect(init.cache).toBe("no-store");
			return JSON.parse(init.body);
		});
		expect(bodies.map(({ action }) => action)).toEqual([
			{ type: "open" }, { type: "cancel", id }, { type: "revoke", id: "1" },
		]);
		expect(bodies[0].request_id).toBe(id);
		expect(new Set(bodies.map(({ request_id }) => request_id)).size).toBe(3);
		expect(JSON.stringify(request.mock.calls)).not.toContain("one-use");
	});
});
