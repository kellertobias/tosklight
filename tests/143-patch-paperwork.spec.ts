import { expect, test } from "./bench/core/fixtures";
import { fixtureInput, patchFixtures, SPOT } from "./bench/dynamics/intentFrameScenario";
import { loadCanonicalCopy } from "./support/catalog";
import { unpatchFixture } from "./support/operator/patch";
import type { PatchSnapshot } from "../apps/light-desktop/src/api/generated/light-wire";

test("@ui › Show Patch paperwork previews, exports and prints the selected report", async ({ api, bench, desk, page }, testInfo) => {
	test.setTimeout(90_000);
	const show = await loadCanonicalCopy(api, bench, "patch-paperwork");
	const spot = await fixtureInput(api, crypto.randomUUID(), { ...SPOT, number: 501, address: "12.1" });
	await patchFixtures(api, Array.from({ length: 4 }, (_, index) => ({
		...spot,
		fixture_id: crypto.randomUUID(),
		fixture_number: spot.fixture_number + index,
		name: `${SPOT.profile} ${spot.fixture_number + index}`,
		split_patches: [{ split: 1, universe: 12, address: 1 + index * 20 }],
	})));
	const patch = await api.request<PatchSnapshot>("GET", "/api/v2/patch");
	const lights = patch.fixtures.filter((fixture) => fixture.fixture_number != null);
	const fixtureCount = lights.reduce((count, fixture) => count + 1 + fixture.multipatch.length, 0);
	const unpatched = lights.find((fixture) => fixture.fixture_number === 1)!;
	await unpatchFixture(api, unpatched.fixture_id);
	await api.seedShowObject(show.id, "fixture_note", unpatched.fixture_id, {
		fixtureId: unpatched.fixture_id,
		note: "Check the safety bond",
	});

	await page.setViewportSize({ width: 1400, height: 900 });
	await desk.open(api.baseUrl);
	await page.getByRole("button", { name: /Open show menu/ }).click();
	await page.getByRole("button", { name: "Show Patch", exact: true }).click();
	const header = page.locator("header.ui-window-header").filter({ hasText: "Show Patch" }).first();
	await header.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByRole("tab", { name: "Actions", exact: true }).click();
	await page.getByRole("button", { name: "Paperwork", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Paperwork", exact: true });
	const title = dialog.getByRole("heading", { name: "Paperwork", exact: true });
	await expect(title).toBeVisible();

	const list = dialog.getByRole("table", { name: "Fixture List" });
	await expect(list.locator("tbody tr")).toHaveCount(fixtureCount);
	const ids = await list.locator("tbody tr td:first-child").allTextContents();
	expect(ids.map(Number)).toEqual([...ids.map(Number)].sort((left, right) => left - right));
	await expect(list.getByRole("columnheader", { name: "Color / Gel" })).toBeVisible();
	await expect(list.getByRole("columnheader", { name: "Note", exact: true })).toHaveCount(0);
	await expect(list.locator("tbody tr").first()).toContainText("Unpatched");
	await dialog.getByRole("checkbox", { name: "Include notes" }).check();
	await expect(list.locator("tbody tr").first()).toContainText("Check the safety bond");

	await dialog.getByRole("button", { name: "Report", exact: true }).click();
	await page.getByRole("option", { name: "DMX Sheet", exact: true }).click();
	const sheet = dialog.getByRole("table", { name: "DMX Sheet" });
	const rows = await sheet.locator("tbody tr").evaluateAll((elements) =>
		elements.map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? "")),
	);
	expect(rows.length).toBeGreaterThan(lights.length);
	const keys = rows.map((row) => Number(row[0]) * 1000 + Number(row[1]));
	expect(keys).toEqual([...keys].sort((left, right) => left - right));
	expect(rows.some((row) => row[2] === "1")).toBe(false);
	expect(rows.some((row) => row.at(-1)?.includes(" Fine"))).toBe(true);

	const download = page.waitForEvent("download");
	await dialog.getByRole("button", { name: "Export CSV", exact: true }).click();
	const file = await download;
	expect(file.suggestedFilename()).toMatch(/DMX Sheet\.csv$/);
	const csv = await (await file.createReadStream()).toArray();
	const lines = Buffer.concat(csv).toString("utf8").trim().split("\r\n");
	expect(lines[0]).toBe("Universe,Address,Fixture,Name,Type,Split,Slot,Channel");
	expect(lines).toHaveLength(rows.length + 1);

	// The browser action must hand a complete print copy to the print driver before it opens.
	await page.evaluate(() => {
		window.print = () => {
			document.body.dataset.printedReport = document.querySelector(".paperwork-print h1")?.textContent ?? "";
		};
	});
	await dialog.getByRole("button", { name: "Print / PDF", exact: true }).click();
	await expect(page.locator("body")).toHaveAttribute("data-printed-report", "DMX Sheet");
	const pdf = await page.pdf({ path: testInfo.outputPath("dmx-sheet.pdf"), preferCSSPageSize: true });
	expect(pdf.toString("ascii", 0, 5)).toBe("%PDF-");
	const pageCount = Number(/\/Count (\d+)/.exec(pdf.toString("ascii"))?.[1]);
	expect(pageCount).toBeGreaterThan(1);

	await dialog.getByRole("button", { name: "Report", exact: true }).click();
	await page.getByRole("option", { name: "Packing List", exact: true }).click();
	const counts = await dialog.getByRole("table", { name: "Packing List" }).locator("tbody tr td:nth-child(2)").allTextContents();
	expect(counts.reduce((total, count) => total + Number(count), 0)).toBe(fixtureCount);

	await page.setViewportSize({ width: 580, height: 410 });
	const close = dialog.getByRole("button", { name: "Close Paperwork", exact: true });
	const dialogBounds = (await dialog.boundingBox())!;
	for (const control of [title, close]) {
		await expect(control).toBeInViewport();
		const bounds = (await control.boundingBox())!;
		expect(bounds.y).toBeGreaterThanOrEqual(dialogBounds.y);
		expect(bounds.x).toBeGreaterThanOrEqual(dialogBounds.x);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(dialogBounds.x + dialogBounds.width);
	}
	await close.click();
	await expect(dialog).toHaveCount(0);
});
