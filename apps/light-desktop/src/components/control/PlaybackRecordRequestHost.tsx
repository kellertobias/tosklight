import { useEffect, useRef, useState } from "react";
import {
	MAX_PLAYBACK_PAGE,
	MAX_PLAYBACK_POSITION,
	type PlaybackAddressValue,
} from "../../api/playbackAddress";
import type { RecordUpdateOption } from "../../api/types";
import { useCueRecording } from "../../features/cueRecording/CueRecordingProvider";
import {
	useActiveShowId,
	useSessionSnapshot,
} from "../../features/deskSnapshot/DeskSnapshotState";
import { usePlaybackTopologyView } from "../../features/playbackTopology/PlaybackTopologyView";
import {
	useProgrammingCommandLineActions,
	useProgrammingCommandLineView,
} from "../../features/programmingInteraction/ProgrammingInteractionView";
import { useProgrammingUpdate } from "../../features/programmingUpdate/ProgrammingUpdateProvider";
import {
	optionLabel,
	optionRecordPlan,
	resolveRecordOption,
	smartChoiceRecordPlan,
	type TouchCueRecordChoice,
} from "../../features/recordUpdateOptions/options";
import { useApp } from "../../state/AppContext";
import { CueRecordChoiceDialog } from "./playbackFaderBank/CueRecordChoiceModal";
import { playbackRecordCommand, playbackRecordInput } from "./playbackFaderBank/record";

/** Only the main desktop owns the prompt, regardless of how many banks display the address. */
export function PlaybackRecordRequestHost() {
	const session = useSessionSnapshot();
	const showId = useActiveShowId();
	return session && showId ? (
		<RecordListener
			key={`${session.session_id}:${session.desk.id}:${showId}`}
			deskId={session.desk.id}
		/>
	) : null;
}

function RecordListener({ deskId }: { deskId: string }) {
	const [address, setAddress] = useState<PlaybackAddressValue | null>(null);
	useEffect(() => {
		const open = (event: Event) => {
			const detail = (event as CustomEvent<{
				desk_id?: string; control?: string; value?: string;
			}>).detail;
			if (detail?.desk_id !== deskId ||
				!(/^[1-9]\d*$/.test(detail.control ?? "") && /^[1-9]\d*$/.test(detail.value ?? "")))
				return;
			const page = Number(detail.control);
			const position = Number(detail.value);
			if (page > MAX_PLAYBACK_PAGE || position > MAX_PLAYBACK_POSITION) return;
			// A repeated press must never retarget an open confirmation.
			setAddress((current) => current ?? { page, position });
		};
		window.addEventListener("light:record-playback", open);
		return () => window.removeEventListener("light:record-playback", open);
	}, [deskId]);
	return address && <RecordPrompt address={address} close={() => setAddress(null)} />;
}

function RecordPrompt({ address, close }: {
	address: PlaybackAddressValue;
	close(): void;
}) {
	const { dispatch } = useApp();
	const command = useProgrammingCommandLineView();
	const actions = useProgrammingCommandLineActions();
	const update = useProgrammingUpdate();
	const recording = useCueRecording();
	const topology = usePlaybackTopologyView();
	const [option, setOption] = useState<RecordUpdateOption | null>(null);
	const [busy, setBusy] = useState(false);
	const current = useRef(false);
	const text = playbackRecordCommand(command?.text);
	const revision = command?.revision;
	// Command projections and desk actions arrive on separate streams. Wait for REC
	// before resolving defaults, then discard the prompt if a new command replaces it.
	const armed = useRef<{ revision: number; text: string } | null>(null);
	useEffect(() => {
		if (armed.current && (armed.current.revision !== revision || armed.current.text !== text)) {
			close();
			return;
		}
		if (revision == null || !text) {
			const timer = window.setTimeout(close, 3000);
			return () => window.clearTimeout(timer);
		}
		armed.current = { revision, text };
		current.current = true;
		let cancelled = false;
		if (!option) void resolveRecordOption(text, update).then((value) => {
			if (!cancelled) setOption(value);
		});
		return () => {
			current.current = false;
			cancelled = true;
		};
	}, [text, revision, update, option, close]);

	const { page, position } = address;
	const target = topology.pages.find((item) => item.body.number === page)
		?.body.assignments[position]?.target;
	const list = target?.type === "cue_list"
		? topology.cueLists.find((item) => item.body.id === target.cue_list_id)?.body
		: undefined;
	const singleCue = option === "smart" && list?.cues.length === 1;
	const status = topology.error?.message ??
		(!topology.ready || !option ? "Loading Record settings."
			: target && !list ? "This playback has no available Cuelist to record into."
			: null);
	const resolve = async (choice: TouchCueRecordChoice | null) => {
		if (busy) return;
		if (!choice) return close();
		if (status || !option || !current.current) return;
		const plan = optionRecordPlan(option) ??
			smartChoiceRecordPlan(choice, list?.cues[0]?.number);
		setBusy(true);
		const outcome = await recording?.record(playbackRecordInput(address, plan));
		if (!current.current) return;
		if (outcome) {
			dispatch({ type: "SET_STORE_ARMED", value: false });
			await actions?.reset();
		}
		close();
	};
	return (
		<CueRecordChoiceDialog
			title={`Record Cue on Playback ${page}.${position}`}
			message={status ?? (singleCue
				? `${list.name} contains one Cue (${list.cues[0].number}). Choose how to record it.`
				: list ? `Record into ${list.name}?` : "Create a Cuelist and record its first Cue?")}
			primary={status || !option ? null : option === "smart" ? "Add Cue" : optionLabel(option)}
			singleCue={!status && singleCue}
			busy={busy}
			resolve={resolve}
		/>
	);
}
