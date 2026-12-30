import type { PlaybackButtonAction, PlaybackDefinition } from "../../api/types";

export const buttonLabels: Record<PlaybackButtonAction, string> = {
	on: "On",
	off: "Off",
	toggle: "Toggle",
	go: "GO +",
	go_minus: "GO −",
	fast_forward: "FFW",
	fast_rewind: "FRW",
	flash: "Flash",
	temp: "Temp",
	swap: "Swap",
	select: "Select",
	select_contents: "Select contents",
	select_dereferenced: "Select dereferenced",
	learn: "Learn",
	double: "Double",
	half: "Half",
	pause: "Pause",
	blackout: "Blackout",
	pause_dynamics: "Pause Dynamics",
	none: "Empty Button",
	dynamic_restart: "Restart",
	dynamic_double_speed: "Double Dynamic Speed",
	dynamic_half_speed: "Half Dynamic Speed",
	dynamic_learn_speed: "Learn Dynamic Speed",
};
export const buttonDescriptions: Record<PlaybackButtonAction, string> = {
	on: "Activates the playback at full virtual level without moving the physical fader.",
	off: "Releases the playback while retaining its physical fader position.",
	toggle: "Alternates the playback between its normal On and Off behavior.",
	go: "Advances to the next cue using its configured timing.",
	go_minus: "Returns to the previous cue using its configured timing.",
	fast_forward:
		"Advances to the next cue with fade and delay bypassed for this transition.",
	fast_rewind:
		"Returns to the previous cue with fade and delay bypassed for this transition.",
	flash: "Applies the playback temporarily while the button is held.",
	temp: "Toggles a temporary, non-destructive playback contribution.",
	swap: "Flashes this playback while temporarily forcing unprotected playbacks to zero.",
	select:
		"Selects this playback or its live Group reference without executing it.",
	select_contents:
		"Selects the fixtures and live Group references used by the cue list.",
	select_dereferenced:
		"Selects the Group's current members as individual fixtures.",
	learn: "Learns the selected Speed Group rate from repeated taps.",
	double: "Doubles the selected Speed Group rate.",
	half: "Halves the selected Speed Group rate.",
	pause:
		"Pauses speed or phase advancement without discarding the learned rate.",
	blackout: "Toggles global blackout.",
	pause_dynamics:
		"Pauses or resumes Effects and Dynamics without deleting their setup.",
	dynamic_restart:
		"Restarts this Dynamic Playback using its configured activation policy.",
	dynamic_double_speed:
		"Doubles this Dynamic Playback's local speed multiplier.",
	dynamic_half_speed: "Halves this Dynamic Playback's local speed multiplier.",
	dynamic_learn_speed:
		"Learns this Dynamic Playback's cycle duration from repeated taps.",
	none: "Leaves this physical button without an assigned action.",
};
export const faderLabels: Record<PlaybackDefinition["fader"], string> = {
	master: "Master",
	temp: "Temp",
	speed: "Speed",
	x_fade: "X-fade",
	direct_bpm: "Direct BPM",
	centered_relative: "Centered relative",
	learned_percentage: "Learned-speed percentage",
};
export const faderDescriptions: Record<PlaybackDefinition["fader"], string> = {
	master: "Controls the assigned playback or master level.",
	temp: "Applies a temporary playback contribution continuously with fader travel.",
	speed: "Controls playback speed.",
	x_fade: "Manually progresses between the current cue and the next cue.",
	direct_bpm: "Maps the fader directly from 0 to 300 BPM.",
	centered_relative:
		"Uses the center as 1× learned speed, slower below and faster above.",
	learned_percentage:
		"Maps the fader from Pause through half speed to the learned speed.",
};
