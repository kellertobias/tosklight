import { ErrorAlert } from "@tosklight/ui";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useState } from "react";
import type { PlaybackDefinition } from "../../api/types";
import { Button, ModalRegistration } from "@tosklight/ui";
import { ModalTitleBar } from "@tosklight/ui";
import { WindowScrollArea } from "@tosklight/ui/window-kit";
import { useShowObjectView } from "../../features/showObjects/ShowObjectsView";
import {
	useMacros,
	useTimecodes,
	useCueLists,
	useDynamics,
	usePortableGroups,
} from "../../features/showObjects/ShowObjectsState";
import {
	cueListWriteBasis,
	useCueListTopologyWriter,
} from "../../features/playbackTopology/useCueListTopologyWriter";
import {
	InactivePlaybackDetail,
	PlaybackBehaviorTab,
	PlaybackFunctionTab,
	PlaybackLayoutTab,
	familyFromTarget,
	isSpecial,
	playbackLayoutOptions,
	type PlaybackFamily,
	type PlaybackAutomationOption,
} from "./PlaybackConfigurationTabs";
import {useConfigurationActions} from "../../features/configuration/ConfigurationActionsProvider";
import {useDeskConfiguration} from "../../features/configuration/ConfigurationState";
import {applyTab, factoryTab, followTab, inherit} from "../../features/playbackTopology/defaults";
import {usePlaybackEditor} from "../../features/playbackTopology/PlaybackDefaultSync";
import {PlaybackDefaultDialog} from "./PlaybackDefaultDialog";
import type { PaneFootprintDefault } from "./playbackFaderBank/types";

export { PLAYBACK_COLORS, playbackImageDataUrl } from "./PlaybackConfigurationTabs";

type PlaybackTab = "function" | "behavior" | "layout";

export interface PlaybackConfigurationModalProps {
	playback: PlaybackDefinition;
	page: number;
	slot: number;
	empty?: boolean;
	paneFootprintDefault?: PaneFootprintDefault;
	onClose: () => void;
}

export interface PlaybackConfigurationDialogProps
	extends PlaybackConfigurationModalProps {
	fallbackButtons: number;
	save: (
		page: number,
		slot: number,
		playback: PlaybackDefinition,
	) => Promise<boolean>;
	clear: (page: number, slot: number) => Promise<boolean>;
	error?: string | null;
}

function usePlaybackDraft(
	{ playback, fallbackButtons, empty, error }: Pick<PlaybackConfigurationDialogProps, "playback" | "fallbackButtons" | "empty" | "error">,
	cueListObjects: ReturnType<typeof useCueLists>,
) {
	const saveCueList = useCueListTopologyWriter();
	usePlaybackEditor();
	const config = useDeskConfiguration();
	const profiles = config?.playback_defaults ?? [];
	const saveDefault = useConfigurationActions()?.setPlaybackDefault;
	const [settingDefault, setSettingDefault] = useState(false);
	const [storedDraft] = useState(() =>
		normalizePlaybackTopology(
			playback,
			fallbackButtons,
			Boolean(playback.has_fader),
		),
	);
	const [initialDraft] = useState(() => empty
		? inherit({...storedDraft, follow_defaults: {behavior:true,layout:true}}, profiles)
		: storedDraft);
	const [draft, setDraft] = useState(initialDraft);
	const initialFamily = familyFromTarget(initialDraft.target.type);
	const [family, setFamily] = useState<PlaybackFamily>(initialFamily);
	const [tab, setTab] = useState<PlaybackTab>("function");
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useState<string | null>(null);
	const { selectedCueList, cueListBehavior, setCueListBehavior } =
		useCueListBehavior(draft, cueListObjects);
	useEffect(() => {
		if (failure && error && failure !== error) setFailure(error);
	}, [error, failure]);
	const [presentation, setPresentation] = useState<"label" | "icon" | "image">(
		() =>
			draft.presentation_image
				? "image"
				: draft.presentation_icon
					? "icon"
					: "label",
	);
	return {
		saveCueList, config, profiles, saveDefault,
		settingDefault, setSettingDefault, initialDraft, draft,
		setDraft, initialFamily, family, setFamily,
		tab, setTab, busy, setBusy,
		failure, setFailure, selectedCueList, cueListBehavior,
		setCueListBehavior, presentation, setPresentation,
	};
}

