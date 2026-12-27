import { expect, test } from "./bench/core/fixtures";
import { BrowserPatch } from "./bench/show-setup/patchScenario";
import { channels } from "./bench/dynamics/intentFrameOutput";

test("Fixture Sheet shows the accepted wheel filter below the requested colour @ui", async ({
	api,
	bench,
	page,
	desk,
}) => {
	const patch = new BrowserPatch(api, page, desk);
	await patch.via.api.add({
		number: 101,
		name: "Wheel spot",
		manufacturer: "Cameo",
		profile: "AURO SPOT Z300",
		mode: "20-Channel",
		address: "1.101",
	});
	await desk.open(api.baseUrl);
	await desk.openFixtures();
	const row = page.getByRole("row").filter({ hasText: "Wheel spot" });
	await row.scrollIntoViewIfNeeded();
	await api.executeCommandLine("101 AT 100");
	await api.executeCommandLine("101 AT COLOR 100 DIV 0 DIV 0 DIV 0");
	await bench.tick(5000);
	// The AURO's eighth channel selects Deep Red at 006–011.
	const [raw] = await channels(bench, 108, 1);
	expect(raw).toBeGreaterThanOrEqual(6);
	expect(raw).toBeLessThanOrEqual(11);
	const wheel = row.locator(".fixture-sheet-wheels");
	await expect(wheel).toHaveText(/C1 Deep Red \(slot 2\)/i);
	const demand = row.locator(".fixture-sheet-color-stack .fixture-sheet-group-presentation");
	await expect(demand).toContainText(/red/i);
	const top = (await demand.boundingBox())!;
	const bottom = (await wheel.boundingBox())!;
	expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
	const bounds = (await row.boundingBox())!;
	expect(bottom.y + bottom.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
	await expect(page.locator(".fixture-sheet-wheels")).toHaveCount(1);
});
