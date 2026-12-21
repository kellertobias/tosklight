import {
	controlSurfaceOscPaths,
	type ProgrammerControlAction,
} from "@tosklight/ui/control-surface-contracts";
import { useRef } from "react";
import { ControlButton } from "../../components/ControlButton";
import { actionRequestId } from "../../controller/actionRequestId";
import type { SendControl } from "../../controller/types";

interface NavigationRailProps {
	page: number;
	alignActive?: boolean;
	send: SendControl;
}

export function NavigationRail({
	page,
	send,
	alignActive = false,
}: NavigationRailProps) {
	const programmerActionIds = useRef(
		new Map<ProgrammerControlAction, string>(),
	);
	const sendProgrammerAction = (
		action: ProgrammerControlAction,
		down: boolean,
	) => {
		const requestId = down
			? actionRequestId()
			: (programmerActionIds.current.get(action) ?? actionRequestId());
		if (down) programmerActionIds.current.set(action, requestId);
		else programmerActionIds.current.delete(action);
		send(controlSurfaceOscPaths.programmer(action), [down, requestId]);
	};
	const programmerKey = (label: "ESCAPE" | "MENU" | "PROG-PLAYBACK") => {
		const action = label.toLowerCase() as ProgrammerControlAction;
		return (
			<ControlButton
				className={`key-${action}`}
				label={label}
				onDown={() => sendProgrammerAction(action, true)}
				onUp={() => sendProgrammerAction(action, false)}
			/>
		);
	};
	return (
		<aside className="left-rail">
			{programmerKey("ESCAPE")}
			{programmerKey("MENU")}
			{programmerKey("PROG-PLAYBACK")}
			<span className="button-spacer" />
			<ControlButton
				className="key-align"
				label="ALIGN"
				lamp={{
					color: alignActive ? "#27c4d8" : "#25303a",
					state: alignActive ? "on" : "off",
				}}
				onDown={() => sendProgrammerAction("align", true)}
				onUp={() => sendProgrammerAction("align", false)}
			/>
			<span className="button-spacer" />
			<ControlButton
				label="PAGE UP"
				onDown={() => sendProgrammerAction("page-up", true)}
				onUp={() => sendProgrammerAction("page-up", false)}
			/>
			<strong>{page}</strong>
			<ControlButton
				label="PAGE DOWN"
				onDown={() => sendProgrammerAction("page-down", true)}
				onUp={() => sendProgrammerAction("page-down", false)}
			/>
		</aside>
	);
}
