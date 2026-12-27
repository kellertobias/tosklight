import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./bench/core/fixtures";

const normal = { width: 1600, height: 1000 };
const short = { width: 1024, height: 540 };
const button = (parent: Locator | Page, name: string) =>
	parent.getByRole("button", { name, exact: true });

async function flushTitle(frame: Locator) {
	await expect(frame).toBeVisible();
	const edges = await frame.evaluate((frame) => {
		const box = frame.getBoundingClientRect();
		const title = frame.querySelector(":scope > .ui-modal-titlebar")!;
		const rect = title.getBoundingClientRect();
		const close = title
			.querySelector(".ui-modal-title-close")!
			.getBoundingClientRect();
		return [
			rect.top - box.top - frame.clientTop,
			rect.left - box.left - frame.clientLeft,
			rect.right - box.left - frame.clientLeft - frame.clientWidth,
			parseFloat(getComputedStyle(title).borderTopLeftRadius),
			Math.max(0, close.right - rect.right, close.bottom - rect.bottom),
		].map((n) => (Math.abs(n) < 1 ? 0 : n));
	});
	expect(edges).toEqual([0, 0, 0, 0, 0]);
}

test("Show title meets the frame before and after scrolling @ui", async ({
	page,
	desk,
	bench,
}) => {
	await desk.enableControllableDesktop();
	await desk.open(bench.baseUrl);
	await page.getByRole("button", { name: /Open show menu/ }).click();
	const menu = page.getByRole("dialog", { name: "Show", exact: true });
	await expect(button(menu, "Add Screen")).toBeVisible();
	await expect(button(menu, "Desk Status")).toBeVisible();
	await flushTitle(menu);
	await page.setViewportSize({ width: 910, height: 420 });
	await flushTitle(menu);
	await menu.evaluate((frame) => {
		frame.scrollTop = frame.scrollHeight;
	});
	expect(await menu.evaluate((frame) => frame.scrollTop)).toBeGreaterThan(0);
	await flushTitle(menu);
	await button(menu, "Save Named Revision").click();
	const revision = page.getByRole("dialog", { name: "Save named revision" });
	await flushTitle(revision);
	await button(revision, "Cancel").click();
	await button(menu, "Close Show").click();
	await expect(menu).toBeHidden();
});

async function openPatch(page: Page) {
	await page.setViewportSize(normal);

	await page.getByRole("button", { name: /Open show menu/ }).click();
	await button(page, "Show Patch").click();
	await expect(
		page.locator(".patch-window tr[data-fixture-id]").first(),
	).toBeVisible();
}

test("Generic picker, window settings and Enter placement @ui", async ({
	page,
	api,
	desk,
	show,
}) => {
	await desk.open(api.baseUrl);
	await openPatch(page);
	const patch = page.locator(".patch-window");
	const single = patch.getByRole("button", {
		name: "Location X 1",
		exact: true,
	});
	await single.click({ button: "right" });
	const location = page.getByRole("dialog", { name: "Location X (meter)" });
	await flushTitle(location);
	await expect(button(location, "Grid")).toHaveCount(0);
	await page.setViewportSize(short);
	await flushTitle(location);
	await page.keyboard.press("Escape");
	await page.setViewportSize(normal);
	await button(patch, "Settings").click();
	const settings = page.locator(".ui-window-settings");
	await flushTitle(settings);
	await expect(settings).toHaveCSS("border-top-left-radius", "0px");
	// Wider system fonts can consume the spacer and leave the close control partly clipped.
	const title = settings.locator(".ui-modal-title-heading");
	await title.evaluate((node) => (node.style.letterSpacing = "6px"));
	await flushTitle(settings);
	await button(settings, "Close settings").click();
	await button(patch, "+ Add fixture").click();
	const picker = page.locator(".fixture-browser-modal");
	await button(picker, "Generic").click();
	const list = picker.locator(".fixture-picker-columns > section").nth(1);
	const names = list.locator("button span").filter({ hasText: /\S/ });
	await expect(list.getByText("Dimmer", { exact: true })).toBeVisible();
	const before = await names.allTextContents();
	expect(before.slice(0, 5)).toEqual([
		"Dimmer",
		"Dimmer Fresnel",
		"Dimmer PAR Can",
		"Dimmer Profile",
		"Dimmer RGB Control PAR",
	]);
	expect(before.slice(5, 12)).toEqual([
		"CCT LED",
		"CMY LED",
		"RGB LED",
		"RGBCCT LED",
		"RGBW LED",
		"RGBWA LED",
		"RGBWAUV LED",
	]);
	expect(before.slice(-7)).toEqual([
		"Cold Spark Fountain",
		"Fan",
		"Five-nozzle Flame Unit",
		"Flame Jet",
		"Fogger",
		"Hazer",
		"Kabuki Curtain",
	]);
	for (const size of [normal, short]) {
		await page.setViewportSize(size);
		await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
		await flushTitle(picker);
	}
	const search = picker.locator("header input").first();
	await search.fill("Fogger");
	await expect(list.getByText("Dimmer", { exact: true })).toHaveCount(0);
	await search.fill("");
	await expect(names).toHaveText(before);
	await list.getByText("Dimmer", { exact: true }).click();
	await button(picker, "Add fixture").click();
	const placement = page.locator(".fixture-placement-modal");
	await flushTitle(placement);
	await button(placement, "Empty").click();
	const count = placement.getByRole("textbox", { name: "Count", exact: true });
	await count.fill("2");
	await count.press("Enter");
	await expect(placement).toHaveCount(0);
	await expect.poll(async () => (await api.patch()).fixtures.length).toBe(14);
	const added = (await api.patch()).fixtures.find(
		(f) => !show.fixtureIds.includes(f.fixture_id),
	)!;
	expect(added.address).toBeNull();
	await button(patch, "Fixture ID " + added.fixture_number).click({
		button: "right",
	});
	await page.keyboard.type("301");
	await page.keyboard.press("Enter");
	await expect(button(patch, "Fixture ID 301")).toBeVisible();
	await api.openShow(show.id);
	expect(
		(await api.patch()).fixtures.find((f) => f.fixture_id === added.fixture_id),
	).toMatchObject({ ...added, fixture_number: 301 });
});

