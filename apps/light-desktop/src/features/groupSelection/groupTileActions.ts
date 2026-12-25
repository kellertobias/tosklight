import type { CommandLineSurface } from "../../components/control/commandLine/useCommandLineSurface";
import type { useApp } from "../../state/AppContext";
import type { SetInteractionController } from "../controlSurfaceInteraction/SetInteractionProvider";
import type { StagedSelectionWrite } from "../programmingInteraction/selectionWriter";
import type { ShowObject } from "../showObjects/contracts";
import type { GroupSelectionActions } from "./useGroupSelectionActions";

type Group = ShowObject<"group">;

function identity(group: Group) {
	return { objectId: group.id, objectRevision: group.revision };
}

/** The pool and every shortcut strip accept the same SET, ASSIGN and selection gestures. */
export function groupTileActions({
	state,
	dispatch,
	command,
	interaction,
	selection,
	onOpenSettings,
}: Pick<ReturnType<typeof useApp>, "state" | "dispatch"> & {
	command: CommandLineSurface;
	interaction: SetInteractionController | null;
	selection: GroupSelectionActions;
	onOpenSettings?: (id: string) => void;
}) {
	const localSet = state.presetSetArmed || state.cueListSetArmed;
	const setTargetArmed =
		localSet ||
		interaction?.state?.phase === "set_armed" ||
		/^SET$/iu.test(command.text.trim()) ||
		(!interaction && state.playbackSetArmed);
	const openSettings = (group: Group, source: "touch" | "context_menu") => {
		if (state.presetSetArmed)
			dispatch({ type: "SET_PRESET_SET_ARMED", value: false });
		if (state.cueListSetArmed)
			dispatch({ type: "SET_CUELIST_SET_ARMED", value: false });
		if (interaction?.state) {
			void interaction.direct({
				type: "open_group_settings",
				source,
				scope: interaction.state.scope,
				group: identity(group),
			});
		} else if (onOpenSettings) {
			onOpenSettings(group.id);
			if (/^SET\b/i.test(command.read().text.trim())) void command.reset();
		} else {
			void command.execute(`SET GROUP ${group.id}`);
		}
	};
	const signalSelection = (
		group: Group,
		type: "select_group_live" | "select_group_frozen",
	) => {
		if (interaction?.state)
			void interaction.direct({
				type,
				source: "touch",
				scope: interaction.state.scope,
				group: identity(group),
			});
	};
	const liveSelected = (group: Group) => {
		signalSelection(group, "select_group_live");
		// Read the current prediction at commit time. Several tiles can be inside
		// the double-tap interval together, each with a different render snapshot.
		const { liveGroups } = command.read();
		const text =
			liveGroups?.length > 1
				? liveGroups.map((id) => `G${id}`).join(" + ")
				: `GROUP ${group.id}`;
		void command.replace(text);
	};
	const select = (group: Group) => {
		if (interaction?.state?.phase === "set_armed") {
			void interaction.chooseGroup(identity(group), "touch");
			return;
		}
		const text = command.read().text.trim();
		if (
			!interaction &&
			state.controlMode === "playbacks" &&
			(state.playbackSetArmed || /^ASSIGN$/i.test(text))
		) {
			void command.replace(`ASSIGN GROUP ${group.id}`, false);
			dispatch({ type: "SET_PLAYBACK_SET_ARMED", value: false });
			return;
		}
		if (localSet || /^SET$/i.test(text)) return openSettings(group, "touch");
		if (selection.selectLive(group)) liveSelected(group);
	};
	const stage = (group: Group): StagedSelectionWrite | null => {
		const before = command.read();
		if (setTargetArmed || /^(SET|ASSIGN)$/i.test(before.text.trim()))
			return null;
		const pending = selection.stageLive?.(group);
		if (!pending) return null;
		return {
			...pending,
			commit: () => {
				if (!pending.commit()) return false;
				// The click came before any keys entered during the double-tap window.
				// Keep the selection, but never overwrite a newer desk command.
				const current = command.read();
				if (
					before.text === current.text &&
					before.target === current.target &&
					before.revision === current.revision
				)
					liveSelected(group);
				return true;
			},
		};
	};
	const freeze = (group: Group) => {
		signalSelection(group, "select_group_frozen");
		void selection.selectFrozen(group);
	};
	return { setTargetArmed, openSettings, select, stage, freeze };
}

export type GroupTileActions = ReturnType<typeof groupTileActions>;
