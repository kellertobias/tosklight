import { expect, test } from "./bench/core/fixtures";

test("Show Patch spreads across the primary and its selected physical copies @ui", async ({
	page,
	desk,
	api,
	show,
}) => {
	await desk.open(api.baseUrl);
	await page.setViewportSize({ width: 1600, height: 1000 });
	await page.getByRole("button", { name: /Open show menu/ }).click();
	await page.getByRole("button", { name: "Show Patch", exact: true }).click();
	const patch = page.locator(".patch-window");
	const primary = patch.locator("tr[data-fixture-id]").first();
	const copies = patch.locator("tr[data-multipatch-owner]");
	const selected = patch.locator("tr.selected");
	await primary.locator("td").first().click();
	const owner = await primary.getAttribute("data-fixture-id");
	const positions = async () => {
		const fixture = (await api.patch()).fixtures.find((f) => f.fixture_id === owner)!;
		return [fixture, ...(fixture.multipatch ?? [])].map((row) => row.location?.x);
	};
	for (let i = 1; i <= 3; i++) {
		await patch.getByRole("button", { name: "+ Add multi-patch" }).click();
		await expect(copies).toHaveCount(i);
		await expect.poll(positions).toHaveLength(i + 1);
	}

	const x = primary.getByRole("button", { name: /^Location X / });
	const copyX = (index: number) => copies.nth(index).getByRole("button", { name: /^Location X / });
	const spread = async (keys: string) => {
		const dialog = page.getByRole("dialog", { name: "Location X (meter)" });
		await expect(dialog.getByRole("button", { name: "THRU" })).toBeVisible();
		await page.keyboard.type(keys);
		await page.keyboard.press("Enter");
		await expect(dialog).toBeHidden();
	};

	// Shift includes both endpoints. Opening from the primary must keep every copy.
	await primary.locator("td").first().click();
	await copies.last().locator("td").first().click({ modifiers: ["Shift"] });
	await expect(selected).toHaveCount(4);
	await x.click({ button: "right" });
	await spread("-4t-2a2t4");
	await expect.poll(positions).toEqual([-4000, -2000, 2000, 4000]);

	// The click order of a sparse selection controls the direction of the spread.
	await copyX(2).click();
	await copyX(0).click({ modifiers: ["ControlOrMeta"] });
	await expect(selected).toHaveCount(2);
	await expect(primary).not.toHaveClass(/selected/);
	await page.getByRole("button", { name: "SET", exact: true }).click();
	await copyX(0).click();
	await spread("6t8");
	await expect.poll(positions).toEqual([-4000, 8000, 2000, 6000]);

	// A reverse drag still uses table order and includes the primary.
	await primary.locator("td").first().scrollIntoViewIfNeeded();
	const start = (await copies.last().locator("td").first().boundingBox())!;
	const end = (await primary.locator("td").first().boundingBox())!;
	await page.mouse.move(start.x + 12, start.y + start.height / 2);
	await page.mouse.down();
	await page.mouse.move(end.x + 85, end.y + end.height / 2, { steps: 6 });
	await expect(page.locator(".fixture-marquee")).toBeVisible();
	await page.mouse.up();
	await expect(selected).toHaveCount(4);
	await copyX(1).click({ button: "right" });
	await spread("-3t3");
	const expected = [-3000, -1000, 1000, 3000];
	await expect.poll(positions).toEqual(expected);
	await api.openShow(show.id);
	expect(await positions()).toEqual(expected);
});