async function drag(page: Page, rows: Locator, start: number, end: number) {
	const a = await rows.nth(start).boundingBox();
	const b = await rows.nth(end).boundingBox();
	await page.mouse.move(a!.x + 65, a!.y + a!.height / 2);
	await page.mouse.down();
	await page.mouse.move(b!.x + 192, b!.y + b!.height / 2, { steps: 6 });
	await expect(page.locator(".fixture-marquee")).toBeVisible();
	await page.mouse.up();
	await expect(page.locator(".fixture-marquee")).toHaveCount(0);
}
test("Marquee, Location shortcuts and two-axis grid @ui", async ({
	page,
	api,
	show,
	desk,
}) => {
	await desk.open(api.baseUrl);
	await openPatch(page);
	const patch = page.locator(".patch-window");
	const rows = patch.locator("tr[data-fixture-id]");
	await drag(page, rows, 1, 0);
	await expect(patch.locator("tr.selected")).toHaveCount(2);
	await page.keyboard.down("Control");
	await drag(page, rows, 2, 4);
	await page.keyboard.up("Control");
	await expect(patch.locator("tr.selected")).toHaveCount(5);
	const ids = await rows.evaluateAll((rows) =>
		rows.slice(0, 5).map((row) => row.dataset.fixtureId),
	);
	const original = (await api.patch()).fixtures;
	const cell = rows.first().getByRole("button", { name: /^Location X / });
	await cell.click({ button: "right" });
	const location = page.getByRole("dialog", { name: "Location X (meter)" });
	for (const size of [normal, short]) {
		await page.setViewportSize(size);
		await flushTitle(location);
		await button(location, "Shortcuts").click();
		const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(help).toContainText("ß");
		await expect(help).toContainText("Grid");
		await flushTitle(help);
		await page.keyboard.press("Escape");
		await expect(help).toHaveCount(0);
	}
	await button(location, "Grid").click();
	const grid = page.getByRole("dialog", { name: "Location grid" });
	await button(grid, "YZ").click();
	await expect(button(grid, "Z range (m)")).toBeVisible();
	await grid.getByRole("textbox", { name: "Columns" }).fill("1.5");
	await expect(button(grid, "Apply grid")).toBeDisabled();
	await button(grid, "Cancel location grid").click();
	expect((await api.patch()).fixtures.map((f) => f.location)).toEqual(
		original.map((f) => f.location),
	);
	await button(location, "Grid").click();
	await button(grid, "XZ").click();
	await button(grid, "Z range (m)").click();
	await page.keyboard.type("7");
	await page.keyboard.press("Enter");
	const zEditor = page.getByRole("dialog", { name: "Z range (m)" });
	await expect(zEditor).toContainText("Use two endpoints");
	await page.keyboard.press("Escape");
	await flushTitle(page.locator(".ui-input-unsaved-modal"));
	await button(page, "Discard changes").click();
	await button(grid, "XY").click();
	for (const [axis, keys] of [
		["X", ["−", "4", "THRU", "4"]],
		["Y", ["2", "THRU", "4"]],
	] as const) {
		const name = axis + " range (m)";
		await button(grid, name).click();
		const editor = page.getByRole("dialog", { name });
		for (const key of [...keys, "ENTER"]) await button(editor, key).click();
		await expect(editor).toHaveCount(0);
	}
	await grid.getByRole("textbox", { name: "Columns" }).fill("3");
	await button(grid, "Apply grid").click();
	await expect(grid).toHaveCount(0);
	const verify = async () => {
		const after = (await api.patch()).fixtures;
		for (const fixture of original) {
			const i = ids.indexOf(fixture.fixture_id);
			const location =
				i < 0
					? fixture.location
					: {
							...fixture.location,
							x: [-4000, 0, 4000][i % 3],
							y: i < 3 ? 2000 : 4000,
						};
			expect(
				after.find((f) => f.fixture_id === fixture.fixture_id),
			).toMatchObject({ location, rotation: fixture.rotation });
		}
	};
	await verify();
	await expect(cell).toContainText("-4.000 m");
	await api.saveShowRevision(show.id, "After grid placement");
	await api.openShow(show.id);
	await verify();
});

