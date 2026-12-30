import { usePlaybackArtwork } from "./usePlaybackArtwork";
import type { VerticalTouchFaderAction } from "@tosklight/ui/faders";
import {
	type PlaybackCardKind,
	type PlaybackCardSummary,
	type PlaybackCardViewModel,
	TouchPlaybackCardView,
	PlaybackTileView,
} from "@tosklight/ui/playback";
import type {
	CSSProperties,
	ReactNode,
	MouseEvent as ReactMouseEvent,
	PointerEvent as ReactPointerEvent,
} from "react";
import type { PlaybackRuntimeProjection } from "../../../api/types";
import type { PlaybackBankController } from "./controller";
import { ExpandedPlaybackControls } from "./ExpandedPlaybackControls";
import {
	playbackFaderDisplay,
	playbackFaderReadout,
	playbackFaderLabel,
	playbackFaderModeFeedback,
} from "./feedback";
import { playbackRowUnits } from "./projection";
import {
	PlaybackAssignmentTarget,
	PlaybackCommandTargetBadge,
	PlaybackConfigurationTarget,
	PlaybackOffTarget,
} from "./SlotControls";
import type { PlaybackSlotProjection, PlaybackSnapshotActive } from "./types";

type TouchPlaybackCardProps = {
	controller: PlaybackBankController;
	slotData: PlaybackSlotProjection;
	active: PlaybackSnapshotActive | undefined;
	runtimeProjection: PlaybackRuntimeProjection | undefined;
	selected: boolean;
	kind: PlaybackCardKind;
	summary?: PlaybackCardSummary;
	color: string;
	hasFader: boolean;
	value: number;
	touchActions: VerticalTouchFaderAction[];
	primaryAction?: VerticalTouchFaderAction;
	primaryActionLabel?: ReactNode;
	className: string;
	cardStyle: CSSProperties | undefined;
	commandTarget: "record" | "set" | "off" | null;
	interceptPointer: (event: ReactPointerEvent<HTMLElement>) => void;
	interceptClick: (event: ReactMouseEvent<HTMLElement>) => void;
};

export function TouchPlaybackCard({
	controller,
	slotData,
	active,
	runtimeProjection,
	selected,
	kind,
	summary,
	color,
	hasFader,
	value,
	touchActions,
	primaryAction,
	primaryActionLabel,
	className,
	cardStyle,
	commandTarget,
	interceptPointer,
	interceptClick,
}: TouchPlaybackCardProps) {
	const { playback, cue, slot, row, rowIndex, paneFootprint } = slotData;
	const tilePresentation = paneFootprint
		? paneFootprint.type === "single_button"
		: controller.tilePresentation;
	const paneExpanded =
		paneFootprint?.type !== "single_button" ? paneFootprint : undefined;
	const rowUnits =
		paneExpanded?.rowSpan ??
		(tilePresentation ? 1 : row ? playbackRowUnits(row, controller.hardware) : 1);
	const display = playbackFaderReadout(
		playback,
		active,
		value,
		runtimeProjection,
	);
	const artwork = usePlaybackArtwork(playback, cue);
	const model: PlaybackCardViewModel = {
		artwork,
		page: controller.activePageNumber ?? 1,
		slot,
		row: rowIndex,
		rowUnits,
		name: playback?.name ?? "Empty",
		assigned: Boolean(playback),
		kind,
		selected,
		selectionPending: controller.selectionPending,
		className: [
			className,
			rowUnits === 1 && "playback-row-compact",
			paneExpanded && `pane-playback-controls ${paneExpanded.type}`,
		]
			.filter(Boolean)
			.join(" "),
		style: cardStyle,
		color,
		presentation: paneExpanded && row?.presentation === "push_encoder"
			? "fader"
			: row?.presentation,
		hasFader,
		faderValue: value,
		faderLabel: playback?.target.type === "dynamic"
			? { none: "Level", size: "Size", master: "Master", size_and_master: "Size + Master" }[playback.target.assignment.fader_mode]
			: playbackFaderLabel(playback),
		faderDisplay: display,
		description: playback?.target.type === "dynamic"
			? playbackFaderDisplay(playback, active, value, runtimeProjection)
			: undefined,
		faderMode: playbackFaderModeFeedback(playback, active),
		summary,
		disabled:
			controller.assignmentPending ||
			(!playback && !controller.playbackMutation && commandTarget !== "record" && commandTarget !== "set") ||
			!controller.runtimeActions,
		actions: touchActions,
	};
	const Card = tilePresentation ? PlaybackTileView : TouchPlaybackCardView;
	return (
		<Card
			action={primaryAction}
			actionLabel={primaryActionLabel}
			hardware={controller.hardware}
			model={model}
			slots={{
				overlays: (
					<>
						{commandTarget === "record" ? (
							<PlaybackCommandTargetBadge command="record" />
						) : null}
						{!tilePresentation && <ExpandedPlaybackControls
							controller={controller}
							slotData={slotData}
						/>}
						<PlaybackAssignmentTarget controller={controller} slot={slot} />
						<PlaybackConfigurationTarget
							controller={controller}
							playback={playback}
							slot={slot}
						/>
						<PlaybackOffTarget controller={controller} playback={playback} />
					</>
				),
			}}
			callbacks={{
				onPointerDownCapture: interceptPointer,
				onClickCapture: interceptClick,
				onFaderChange: (next) =>
					playback &&
					void controller.runtimeActions?.playbackAction(
						playback.address,
						"master-absolute",
						{
							value: next / 100,
							control_source: {
								surface_id: controller.controlSourceId,
								control_id: 7,
							},
						},
					),
			}}
		/>
	);
}
