import { expect, test } from "./bench/core/fixtures";

test("@ui Programmer and Playback tools share Shift actions and page gestures", async ({
	bench, desk, page,
}) => {
	await desk.open(bench.baseUrl);
	const line = page.getByRole("textbox", { name: "Command line", exact: true });
	const controls = page.locator(".app-shell > .control-section");
	const tap = (key: string) => controls.locator(`[data-keypad-key="${key}"]`).click();

	await page.keyboard.press("Shift+Digit2");
	await expect(line).toHaveValue("COLOR");
	await page.keyboard.press("Escape");
	await expect(line).toHaveValue("FIXTURE");

	// The overlap, not the delay between key presses, identifies a page chord.
	for (const mode of ["programmer", "playbacks"]) {
		await expect(controls).toHaveAttribute("data-control-mode", mode);
		await page.keyboard.down("PageUp");
		await page.waitForTimeout(350);
		await page.keyboard.down("PageDown");
		await page.keyboard.up("PageUp");
		await page.keyboard.up("PageDown");
		const menu = page.getByRole("dialog", { name: "Playback pages" });
		await expect(menu).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();

		await page.keyboard.down("Shift");
		await tap("MOV");
		await page.keyboard.up("Shift");
		await expect(line).toHaveValue("COPY");
		await page.keyboard.press("Escape");
		await expect(line).toHaveValue("FIXTURE");
		if (mode === "programmer") await controls.locator(".mode-toggle").click();
	}

	await tap("SHIFT");
	await tap("SET");
	await expect(line).toHaveValue("ASSIGN");
	await tap("SHIFT");
	await page.keyboard.press("Escape");
	await expect(line).toHaveValue("FIXTURE");
	await tap("MOV");
	await expect(line).toHaveValue("MOVE");
});

test("@ui Double-dot without a prior selection sets the addressed dimmer to zero", async ({
	bench, desk, page,
}) => {
	await desk.open(bench.baseUrl);
	const key = (name: string) => page.locator(`.numeric-pad [data-keypad-key="${name}"]`);
	const output = async () => (await bench.tick(4000)).universes
		.find((entry) => entry.universe === 1)?.slots[0];
	await key("1").click();
	await key("AT").dblclick();
	await expect.poll(output).toBe(255);
	await page.keyboard.press("Escape");
	await expect(page.getByText("No fixtures selected", { exact: true }).first()).toBeVisible();
	await key("1").click();
	await key(".").dblclick();
	await expect.poll(output).toBe(0);
});