/** Shared modal body for every canonical Playback assignment. */
export function PlaybackConfigurationDialog({
	playback,
	page,
	slot,
	empty = false,
	paneFootprintDefault,
	fallbackButtons,
	save,
	clear,
	error,
	onClose,
}: PlaybackConfigurationDialogProps) {
	const { groups, dynamics, cueListObjects, cueLists, macros, timecodes } =
		usePlaybackConfigurationObjects();
	const {
		saveCueList, config, profiles, saveDefault,
		settingDefault, setSettingDefault, initialDraft, draft,
		setDraft, initialFamily, family, setFamily,
		tab, setTab, busy, setBusy,
		failure, setFailure, selectedCueList, cueListBehavior,
		setCueListBehavior, presentation, setPresentation,
	} = usePlaybackDraft({ playback, fallbackButtons, empty, error }, cueListObjects);
	const targetValid = playbackTargetValid(
		draft,
		family,
		dynamics,
		macros,
		timecodes,
	);
	const currentPayload = playbackPayload(draft);
	const initialPayload = cleanPresentation(initialDraft);
	const revert = () => {
		if (tab === "function") return;
		const profile = profiles.find(p => p.tab === tab && p.function === draft.target.type)
			?? factoryTab(draft, tab, fallbackButtons, Boolean(initialDraft.has_fader), {
				auto_off_at_zero: Boolean(config?.cuelist_auto_off_at_zero_default),
				auto_off_flash_release: Boolean(config?.cuelist_auto_off_flash_release_default),
			});
		setDraft(followTab(applyTab(draft, profile), tab, true));
		if (profile.tab === "behavior" && selectedCueList) setCueListBehavior({
			auto_off_at_zero: profile.auto_off_at_zero,
			auto_off_flash_release: profile.auto_off_flash_release,
		});
	};
	const cueListBehaviorDirty = Boolean(
		selectedCueList &&
			cueListBehavior &&
			(cueListBehavior.auto_off_at_zero !==
				Boolean(selectedCueList.body.auto_off_at_zero) ||
				cueListBehavior.auto_off_flash_release !==
					Boolean(selectedCueList.body.auto_off_flash_release)),
	);
	const isDirty =
		family === "none"
			? !empty
			: family !== initialFamily ||
				!playbackDefinitionsEqual(currentPayload, initialPayload) ||
				cueListBehaviorDirty;
	const topology = `${draft.button_count ?? 3} button${draft.button_count === 1 ? "" : "s"} · ${draft.has_fader ? "fader" : "faderless"}`;
	const options = useMemo(
		() => playbackLayoutOptions(draft),
		[draft.target.type],
	);

	const apply = async () => {
		setBusy(true);
		setFailure(null);
		let succeeded =
			family === "none"
				? await clear(page, slot)
				: await save(page, slot, playbackPayload(draft));
		if (
			succeeded &&
			selectedCueList &&
			cueListBehaviorDirty &&
			cueListBehavior
		) {
			succeeded = Boolean(
				await saveCueList(cueListWriteBasis(selectedCueList), {
					...selectedCueList.body,
					...cueListBehavior,
				}),
			);
		}
		setBusy(false);
		if (succeeded) onClose();
		else
			setFailure(
				error ??
					(family === "none"
						? "Playback could not be cleared."
						: "Playback configuration could not be saved."),
			);
	};
	const { chooseFamily, chooseSpecial } = playbackFamilyChoosers(
		draft,
		cueLists,
		groups,
		dynamics,
		macros,
		timecodes,
		setFamily,
		(next) => setDraft(inherit(next, profiles)),
	);

	return (
		<>
		<PlaybackConfigurationDialogView
			onRevert={revert}
			onSetDefault={saveDefault ? () => setSettingDefault(true) : undefined}
			page={page}
			slot={slot}
			topology={topology}
			paneFootprintDefault={paneFootprintDefault}
			surfaceButtonCount={fallbackButtons}
			busy={busy}
			isDirty={isDirty}
			targetValid={targetValid}
			family={family}
			tab={tab}
			draft={draft}
			presentation={presentation}
			macros={macros}
			timecodes={timecodes}
			cueLists={cueLists}
			dynamics={dynamics}
			groups={groups}
			options={options}
			cueListBehavior={cueListBehavior}
			failure={failure}
			onClose={onClose}
			onApply={() => void apply()}
			onTabChange={setTab}
			onFamilyChange={chooseFamily}
			onSpecialChange={chooseSpecial}
			onPresentationChange={setPresentation}
			onDraftChange={next => setDraft(tab === "function" ? next : followTab(next,tab,false))}
			onIgnorePreloadFadeChange={ignore_preload_fade => setDraft({ ...draft, ignore_preload_fade })}
			onCueListBehaviorChange={value => {
				setDraft(followTab(draft,"behavior",false));
				setCueListBehavior(value);
			}}
		/>
		{settingDefault && tab !== "function" && saveDefault &&
			<PlaybackDefaultDialog draft={currentPayload} tab={tab} cue={cueListBehavior}
				address={String(page)+"."+slot}
				save={saveDefault} close={() => setSettingDefault(false)} />}
		</>
	);
}

