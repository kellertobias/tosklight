import { feedbackPlaybackOffset } from "@tosklight/ui/control-surface-contracts";
import type { Blink, FeedbackMessage, FeedbackState, Lamp } from "./types";
import { reduceNative, type NativeFrame } from "./nativeFeedback";
import { initialFeedbackState } from "./types";

export type FeedbackAction =
	| { type: "connection-requested" }
	| { type: "connection-established" }
	| { type: "native-feedback"; frame: NativeFrame }
	| { type: "feedback-received"; feedback: FeedbackMessage };

function unwrapArgument(value: unknown): unknown {
	if (typeof value === "object" && value !== null) {
		return Object.values(value as Record<string, unknown>)[0];
	}
	return value;
}

function feedbackColor(red: unknown, green: unknown, blue: unknown): string {
	const channel = (value: unknown) => Math.round(Number(value) * 255);
	return `rgb(${channel(red)} ${channel(green)} ${channel(blue)})`;
}

function withLamp(
	lamps: Record<string, Lamp>,
	key: string,
	lamp: Lamp,
): Record<string, Lamp> {
	return { ...lamps, [key]: lamp };
}

export function reduceFeedback(
	state: FeedbackState,
	feedback: FeedbackMessage,
): FeedbackState {
	const parts = feedback.address.split("/");
	const arguments_ = feedback.arguments.map(unwrapArgument);
	let next = state.connected ? state : { ...state, connected: true };

	const fade = feedback.address.match(
		/\/feedback\/programmer\/((?:prog|cue|release)-fade)$/u,
	);
	if (fade) {
		const value = Number(arguments_[0]);
		if (
			Number.isFinite(value) &&
			value >= 0 &&
			value <= 1 &&
			next.fades[fade[1]] !== value
		)
			next = { ...next, fades: { ...next.fades, [fade[1]]: value } };
	}
	if (feedback.address.endsWith("/feedback/page")) {
		const page = Number(arguments_[0]);
		if (page !== next.page) next = { ...next, page };
	}
	if (feedback.address.endsWith("/feedback/update/armed")) {
		const updateArmed = Boolean(arguments_[0]);
		if (updateArmed !== next.updateArmed) next = { ...next, updateArmed };
	}

	if (feedback.address.endsWith("/feedback/programmer/align/active")) {
		const alignActive = Boolean(arguments_[0]);
		if (alignActive !== next.alignActive) next = { ...next, alignActive };
	}

	const highlightOffset = parts.indexOf("highlight");
	if (highlightOffset >= 0 && parts[highlightOffset - 1] === "feedback") {
		next = reduceHighlight(next, parts[highlightOffset + 1], arguments_[0]);
	}

	const speedOffset = parts.indexOf("speed-group");
	if (speedOffset >= 0 && parts[speedOffset + 2] === "manual-bpm") {
		const group = Number(parts[speedOffset + 1]);
		const bpm = Number(arguments_[0]);
		if (
			Number.isFinite(bpm) &&
			(!next.manualRateReceived?.[group] || next.speedBpms[group] !== bpm)
		)
			next = {
				...next,
				speedBpms: { ...next.speedBpms, [group]: bpm },
				manualRateReceived: { ...next.manualRateReceived, [group]: true },
			};
	} else if (speedOffset >= 0) {
		next = reduceSpeedGroup(next, Number(parts[speedOffset + 1]), arguments_);
	}

	const playbackOffset = feedbackPlaybackOffset(parts);
	return playbackOffset < 0
		? next
		: reducePlayback(next, parts, playbackOffset, arguments_);
}

function reduceHighlight(
	state: FeedbackState,
	field: string | undefined,
	value: unknown,
): FeedbackState {
	if (field === "active") {
		const active = Boolean(value);
		if (active === state.highlight.active) return state;
		return {
			...state,
			highlight: { ...state.highlight, active },
			lamps: withLamp(state.lamps, "highlight", {
				color: active ? "#27c4d8" : "#25303a",
				state: active ? "on" : "off",
			}),
		};
	}
	if (field === "can-next") {
		if (Boolean(value) === state.highlight.canNext) return state;
		return {
			...state,
			highlight: { ...state.highlight, canNext: Boolean(value) },
		};
	}
	if (field === "can-previous") {
		if (Boolean(value) === state.highlight.canPrevious) return state;
		return {
			...state,
			highlight: { ...state.highlight, canPrevious: Boolean(value) },
		};
	}
	return state;
}

function reduceSpeedGroup(
	state: FeedbackState,
	number: number,
	arguments_: unknown[],
): FeedbackState {
	const bpm = Number(arguments_[0]);
	const stateName: Blink = arguments_[4] === "off" ? "off" : "on";
	const lamp = {
		color: feedbackColor(arguments_[1], arguments_[2], arguments_[3]),
		state: stateName,
		bpm,
	};
	const currentLamp = state.lamps[`speed/${number}`];
	// Older desks expose just the beat lamp. Once a RATE projection is
	// available, packet order must never make that slider follow the master.
	const rate = state.manualRateReceived?.[number]
		? state.speedBpms[number]
		: bpm;
	if (
		state.speedBpms[number] === rate &&
		currentLamp?.color === lamp.color &&
		currentLamp.state === lamp.state &&
		currentLamp.bpm === lamp.bpm
	) {
		return state;
	}
	return {
		...state,
		speedBpms: { ...state.speedBpms, [number]: rate },
		lamps: withLamp(state.lamps, `speed/${number}`, lamp),
	};
}

function reducePlayback(
	state: FeedbackState,
	parts: string[],
	offset: number,
	arguments_: unknown[],
): FeedbackState {
	const page = Number(parts[offset + 1]);
	const slot = Number(parts[offset + 2]);
	if (
		!Number.isInteger(page) ||
		page < 1 ||
		page > 99 ||
		!Number.isInteger(slot) ||
		slot < 1 ||
		slot > 1000
	)
		return state;
	const address = `${page}/${slot}`;
	if (parts[offset + 3] === "fader") {
		const level = Number(arguments_[0]);
		if (state.levels[address] === level) return state;
		return {
			...state,
			levels: { ...state.levels, [address]: level },
		};
	}
	if (parts[offset + 3] === "button" && parts.length === offset + 5) {
		const key = `${address}/${parts[offset + 4]}`;
		const lamp: Lamp = {
			color: feedbackColor(arguments_[0], arguments_[1], arguments_[2]),
			state: String(arguments_[3]) as Blink,
		};
		const current = state.lamps[key];
		if (current?.color === lamp.color && current.state === lamp.state) {
			return state;
		}
		return {
			...state,
			lamps: withLamp(state.lamps, key, lamp),
		};
	}
	return state;
}

export function feedbackReducer(
	state: FeedbackState = initialFeedbackState,
	action: FeedbackAction,
): FeedbackState {
	if (action.type === "connection-requested") {
		return initialFeedbackState;
	}
	if (action.type === "connection-established") {
		return state.connected ? state : { ...state, connected: true };
	}
	if (action.type === "native-feedback")
		return reduceNative(state, action.frame);
	return reduceFeedback(state, action.feedback);
}
