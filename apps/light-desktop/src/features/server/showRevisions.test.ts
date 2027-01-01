import { describe, expect, it, vi } from "vitest";
import { ShowApiClient } from "../../api/client/shows";
import type { BootstrapSnapshot, ShowEntry } from "../../api/types";
import { equalActiveShow } from "../deskSnapshot/selectors";
import type { ServerController } from "./model";
import { createShowRevisionActions } from "./showRevisions";

const active: ShowEntry = {
	id: "tour",
	name: "Tour",
	path: "tour.show",
	updated_at: "2026-07-07T10:00:00Z",
	revision: 40,
	file_revision: 3,
	version_history: {
		created_with: "1.1.0",
		file_version: "1.1.0",
		last_saved_with: "1.1.0",
		saved_with: ["1.1.0"],
	},
};
const history = {
	created_with: "1.1.0",
	file_version: "1.2.0",
	last_saved_with: "1.2.0",
	saved_with: ["1.1.0", "1.2.0"],
};
const revisions = [{ show_id: active.id, name: "Rehearsal", revision: 6, created_at: active.updated_at }];
const library = { ...active, name: "Library name", revision: 50, file_revision: 5, version_history: history, revisions };

function controller(shows: unknown[]) {
	const request = vi.fn().mockResolvedValue({ shows });
	const bootstrap = { active_show: active, hardware_connected: false } as BootstrapSnapshot;
	let current = bootstrap;
	const actions = createShowRevisionActions({
		api: { shows: new ShowApiClient({ request, blob: vi.fn(), absoluteUrl: vi.fn() }) },
		bootstrap,
		setError: vi.fn(),
		setBootstrap: (update: (value: BootstrapSnapshot) => BootstrapSnapshot) => { current = update(current); },
	} as unknown as ServerController);
	return {
		read: actions.listShowRevisions,
		request,
		state: () => current,
		install: (next: BootstrapSnapshot) => { current = next; },
	};
}

describe("Show menu file metadata", () => {
	it("refreshes only the current file facts from the same request as the named revisions", async () => {
		const desk = controller([{ ...library, id: "other", revisions: [] }, library]);
		const read = desk.read(active.id);
		desk.install({ ...desk.state(), hardware_connected: true });
		expect(await read).toEqual(revisions);
		expect(desk.request).toHaveBeenCalledTimes(1);
		expect(desk.request).toHaveBeenCalledWith("/api/v2/shows");
		expect(desk.state()).toEqual({
			hardware_connected: true,
			active_show: { ...active, file_revision: 5, version_history: history },
		});
	});

	it("retains the active file when a read is superseded, another file opens or a newer save lands", async () => {
		const desk = controller([library]);
		const original = desk.state();
		await desk.read(active.id, { isCurrent: () => false });
		expect(desk.state()).toBe(original);
		for (const newer of [{ ...active, id: "other" }, { ...active, file_revision: 7 }]) {
			desk.install(original);
			const read = desk.read(active.id);
			const updated = { ...original, active_show: newer };
			desk.install(updated);
			await read;
			expect(desk.state()).toBe(updated);
		}
	});

	it("keeps known facts on older, missing and unchanged library entries", async () => {
		for (const shows of [
			[],
			[{ ...library, file_revision: 2 }],
			[{ id: active.id, revisions }],
			[{ ...structuredClone(active), revisions }],
		]) {
			const desk = controller(shows);
			const original = desk.state();
			await desk.read(active.id);
			expect(desk.state()).toBe(original);
		}
	});

	it("detects file revisions and version history independently of library revision", () => {
		expect(equalActiveShow(active, structuredClone(active))).toBe(true);
		expect(equalActiveShow(active, { ...active, file_revision: 4 })).toBe(false);
		expect(equalActiveShow(active, { ...active, version_history: history })).toBe(false);
		expect(equalActiveShow(library, { ...library, version_history: { ...history, saved_with: ["1.1.1", "1.2.0"] } })).toBe(false);
	});
});
