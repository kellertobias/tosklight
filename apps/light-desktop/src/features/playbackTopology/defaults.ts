import type { PlaybackDefinition } from "../../api/types";
import type {
	PlaybackFunction, PlaybackInheritance, PlaybackTabDefault,
} from "../../api/generated/light-wire";

export type DefaultTab = PlaybackTabDefault["tab"];
export type CueBehavior = {auto_off_at_zero: boolean; auto_off_flash_release: boolean};
export const functions = {
	cue_list: "Cue List", group: "Group Master", speed_group: "Speed Master",
	dynamic: "Dynamic", macro: "Macro", timecode: "Timecode",
	grand_master: "Grand Master", programmer_fade: "Programmer Fade", cue_fade: "Cue Fade",
} satisfies Record<PlaybackFunction, string>;

export function captureTab(
	draft: PlaybackDefinition, tab: DefaultTab, cue: CueBehavior | null,
	target: PlaybackFunction = draft.target.type,
): PlaybackTabDefault {
	if (tab === "layout") return {
		tab, function: target,
		buttons: draft.buttons, button_count: draft.button_count ?? 3,
		has_fader: draft.has_fader ?? true, fader: draft.fader,
		footprint: draft.footprint ?? {type: "normal"},
	};
	const a = draft.target.type === "dynamic" ? draft.target.assignment : null;
	return {
		tab, function: target, protect_from_swap: Boolean(draft.protect_from_swap),
		auto_off: draft.auto_off,
		auto_off_at_zero: Boolean(a?.auto_off_at_zero ?? cue?.auto_off_at_zero),
		auto_off_flash_release: Boolean(a?.auto_off_flash_release ?? cue?.auto_off_flash_release),
		...(a && target === "dynamic" ? {dynamic: {
			fader_mode: a.fader_mode, priority: a.priority,
			activation_override: a.activation_override ?? null, resume_policy: a.resume_policy,
			local_speed_multiplier: a.local_speed_multiplier,
			crossfade_non_intensity: a.crossfade_non_intensity,
			auto_off_full_control: a.auto_off_full_control,
		}} : {}),
	};
}

export function applyTab(draft: PlaybackDefinition, profile: PlaybackTabDefault): PlaybackDefinition {
	if (draft.target.type !== profile.function) return draft;
	if (profile.tab === "layout") {
		const {buttons, button_count, has_fader, fader, footprint} = profile;
		return {...draft, buttons, button_count: button_count as 0|1|2|3, has_fader, fader, footprint};
	}
	const next = {...draft, protect_from_swap: profile.protect_from_swap};
	if (draft.target.type === "cue_list") next.auto_off = profile.auto_off;
	if (draft.target.type === "dynamic" && profile.dynamic) {
		next.target = {...draft.target, assignment: {
			...draft.target.assignment, ...profile.dynamic,
			auto_off_at_zero: profile.auto_off_at_zero,
			auto_off_flash_release: profile.auto_off_flash_release,
		}};
	}
	return next;
}

export function followTab(draft: PlaybackDefinition, tab: DefaultTab, follow: boolean) {
	const current: PlaybackInheritance = draft.follow_defaults ?? {behavior: false, layout: false};
	if (current[tab] === follow) return draft;
	return {...draft, follow_defaults: {...current, [tab]: follow}};
}

export function inherit(draft: PlaybackDefinition, profiles: readonly PlaybackTabDefault[]) {
	let result = draft;
	for (const profile of profiles) {
		if (draft.follow_defaults?.[profile.tab] === true)
			result = applyTab(result, profile);
	}
	return result;
}

export function factoryTab(draft: PlaybackDefinition, tab: DefaultTab, buttons: number, fader: boolean, cue: CueBehavior) {
	const type = draft.target.type;
	if (tab === "behavior") {
		const base = captureTab({...draft, protect_from_swap: false, auto_off: true}, tab, cue);
		if (base.tab === "behavior" && type === "dynamic") {
			base.auto_off_at_zero = base.auto_off_flash_release = false;
			base.dynamic = {
				fader_mode: "size_and_master", priority: 0, activation_override: null,
				resume_policy: "follow_dynamic", local_speed_multiplier: {numerator: 1, denominator: 1},
				crossfade_non_intensity: false, auto_off_full_control: true,
			};
		}
		return base;
	}
	const standard: Record<PlaybackFunction, PlaybackDefinition["buttons"]> = {
		cue_list: ["go_minus","go","flash"], group: ["select","select_dereferenced","flash"],
		speed_group: ["double","half","learn"], dynamic: ["off","pause","flash"],
		macro: ["go","none","none"], timecode: ["go","pause","off"],
		grand_master: ["blackout","pause_dynamics","flash"],
		programmer_fade: ["double","half","off"], cue_fade: ["double","half","off"],
	};
	return {
		tab, function: type, button_count: buttons,
		buttons: standard[type].map((action, index) => index < buttons ? action : "none") as PlaybackDefinition["buttons"],
		has_fader: type !== "macro" && type !== "timecode" && fader,
		fader: type === "speed_group" ? "learned_percentage" : "master",
		footprint: {type:"normal"},
	} satisfies PlaybackTabDefault;
}
