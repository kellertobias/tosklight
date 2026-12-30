import { PaperworkDialog } from "@tosklight/patch/paperwork";
import { ErrorAlert } from "@tosklight/ui";
import { WindowScrollArea } from "@tosklight/ui/window-kit";
import { useCallback, useEffect, useState } from "react";
import { createLightApi } from "../api/client/api";
import { configuredServerUrl } from "../api/client/serverLocation";
import { FixturePatchSetupContent } from "../components/setup/FixturePatchSetup";
import {
	PATCH_IMPORT_CSV_EVENT,
	PATCH_PANE_ACTION_EVENT,
	type PatchSettingsAction,
} from "../components/setup/fixturePatch/ShowPatchSettings";
import {
	type ShowPatchView,
	ShowPatchViewHeader,
} from "../components/setup/fixturePatch/showPatchHeader";
import { useShowPatchDeleteKey } from "../components/setup/fixturePatch/showPatchDelete";
import { MediaServerSetup } from "../components/setup/MediaServerSetup";
import { PsnSetup } from "../components/setup/PsnSetup";
import { pointsCreateGroup } from "../components/setup/points/PointsSetup";
import {
	useCreatePointRequest,
	usePointManagement,
} from "../components/setup/points/usePointManagement";
import {
	mediaDiscoveryGroup,
	useMediaServerDiscovery,
} from "../components/setup/useMediaServerDiscovery";
import { PatchFeatureBoundary } from "../features/patch/PatchFeatureBoundary";
import { useOptionalPatch } from "../features/patch/PatchContext";
import { useActiveShow, useSessionSnapshot } from "../features/deskSnapshot/DeskSnapshotState";
import { useDesktopBridge } from "../platform/desktop";
import { useHealthPatchTab } from "../features/showHealth/objectNavigation";
import type { WindowProps } from "./windowTypes";

export function PatchWindow(props: WindowProps) {
	return (
		<PatchFeatureBoundary>
			<PatchWindowSurface {...props} />
		</PatchFeatureBoundary>
	);
}

function PatchWindowSurface({
	active = true,
	compact = false,
	patchView = "fixtures",
	patchRequest,
	patchHiddenColumns,
	paneId,
}: WindowProps) {
	const [tab, setTabState] = useState<ShowPatchView>(patchView);
	useHealthPatchTab(active, compact, setTabState);
	useShowPatchDeleteKey(active, compact);
	const desktop = useDesktopBridge();
	const [rendererError, setRendererError] = useState<string | null>(null);
	const [paperworkOpen, setPaperworkOpen] = useState(false);
	const openStageRenderer = useCallback(async () => {
		setRendererError(null);
		try {
			await desktop.openVisualizer();
		} catch (error) {
			setRendererError(
				error instanceof Error ? error.message :
					(typeof error === "string" && error.trim()) ||
					"The Stage renderer could not be opened.",
			);
		}
	}, [desktop]);
	// A pending Import CSV; cleared on every view change so a remount never reopens it.
	const [csvImportRequest, setCsvImportRequest] = useState(0);
	// A pending Create Point from the Point encoder (TL-651); cleared the same way.
	const [createPointRequest, setCreatePointRequest] = useState(0);
	const setTab = (view: ShowPatchView) => {
		setCsvImportRequest(0);
		setCreatePointRequest(0);
		setTabState(view);
	};
	const createPointRequestId =
		patchRequest?.kind === "create_point" ? patchRequest.id : 0;
	useEffect(() => {
		setTabState(patchView);
		setCsvImportRequest(0);
		setCreatePointRequest(0);
	}, [patchView]);
	useEffect(() => {
		if (!createPointRequestId) return;
		setTabState("tracking");
		setCreatePointRequest(createPointRequestId);
	}, [createPointRequestId]);
	const importCsv = useCallback(() => {
		setTabState("fixtures");
		setCreatePointRequest(0);
		setCsvImportRequest((request) => request + 1);
	}, []);
	useEffect(() => {
		if (!paneId) return;
		const onRequest = (event: Event) => {
			if ((event as CustomEvent<{ paneId?: string }>).detail?.paneId !== paneId)
				return;
			importCsv();
		};
		const onAction = (event: Event) => {
			const detail = (event as CustomEvent<{
				paneId: string;
				action: PatchSettingsAction;
			}>).detail;
			if (detail?.paneId !== paneId) return;
			if (detail.action === "paperwork") setPaperworkOpen(true);
			if (detail.action === "stage-renderer" && desktop.available)
				void openStageRenderer();
		};
		window.addEventListener(PATCH_IMPORT_CSV_EVENT, onRequest);
		window.addEventListener(PATCH_PANE_ACTION_EVENT, onAction);
		return () => {
			window.removeEventListener(PATCH_IMPORT_CSV_EVENT, onRequest);
			window.removeEventListener(PATCH_PANE_ACTION_EVENT, onAction);
		};
	}, [paneId, desktop.available, importCsv, openStageRenderer]);
	const actions = {
		onOpenPaperwork: () => setPaperworkOpen(true),
		onOpenStageWindow: desktop.available ? openStageRenderer : undefined,
	};
	return (
		<div
			className={tab === "fixtures" ? "patch-window" : "patch-window patch-configuration-window"}
			data-view={tab}
		>
			{paperworkOpen && <PatchPaperwork onClose={() => setPaperworkOpen(false)} />}
			{tab !== "fixtures" ? (
				<PatchConfigurationWindow
					view={tab}
					active={active}
					compact={compact}
					onView={setTab}
					onImportCsv={importCsv}
					createPointRequest={createPointRequest}
					{...actions}
				/>
			) : (
				<FixturePatchSetupContent
					active={active}
					compact={compact}
					hiddenColumns={patchHiddenColumns}
					csvImportRequest={csvImportRequest}
					onView={setTab}
					{...actions}
				/>
			)}
			{rendererError && <ErrorAlert as="p" role="alert">{rendererError}</ErrorAlert>}
		</div>
	);
}

