import {useState} from "react";
import {createPortal} from "react-dom";
import {ErrorAlert, FormLayout, ModalRegistration, ModalTitleBar, SelectField, formatErrorDetails} from "@tosklight/ui";
import type {PlaybackDefinition} from "../../api/types";
import type {PlaybackFunction, PlaybackTabDefault} from "../../api/generated/light-wire";
import {captureTab, functions, type DefaultTab, type CueBehavior} from "../../features/playbackTopology/defaults";
import {playbackLayoutOptions, faderModes} from "./PlaybackConfigurationTabs";

export function canCopyTab(draft: PlaybackDefinition, tab: DefaultTab, target: PlaybackFunction) {
	if (draft.target.type === target) return true;
	if (tab === "behavior") return target !== "dynamic" && target !== "cue_list";
	const probe = {...draft, target: {type: target}} as PlaybackDefinition;
	const options = playbackLayoutOptions(probe).map(({value}) => value);
	const buttons = [...draft.buttons];
	const footprint = draft.footprint;
	const faders = [draft.fader];
	if (footprint?.type === "taller" || footprint?.type === "pane_taller") buttons.push(footprint.upper_button);
	if (footprint?.type === "wider" || footprint?.type === "pane_wider") {
		buttons.push(...footprint.right_buttons);
		faders.push(footprint.right_fader);
	}
	if ((target === "macro" || target === "timecode") && draft.has_fader) return false;
	return buttons.every(b => b === "none" || options.includes(b)) && faders.every(f => faderModes(probe).includes(f));
}

export function PlaybackDefaultDialog({draft, tab, cue, address, save, close}: {
	draft: PlaybackDefinition; tab: DefaultTab; cue: CueBehavior | null; address: string;
	save: (profile: PlaybackTabDefault) => Promise<void>; close: () => void;
}) {
	const [target,setTarget] = useState(draft.target.type);
	const [busy,setBusy] = useState(false);
	const [error,setError] = useState<string|null>(null);
	const compatible = canCopyTab(draft,tab,target);
	const confirm = async () => {
		setBusy(true);
		try {
			await save(captureTab(draft,tab,cue,target));
			close();
		} catch (reason) {
			setError(formatErrorDetails(reason));
			setBusy(false);
		}
	};
	const title = tab === "behavior" ? "Set default behavior" : "Set default layout";
	return createPortal(
		<ModalRegistration onClose={() => !busy && close()}>
			<div className="stacked-modal-layer">
				<section className="nested-modal playback-default-modal" role="dialog" aria-modal="true" aria-label={title}>
					<ModalTitleBar title={title} onClose={close} closeDisabled={busy}
						accept={{id:"set-default",label:busy ? "Saving…" : "Save default",variant:"primary",
							disabled:busy || !compatible,onPress:() => void confirm()}}/>
					<p>Use the {tab} shown on playback {address} as the default for this function in all shows on this desk.</p>
					<FormLayout labelPlacement="side">
						<SelectField label="Playback function" value={target} onChange={setTarget}
							options={(Object.keys(functions) as PlaybackFunction[]).map(value => ({value, label:functions[value]}))}/>
					</FormLayout>
					{compatible ? <p>New playbacks and those following this default will update. Existing custom settings stay unchanged.</p>
						: <p role="alert">This {tab} is incompatible with {functions[target]}. Choose a compatible function or open a {functions[target]} playback.</p>}
					{error && <ErrorAlert role="alert">{error}</ErrorAlert>}
				</section>
			</div>
		</ModalRegistration>,
		document.body,
	);
}
