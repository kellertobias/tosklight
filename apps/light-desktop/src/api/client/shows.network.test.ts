import { describe, expect, it, vi } from "vitest";
import { ShowApiClient } from "./shows";
import type { ClientTransport } from "./transport";

describe("ShowApiClient network catalog", () => {
	it("keeps menu identity across authenticated actions and cancels the long poll on close", async () => {
		const request = vi.fn().mockResolvedValue({ result: { type: "show_menu", requests: [] } });
		const { networkShowMenu } = new ShowApiClient({ request } as unknown as ClientTransport);
		const menuId = crypto.randomUUID();
		const requestId = crypto.randomUUID();
		const { signal } = new AbortController();
		await networkShowMenu.announce(menuId, true);
		request.mockResolvedValueOnce({ requests: [{ request_id: requestId }] });
		expect(await networkShowMenu.wait(menuId, signal)).toEqual([{ request_id: requestId }]);
		expect(request).toHaveBeenNthCalledWith(2, `/api/v2/shows/network/requests?menu_id=${menuId}`, { signal, cache: "no-store" });
		await networkShowMenu.answer(menuId, requestId, false);
		await networkShowMenu.announce(menuId, false);
		const actions = request.mock.calls.filter(([url]) => url === "/api/v2/shows").map(([, init]) => JSON.parse(init.body));
		expect(actions.map(({ action }) => action)).toEqual([
			{ type: "show_menu", menu_id: menuId, open: true },
			{ type: "answer_show_request", menu_id: menuId, request_id: requestId, approve: false },
			{ type: "show_menu", menu_id: menuId, open: false },
		]);
		expect(new Set(actions.map(({ request_id }) => request_id)).size).toBe(3);
	});

	it("maps discovered show revisions into the application model", async () => {
		const request = vi.fn().mockResolvedValue({
			browsing: true,
			peers: [{
				instance: "desk-a",
				name: "Touring desk",
				address: "10.0.0.4",
				role: "desk",
				error: null,
				shows: [{
					id: "show-a",
					name: "Act One",
					updated_at: null,
					revisions: [{
						show_id: "show-a",
						revision: 2,
						name: "Opening",
						created_at: "2026-09-27T12:00:00Z",
					}],
				}],
			}],
		});
		const client = new ShowApiClient({ request } as unknown as ClientTransport);

		const catalog = await client.networkShows();
		expect(request).toHaveBeenCalledWith("/api/v2/shows/network");
		expect(catalog.peers[0].shows[0].revisions[0]).toEqual({
			show_id: "show-a",
			revision: 2,
			name: "Opening",
			created_at: "2026-09-27T12:00:00Z",
		});
	});
});
