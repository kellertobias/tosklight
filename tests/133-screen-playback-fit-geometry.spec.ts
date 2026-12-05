import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

async function loadPlaybackFixture(page: Page, testInfo: TestInfo, markup: string) {
	const result = await build({
		entryPoints: [fileURLToPath(new URL("./bench/playbacks/screenPlaybackFitGeometry.fixture.tsx", import.meta.url))],
		bundle: true, write: false, format: "iife", jsx: "automatic",
		outfile: testInfo.outputPath("screen-fit-fixture.js"),
		define: { "process.env.NODE_ENV": '"production"' },
		loader: { ".woff2": "dataurl", ".woff": "dataurl", ".svg": "dataurl", ".png": "dataurl" },
	});
	await page.setContent(markup);
	for (const file of result.outputFiles) {
		if (file.path.endsWith(".css")) await page.addStyleTag({ content: file.text });
		if (file.path.endsWith(".js")) await page.addScriptTag({ content: file.text });
	}
}

test("TL714 Screen pane fits 15 faders with three actions and 15 buttons, recovers after enlargement", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 900, height: 500 });
	await loadPlaybackFixture(page, testInfo, '<div id="root"></div>');
	const bank = page.locator(".playback-fader-bank");
	await expect(bank.locator("article")).toHaveCount(30);

	await expect(page.getByRole("status")).toHaveCount(0);
	const geometry = await bank.evaluate((element) => {
		const bounds = element.getBoundingClientRect();
		const cards = [...element.querySelectorAll("article")];
		const targets = [...element.querySelectorAll<HTMLElement>(
			".vertical-touch-fader, .vertical-touch-fader-actions button, .single-button-playback-action",
		)];
		return {
			width: bounds.width, height: bounds.height,
			scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight,
			inert: element instanceof HTMLElement && element.inert,
			positions: cards.map((card) => Number(card.getAttribute("data-playback-slot"))),
			controls: targets.map((target) => {
				const box = target.getBoundingClientRect();
				const card = target.closest("article")!.getBoundingClientRect();
				return { width: box.width, height: box.height,
					insideCard: box.left >= card.left - .5 && box.right <= card.right + .5 &&
						box.top >= card.top - .5 && box.bottom <= card.bottom + .5,
					insideBank: box.left >= bounds.left - .5 && box.right <= bounds.right + .5 &&
						box.top >= bounds.top - .5 && box.bottom <= bounds.bottom + .5 };
			}),
		};
	});
	expect(geometry.positions).toEqual([
		...Array.from({ length: 15 }, (_, i) => i + 1),
		...Array.from({ length: 15 }, (_, i) => i + 101),
	]);
	expect(geometry.controls).toHaveLength(75);
	for (const control of geometry.controls) {
		expect(control.width).toBeGreaterThanOrEqual(44);
		expect(control.height).toBeGreaterThanOrEqual(44);
		expect(control.insideCard).toBe(true);
		expect(control.insideBank).toBe(true);
	}
	expect(geometry.scrollWidth).toBeLessThanOrEqual(Math.ceil(geometry.width));
	expect(geometry.scrollHeight).toBeLessThanOrEqual(Math.ceil(geometry.height));
	expect(geometry.inert).toBe(false);
	const fence = bank.locator(".playback-solo-fence-overlay");
	await expect(fence).toBeVisible();
	await expect.poll(() => fence.locator("path[data-solo-region]").count()).toBeGreaterThan(0);
	const fenceGeometry = await fence.evaluate((element) => {
		const box = element.getBoundingClientRect();
		const grid = element.parentElement!.getBoundingClientRect();
		return { width: box.width, height: box.height, left: box.left - grid.left, top: box.top - grid.top };
	});
	expect(fenceGeometry.width).toBeCloseTo(geometry.width, 0);
	expect(fenceGeometry.height).toBeCloseTo(geometry.height, 0);
	expect(Math.abs(fenceGeometry.left)).toBeLessThanOrEqual(1);
	expect(Math.abs(fenceGeometry.top)).toBeLessThanOrEqual(1);
	await page.setViewportSize({ width: 500, height: 500 });
	await expect(page.getByRole("status")).toContainText("more space for 44px touch controls");
	await expect.poll(() => bank.evaluate((element) => element instanceof HTMLElement && element.inert)).toBe(true);
	await expect(fence).toHaveCSS("visibility", "hidden");
	await page.setViewportSize({ width: 900, height: 500 });
	await expect(page.getByRole("status")).toHaveCount(0);
	await expect.poll(() => bank.evaluate((element) => element instanceof HTMLElement && element.inert)).toBe(false);
	await expect(fence).toHaveCSS("visibility", "visible");
	await expect(fence).toBeVisible();
	await expect.poll(() => fence.evaluate((element) => {
		const box = element.getBoundingClientRect();
		return { width: box.width, height: box.height };
	})).toEqual({ width: fenceGeometry.width, height: fenceGeometry.height });
	const geometryPath = testInfo.outputPath("screen-pane-actual-card-geometry.json");
	await writeFile(geometryPath, JSON.stringify(geometry, null, 2));
	await testInfo.attach("screen-pane-actual-card-geometry", {
		path: geometryPath, contentType: "application/json",
	});
});

test("Software Main scrolls a tall Playback bank inside the Programmer height", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1400, height: 760 });
	await loadPlaybackFixture(page, testInfo, '<div id="root" data-main></div>');
	const controls = page.locator(".control-section");
	const programmer = await controls.boundingBox();
	await page.getByRole("button", { name: "Toggle control view" }).click();
	const scroller = controls.locator(".screen-playback-fit-viewport");
	await expect.poll(() => scroller.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
	const last = controls.locator(".playback-fader-bank article").last().getByRole("button", { name: "GO", exact: true });
	await last.scrollIntoViewIfNeeded();
	await expect(last).toBeInViewport();
	await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
	await expect(controls.locator(".screen-playback-fit-status")).toHaveCount(0);
	expect(await controls.boundingBox()).toEqual(programmer);
});
