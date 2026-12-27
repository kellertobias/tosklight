import type { StoredGroup } from "../apps/light-desktop/src/api/types";
import { BrowserKeypad } from "./bench/command-selection/commandScenario";
import { BrowserBuiltIns } from "./bench/core/browserScenario";
import { expect, test } from "./bench/core/fixtures";
import { BrowserDynamics } from "./bench/dynamics/dynamicScenario";
import { PaneType } from "./bench/window-system/paneTypes";

test("Dynamics keeps a taken selection through Programmer Clear until Clear Selection @ui", async ({
	api,
	desk,
	page,
	show,
}) => {
	const dynamics = new BrowserDynamics(api, () => show.id, { page, desk });
	const pulse = await dynamics.create({
		pool: 1,
		name: "Saved pulse",
		cycleMillis: 4000,
		gridAngleDegrees: 0,
		lanes: [{ attribute: "intensity", keyframes: [[0, 0], [0.5, 1], [1, 0]] }],
	});
	await desk.open(api.baseUrl);
	await new BrowserBuiltIns(page).open(PaneType.Dynamics);
	const tile = page.locator(".dynamic-pool-card").filter({ hasText: pulse.name });
	await tile.click({ button: "right" });
	const sidebar = page.getByLabel("Selection preview", { exact: true });
	const take = sidebar.getByRole("button", { name: "Take Selection" });
	const clear = sidebar.getByRole("button", { name: "Clear Selection" });
	const fixtures = sidebar.locator("[data-fixture-id]");
	const ids = () => fixtures.evaluateAll((dots) => dots.map((dot) => dot.getAttribute("data-fixture-id")));
	const keypad = new BrowserKeypad(desk, page);
	await expect(sidebar).toContainText("Dynamic selection");
	await expect(take).toBeDisabled();
	await expect(clear).toBeDisabled();
	await keypad.press(["3", "+", "1", "ENT"]);
	const saved = [show.fixtureIds[2], show.fixtureIds[0]];
	await expect.poll(ids).toEqual(saved);
	await desk.click(take);
	await expect.poll(async () =>
		(await api.showObject(show.id, "dynamic", pulse.id))?.body.target_binding,
	).toEqual({ type: "frozen_targets", targets: saved });
	await keypad.press(["CLR", "CLR", "CLR"]);
	await expect(take).toBeDisabled();
	await expect(sidebar).toContainText("Selected fixtures");
	await expect.poll(ids).toEqual(saved);
	// Leaving the editor must not lose the saved order or restore a placeholder grid.
	await desk.click(page.getByRole("button", { name: "← Dynamics", exact: true }));
	await expect(sidebar).toBeHidden();
	await tile.click({ button: "right" });
	await expect.poll(ids).toEqual(saved);
	const field = sidebar.locator(".dynamic-face-fixture-field");
	await expect(field).toBeVisible();
	const area = (await field.boundingBox())!;
	for (const action of [take, clear]) {
		const button = (await action.boundingBox())!;
		expect(button.y).toBeGreaterThanOrEqual(area.y + area.height - 1);
	}
	await dynamics.editor.preview(true);
	await dynamics.editor.stopPreview();
	await keypad.press(["2", "ENT"]);
	await expect(take).toBeEnabled();
	await expect.poll(ids).toEqual(saved);
	await desk.click(clear);
	await dynamics.expect(pulse).targetless();
	await expect.poll(ids).toEqual([show.fixtureIds[1]]);
	await keypad.press(["CLR", "CLR", "CLR"]);
	await expect(sidebar).toContainText("Dynamic selection");
	await expect(sidebar).not.toContainText(/Virtual fixtures|Front-end-only/i);
	await expect(fixtures).toHaveCount(0);
	await expect(clear).toBeDisabled();

	// A stored whole Group stays visible after clearing the desk too.
	const group = (await api.showObject<StoredGroup>(show.id, "group", "1"))!.body;
	await keypad.press(["GRP", "1", "ENT"]);
	await expect.poll(ids).toEqual(group.fixtures);
	await desk.click(take);
	await expect(sidebar).toContainText("Live Group");
	await keypad.press(["CLR", "CLR", "CLR"]);
	await expect(take).toBeDisabled();
	await expect.poll(ids).toEqual(group.fixtures);
	await desk.click(clear);
	await expect(sidebar).toContainText("Dynamic selection");
	await expect(fixtures).toHaveCount(0);

	await page.setViewportSize({ width: 1024, height: 540 });
	await expect(take).toBeInViewport();
	await expect(clear).toBeInViewport();
	await expect(sidebar).toContainText("Dynamic selection");
});
