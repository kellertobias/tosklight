import { expect, test } from "./bench/core/fixtures";
import { doProgrammerStep, withOscProgrammer } from "./support/operator/programmer";

test("Show Patch @ui › keyboard and OSC Delete confirm the touched fixture", async ({ api, bench, desk, page }) => {
	const [first, second] = (await api.patch()).fixtures;
	await desk.open(api.baseUrl);
	await page.getByRole("button", { name: /Open show menu/ }).click();
	await page.getByRole("button", { name: "Show Patch", exact: true }).click();
	const patch = page.locator(".patch-window");
	const firstRow = patch.locator(`tr[data-fixture-id="${first.fixture_id}"]`);
	const secondRow = patch.locator(`tr[data-fixture-id="${second.fixture_id}"]`);
	const command = page.getByRole("textbox", { name: "Command line", exact: true });
	await expect(patch.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
	await firstRow.click();
	await page.keyboard.press("Delete");
	await expect(command).toHaveValue("DELETE");
	await expect(page.getByRole("alertdialog")).toHaveCount(0);
	await expect(secondRow).toHaveAttribute("data-show-patch-delete-target", "true");
	await secondRow.click();
	const confirm = page.getByRole("alertdialog", { name: `Delete or unpatch ${second.name}?` });
	await expect(confirm).toBeVisible();
	await expect(secondRow).toBeAttached();
	await confirm.getByRole("button", { name: "Abort" }).click();
	await expect(secondRow).toBeVisible();
	await expect(secondRow).not.toHaveAttribute("data-show-patch-delete-target");

	await withOscProgrammer(api, bench, async (surface) => {
		await doProgrammerStep(surface, ["DEL"], { expectedCommandLine: "DELETE" });
		await expect(secondRow).toHaveAttribute("data-show-patch-delete-target", "true");
		await secondRow.click();
		await expect(confirm).toBeVisible();
		expect((await api.patch()).fixtures.some((fixture) => fixture.fixture_id === second.fixture_id)).toBe(true);
		await confirm.getByRole("button", { name: "Delete fixture" }).click();
		await expect(secondRow).toHaveCount(0);
		await expect(firstRow).toBeVisible();
		await expect.poll(async () => (await api.patch()).fixtures.map((fixture) => fixture.fixture_id)).not.toContain(second.fixture_id);
	});
});