type CueListBehavior = {
	auto_off_at_zero: boolean;
	auto_off_flash_release: boolean;
} | null;
type DialogViewProps = {
	onRevert: () => void;
	onSetDefault?: () => void;
	page: number;
	slot: number;
	topology: string;
	paneFootprintDefault?: PaneFootprintDefault;
	surfaceButtonCount: number;
	busy: boolean;
	isDirty: boolean;
	targetValid: boolean;
	family: PlaybackFamily;
	tab: PlaybackTab;
	draft: PlaybackDefinition;
	presentation: "label" | "icon" | "image";
	cueLists: Array<{ id: string; name: string; number: number }>;
	macros: readonly PlaybackAutomationOption[];
	timecodes: readonly PlaybackAutomationOption[];
	dynamics: ReturnType<typeof useDynamics>;
	groups: ReturnType<typeof usePortableGroups>;
	options: ReturnType<typeof playbackLayoutOptions>;
	cueListBehavior: CueListBehavior;
	failure: string | null;
	onClose: () => void;
	onApply: () => void;
	onTabChange: (tab: PlaybackTab) => void;
	onFamilyChange: (family: PlaybackFamily) => void;
	onSpecialChange: (
		type: "programmer_fade" | "cue_fade" | "grand_master",
	) => void;
	onPresentationChange: (value: "label" | "icon" | "image") => void;
	onDraftChange: (draft: PlaybackDefinition) => void;
	onIgnorePreloadFadeChange: (ignore: boolean) => void;
	onCueListBehaviorChange: (value: CueListBehavior) => void;
};

function PlaybackDialogTitle(props: DialogViewProps) {
	const { page, slot, tab, family, draft, busy, isDirty, targetValid, onApply, onClose } = props;
	return (
		<ModalTitleBar
			title={`Playback Configuration · ${page}.${slot}`}
			details={tab !== "function" && family !== "none"
				? (draft.follow_defaults?.[tab] ? "Following desk default" : "Custom " + tab)
				: undefined}
			groups={tab !== "function" && family !== "none" ? [{
				id:"defaults",
				actions:[
					{id:"revert-default",label:"Revert to default",disabled:busy,onPress:props.onRevert},
					{id:"set-default",label:"Set default",disabled:busy || !props.onSetDefault,onPress:props.onSetDefault},
				],
			}] : []}
			accept={{
				id: "apply",
				label: busy
					? family === "none"
						? "Clearing…"
						: "Applying…"
					: "Apply",
				variant: "primary",
				disabled:
					busy ||
					!isDirty ||
					!targetValid ||
					(family !== "none" && !draft.name.trim()),
				onPress: onApply,
			}}
			onClose={onClose}
			closeLabel="Close playback configuration"
		/>
	);
}

