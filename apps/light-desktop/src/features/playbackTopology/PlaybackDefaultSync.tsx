import {createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren} from "react";
import {sameKnownPlayback} from "../../api/playbackTopologyKnownBodies";
import type {PlaybackTabDefault} from "../../api/generated/light-wire";
import {useDeskConfiguration} from "../configuration/ConfigurationState";
import {useShowObjectKindsView} from "../showObjects/ShowObjectsView";
import {useCueLists, usePlaybackPages, useShowObjectCollectionsReady} from "../showObjects/ShowObjectsState";
import type {PlaybackTopologyActions} from "./contracts";
import {inherit} from "./defaults";

const Editing = createContext<(() => () => void) | null>(null);
export function usePlaybackEditor() {
	const register = useContext(Editing);
	useEffect(() => register?.(), [register]);
}

// Hold automatic changes while the editor owns a page revision. Closing the
// editor never discards a desk default already confirmed in the second dialog.
export function PlaybackDefaultSync({actions, children}: PropsWithChildren<{actions: PlaybackTopologyActions|null}>) {
	const profiles = useDeskConfiguration()?.playback_defaults;
	const [editors,setEditors] = useState(0);
	const register = useCallback(() => {
		setEditors(n => n+1);
		return () => setEditors(n => n-1);
	},[]);
	return <Editing.Provider value={register}>
		{actions && profiles?.length && !editors ? <ResolveDefaults actions={actions} profiles={profiles}/> : null}
		{children}
	</Editing.Provider>;
}

const kinds = ["playback_page","cue_list"] as const;
function ResolveDefaults({actions, profiles}: {actions:PlaybackTopologyActions; profiles:PlaybackTabDefault[]}) {
	useShowObjectKindsView(kinds);
	const ready = useShowObjectCollectionsReady(kinds);
	const pages = usePlaybackPages();
	const lists = useCueLists();
	const previous = useRef<string | null>(null);
	useEffect(() => {
		if (!ready) return;
		// Commit one revision-checked change, then resume from the authoritative
		// projection so later slots on the same page use the new revision.
		const change = nextDefaultChange(pages,lists,profiles);
		if (!change) {
			previous.current = null;
			return;
		}
		if (previous.current === change.key) return;
		previous.current = change.key;
		void change.apply(actions);
	}, [actions, ready, pages, lists, profiles]);
	return null;
}

export function nextDefaultChange(pages: ReturnType<typeof usePlaybackPages>, lists:ReturnType<typeof useCueLists>, profiles:PlaybackTabDefault[]) {
	const shared = new Map<string,boolean>();
	for (const {id,revision,body} of pages) {
		for (const [slot,draft] of Object.entries(body.assignments)) {
			if (draft.target.type === "cue_list") {
				const id = draft.target.cue_list_id;
				// One legacy or customized use protects the shared list.
				shared.set(id, shared.get(id) !== false && draft.follow_defaults?.behavior === true);
			}
			if (!draft.follow_defaults) continue;
			const desired = inherit(draft, profiles);
			if (desired === draft || sameKnownPlayback(draft, desired)) continue;
			return {
				key: JSON.stringify(["page", id, revision, slot, profiles]),
				apply: (writer:PlaybackTopologyActions) => writer.updatePlayback(
					{page:body.number,position:Number(slot)}, desired,
					{expectedPageObjectId:id,expectedPageRevision:revision},
				),
			};
		}
	}
	const behavior = profiles.find(p => p.function === "cue_list" && p.tab === "behavior");
	if (behavior?.tab !== "behavior") return;
	const {auto_off_at_zero,auto_off_flash_release} = behavior;
	for (const {id,revision,body} of lists) {
		if (!shared.get(body.id)) continue;
		if (Boolean(body.auto_off_at_zero) === auto_off_at_zero && Boolean(body.auto_off_flash_release) === auto_off_flash_release) continue;
		return {
			key: JSON.stringify(["cue", id, revision, behavior]),
			apply: (writer:PlaybackTopologyActions) => writer.saveCueList(
				body.id,revision,id,{...body,auto_off_at_zero,auto_off_flash_release},
			),
		};
	}
}
