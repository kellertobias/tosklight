import type { CommandKey, CommandOperationResponse } from "../apps/light-desktop/src/api/generated/light-wire";
import { expect, test } from "./bench/core/fixtures";

test("@api Key releases with gesture metadata are inert across HTTP and WebSocket", async ({ api }) => {
	const keys = "SET GRP CUE PBK OFF UND CLR DEL MOV CPY TRU DIV BACKSPACE AT ENT PRE REC ESC SHIFT TIME DELAY LINK SELECT HIGH PREV NEXT ALL ENC PGUP PGDN ALIGN FADE + - . 0 1 2 3 4 5 6 7 8 9".split(" ") as CommandKey[];
	const first = await api.sendCommandKey("1");
	for (const key of keys) {
		const expected = {
			outcome: "accepted",
			action: key === "SHIFT" ? "shift_released" : "ignored_release",
			command_line: first.command_line,
		};
		const release = {
			key, phase: "release", gesture: { kind: "regular", shifted: false },
		} as const;
		const http = await api.request<CommandOperationResponse>("POST", "/api/v2/command-line/keys", {
			...release, request_id: crypto.randomUUID(),
		});
		expect(http, key).toMatchObject(expected);
		const id = crypto.randomUUID();
		const ws = await api.liveAction<CommandOperationResponse>({
			type: "command_key", request: { ...release, request_id: id },
		}, id);
		expect(ws, key).toMatchObject({ ok: true, payload: expected });
	}
	const id = crypto.randomUUID();
	const next = await api.liveAction<CommandOperationResponse>({
		type: "command_key", request: { key: "2", phase: "press", request_id: id },
	}, id);
	expect(next).toMatchObject({ ok: true, payload: { action: "edited", command_line: {
		text: first.command_line.text + "2", revision: first.command_line.revision + 1,
	} } });
});

test("@ui OSC inspection leaves Preload pending until a separate GO", async ({ api, bench, desk, page }) => {
	await desk.open(bench.baseUrl);
	const hw = await bench.osc();
	const press = async (name: string) => {
		const path = "/light/desk/programmer/" + name;
		const id = crypto.randomUUID();
		await hw.send(path, [true, id]);
		await hw.send(path, [false, id]);
	};
	const pending = async () => (await api.request<{ projection: unknown }>(
		"GET", "/api/v2/programmer/preload-values/snapshot",
	)).projection;
	const dmx = async () => (await bench.tick(5000)).universes.find(u => u.universe === 1)?.slots[0];
	const title = page.getByText("Pending Preload", { exact: true });
	await hw.subscribe("pre-inspect", "desk");
	try {
		await press("preload/hold");
		await expect(title).toBeVisible();
		await press("escape");
		await expect(title).toBeHidden();
		const empty = await pending();
		for (const key of ["preload", "digit-1", "at", "digit-5", "digit-0", "enter"]) await press(key);
		await expect.poll(pending).not.toEqual(empty);
		const before = await pending();
		expect(await dmx()).toBe(0);
		await press("preload/hold");
		await expect(title).toBeVisible();
		expect(await pending()).toEqual(before);
		expect(await dmx()).toBe(0);
		await press("escape");
		await expect(title).toBeHidden();
		expect(await pending()).toEqual(before);
		expect(await dmx()).toBe(0);
		await press("preload");
		// UDP delivery is asynchronous. Wait for the authoritative GO to settle
		// before advancing the output clock.
		await expect.poll(pending).not.toEqual(before);
		await expect.poll(dmx).toBe(128);
	} finally {
		await hw.unsubscribe("pre-inspect");
	}
});

test("@ui OSC faders update all visible times and desk feedback without reload", async ({ bench, desk, page }) => {
	await desk.open(bench.baseUrl);
	const hw = await bench.osc();
	await hw.subscribe("fade-sync", "desk");
	try {
		for (const level of [0.5, 0.25]) {
			const mark = hw.mark();
			const names = ["prog-fade", "cue-fade", "release-fade"];
			for (const name of names) await hw.sendFloat("/light/desk/programmer/" + name, level);
			await expect(page.getByText((20 * level).toFixed(1) + "s", { exact: true }).first()).toBeVisible();
			await expect(page.getByText((60 * level).toFixed(1) + "s", { exact: true })).toHaveCount(2);
			await expect.poll(async () => {
				await bench.tick(100);
				return names.map(name => hw.messages.slice(mark).reverse().find(
					m => m.address === "/light/desk/feedback/programmer/" + name,
				)?.arguments[0]);
			}).toEqual([level, level, level]);
		}
	} finally {
		await hw.unsubscribe("fade-sync");
	}
});

test("@ui Attached OSC page chords and REC share the screen's modal owner", async ({ api, bench, desk, page, show }) => {
	await desk.open(bench.baseUrl);
	const hw = await bench.osc();
	const edge = (key: string, down: boolean) => hw.send("/light/desk/programmer/" + key, [down]);
	const tap = async (key: string) => {
		await edge(key, true);
		await edge(key, false);
	};
	await hw.subscribe("page-owner", "desk");
	try {
		const menu = page.getByRole("dialog", { name: "Playback pages" });
		await expect(page.getByRole("button", { name: "Page 1", exact: true })).toBeVisible();
		for (const [first, second] of [["page-up", "page-down"], ["page-down", "page-up"]]) {
			await edge(first, true);
			await page.waitForTimeout(360);
			await edge(second, true);
			await expect(menu).toBeVisible();
			await edge(first, false);
			await edge(second, false);
			await tap("escape");
			await expect(menu).toBeHidden();
		}
		for (const number of [1, 2, 3, 4]) {
			await api.seedShowObject(show.id, "playback_page", String(number), {
				number, name: "Page " + number, assignments: {},
			}, 0);
		}
		await page.reload();
		const checkPage = async (number: number) => {
			await expect(page.getByRole("button", { name: "Page " + number, exact: true })).toBeEnabled();
		};
		await checkPage(1);
		for (const number of [2, 3, 4]) {
			await tap("page-up");
			await checkPage(number);
		}
		for (const number of [3, 2]) {
			await tap("page-down");
			await checkPage(number);
		}
		for (const key of ["digit-1", "at", "digit-6", "digit-0", "enter", "record"]) await tap(key);
		await expect(page.getByText("REC ARMED", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: /^Intensity(?: \d+ of \d+)?$/ }).click();
		const dialog = page.getByRole("dialog", { name: "Intensity defaults" });
		await expect(dialog.getByRole("button", { name: "Overwrite Default" })).toBeEnabled();
		await tap("escape");
		await expect(dialog).toBeHidden();
		expect((await bench.tick(5000)).universes.find(u => u.universe === 1)?.slots[0]).toBe(153);
	} finally {
		await hw.unsubscribe("page-owner");
	}
});
