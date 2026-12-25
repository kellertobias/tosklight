import { expect, test } from "./bench/core/fixtures";
import {
	angles,
	arrangeRig,
	clearProgrammer,
	select,
	setEach,
	SPOT,
	recordPlayback,
	recordPreset,
	recall,
	storedCues,
	presetBody,
} from "./bench/dynamics/intentFrameScenario";
import {
	channels,
	expectAngles,
	playbackAction,
	poseAfter,
} from "./bench/dynamics/intentFrameOutput";

test("Renumbering a programmed moving light preserves output, defaults, presets and cues @ui", async ({
	api,
	bench,
	page,
	desk,
}) => {
	const rig = await arrangeRig(api, "change fixture ID", [
		{ number: 101, address: "1.1", ...SPOT },
	]);
	const id = rig.ids[101];
	await select(api, rig, [id]);
	await setEach(api, [id], "position", angles(15, -12));
	const capture = await api.request<{ capture_id: string }>(
		"POST",
		"/api/v2/fixture-defaults/preview",
		{ family: "Position" },
	);
	await api.request("POST", "/api/v2/fixture-defaults/update", {
		request_id: crypto.randomUUID(),
		capture_id: capture.capture_id,
		operation: "overwrite",
	});
	await setEach(api, [id], "position", angles(35, 20));
	await recordPreset(api, rig, "Position", 1);
	await setEach(api, [id], "position", angles(-25, 45));
	await recordPlayback(api, 1);
	await clearProgrammer(api, rig);
	const data = async () => ({
		defaults: await api.showObject(rig.showId, "fixture_defaults", "main"),
		preset: await presetBody(api, rig, "Position", 1),
		cues: await storedCues(api, rig),
	});
	const before = await data();
	expect(before.cues).toHaveLength(1);
	await desk.open(api.baseUrl);
	await page.getByRole("button", { name: /Open show menu/ }).click();
	await page.getByRole("button", { name: "Show Patch", exact: true }).click();
	const output = await channels(bench, 1, 20);
	expect(output).toHaveLength(20);
	await page.getByRole("button", { name: "SET", exact: true }).click();
	await page
		.getByRole("button", { name: "Fixture ID 101", exact: true })
		.click();
	await page.keyboard.type("201");
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("button", { name: "Fixture ID 201", exact: true }),
	).toBeVisible();
	expect(await channels(bench, 1, 20)).toEqual(output);
	await api.saveShowRevision(rig.showId, "After fixture ID correction");
	await api.openShow(rig.showId);
	expect(await data()).toEqual(before);
	expectAngles(await poseAfter(api, bench, id), 15, -12, "stored default");
	await select(api, rig, [id]);
	await recall(api, rig, "Position", 1);
	expectAngles(await poseAfter(api, bench, id), 35, 20, "preset recall");
	await clearProgrammer(api, rig);
	await playbackAction(api, { page: 1, position: 1 }, "go");
	expectAngles(await poseAfter(api, bench, id, 2000), -25, 45, "cue playback");
});
