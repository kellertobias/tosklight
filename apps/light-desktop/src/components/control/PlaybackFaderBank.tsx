import { ErrorAlert, formatErrorDetails } from "@tosklight/ui";
import { memo, useEffect, useId, useState } from "react";
import { routeControlSurfaceIntentWithFeedback } from "../../features/controlSurfaceInteraction/registry";
import { AssignedPlaybackConfigurationModal } from "./AssignedPlaybackConfigurationModal";
import { CueRecordChoiceModal } from "./playbackFaderBank/CueRecordChoiceModal";
import type { PlaybackFaderBankProps } from "./playbackFaderBank/controller";
import { PlaybackArtworkProvider } from "./playbackFaderBank/PlaybackArtworkProvider";
import { playbackMutationHandlers } from "./playbackFaderBank/playbackMutation";
import { LivePlaybackSlot } from "./playbackFaderBank/PlaybackSlot";
import { playbackCellKey } from "./playbackFaderBank/projection";
import { SoloFenceOverlay } from "./playbackFaderBank/SoloFenceOverlay";
import { scrollablePlaybackGeometry } from "./playbackFaderBank/scrollableGeometry";
import { usePlaybackBankConfiguration } from "./playbackFaderBank/usePlaybackBankConfiguration";
import { usePlaybackGridSolo } from "./playbackFaderBank/usePlaybackGridSolo";
import { usePlaybackPaneController } from "./playbackFaderBank/usePlaybackPaneController";
import { usePlaybackTileGeometry } from "./playbackFaderBank/usePlaybackTileGeometry";

// Keep mounted slots during a transient projection refetch (hardware connect
// or layout changes). A topology reset returns the bank to its placeholder.
function usePlaybackGridVisible(authorityReady: boolean, topologyReady: boolean) {
	const [rendered, setRendered] = useState(false);
	useEffect(() => {
		if (authorityReady) setRendered(true);
		else if (!topologyReady) setRendered(false);
	}, [authorityReady, topologyReady]);
	return authorityReady || (rendered && topologyReady);
}

export const PlaybackFaderBank = memo<PlaybackFaderBankProps>(
	function PlaybackFaderBank(props: PlaybackFaderBankProps = {}) {
		const { controller, paneGeometry, viewport, bankElement, setBankElement } =
			usePlaybackPaneController(props);
		const interactionSurfaceId = useId();
		usePlaybackBankConfiguration(controller, interactionSurfaceId);
		const solo = usePlaybackGridSolo(controller);
		const targeting =
			!solo.selecting && controller.playbackMutation
				? playbackMutationHandlers(controller, controller.playbackMutation)
				: solo;
		const tileGeometry = usePlaybackTileGeometry(
			Boolean(props.tilePresentation) && !props.tileLayout,
			viewport.current,
			bankElement,
			controller.columns,
			controller.rowCount,
		);
		const geometry =
			props.scrollable && !controller.hardware && !props.tilePresentation
				? scrollablePlaybackGeometry(
						controller.rowTracks,
						controller.columns,
						controller.surfaceId === "main",
					)
				: null;
		const showGrid = usePlaybackGridVisible(controller.authorityReady, controller.topology.ready);
		if (!showGrid)
			return (
				<ErrorAlert
					as="div"
					className="playback-fader-bank playback-authority-status"
					role={controller.authorityError ? "alert" : "status"}
					copyText={
						controller.authorityError
							? formatErrorDetails(controller.authorityError)
							: undefined
					}
				>
					{controller.authorityError?.message ?? "Loading Playbacks…"}
				</ErrorAlert>
			);
		return (
			<section className="playback-surface-controls">
				<div
					ref={viewport}
					className={
						geometry || paneGeometry
							? "playback-bank-viewport"
							: "playback-bank-fixed"
					}
					style={
						props.tilePresentation
							? {
									overflow: props.tileLayout ? "auto" : "hidden",
									scrollbarGutter: props.tileLayout ? "stable" : undefined,
								}
							: undefined
					}
				>
					{/* biome-ignore lint/a11y/noStaticElementInteractions: This container routes the pointer-only context menu to the exact typed playback target. */}
					<div
						ref={setBankElement}
						onPointerDownCapture={(event) => {
							if (targeting.selecting) targeting.pointerDown(event);
							else void controller.selectSurface();
						}}
						onFocusCapture={() => {
							if (!targeting.selecting) void controller.selectSurface();
						}}
						onPointerUpCapture={targeting.block}
						onPointerMoveCapture={targeting.block}
						onPointerCancelCapture={targeting.block}
						onWheelCapture={solo.block}
						onDoubleClickCapture={targeting.block}
						onClickCapture={targeting.click}
						onKeyDownCapture={targeting.keyDown}
						onKeyUpCapture={targeting.block}
						data-playback-surface={controller.surfaceId}
						data-playback-presentation={
							props.tilePresentation ? "tiles" : "controls"
						}
						data-command-surface={
							controller.playbackDesk?.selected_surface_id ===
							controller.surfaceId
						}
						className={`playback-fader-bank ${controller.hardware ? "hardware-layout" : "touch-layout"}`}
						onContextMenu={(event) => {
							if (targeting.block(event)) return;
							event.preventDefault();
							const card = (event.target as Element).closest<HTMLElement>(
								"[data-playback-slot]",
							);
							const slot = Number(card?.dataset.playbackSlot);
							if (!Number.isInteger(slot)) return;
							routeControlSurfaceIntentWithFeedback({
								type: "configure_playback",
								source: "context_menu",
								surfaceId: interactionSurfaceId,
								slot,
							});
						}}
						style={
							paneGeometry?.style ??
							tileGeometry ?? {
								gridTemplateColumns:
									geometry?.gridTemplateColumns ??
									`repeat(${controller.columns}, minmax(0, 1fr))`,
								gridTemplateRows:
									geometry?.gridTemplateRows ?? controller.rowTracks,
								minWidth: geometry?.minWidth,
								minHeight: geometry?.minHeight,
							}
						}
					>
						<PlaybackArtworkProvider candidates={controller.slots}>
							{controller.slots.map((slotData) => (
								<LivePlaybackSlot
									controller={controller}
									slotData={slotData}
									soloClasses={solo.classes(slotData)}
									soloMember={solo.memberPositions.has(slotData.slot)}
									key={playbackCellKey(slotData)}
								/>
							))}
						</PlaybackArtworkProvider>
						<SoloFenceOverlay
							bank={bankElement}
							page={controller.activePageNumber}
							regions={solo.fenceRegions}
							layoutKey={controller.slots}
						/>
					</div>
				</div>
				{controller.configuration && (
					<AssignedPlaybackConfigurationModal
						{...controller.configuration}
						onClose={() => controller.setConfiguration(null)}
					/>
				)}
				<CueRecordChoiceModal controller={controller} />
			</section>
		);
	},
	equalPlaybackFaderBankProps,
);

