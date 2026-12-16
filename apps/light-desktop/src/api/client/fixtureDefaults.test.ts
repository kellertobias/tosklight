import { describe, expect, it, vi } from "vitest";
import { ProgrammingApiClient } from "./programming";
import type { LiveClientTransport } from "./transport";
import type { FixtureDefaultsPreview } from "../generated/light-wire";

describe("fixture defaults intents", () => {
	it("rejects a preview returned for a show other than the family click", async () => {
		const request = vi.fn().mockResolvedValue({
			capture_id: "11111111-1111-4111-8111-111111111111",
			show_id: "22222222-2222-4222-8222-222222222222",
			family: "Position",
			head_count: 2,
			value_count: 2,
			default_count: 0,
		});
		const api = new ProgrammingApiClient({
			request,
		} as unknown as LiveClientTransport);
		await expect(
			api.previewFixtureDefaults(
				"Position",
				"33333333-3333-4333-8333-333333333333",
			),
		).rejects.toThrow("$.show_id");
	});
	it("scopes confirmation to the captured show and preserves retry identity", async () => {
		const response = {
			capture_id: "11111111-1111-4111-8111-111111111111",
			show_id: "22222222-2222-4222-8222-222222222222",
			family: "Position",
			head_count: 2,
			value_count: 2,
			default_count: 0,
		};
		const request = vi.fn().mockResolvedValue(response);
		const api = new ProgrammingApiClient({
			request,
		} as unknown as LiveClientTransport);
		const capture = {
			capture_id: "capture-1",
			show_id: "show-1",
		} as FixtureDefaultsPreview;
		await api.previewFixtureDefaults("Position", response.show_id);
		expect(
			new Headers(request.mock.calls[0][1].headers).get("x-tosk-show"),
		).toBe(response.show_id);
		expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
			family: "Position",
		});
		for (let retry = 0; retry < 2; retry++)
			await api.updateFixtureDefaults(capture, "overwrite");
		const [first, second] = request.mock.calls.slice(1);
		expect(first[0]).toBe("/api/v2/fixture-defaults/update");
		expect(new Headers(first[1].headers).get("x-tosk-show")).toBe("show-1");
		expect(JSON.parse(first[1].body)).toEqual({
			capture_id: "capture-1",
			operation: "overwrite",
			request_id: "capture-1-overwrite",
		});
		expect(second[1].body).toBe(first[1].body);
	});
});
