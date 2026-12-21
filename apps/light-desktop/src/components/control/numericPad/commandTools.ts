import type { ControlSurfaceSource } from "../../../features/controlSurfaceInteraction/registry";
import { routeControlSurfaceIntent } from "../../../features/controlSurfaceInteraction/registry";
import type { SetInteractionController } from "../../../features/controlSurfaceInteraction/SetInteractionProvider";
import type { useApp } from "../../../state/AppContext";
import type { CommandLineSurface } from "../commandLine/useCommandLineSurface";
import { editTargetedCommandWithSoftwareKey, type SoftwareKey } from "../softwareKeypad";
import { applyGestureCommand, resolveCommandKeyGesture } from "./commandKeyGesture";

interface CommandTools {
	command: CommandLineSurface;
	dispatch: ReturnType<typeof useApp>["dispatch"];
	setInteraction: SetInteractionController | null;
}

/** Shared keys on the Programmer keypad and the Playback toolbar. */
export function pressCommandTool(
	{ command, dispatch, setInteraction }: CommandTools,
	key: SoftwareKey,
	shifted: boolean,
	source: ControlSurfaceSource,
) {
	if (key === "SHIFT") {
		dispatch({ type: "SET_SHIFT_ARMED", value: !shifted });
		return true;
	}
	if (key !== "SET" && key !== "CPY" && key !== "MOV" && key !== "DEL")
		return false;
	if (shifted && key === "DEL") {
		dispatch({ type: "SET_MODAL", modal: "systemControlsOpen", value: true });
		return true;
	}
	if (shifted && key === "SET" && setInteraction) {
		void setInteraction.arm(source);
		return true;
	}
	const current = command.read();
	if (!shifted && key === "SET" && current.pristine &&
		routeControlSurfaceIntent({ type: "set", source }).status === "handled")
		return true;
	const intent = resolveCommandKeyGesture(key, { kind: "regular", shifted });
	const next = intent?.type === "command"
		? applyGestureCommand(current.text, current.pristine, intent)
		: editTargetedCommandWithSoftwareKey(
				current.text, key, current.target, current.pristine,
			).command;
	void command.replace(next, false);
	return true;
}
