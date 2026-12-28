import type { PlaybackAddressValue } from "../../../api/playbackAddress";
import type { RecordCueInput } from "../../../features/cueRecording/contracts";
import type { CueRecordPlan } from "../../../features/recordUpdateOptions/options";
import { loadRecordSettings } from "../../setup/ProgrammerDefaults";

/** Mirror the command service's armed_record_option, including its short forms. */
export function playbackRecordCommand(text?: string): string | null {
	const command = text?.trim().toUpperCase().replace(/\s+/g, " ")
		.replace(/^REC\b/, "RECORD").replace(/^RECORD \+$/, "RECORD MERGE");
	return command && /^RECORD(?: (?:SMART|MERGE|ADD EXISTING|ADD CUE))?$/.test(command)
		? command : null;
}

export function playbackRecordInput(
	address: PlaybackAddressValue,
	plan: CueRecordPlan,
): RecordCueInput {
	return {
		target: { kind: "playback", ...address },
		...plan,
		timing: {},
		cueOnly: loadRecordSettings().cueOnly,
		capturePolicy: "current_capture",
		activationPolicy: "go_to_if_normal",
	};
}
