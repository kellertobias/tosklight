import { describe, expect, it } from "vitest";
import { normalizePath, ROUTES } from "./routes";

describe("routing", () => {
	it("recognizes every declared route, with or without a trailing slash", () => {
		for (const route of ROUTES) {
			expect(normalizePath(route.path)).toBe(route.path);
			expect(normalizePath(`${route.path}/`)).toBe(route.path);
		}
	});

	it("sends an unknown path to Playback rather than to a blank page", () => {
		expect(normalizePath("/not-a-page")).toBe("/");
		expect(normalizePath("")).toBe("/");
	});

	it("keeps the retired page URLs reachable through the new information architecture", () => {
		expect(normalizePath("/media")).toBe("/");
		expect(normalizePath("/layers")).toBe("/");
		expect(normalizePath("/dmx")).toBe("/dmx");
		expect(normalizePath("/logs")).toBe("/settings");
	});

	it("exposes the production routes in operator order", () => {
		expect(ROUTES.map((route) => route.label)).toEqual([
			"Playback",
			"Library",
			"Playlists",
			"Presentations",
			"Schedule",
			"Visualizers",
			"Text",
			"Effects",
			"Models",
			"Audio",
			"Diagnostics",
			"Pixel Map",
			"Settings",
		]);
	});
});