function PatchPaperwork({ onClose }: { onClose: () => void }) {
	const patch = useOptionalPatch();
	const desktop = useDesktopBridge();
	const show = useActiveShow();
	const session = useSessionSnapshot();
	const showId = show?.id;
	const [notes, setNotes] = useState<{
		showId: string;
		fixtures?: ReadonlyMap<string, { note: string }>;
		error?: string;
	}>();
	useEffect(() => {
		if (!showId || !session) return;
		let current = true;
		const api = createLightApi(configuredServerUrl());
		api.runtime.restoreSession(session);
		void api.showObjects.objects<{ note: string }>(showId, "fixture_note").then(
			(objects) => {
				if (current) setNotes({ showId, fixtures: new Map(objects.map(({ id, body }) => [id, body])) });
			},
			() => {
				if (current) setNotes({ showId, error: "Could not load stored fixture notes. Reopen Paperwork to try again." });
			},
		);
		return () => { current = false; };
	}, [session, showId]);
	const showNotes = notes?.showId === showId ? notes : undefined;
	return (
		<PaperworkDialog
			fixtures={patch?.fixtures ?? []}
			fixtureNotes={showNotes?.fixtures}
			notesUnavailable={showId && !showNotes ? "Loading fixture notes…" : showNotes?.error}
			showName={show?.name}
			print={desktop.printPatchPaperwork}
			onClose={onClose}
		/>
	);
}

/**
 * Media Servers and Tracking use the same header and one scroller for their content.
 */
function PatchConfigurationWindow({
	view,
	active,
	compact,
	onView,
	onImportCsv,
	createPointRequest,
	onOpenPaperwork,
	onOpenStageWindow,
}: {
	view: Exclude<ShowPatchView, "fixtures">;
	active: boolean;
	compact: boolean;
	onView: (view: ShowPatchView) => void;
	onImportCsv: () => void;
	createPointRequest: number;
	onOpenPaperwork: () => void;
	onOpenStageWindow?: () => void;
}) {
	// Discovery belongs to the window so Refresh Discovery can sit in the title.
	const discovery = useMediaServerDiscovery(active && view === "media");
	const points = usePointManagement(active && view === "tracking");
	useCreatePointRequest(points, active && view === "tracking" ? createPointRequest : 0);
	return (
		<>
			<ShowPatchViewHeader
				view={view}
				compact={compact}
				onView={onView}
				onImportCsv={onImportCsv}
				onOpenPaperwork={onOpenPaperwork}
				onOpenStageWindow={onOpenStageWindow}
				groups={
					view === "media"
						? [mediaDiscoveryGroup(discovery)]
						: [pointsCreateGroup(points)]
				}
			/>
			<WindowScrollArea className="patch-configuration-scroll">
				<main className="patch-configuration-content">
					{view === "media" ? (
						<MediaServerSetup active={active} discovery={discovery} />
					) : (
						<PsnSetup active={active} pointManagement={points} />
					)}
				</main>
			</WindowScrollArea>
		</>
	);
}
