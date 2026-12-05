import { existsSync } from "node:fs";
import { expect, test } from "./bench/core/fixtures";

const generatedOverview = new URL("../docs/help/assets/screenshots/default-desk-overview.png", import.meta.url);

test("@ui › Help loads manual images and opens a search result at the matching passage", async ({ api, desk, page }) => {
	await page.setViewportSize({ width: 1200, height: 720 });
	await desk.open(api.baseUrl);
	await page.getByRole("button", { name: /Open show menu/ }).click();
	await page.getByRole("button", { name: "Help", exact: true }).click();
	const help = page.locator(".help-window");
	await expect(help.getByRole("heading", { name: "The ToskLight suite" })).toBeVisible();
	const branding = help.getByRole("img", { name: "ToskLight Control, Architect, and Pixel application icons" });
	await expect(branding).toHaveAttribute("src", `${api.baseUrl}/api/v2/help/assets/assets/branding/tosklight-suite.png`);
	await expect.poll(() => branding.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

	// Regular CI runs before gallery generation. Local and hydrated release runs check the capture too.
	if (existsSync(generatedOverview)) {
		const overview = help.getByRole("img", { name: "Control with fixture selection, Groups, Stage, and the Programmer" });
		await overview.scrollIntoViewIfNeeded();
		await expect.poll(() => overview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
	}

	const search = help.getByRole("textbox", { name: "Search Help" });
	await search.fill("origin x/y/z");
	const results = help.getByRole("navigation", { name: "Help search results" });
	await expect(results.getByRole("list")).toBeVisible();
	await results.getByRole("button", { name: /Tracking with PosiStageNet, Calibration, Use Origin x\/y\/z/ }).click();
	await expect(help.getByRole("heading", { name: "Tracking with PosiStageNet", exact: true })).toBeVisible();
	const passage = help.locator("[data-help-match]");
	await expect(passage).toContainText("Use Origin x/y/z when the tracking system was told its origin is somewhere else");
	await expect(passage).toBeInViewport();
	await expect.poll(() => help.locator(".help-topic-pane .ui-window-scroller").evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);

	await search.fill("nonesuchfaderphrase");
	await expect(results.getByText("No matching help passages.")).toBeVisible();
	await search.clear();
	await expect(help.getByRole("navigation", { name: "Help topics" })).toBeVisible();
});