function PlaybackConfigurationDialogView(props: DialogViewProps) {
	const {
		page,
		slot,
		topology,
		paneFootprintDefault,
		family,
		tab,
		draft,
		presentation,
		cueLists,
		macros,
		timecodes,
		dynamics,
		groups,
		options,
		cueListBehavior,
		failure,
		onClose,
		onTabChange,
		onFamilyChange,
		onSpecialChange,
		onPresentationChange,
		onDraftChange,
		onCueListBehaviorChange,
	} = props;
	return createPortal(
		<ModalRegistration onClose={onClose}>
			<div
				className="stacked-modal-layer"
				onPointerDown={(event) =>
					event.target === event.currentTarget && onClose()
				}
			>
				<section
					className="nested-modal playback-configuration-modal"
					role="dialog"
					aria-modal="true"
					aria-label="Playback Configuration"
					data-page={page}
					data-slot={slot}
					data-topology={topology}
				>
					<PlaybackDialogTitle {...props} />
					<nav className="segmented-control playback-configuration-tabs">
						<Button
							className={tab === "function" ? "active" : ""}
							onClick={() => onTabChange("function")}
						>
							Function
						</Button>
						<Button
							className={tab === "behavior" ? "active" : ""}
							onClick={() => onTabChange("behavior")}
						>
							Behavior
						</Button>
						<Button
							className={tab === "layout" ? "active" : ""}
							onClick={() => onTabChange("layout")}
						>
							Layout
						</Button>
					</nav>
					<div className="playback-configuration-body">
						{tab === "function" && (
							<PlaybackFunctionTab
								family={family}
								draft={draft}
								presentation={presentation}
								macros={macros}
								timecodes={timecodes}
								cueLists={cueLists}
								dynamics={dynamics}
								groups={groups}
								onFamilyChange={onFamilyChange}
								onSpecialChange={onSpecialChange}
								onPresentationChange={onPresentationChange}
								onDraftChange={onDraftChange}
							/>
						)}
						{tab === "behavior" && (
							<WindowScrollArea className="playback-tab-scroll">
								<div className="playback-tab-scroll-content">
									{family === "none" ? (
										<InactivePlaybackDetail />
									) : (
										<PlaybackBehaviorTab
											draft={draft}
											dynamics={dynamics}
											cueListBehavior={cueListBehavior}
											onIgnorePreloadFadeChange={props.onIgnorePreloadFadeChange}
											onCueListBehaviorChange={onCueListBehaviorChange}
											onDraftChange={onDraftChange}
										/>
									)}
								</div>
							</WindowScrollArea>
						)}
						{tab === "layout" && (
							<WindowScrollArea className="playback-tab-scroll">
								<div className="playback-tab-scroll-content">
									{family === "none" ? (
										<InactivePlaybackDetail />
									) : (
										<PlaybackLayoutTab
											draft={draft}
											options={options}
											paneFootprintDefault={paneFootprintDefault}
											surfaceButtonCount={props.surfaceButtonCount}
											onDraftChange={onDraftChange}
										/>
									)}
								</div>
							</WindowScrollArea>
						)}
						{failure && (
							<ErrorAlert as="p" role="alert" className="modal-error">
								{failure}
							</ErrorAlert>
						)}
					</div>
				</section>
			</div>
		</ModalRegistration>,
		document.body,
	);
}

function playbackTargetValid(
	draft: PlaybackDefinition,
	family: PlaybackFamily,
	dynamics: ReturnType<typeof useDynamics>,
	macros: readonly PlaybackAutomationOption[],
	timecodes: readonly PlaybackAutomationOption[],
): boolean {
	const selectedDynamicId =
		draft.target.type === "dynamic"
			? draft.target.assignment.dynamic_id
			: undefined;
	const selectedDynamic = selectedDynamicId
		? dynamics.find((dynamic) => dynamic.id === selectedDynamicId)
		: undefined;
	const dynamicTargetValid =
		family !== "dynamic" ||
		(draft.target.type === "dynamic" &&
			Boolean(draft.target.assignment.dynamic_id) &&
			draft.target.assignment.target_scope == null &&
			draft.target.assignment.embedded_fallback.target_binding.type !==
				"targetless" &&
			selectedDynamic?.body.target_binding.type !== "targetless");
	return (
		family === "none" ||
		((draft.target.type !== "cue_list" || Boolean(draft.target.cue_list_id)) &&
			(draft.target.type !== "group" || Boolean(draft.target.group_id)) &&
			(draft.target.type !== "macro" ||
				macros.some(
					(item) =>
						item.id ===
						(draft.target.type === "macro" ? draft.target.macro_id : ""),
				)) &&
			(draft.target.type !== "timecode" ||
				timecodes.some(
					(item) =>
						item.id ===
						(draft.target.type === "timecode" ? draft.target.timecode_id : ""),
				)) &&
			dynamicTargetValid)
	);
}

