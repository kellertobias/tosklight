import { expect, test } from "./bench/core/fixtures";

test("@ui software Programmer and Playback keep the same control height", async ({ bench, desk, page }) => {
	await page.setViewportSize({ width: 1400, height: 780 });
	await desk.open(bench.baseUrl);
	const controls = page.locator(".app-shell > .control-section");
	const toggle = controls.locator(".mode-toggle");
	await expect(controls).toHaveAttribute("data-hardware-connected", "false");
	await expect(controls).toHaveAttribute("data-control-mode", "programmer");
	const height = () => controls.evaluate((element) => element.getBoundingClientRect().height);
	const programmerHeight = await height();
	await toggle.click();
	await expect(controls).toHaveAttribute("data-control-mode", "playbacks");
	await expect(controls.locator(".playback-fader-bank article").first()).toBeVisible();
	await expect(controls.locator(".screen-playback-fit-status")).toHaveCount(0);
	await expect.poll(height).toBe(programmerHeight);
	await toggle.click();
	await expect(controls).toHaveAttribute("data-control-mode", "programmer");
	await expect.poll(height).toBe(programmerHeight);
});

test("@ui empty Shapers message is centered and muted", async ({ bench, desk, page }) => {
	await desk.open(bench.baseUrl);
	await desk.command("1");
	await page.getByRole("button", { name: /^Shapers(?:\s|$)/ }).click();
	await page.getByRole("button", { name: "Special Dialog", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Shapers Special Dialog" });
	const message = dialog.getByText("No shaper attributes exist on the selected fixtures.");
	await expect(message).toBeVisible();
	const geometry = await message.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const text = range.getBoundingClientRect();
		const body = element.parentElement!.getBoundingClientRect();
		return {
			dx: Math.abs((text.left + text.right - body.left - body.right) / 2),
			dy: Math.abs((text.top + text.bottom - body.top - body.bottom) / 2),
		};
	});
	expect(geometry.dx).toBeLessThan(2);
	expect(geometry.dy).toBeLessThan(2);
	await expect(message).toHaveCSS("color", "rgb(132, 145, 155)");
});
