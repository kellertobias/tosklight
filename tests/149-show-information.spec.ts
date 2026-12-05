import type { RuntimeBootstrapSnapshot } from "../apps/light-desktop/src/api/generated/light-wire";
import { expect, test } from "./bench/core/fixtures";
import { loadCanonicalCopy } from "./support/catalog";
import { duplicatePatchedFixtures } from "./support/operator/patch";

test("Show Information @ui › the current show opens live stats with a fixed title", async ({
	api,
	bench,
	desk,
	page,
}) => {
	await loadCanonicalCopy(api, bench, "show-information");
	const bootstrap = await api.request<RuntimeBootstrapSnapshot>(
		"GET",
		"/api/v2/bootstrap",
	);
	const fixtures = (await api.patch()).fixtures;
	const fixtureCount = fixtures.filter(
		(fixture) => fixture.fixture_number != null,
	).length;
	const dimmer = fixtures.find((fixture) => fixture.fixture_number === 1)!;
	await page.setViewportSize({ width: 1040, height: 480 });
	await desk.open(api.baseUrl);
	await page.getByRole("button", { name: /Open show menu/ }).click();
	const showMenu = page.getByRole("dialog", { name: "Show", exact: true });
	await showMenu
		.getByRole("button", {
			name: `Current show: ${bootstrap.active_show!.name}`,
		})
		.click();
	const dialog = page.getByRole("dialog", { name: "Show Information" });
	const fact = (name: string) =>
		dialog
			.getByText(name, { exact: true })
			.locator("xpath=following-sibling::dd[1]");
	await expect(
		dialog.getByRole("heading", { name: bootstrap.active_show!.name }),
	).toBeVisible();
	await expect(fact("Color programming model")).toHaveText(
		bootstrap.color_model === "intent" ? "Color Intent" : "Direct Color",
	);
	await expect(fact("Attributes")).toHaveText(
		String(
			bootstrap.attribute_registry.filter((attribute) => !attribute.retired)
				.length,
		),
	);
	await expect(fact("Fixtures")).toHaveText(String(fixtureCount));
	await expect(fact("Patched DMX universes")).toContainText("1");
	await expect(
		dialog.getByRole("table", { name: "Fixture counts by type" }),
	).toBeVisible();
	const originalParameters = Number(
		await fact("Parameters sent").textContent(),
	);

	await duplicatePatchedFixtures(api, dimmer.fixture_id, [
		{
			fixtureId: crypto.randomUUID(),
			fixtureNumber: 501,
			name: "Spare dimmer",
			address: "19.1",
		},
	]);
	await expect(fact("Fixtures")).toHaveText(String(fixtureCount + 1));
	await expect(fact("Parameters sent")).toHaveText(
		String(originalParameters + 1),
	);
	await expect(fact("Patched DMX universes")).toContainText("19");

	const title = dialog.getByRole("heading", { name: "Show Information" });
	const before = await title.boundingBox();
	const scrolled = await dialog
		.locator(".show-information-body")
		.evaluate((body) => {
			body.scrollTop = body.scrollHeight;
			return body.scrollTop;
		});
	expect(scrolled).toBeGreaterThan(0);
	expect(await title.boundingBox()).toEqual(before);
	const close = dialog.getByRole("button", { name: "Close Show Information" });
	await expect(close).toBeInViewport();
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(showMenu).toBeVisible();
});
