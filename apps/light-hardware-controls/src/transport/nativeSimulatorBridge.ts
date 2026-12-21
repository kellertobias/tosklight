import type { NativeFrame } from "../controller/nativeFeedback";
import { invoke, Channel } from "@tauri-apps/api/core";
import type { ControlArgument, ControllerSettings } from "../controller/types";

export type NativeSimulatorControl =
	| { kind: "button"; control_id: string; pressed: boolean }
	| { kind: "absolute"; control_id: string; value: number }
	| { kind: "relative"; control_id: string; delta: number };

export interface NativeSimulatorBridge {
	open(
		target: Pick<ControllerSettings, "host" | "simulatorPort">,
		feedback: (frame: NativeFrame) => void,
	): Promise<void>;
	send(path: string, arguments_: ControlArgument[]): Promise<void>;
	close(): Promise<void>;
}

export const tauriNativeSimulatorBridge: NativeSimulatorBridge = {
	async open({ host, simulatorPort }, feedback) {
		const channel = new Channel<NativeFrame>();
		channel.onmessage = feedback;
		await invoke("connect_native_simulator", {
			host,
			port: Number(simulatorPort),
			channel,
		});
	},
	async send(path, arguments_) {
		await invoke("send_native_simulator_control", {
			controls: simulatorControls(path, arguments_),
		});
	},
	async close() {
		await invoke("disconnect_native_simulator");
	},
};

// Encoder clicks and navigation arrive from the UI as complete gestures.
export function simulatorControls(
	path: string,
	args: ControlArgument[],
): NativeSimulatorControl[] {
	const control = simulatorControl(path, args);
	if (
		control.kind === "button" &&
		(control.control_id.startsWith("navigation-") ||
			control.control_id.startsWith("encoder-"))
	) {
		return [control, { ...control, pressed: false }];
	}
	return [control];
}

const token = (value: ControlArgument | undefined) =>
	String(value ?? "").toLowerCase();

/** Translate the simulator surface into declared, typed extension controls. No OSC address crosses the relay. */
export function simulatorControl(
	path: string,
	arguments_: ControlArgument[],
): NativeSimulatorControl {
	const normalized = path.replace(/^\/+|\/+$/gu, "");
	const encoder = /^encode\/(\d+)$/u.exec(normalized);
	if (encoder) {
		const action = token(arguments_[0]);
		if (action === "press")
			return {
				kind: "button",
				control_id: `encoder-${encoder[1]}-press`,
				pressed: true,
			};
		if (["up", "right"].includes(action))
			return {
				kind: "relative",
				control_id: `encoder-${encoder[1]}-${action === "right" ? "secondary" : "turn"}`,
				delta: 1,
			};
		if (["down", "left"].includes(action))
			return {
				kind: "relative",
				control_id: `encoder-${encoder[1]}-${action === "left" ? "secondary" : "turn"}`,
				delta: -1,
			};
		throw new Error(`unsupported encoder action: ${action}`);
	}
	if (normalized === "nav") {
		const action = token(arguments_[0]);
		if (!["up", "down", "left", "right", "press"].includes(action))
			throw new Error(`unsupported navigation action: ${action}`);
		return {
			kind: "button",
			control_id: `navigation-${action}`,
			pressed: true,
		};
	}
	if (
		/\/fader$/u.test(normalized) ||
		/programmer\/(?:prog|cue|release)-fade$/u.test(normalized)
	) {
		const value = Number(arguments_[0]);
		if (!Number.isFinite(value) || value < 0 || value > 1)
			throw new Error(
				"absolute simulator controls require a value from 0 through 1",
			);
		return {
			kind: "absolute",
			control_id: controlId(normalized),
			value,
		};
	}
	if (/^speed-group\/\d+\/encoder$/u.test(normalized)) {
		const bpm = Number(arguments_[0]);
		if (!Number.isFinite(bpm) || bpm < 1 || bpm > 999)
			throw new Error(
				"native simulator speed controls require a BPM value from 1 through 999",
			);
		return {
			kind: "absolute",
			control_id: controlId(normalized),
			value: (bpm - 1) / 998,
		};
	}
	if (normalized === "page")
		throw new Error("native simulator page changes require a page key gesture");
	const pressed = arguments_[0];
	if (typeof pressed !== "boolean")
		throw new Error(
			`native simulator button ${normalized} requires a boolean edge`,
		);
	return {
		kind: "button",
		control_id: controlId(normalized),
		pressed,
	};
}

function controlId(path: string): string {
	const playback = /^playback\/(\d+)\/(\d+)\/(button\/[123]|fader)$/u.exec(
		path,
	);
	if (playback)
		return `page-playback-${playback[2]}-${playback[3].replaceAll("/", "-")}`;
	if (path.includes("page-playback") || path.includes("virtual-playback"))
		throw new Error("retired Playback addressing");
	return path.replaceAll("/", "-").replaceAll("_", "-");
}
