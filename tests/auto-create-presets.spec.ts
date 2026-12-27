import { readFile } from "node:fs/promises";
import type { FixtureProfile } from "../apps/light-desktop/src/api/types";
import { expect, test } from "./bench/core/fixtures";
import {
	openFreshShow,
	patchProfile,
} from "./bench/show-setup/gdtfTransferScenario";

test("Auto-create presets fills free slots by family without changing existing presets @ui", async ({
	api,
	desk,
	page,
}) => {
	test.setTimeout(90_000);
	const showId = await openFreshShow(api, "Automatic presets");
	const findMover = async () =>
		((await api.fixtureProfilesSnapshot()).profiles as FixtureProfile[]).find(
			(profile) => profile.name === "Robin DLS Profile",
		);
	if (!(await findMover())) {
		await api.importFixturePackage(
			await readFile(
				new URL(
					"../assets/fixture-library/robe--robin-dls-profile.toskfixture",
					import.meta.url,
				),
			),
		);
	}
	const mover = await findMover();
	if (!mover) throw new Error("Missing moving head profile");
	const ids = await patchProfile(
		api,
		showId,
		{
			id: mover.id,
			revision: mover.revision,
			modeId: mover.modes[0].id,
			footprint: 64,
		},
		3,
	);
	await api.seedShowObject(showId, "preset", "2.1", {
		name: "Custom white",
		family: "Color",
		number: 1,
		values: {},
		group_values: {},
	});
	await desk.open(api.baseUrl);
	await page
		.getByRole("button", { name: "Desktops / Built-ins", exact: true })
		.click();
	await page.locator(".dock-entry").filter({ hasText: "Presets" }).click();
	const pool = page.locator(".preset-pool-window:visible");
	const choose = (name: string) =>
		pool.getByRole("tab", { name, exact: true }).click();
	const auto = pool.getByRole("button", {
		name: "Auto-create presets",
		exact: true,
	});
	const generate = async (family: string, message: string) => {
		await choose(family);
		await auto.click();
		const modal = page.getByRole("dialog", {
			name: `Auto-create ${family} presets`,
		});
		await expect(modal).toContainText("All compatible fixtures");
		await modal
			.getByRole("button", { name: "Create presets", exact: true })
			.click();
		await expect(modal).toContainText(message);
		await modal.getByRole("button", { name: "Close", exact: true }).click();
	};
	await choose("Intensity");
	await expect(auto).toHaveCount(0);
	const tabs = () => pool.getByRole("tab").evaluateAll((buttons) =>
		buttons.map((button) => Math.round(button.getBoundingClientRect().left)),
	);
	const initial = await tabs();
	await choose("Color");
	await expect(auto).toBeVisible();
	expect(await tabs()).toEqual(initial);
	const bounds = (await auto.boundingBox())!;
	expect(bounds.x + bounds.width).toBeLessThanOrEqual(initial[0] + 1);
	await generate("Color", "Created 15 Color presets");
	await expect(pool.getByText("Red", { exact: true })).toBeVisible();
	await expect(pool.getByText("Custom white", { exact: true })).toBeVisible();
	await generate("Color", "All matching presets already exist");
	await generate("Position", "Created 15 Position presets");
	await expect(pool.getByText("Fan", { exact: true })).toBeVisible();
	await generate("Beam", "Created 7 Beam presets");
	const stored = await api.showObjects<{
		name: string;
		values: Record<string, unknown>;
		universal_values?: Record<string, unknown>;
	}>(showId, "preset");
	expect(stored).toHaveLength(38);
	const preset = (id: string) => stored.find((item) => item.id === id)!.body;
	expect(preset("2.1").name).toBe("Custom white");
	expect(preset("2.2").name).toBe("Red");
	expect(Object.keys(preset("2.2").universal_values ?? {})).toHaveLength(1);
	expect(preset("3.12").name).toBe("Fan");
	expect(Object.keys(preset("3.12").values).sort()).toEqual([...ids].sort());
	expect(Object.keys(preset("4.1").values).sort()).toEqual([...ids].sort());
	await api.openShow(showId, { transition: "hold_current" });
	expect(await api.showObjects(showId, "preset")).toHaveLength(38);
});
