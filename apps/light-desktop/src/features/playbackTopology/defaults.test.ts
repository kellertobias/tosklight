import { describe, expect, it, vi } from "vitest";
import type { PlaybackDefinition } from "../../api/types";
import type { ShowObject } from "../showObjects/contracts";
import type { PlaybackTopologyActions } from "./contracts";
import { captureTab, followTab, inherit } from "./defaults";
import { nextDefaultChange } from "./PlaybackDefaultSync";

const legacy: PlaybackDefinition = {
	name: "Original",
	target: { type: "cue_list", cue_list_id: "main" },
	buttons: ["go", "off", "flash"],
	fader: "master",
	auto_off: true,
	go_activates: true,
	xfade_millis: 0,
	color: "#ff0000",
};
const behavior = captureTab(
	{ ...legacy, protect_from_swap: true }, "behavior",
	{ auto_off_at_zero: true, auto_off_flash_release: false },
);
const layout = captureTab({ ...legacy, fader: "x_fade" }, "layout", null);
const linked = followTab(followTab(legacy, "layout", true), "behavior", true);

function page(assignments: Record<string, PlaybackDefinition>): ShowObject<"playback_page"> {
	return {
		id: "page-four", revision: 3, kind: "playback_page", updated_at: "",
		body: { number: 4, name: "Main", assignments },
	};
}

describe("desk defaults", () => {
	it("keeps all legacy assignments and different functions untouched", () => {
		const other = { ...linked, target: { type: "grand_master" as const } };
		expect(nextDefaultChange([page({1: legacy, 2: other})], [], [layout, behavior])).toBeUndefined();
	});
	it("writes just the linked tab with the revision of the correct page", () => {
		const custom = followTab(linked, "behavior", false);
		const change = nextDefaultChange([page({1: legacy, 5: custom})], [], [layout, behavior]);
		const updatePlayback = vi.fn();
		change?.apply({updatePlayback} as unknown as PlaybackTopologyActions);
		expect(updatePlayback).toHaveBeenCalledWith(
			{page: 4, position: 5}, {...custom, fader: "x_fade", footprint:{type:"normal"}, button_count:3, has_fader:true},
			{expectedPageObjectId: "page-four", expectedPageRevision: 3},
		);
	});
	it("preserves shared Cuelist switches for any unlinked user, and converges after an update", () => {
		const list: ShowObject<"cue_list"> = {
			kind: "cue_list", id: "stored-main", revision: 5, updated_at: "",
			body: {id:"main", name:"Main", priority:0, mode:"sequence", looped:false, cues:[]},
		};
		const profiles = [behavior, layout];
		const applied = inherit(linked, profiles);
		expect(nextDefaultChange([page({1: applied, 2: legacy})], [list], profiles)).toBeUndefined();
		const saveCueList = vi.fn();
		nextDefaultChange([page({1: applied})], [list], profiles)?.apply({saveCueList} as unknown as PlaybackTopologyActions);
		expect(saveCueList).toHaveBeenCalledWith("main", 5, "stored-main", expect.objectContaining({auto_off_at_zero:true}));
		list.body.auto_off_at_zero = true;
		expect(nextDefaultChange([page({1: applied})], [list], profiles)).toBeUndefined();
	});
});
