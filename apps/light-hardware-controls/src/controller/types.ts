export type Blink = "off" | "on" | "slow" | "medium" | "fast";

export interface Lamp {
	color: string;
	state: Blink;
	bpm?: number;
}

export interface HighlightFeedback {
	active: boolean;
	canNext: boolean;
	canPrevious: boolean;
}

export interface FeedbackMessage {
	address: string;
	arguments: unknown[];
}

export interface FeedbackState {
	connected: boolean;
	page: number;
	fades: Record<string, number>;
	levels: Record<string, number>;
	lamps: Record<string, Lamp>;
	speedBpms: Record<number, number>;
	manualRateReceived?: Record<number, boolean>;
	highlight: HighlightFeedback;
	updateArmed: boolean;
	alignActive: boolean;
}

/** Which input path the test application exercises. */
export type HardwareMode = "osc" | "native" | "native-simulator";

export interface ControllerSettings {
	host: string;
	port: number;
	desk: string;
	top: boolean;
	mode: HardwareMode;
	/** Desk HTTP port, read in Native Hardware mode for native-extension health. */
	serverPort: number;
	/** Loopback relay exposed by the supervised native simulator extension. */
	simulatorPort: number;
}

export type DeviceState =
	| "stopped"
	| "starting"
	| "connected"
	| "unavailable"
	| "error";

export interface DeviceStatus {
	state: DeviceState;
	name?: string | null;
	message?: string | null;
}

export interface LastInput {
	path: string;
}

export type ControlArgument = boolean | number | string;
export type SendControl = (path: string, arguments_: ControlArgument[]) => void;

export const darkLamp: Lamp = { color: "#25303a", state: "off" };

export const initialFeedbackState: FeedbackState = {
	connected: false,
	page: 1,
	fades: {},
	levels: {},
	lamps: {},
	speedBpms: {},
	highlight: { active: false, canNext: false, canPrevious: false },
	updateArmed: false,
	alignActive: false,
};