function usePlaybackConfigurationObjects() {
	useShowObjectView("group");
	useShowObjectView("cue_list");
	useShowObjectView("dynamic");
	useShowObjectView("macro");
	useShowObjectView("timecode");
	const macros = useMacros()
		.map(({ body }) => body)
		.sort((a, b) => a.number - b.number);
	const timecodes = useTimecodes()
		.map(({ body }) => body)
		.sort((a, b) => a.number - b.number);
	const groups = usePortableGroups();
	const storedDynamics = useDynamics();
	// Only target-bound pool entries can become Playback assignments.
	const dynamics = useMemo(
		() =>
			storedDynamics
				.filter(({ body }) => body.target_binding.type !== "targetless")
				.sort((left, right) => left.body.pool_number - right.body.pool_number),
		[storedDynamics],
	);
	const cueListObjects = useCueLists();
	const cueLists = useMemo(
		() =>
			cueListObjects.map(({ body }) => ({
				id: body.id,
				name: body.name || body.id,
				number: body.pool_number ?? 0,
			})),
		[cueListObjects],
	);
	return { groups, dynamics, cueListObjects, cueLists, macros, timecodes };
}

function playbackFamilyChoosers(
	draft: PlaybackDefinition,
	cueLists: Array<{ id: string }>,
	groups: ReadonlyArray<{ id: string }>,
	dynamics: ReturnType<typeof useDynamics>,
	macros: readonly PlaybackAutomationOption[],
	timecodes: readonly PlaybackAutomationOption[],
	setFamily: (family: PlaybackFamily) => void,
	setDraft: (draft: PlaybackDefinition) => void,
) {
	const replaceTarget = (type: string) => {
		if (type !== draft.target.type)
			setDraft(
				withFunctionDefaults(
					draft,
					type,
					cueLists[0]?.id ?? "",
					groups[0]?.id ?? "",
					dynamics[0],
					{ macroId: macros[0]?.id, timecodeId: timecodes[0]?.id },
				),
			);
	};
	const chooseFamily = (next: PlaybackFamily) => {
		setFamily(next);
		if (next === "none") return;
		replaceTarget(
			next === "special"
				? isSpecial(draft.target.type)
					? draft.target.type
					: "programmer_fade"
				: next,
		);
	};
	const chooseSpecial = (
		type: "programmer_fade" | "cue_fade" | "grand_master",
	) => replaceTarget(type);
	return { chooseFamily, chooseSpecial };
}

function useCueListBehavior(
	draft: PlaybackDefinition,
	cueLists: ReturnType<typeof useCueLists>,
) {
	const selectedId =
		draft.target.type === "cue_list" ? draft.target.cue_list_id : undefined;
	const selectedCueList = selectedId
		? cueLists.find(({ body }) => body.id === selectedId)
		: undefined;
	const behavior = () =>
		selectedCueList
			? {
					auto_off_at_zero: Boolean(selectedCueList.body.auto_off_at_zero),
					auto_off_flash_release: Boolean(
						selectedCueList.body.auto_off_flash_release,
					),
				}
			: null;
	const [cueListBehavior, setCueListBehavior] = useState(behavior);
	useEffect(
		() => setCueListBehavior(behavior()),
		[selectedCueList?.id, selectedCueList?.revision],
	);
	return { selectedCueList, cueListBehavior, setCueListBehavior };
}

export function normalizePlaybackTopology(
	playback: PlaybackDefinition,
	fallbackButtons: number,
	fallbackFader: boolean,
): PlaybackDefinition {
	const buttonCount = Math.max(
		0,
		Math.min(3, playback.button_count ?? fallbackButtons),
	) as 0 | 1 | 2 | 3;
	const buttons = playback.buttons.map((action, index) =>
		index < buttonCount ? action : "none",
	) as PlaybackDefinition["buttons"];
	return {
		...playback,
		buttons,
		footprint:
			playback.footprint?.type === "wider" && playback.button_count != null
				? {
						...playback.footprint,
						right_buttons: playback.footprint.right_buttons.map((action, index) =>
							index < buttonCount ? action : "none",
						) as PlaybackDefinition["buttons"],
					}
				: playback.footprint ?? { type: "normal" },
		button_count: buttonCount,
		has_fader: playback.has_fader ?? fallbackFader,
		color: playback.color ?? "#20c997",
		flash_release: playback.flash_release ?? "release_all",
		protect_from_swap: Boolean(playback.protect_from_swap),
		ignore_preload_fade: playback.target.type === "cue_list" && Boolean(playback.ignore_preload_fade),
	};
}

