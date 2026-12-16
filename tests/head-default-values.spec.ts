import type { Page } from "@playwright/test";
import { expect, test } from "./bench/core/fixtures";
import type { ApiDriver } from "./bench/core/api";
import {
	angles, arrangeRig, clearProgrammer, colorEdit, programColor,
	programmerValues, requireSemanticFamilies, select, setEach, SPOT, undo,
} from "./bench/dynamics/intentFrameScenario";
import { expectAngles, poseAfter } from "./bench/dynamics/intentFrameOutput";

async function programmer(api: ApiDriver) {
	const values = await api.request<{ projection: unknown }>("GET", "/api/v2/programmer/values/snapshot");
	const interaction = await api.request<{ projection: { selection: unknown } }>("GET", "/api/v2/programming-interaction/snapshot");
	return {
		values: values.projection,
		selection: interaction.projection.selection,
	};
}

// Typed values contain f32 fields; an object snapshot may print their full f64 JSON expansion.
function float32(value: unknown): unknown {
	return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "number" ? Math.fround(item) : item));
}

async function openDefaults(page: Page, family: string, recordKey: "touch" | "keyboard" = "touch") {
	if (recordKey === "keyboard") await page.keyboard.press("End");
	else await page.getByRole("button", { name: "REC", exact: true }).click();
	await page.getByRole("button", { name: new RegExp(`^${family}(?: \\d+ of \\d+)?$`) }).click();
	const dialog = page.getByRole("dialog", { name: `${family} defaults`, exact: true });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByText("Apply to 2 selected heads.")).toBeVisible();
	return dialog;
}

// docs/testing/46-head-default-values.md: the literal REC/family/confirmation path,
// including consecutive stores from one look and explicit operator Clear afterwards.
test("@ui HEAD-DEFAULTS-001 records Position and Color without clearing the Programmer", async ({ api, bench, desk, page }, testInfo) => {
	test.setTimeout(60_000);
	const rig = await arrangeRig(api, "head defaults", [
		{ number: 1, address: "1.1", ...SPOT },
		{ number: 2, address: "1.21", ...SPOT },
		{ number: 3, address: "1.41", ...SPOT },
	]);
	const heads = [rig.ids[1], rig.ids[2]];
	await requireSemanticFamilies(api, heads);
	await select(api, rig, heads);
	await setEach(api, [heads[0]], "position", angles(35, 20));
	await setEach(api, [heads[1]], "position", angles(-25, 45));
	await programColor(api, heads, [colorEdit("hue", 300), colorEdit("saturation", 1)]);
	await desk.open(bench.baseUrl);
	await desk.openFixtures();
	const before = await programmer(api);
	const color = await programmerValues(api, "color");

	for (const family of ["Position", "Color"]) {
		const dialog = await openDefaults(page, family);
		if (family === "Position") await page.screenshot({ path: testInfo.outputPath("position-defaults.png") });
		await dialog.getByRole("button", { name: "Overwrite Default", exact: true }).click();
		await expect(dialog).toBeHidden();
		expect(await programmer(api), `${family} recording preserves all programming and selection`).toEqual(before);
	}
	const stored = await api.showObject<{ values: Record<string, Record<string, unknown>> }>(rig.showId, "fixture_defaults", "main");
	expect(Object.keys(stored!.body.values).sort()).toEqual([...heads].sort());
	for (const value of color) expect(float32(stored!.body.values[value.fixture_id].color)).toEqual(float32(value.value));

	// Cancel neither stores another value nor clears the live look.
	const cancelled = await openDefaults(page, "Position", "keyboard");
	await cancelled.getByRole("button", { name: "Cancel", exact: true }).click();
	expect(await programmer(api)).toEqual(before);
	expect(await api.showObject(rig.showId, "fixture_defaults", "main")).toEqual(stored);

	await page.getByRole("button", { name: "CLR", exact: true }).click();
	await page.getByRole("button", { name: "CLR", exact: true }).click();
	await expect.poll(() => programmerValues(api)).toEqual([]);
	expectAngles(await poseAfter(api, bench, heads[0]), 35, 20, "first head default");
	expectAngles(await poseAfter(api, bench, heads[1]), -25, 45, "second head default");
	expectAngles(await poseAfter(api, bench, rig.ids[3]), 0, 0, "untouched head");

	// Reset remains available without static values and affects only its family.
	await select(api, rig, heads);
	const empty = await programmer(api);
	const reset = await openDefaults(page, "Position");
	await expect(reset.getByRole("button", { name: "Overwrite Default", exact: true })).toBeDisabled();
	await reset.getByRole("button", { name: "Reset to Built-in Default", exact: true }).click();
	await expect(reset).toBeHidden();
	expect(await programmer(api)).toEqual(empty);
	expectAngles(await poseAfter(api, bench, heads[0]), 0, 0, "reset default");
	const afterReset = await api.showObject<{ values: Record<string, Record<string, unknown>> }>(rig.showId, "fixture_defaults", "main");
	for (const head of heads) {
		expect(afterReset!.body.values[head].position).toBeUndefined();
		expect(afterReset!.body.values[head].color).toEqual(stored!.body.values[head].color);
	}
	await undo(api, rig);
	expectAngles(await poseAfter(api, bench, heads[0]), 35, 20, "Undo restores default");
	await clearProgrammer(api, rig);
});