test("Edit fixture ID from SET and context menu @ui", async ({
	page,
	api,
	show,
	desk,
}) => {
	await desk.open(api.baseUrl);
	await openPatch(page);
	const [fixture, other] = (await api.patch()).fixtures.sort(
		(a, b) => a.fixture_number! - b.fixture_number!,
	);
	const row = page.locator(`tr[data-fixture-id="${fixture.fixture_id}"]`);
	const cell = button(row, "Fixture ID " + fixture.fixture_number);
	await button(page, "SET").click();
	await cell.click();
	const editor = page.getByRole("dialog", { name: "Fixture ID", exact: true });
	await page.setViewportSize(short);
	await flushTitle(editor);
	await expect(editor.locator(".modal-caret-value")).toHaveText(
		String(fixture.fixture_number),
	);
	await button(editor, "Shortcuts").click();
	await flushTitle(page.getByRole("dialog", { name: "Keyboard shortcuts" }));
	await page.keyboard.press("Escape");
	await page.keyboard.type("199");
	await page.keyboard.press("Escape");
	await button(page, "Discard changes").click();
	await expect(cell).toBeVisible();
	await page.setViewportSize(normal);
	await cell.click({ button: "right" });
	await page.keyboard.type("0");
	await page.keyboard.press("Enter");
	await expect(editor).toContainText("positive whole number");
	await page.keyboard.press("Backspace");
	await page.keyboard.type(String(other.fixture_number));
	await page.keyboard.press("Enter");
	await expect(editor).toContainText("already in use");
	await page.keyboard.press("Backspace");
	await page.keyboard.type("201");
	await page.keyboard.press("Enter");
	await expect(editor).toHaveCount(0);
	await expect(button(row, "Fixture ID 201")).toBeVisible();
	const selected = async () =>
		(
			await api.request<{ projection: { selection: { selected: string[] } } }>(
				"GET",
				"/api/v2/programming-interaction/snapshot",
			)
		).projection.selection.selected;
	await desk.command("2");
	await expect.poll(selected).toEqual([other.fixture_id]);
	await desk.command("201");
	await expect.poll(selected).toEqual([fixture.fixture_id]);
	await desk.command("2");
	await desk.command("1");
	await expect.poll(selected).not.toContain(fixture.fixture_id);
	await desk.command("GROUP 3");
	await expect.poll(selected).toEqual(show.fixtureIds.slice(0, 4));
	await button(page, "Desktops / Built-ins").click();
	await expect(
		page.locator(
			`.fixture-window [data-fixture-id="${fixture.fixture_id}"] .fixture-sheet-id`,
		),
	).toHaveText("201");
	await api.openShow(show.id);
	expect(
		(await api.patch()).fixtures.find(
			(f) => f.fixture_id === fixture.fixture_id,
		),
	).toMatchObject({ ...fixture, fixture_number: 201 });
});

test("Fixture Sheet drag, additive drag and standalone pane settings @ui", async ({
	page,
	desk,
	api,
}) => {
	await page.setViewportSize(normal);
	await desk.open(api.baseUrl);
	const sheet = page.locator(".fixture-window");
	const rows = sheet.locator(".ui-data-table-row[data-fixture-id]");
	await expect(rows).toHaveCount(12);
	await drag(page, rows, 0, 2);
	await expect(sheet.locator(".ui-data-table-row.selected")).toHaveCount(3);
	await rows.nth(6).scrollIntoViewIfNeeded();
	await expect(rows.nth(6)).toBeInViewport();
	await page.keyboard.down("Control");
	await drag(page, rows, 6, 5);
	await page.keyboard.up("Control");
	await expect(sheet.locator(".ui-data-table-row.selected")).toHaveCount(5);
	const pane = page.locator(".desk-pane").filter({ has: sheet });
	await button(pane, "Settings").click();
	const settings = page.getByRole("dialog", { name: "Pane Settings" });
	await flushTitle(settings);
	await expect(settings).not.toHaveCSS("border-top-left-radius", "0px");
	await settings.getByRole("tab", { name: "Fixture Sheet" }).click();
	await page.setViewportSize(short);
	await flushTitle(settings);
	await button(settings, "Close settings").click();
});