function equalPlaybackFaderBankProps(
	left: PlaybackFaderBankProps,
	right: PlaybackFaderBankProps,
) {
	return (
		(left.surfaceId ?? "main") === (right.surfaceId ?? "main") &&
		left.layoutSourceSurfaceId === right.layoutSourceSurfaceId &&
		left.tileLayout?.mode === right.tileLayout?.mode &&
		(left.tileLayout?.mode !== "fixed" ||
			(right.tileLayout?.mode === "fixed" &&
				left.tileLayout.rows === right.tileLayout.rows &&
				left.tileLayout.columns === right.tileLayout.columns)) &&
		Boolean(left.scrollable) === Boolean(right.scrollable) &&
		Boolean(left.tilePresentation) === Boolean(right.tilePresentation) &&
		Boolean(left.paneFootprints) === Boolean(right.paneFootprints) &&
		(left.pageNumber ?? null) === (right.pageNumber ?? null) &&
		(left.firstSlot ?? 1) === (right.firstSlot ?? 1) &&
		(left.count ?? null) === (right.count ?? null) &&
		(left.rows ?? null) === (right.rows ?? null) &&
		(left.buttons ?? null) === (right.buttons ?? null) &&
		Boolean(left.hardwareConnected) === Boolean(right.hardwareConnected) &&
		equalPlaybackLayout(left.playbackLayout, right.playbackLayout)
	);
}

function equalPlaybackLayout(
	left: PlaybackFaderBankProps["playbackLayout"],
	right: PlaybackFaderBankProps["playbackLayout"],
) {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.rows.length === right.rows.length &&
		left.rows.every((row, index) => {
			const candidate = right.rows[index];
			if (!candidate) return false;
			return (
				row.first_position === candidate.first_position &&
				row.count === candidate.count &&
				row.presentation === candidate.presentation &&
				row.button_count === candidate.button_count
			);
		})
	);
}

export type { PlaybackFaderBankProps } from "./playbackFaderBank/controller";
export {
	emptyConfiguration,
	playbackButtonLabel,
} from "./playbackFaderBank/feedback";
export { playbackRowUnits } from "./playbackFaderBank/projection";
