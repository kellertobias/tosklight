import { CopyErrorButton } from "@tosklight/ui";
import type {
	DeviceStatus,
	HardwareMode,
	LastInput,
} from "../controller/types";
import { describeDevice } from "../transport/nativeBridge";

const modes: Array<{ mode: HardwareMode; label: string }> = [
	{ mode: "osc", label: "OSC" },
	{ mode: "native", label: "Native Hardware" },
	{ mode: "native-simulator", label: "Native Simulator" },
];

interface ModeSelectorProps {
	activeMode: HardwareMode;
	setMode: (mode: HardwareMode) => Promise<void>;
}

export function ModeSelector({ activeMode, setMode }: ModeSelectorProps) {
	return (
		<fieldset className="mode-selector" aria-label="Input mode">
			{modes.map(({ mode, label }) => (
				<button
					key={mode}
					type="button"
					aria-pressed={activeMode === mode}
					className={activeMode === mode ? "active" : ""}
					onClick={() => void setMode(mode)}
				>
					{label}
				</button>
			))}
		</fieldset>
	);
}

interface LinkStatusProps {
	activeMode: HardwareMode;
	connected: boolean;
	page: number;
	device: DeviceStatus;
	lastInput: LastInput | null;
	linkError: string | null;
}

export function LinkStatus({
	activeMode,
	connected,
	page,
	device,
	lastInput,
	linkError,
}: LinkStatusProps) {
	const desk = linkError
		? `✕ ${linkError}`
		: connected
			? `● Desk connected · page ${page}`
			: "○ Connecting to desk…";
	const input =
		activeMode === "native"
			? "Input from the attached device · on-screen controls mirror only"
			: activeMode === "native-simulator"
				? lastInput
					? `Last native input: ${lastInput.path}`
					: "No native input yet"
				: lastInput
					? `Last OSC input: ${lastInput.path}`
					: "No OSC input yet";
	return (
		<div className="link-status" role="status" aria-label="Link status">
			<strong className="link-mode">
				{activeMode === "native"
					? "Native Hardware"
					: activeMode === "native-simulator"
						? "Native Simulator"
						: "OSC"}
			</strong>
			{activeMode !== "osc" && (
				<span className={`device-state-${device.state}`}>
					{describeDevice(device)}
					{device.state === "error" ? (
						<CopyErrorButton text={describeDevice(device)} />
					) : null}
				</span>
			)}
			<span
				className={
					linkError ? "device-state-error" : connected ? "connected" : ""
				}
			>
				{desk}
				{linkError ? <CopyErrorButton text={linkError} /> : null}
			</span>
			<small>{input}</small>
		</div>
	);
}