export function withFunctionDefaults(
	playback: PlaybackDefinition,
	type: string,
	cueListId: string,
	groupId: string,
	dynamic?: ReturnType<typeof useDynamics>[number],
	automation: { macroId?: string; timecodeId?: string } = {},
): PlaybackDefinition {
	if (
		type === "dynamic" &&
		(!dynamic || dynamic.body.target_binding.type === "targetless")
	)
		return playback;
	let target: PlaybackDefinition["target"];
	let buttons: PlaybackDefinition["buttons"];
	let fader: PlaybackDefinition["fader"];
	if (type === "cue_list") {
		target = { type, cue_list_id: cueListId };
		buttons = ["go_minus", "go", "flash"];
		fader = "master";
	} else if (type === "dynamic" && dynamic) {
		target = {
			type,
			assignment: {
				dynamic_id: dynamic.id,
				last_known_pool_number: dynamic.body.pool_number,
				embedded_fallback: dynamic.body,
				revision: 1,
				target_scope: null,
				fader_mode: "size_and_master",
				priority: 0,
				activation_override: null,
				resume_policy: "follow_dynamic",
				local_speed_multiplier: { numerator: 1, denominator: 1 },
				learned_duration_millis: null,
				crossfade_non_intensity: false,
				auto_off_at_zero: false,
				auto_off_flash_release: false,
				auto_off_full_control: true,
			},
		};
		buttons = ["off", "pause", "flash"];
		fader = "master";
	} else if (type === "group") {
		target = { type, group_id: groupId };
		buttons = ["select", "select_dereferenced", "flash"];
		fader = "master";
	} else if (type === "macro") {
		target = { type, macro_id: automation.macroId ?? "" };
		buttons = ["go", "none", "none"];
		fader = "master";
	} else if (type === "timecode") {
		target = { type, timecode_id: automation.timecodeId ?? "" };
		buttons = ["go", "pause", "off"];
		fader = "master";
	} else if (type === "speed_group") {
		target = { type, group: "A" };
		buttons = ["double", "half", "learn"];
		fader = "learned_percentage";
	} else if (type === "programmer_fade") {
		target = { type };
		buttons = ["double", "half", "off"];
		fader = "master";
	} else if (type === "cue_fade") {
		target = { type };
		buttons = ["double", "half", "off"];
		fader = "master";
	} else {
		target = { type: "grand_master" };
		buttons = ["blackout", "pause_dynamics", "flash"];
		fader = "master";
	}
	const currentFootprint = playback.footprint;
	let footprint = currentFootprint ?? { type: "normal" as const };
	if (
		currentFootprint?.type === "taller" ||
		currentFootprint?.type === "pane_taller"
	)
		footprint = { ...currentFootprint, upper_button: "none" };
	if (
		currentFootprint?.type === "wider" ||
		currentFootprint?.type === "pane_wider"
	)
		footprint = { ...currentFootprint, right_buttons: buttons, right_fader: fader };
	const has_fader =
		type === "macro" || type === "timecode" ? false : playback.has_fader;
	return normalizePlaybackTopology(
		{ ...playback, target, buttons, fader, footprint, has_fader },
		playback.button_count ?? 3,
		Boolean(has_fader),
	);
}

function cleanPresentation(playback: PlaybackDefinition): PlaybackDefinition {
	const presentation_icon = playback.presentation_icon?.trim() || undefined;
	const presentation_image = playback.presentation_image?.trim() || undefined;
	return {
		...playback,
		presentation_icon,
		presentation_image: presentation_icon ? undefined : presentation_image,
	};
}
function playbackDefinitionsEqual(
	left: PlaybackDefinition,
	right: PlaybackDefinition,
) {
	return JSON.stringify(left) === JSON.stringify(right);
}

function playbackPayload(draft: PlaybackDefinition): PlaybackDefinition {
	return cleanPresentation(
		normalizePlaybackTopology(
			draft,
			draft.button_count ?? 3,
			Boolean(draft.has_fader),
		),
	);
}