test("Layer assignment follows the selection for right-click and SET @ui", async ({
	page,
	api,
	show,
	desk,
}) => {
	await desk.open(api.baseUrl);
	await openPatch(page);
	const patch = page.locator(".patch-window");
	const rows = patch.locator("tr[data-fixture-id]");
	const layers = patch.locator(".patch-layers");
	await button(patch, "+ Add layer").click();
	const add = page.locator(".patch-small-modal").filter({ hasText: "Add layer" });
	await flushTitle(add);
	await add.getByRole("textbox", { name: "Layer name" }).fill("Balcony");
	await button(add, "Add layer").click();
	await layers.getByRole("button", { name: /All fixtures/ }).click();
	await expect(rows).toHaveCount(12);
	await drag(page, rows, 0, 2);
	await expect(patch.locator("tr.selected")).toHaveCount(3);
	const ids = await rows.evaluateAll((items) => items.map((row) => row.dataset.fixtureId));
	const original = (await api.patch()).fixtures;
	const cell = (i: number) => rows.nth(i).locator("[data-patch-layer] button");
	const balcony = layers.getByRole("button", { name: /Balcony/ });
	const moved = async () => {
		const after = (await api.patch()).fixtures;
		return ids.filter((id) =>
			after.find((f) => f.fixture_id === id)?.layer_id !==
			original.find((f) => f.fixture_id === id)?.layer_id);
	};
	await cell(1).click({ button: "right" });
	await balcony.click();
	await expect.poll(moved).toEqual(ids.slice(0, 3));
	await expect(cell(2)).toHaveText("Balcony");
	await cell(3).click({ button: "right" });
	await balcony.click();
	await expect.poll(moved).toEqual(ids.slice(0, 4));
	await button(page, "SET").click();
	await cell(0).click();
	await layers.getByRole("button", { name: /Default/ }).click();
	await expect.poll(moved).toEqual([ids[3]]);
	await api.openShow(show.id);
	expect(await moved()).toEqual([ids[3]]);
});

test("Split a six-fixture Location spread with T and A and the grid keypad @ui", async ({
	page,
	api,
	show,
	desk,
}) => {
	await desk.open(api.baseUrl);
	await openPatch(page);
	const patch = page.locator(".patch-window");
	const rows = patch.locator("tr[data-fixture-id]");
	await drag(page, rows, 0, 5);
	await expect(patch.locator("tr.selected")).toHaveCount(6);
	const ids = await rows.evaluateAll((items) =>
		items.slice(0, 6).map((row) => row.dataset.fixtureId),
	);
	const xs = async () => {
		const fixtures = (await api.patch()).fixtures;
		return ids.map((id) => fixtures.find((f) => f.fixture_id === id)?.location?.x);
	};
	const cell = rows.first().getByRole("button", { name: /^Location X / });
	await cell.click({ button: "right" });
	const location = page.getByRole("dialog", { name: "Location X (meter)" });
	await button(location, "Shortcuts").click();
	const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
	await expect(help).toContainText("T or ß");
	await expect(help).toContainText("+ or A");
	await page.keyboard.press("Escape");
	const original = await xs();
	await page.keyboard.type("-4t-2a");
	await page.keyboard.press("Enter");
	await expect(location).toContainText("two endpoints per range");
	expect(await xs()).toEqual(original);
	await page.keyboard.type("2T4");
	await expect(location.locator(".modal-caret-value")).toHaveText("-4 THRU -2 + 2 THRU 4");
	await page.keyboard.press("Enter");
	await expect(location).toBeHidden();
	await expect.poll(xs).toEqual([-4000, -3000, -2000, 2000, 3000, 4000]);
	await cell.click({ button: "right" });
	await button(location, "Grid").click();
	const grid = page.getByRole("dialog", { name: "Location grid" });
	await button(grid, "X range (m)").click();
	const editor = page.getByRole("dialog", { name: "X range (m)" });
	for (const key of ["4", "THRU", "2", "+", "−", "2", "THRU", "−", "4", "ENTER"])
		await button(editor, key).click();
	await expect(editor).toBeHidden();
	await grid.getByRole("textbox", { name: "Columns" }).fill("6");
	await button(grid, "Apply grid").click();
	await expect(grid).toBeHidden();
	const reversed = [4000, 3000, 2000, -2000, -3000, -4000];
	await expect.poll(xs).toEqual(reversed);
	await api.openShow(show.id);
	expect(await xs()).toEqual(reversed);
});
