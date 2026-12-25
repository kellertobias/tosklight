import type { Page } from "@playwright/test";
import { expect, test } from "./bench/core/fixtures";

const shortcut = (page: Page, name: string) =>
	page.locator(".group-strip:visible .group-card").filter({ hasText: name });

async function openPool(page: Page) {
	const shift = page.locator('[data-keypad-key="SHIFT"]:visible').first();
	const flip = !(await shift.isVisible());
	if (flip) await page.locator(".mode-toggle").click();
	await shift.click();
	await page
		.locator("[aria-label='Shift Built-ins']")
		.getByRole("button", { name: "Groups", exact: true })
		.click();
	await shift.click();
	if (flip) await page.locator(".mode-toggle").click();
	await expect(page.locator(".group-pool-window")).toBeVisible();
}

test("Group shortcuts and pool cards share live selection, artwork and settings @ui", async ({
	api,
	desk,
	page,
	show,
}) => {
	await api.seedShowObject(show.id, "group", "4", {
		id: "4",
		name: "Balcony",
		fixtures: show.fixtureIds.slice(4, 8),
		derived_from: null,
		frozen_from: null,
		programming: {},
		icon: "icon:fixture-type/blinder",
		color: "#cc2255",
	});
	await desk.open(api.baseUrl);
	await desk.openFixtures();
	const first = shortcut(page, "All Dimmers");
	const fourth = shortcut(page, "Balcony");
	const line = page.getByRole("textbox", { name: "Command line", exact: true });
	const settings = page.getByRole("dialog", { name: "Group 4 settings" });
	const close = settings.getByRole("button", { name: "Close settings" });
	const expectArtwork = async (card: ReturnType<typeof shortcut>) => {
		await expect(card.locator(".pool-card-icon-image")).toHaveAttribute(
			"data-icon-value",
			"icon:fixture-type/blinder",
		);
		await expect(card).toHaveCSS("--pool-card-icon-color", "#cc2255");
	};
	await expectArtwork(fourth);
	await first.click();
	await fourth.click();
	await expect(line).toHaveValue("G1 + G4");
	await expect(first).toHaveAttribute("aria-pressed", "true");
	await expect(fourth).toHaveAttribute("aria-pressed", "true");
	await fourth.click({ button: "right" });
	await expect(settings).toBeVisible();
	await close.click();
	await page.getByRole("button", { name: "ESC", exact: true }).click();
	await page.getByRole("button", { name: "SET", exact: true }).click();
	await fourth.click();
	await expect(settings).toBeVisible();
	await close.click();
	await page.locator(".dock-entry").filter({ hasText: "Presets" }).click();
	await expectArtwork(fourth);
	await fourth.click({ button: "right" });
	await expect(settings).toBeVisible();
	await close.click();
	await page.getByRole("button", { name: "SET", exact: true }).click();
	await fourth.click();
	await expect(settings).toBeVisible();
	const name = settings.getByLabel("Group name");
	await name.fill("Balcony lights");
	await name.press("Enter");
	await expect(settings).toHaveCount(0);
	await expect(shortcut(page, "Balcony lights")).toBeVisible();
	await openPool(page);
	const pool = (id: number) =>
		page.locator(`.group-pool-window .group-card[data-pool-slot-id="${id}"]`);
	await expectArtwork(pool(4));
	await pool(4).click({ button: "right" });
	await expect(settings).toBeVisible();
	await settings.getByRole("button", { name: "Open keyboard" }).click();
	await expect(page.getByRole("dialog")).toHaveCount(2);
	await page.keyboard.press("X");
	await page.keyboard.press("Enter");
	await expect(page.getByRole("dialog")).toHaveCount(1);
	await expect(settings).toBeVisible();
	await page.keyboard.press("Enter");
	await expect(settings).toHaveCount(0);
	await page.getByRole("button", { name: "CLR", exact: true }).click();
	await pool(4).click();
	await expect(line).toHaveValue("GROUP 4");
	await pool(1).click();
	await expect(line).toHaveValue("G4 + G1");
	await page.getByRole("button", { name: "ENT", exact: true }).click();
	for (const id of [1, 4])
		await expect(pool(id)).toHaveAttribute("data-group-selection", "group");
});
