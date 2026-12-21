import type { SoftwareKey } from "@tosklight/ui/programmer-keypad";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { darkLamp, type Lamp } from "../controller/types";

type HardwareKey =
	| SoftwareKey
	| "HIGH"
	| "PREV"
	| "NEXT"
	| "ALL"
	| "RECORD"
	| "PRELOAD GO"
	| "PROGRAMMER / PLAYBACK";

interface ControlButtonProps {
	label: string;
	lamp?: Lamp;
	onDown: () => void;
	onUp: () => void;
	onHold?: () => void;
	onCancel?: () => void;
	holdMs?: number;
	className?: string;
	style?: CSSProperties;
	keypadKey?: HardwareKey;
	showHoldFeedback?: boolean;
	disabled?: boolean;
}

export function ControlButton({
	label,
	lamp = darkLamp,
	onDown,
	onUp,
	onHold,
	onCancel,
	holdMs = 650,
	className = "",
	style,
	keypadKey,
	showHoldFeedback = true,
	disabled = false,
}: ControlButtonProps) {
	const timer = useRef<number | undefined>(undefined);
	const [long, setLong] = useState(false);
	const [pressed, setPressed] = useState(false);

	const active = useRef<{
		pointer: number;
		cancel: () => void;
		release: () => void;
	} | null>(null);
	const finish = (cancel: boolean, pointer?: number) => {
		const held = active.current;
		if (!held || (pointer !== undefined && held.pointer !== pointer)) return;
		active.current = null;
		clearTimeout(timer.current);
		setPressed(false);
		setLong(false);
		if (cancel) held.cancel();
		else held.release();
	};
	useEffect(() => {
		const cancel = () => finish(true);
		window.addEventListener("blur", cancel);
		return () => {
			window.removeEventListener("blur", cancel);
			cancel();
		};
	}, []);
	return (
		<button
			type="button"
			disabled={disabled}
			className={`control-button ${lamp.state} ${lamp.state === "on" && lamp.bpm ? "beat" : ""} ${pressed ? "local-pressed" : ""} ${className}`}
			data-keypad-key={keypadKey}
			style={
				{
					...style,
					"--lamp": lamp.color,
					"--bpm": lamp.bpm ?? 60,
				} as CSSProperties
			}
			onPointerDown={(event) => {
				if (disabled || active.current) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				setPressed(true);
				let fired = false;
				active.current = {
					pointer: event.pointerId,
					cancel:
						onCancel ??
						(() => {
							if (!onHold) onUp();
						}),
					release: () => {
						if (fired) return;
						if (onHold) onDown();
						onUp();
					},
				};
				timer.current = window.setTimeout(() => {
					setLong(true);
					if (onHold) {
						fired = true;
						onHold();
					}
				}, holdMs);
				if (!onHold) onDown();
			}}
			onPointerUp={(event) => finish(false, event.pointerId)}
			onPointerCancel={(event) => finish(true, event.pointerId)}
			onLostPointerCapture={(event) => finish(true, event.pointerId)}
			onClick={(event) => {
				// Native keyboard activation has no pointer edges.
				if (event.detail === 0 && !active.current) {
					onDown();
					onUp();
				}
			}}
		>
			<span>{label}</span>
			{showHoldFeedback && long && <i>LONG</i>}
		</button>
	);
}
