import { expect, test } from "./bench/core/fixtures";
import { BrowserPatch } from "./bench/show-setup/patchScenario";
import { angles, programmerValues } from "./bench/dynamics/intentFrameScenario";
import { expectAngles, poseAfter } from "./bench/dynamics/intentFrameOutput";
import { programmer } from "./support/catalog";

test("Position on selected wash cells moves each shared head once in order @ui", async ({
	api,
	bench,
	desk,
	page,
}) => {
	const patch = new BrowserPatch(api, page, desk);
	for (const number of [101, 102]) {
		await patch.via.api.add({
			number,
			name: `Wash ${number}`,
			manufacturer: "ROBE",
			profile: "Robin 600X LEDWash",
			mode: "Mode 6",
			address: number === 101 ? "1.101" : "1.126",
		});
	}
	const fixtures = (await api.patch()).fixtures;
	const washes = [102, 101].map((n) => fixtures.find((f) => f.fixture_number === n)!);
	const selected = washes.flatMap((f) => f.logical_heads.map((head) => head.fixture_id));
	expect(selected).toHaveLength(6);
	await desk.open(api.baseUrl);
	await desk.openFixtures();
	await api.executeCommandLine("102 + 101");
	await expect.poll(async () => (await programmer(api)).selected).toEqual(selected);
	await page.getByRole("button", { name: /^Position(?: 1 of 2)?$/ }).click();
	for (const [label, keys] of [
		["Pan", ["3", "0", "THRU", "−", "3", "0"]],
		["Tilt", ["2", "0"]],
	] as const) {
		const edit = page.getByRole("button", { name: new RegExp(`^Set Enc [0-9]+ · ${label}.* value$`) });
		await expect(edit).toBeEnabled();
		await edit.click();
		const dialog = page.getByRole("dialog", { name: new RegExp(`· ${label}.* value$`) });
		for (const key of [...keys, "ENTER"])
			await desk.click(dialog.getByRole("button", { name: key, exact: true }));
		await expect(dialog).toBeHidden();
	}
	await expect.poll(async () => {
		const positions = await programmerValues(api, "position");
		return Object.fromEntries(positions.map((entry) => [entry.fixture_id, entry.value]));
	}).toEqual({
		[washes[0].fixture_id]: angles(30, 20),
		[washes[1].fixture_id]: angles(-30, 20),
	});
	expect((await programmer(api)).selected).toEqual(selected);
	expectAngles(await poseAfter(api, bench, washes[0].fixture_id, 3500), 30, 20);
	expectAngles(await poseAfter(api, bench, washes[1].fixture_id), -30, 20);
});