test("@api HEAD-DEFAULTS-002 persists authored defaults through server restart", async ({ api, bench }) => {
	const rig = await arrangeRig(api, "default restart", [{ number: 1, address: "1.1", ...SPOT }]);
	await select(api, rig, [rig.ids[1]]);
	await setEach(api, [rig.ids[1]], "position", angles(32, -18));
	await programColor(api, [rig.ids[1]], [colorEdit("hue", 300), colorEdit("saturation", 1)]);
	const capture = await api.request<{ capture_id: string }>("POST", "/api/v2/fixture-defaults/preview", { family: "Position" });
	const update = { request_id: crypto.randomUUID(), capture_id: capture.capture_id, operation: "overwrite" };
	const before = await programmer(api);
	const first = await api.request<{ object: unknown }>("POST", "/api/v2/fixture-defaults/update", update);
	const replay = await api.request<{ object: unknown; replayed: boolean }>("POST", "/api/v2/fixture-defaults/update", update);
	expect(replay.object, "retry returns the original commit").toEqual(first.object);
	expect(replay.replayed).toBe(true);
	expect(await programmer(api)).toEqual(before);
	const colorCapture = await api.request<{ capture_id: string }>("POST", "/api/v2/fixture-defaults/preview", { family: "Color" });
	await api.request("POST", "/api/v2/fixture-defaults/update", {
		request_id: crypto.randomUUID(), capture_id: colorCapture.capture_id, operation: "overwrite",
	});
	expect(await programmer(api)).toEqual(before);
	await clearProgrammer(api, rig);
	expectAngles(await poseAfter(api, bench, rig.ids[1]), 32, -18, "live show default before restart");
	for (const [id, protocol, port, universe] of [
		["artnet", "art_net", bench.artnet.port, 1],
		["sacn", "sacn", bench.sacn.port, 101],
	] as const) {
		await api.seedShowObject(rig.showId, "route", id, {
			protocol, logical_universe: 1, destination_universe: universe,
			destination: `127.0.0.1:${port}`, enabled: true, minimum_slots: 512,
		});
	}
	const saved = await api.showObject(rig.showId, "fixture_defaults", "main");
	await bench.restart();
	await api.login();
	await api.openShow(rig.showId, { transition: "hold_current" });
	expect(await api.showObject(rig.showId, "fixture_defaults", "main")).toEqual(saved);
	const artnetMark = bench.artnet.mark();
	const sacnMark = bench.sacn.mark();
	expectAngles(await poseAfter(api, bench, rig.ids[1]), 32, -18, "reopened show default");
	const frame = await bench.tick(25);
	const slots = frame.universes.find((universe) => universe.universe === 1)!.slots;
	const [artnet, sacn] = await Promise.all([
		bench.artnet.nextAfter(artnetMark, "artnet", 1),
		bench.sacn.nextAfter(sacnMark, "sacn", 101),
	]);
	expect([...artnet.slots]).toEqual(slots);
	expect([...sacn.slots]).toEqual(slots);
});
