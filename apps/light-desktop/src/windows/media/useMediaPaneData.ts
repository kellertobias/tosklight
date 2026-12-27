import { formatErrorDetails } from "@tosklight/ui";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaServerInspection } from "../../api/client/mediaOutput";
import type { MediaServerFixture } from "../../api/types";
import { inspectionForOutput } from "../../features/mediaServers/inspectionForOutput";
import type { MediaServersState } from "../../features/mediaServers/MediaServersContext";
import { mediaDraftForLayer } from "../MediaPaneWindow.helpers";

export const EMPTY_MEDIA_INSPECTION: MediaServerInspection = {
	library_revision: "",
	server: { name: "", layer_count: 0 },
	folders: [],
	files: [],
	preview_sources: [],
	layers: [],
	capabilities: { provider: "citp_msex", native_action: null, layers: [] },
};

interface MediaPaneDataInput {
	active: boolean;
	server: MediaServerFixture | undefined;
	layerId: string;
	inspect: MediaServersState["inspectMediaServer"] | undefined;
	refreshPreview: MediaServersState["refreshMediaPreview"] | undefined;
	refreshThumbnails: MediaServersState["refreshMediaThumbnails"] | undefined;
	loadThumbnail: MediaServersState["mediaThumbnail"] | undefined;
}

interface InspectionPollingInput {
	active: boolean;
	fixtureId: string | undefined;
	endpointKey: string;
	serverRef: RefObject<MediaServerFixture | undefined>;
	layerId: string;
	inspect: RefObject<MediaServersState["inspectMediaServer"] | undefined>;
	hasInspect: boolean;
	reset(): void;
	setInspection(inspection: MediaServerInspection): void;
	setInspectionError: Dispatch<SetStateAction<string | null>>;
	setDraftFolderId: Dispatch<SetStateAction<string>>;
	setDraftFileId: Dispatch<SetStateAction<string | null>>;
	initializedDraftScope: RefObject<string | null>;
}

function useInspectionPolling({
	active,
	fixtureId,
	endpointKey,
	serverRef,
	layerId,
	inspect,
	hasInspect,
	reset,
	setInspection,
	setInspectionError,
	setDraftFolderId,
	setDraftFileId,
	initializedDraftScope,
}: InspectionPollingInput) {
	const inspectedEndpoint = useRef<string | null>(null);
	useEffect(() => {
		if (!active || !hasInspect || !fixtureId || !endpointKey) {
			inspectedEndpoint.current = null;
			reset();
			return;
		}
		if (inspectedEndpoint.current !== endpointKey) {
			reset();
			inspectedEndpoint.current = endpointKey;
		}
		let disposed = false;
		let running = false;
		const refresh = async () => {
			if (running) return;
			running = true;
			try {
				const snapshot = await inspect.current?.(fixtureId);
				if (!snapshot) return;
				if (!disposed) {
					const next = inspectionForOutput(snapshot, serverRef.current);
					setInspection(next);
					setInspectionError(null);
					const scope = JSON.stringify([endpointKey, layerId]);
					if (initializedDraftScope.current !== scope) {
						const draft = mediaDraftForLayer(
							next,
							serverRef.current?.layers ?? [],
							layerId,
						);
						setDraftFolderId(draft?.folderId ?? "");
						setDraftFileId(draft?.fileId ?? null);
						initializedDraftScope.current = scope;
					}
				}
			} catch (cause) {
				if (!disposed) {
					setInspectionError(formatErrorDetails(cause));
					setInspection(EMPTY_MEDIA_INSPECTION);
				}
			} finally {
				running = false;
			}
		};
		void refresh();
		const timer = window.setInterval(() => void refresh(), 1_000);
		return () => {
			disposed = true;
			window.clearInterval(timer);
		};
	}, [
		active,
		endpointKey,
		fixtureId,
		hasInspect,
		initializedDraftScope,
		inspect,
		layerId,
		reset,
		serverRef,
		setDraftFileId,
		setDraftFolderId,
		setInspection,
		setInspectionError,
	]);
}

function mediaServerEndpointKey(server: MediaServerFixture | undefined) {
	return server?.endpoint
		? JSON.stringify([
				server.fixture_id,
				server.endpoint.protocol,
				server.endpoint.ip_address,
				server.endpoint.port,
				server.endpoint.http_port ?? 8080,
				server.output_binding ?? null,
				server.native_action ?? null,
			])
		: "";
}

function useOutputPreviews(
	active: boolean,
	fixtureId: string | undefined,
	endpointKey: string,
	inspection: MediaServerInspection,
	refreshPreview: MediaPaneDataInput["refreshPreview"],
) {
	const refreshPreviewRef = useRef(refreshPreview);
	refreshPreviewRef.current = refreshPreview;
	const hasRefreshPreview = Boolean(refreshPreview);
	const previewSourceIds = inspection.preview_sources
		.map((source) => source.id)
		.join(",");
	useEffect(() => {
		if (!active || !hasRefreshPreview || !fixtureId || !endpointKey) return;
		const sources = previewSourceIds.split(",").filter(Boolean).map(Number);
		if (sources.length === 0) return;
		let disposed = false;
		let running = false;
		const refresh = async () => {
			if (running || disposed) return;
			running = true;
			try {
				await Promise.all(
					sources.map((source) =>
						refreshPreviewRef.current?.(fixtureId, source),
					),
				);
			} finally {
				running = false;
			}
		};
		void refresh();
		const timer = window.setInterval(() => void refresh(), 1_000);
		return () => {
			disposed = true;
			window.clearInterval(timer);
		};
	}, [
		active,
		endpointKey,
		fixtureId,
		hasRefreshPreview,
		previewSourceIds,
		refreshPreviewRef,
	]);
}

function useMediaThumbnails(
	active: boolean,
	fixtureId: string | undefined,
	endpointKey: string,
	inspection: MediaServerInspection,
	draftFolder: number,
	refreshThumbnails: MediaPaneDataInput["refreshThumbnails"],
	loadThumbnail: MediaPaneDataInput["loadThumbnail"],
) {
	const refreshThumbnailsRef = useRef(refreshThumbnails);
	refreshThumbnailsRef.current = refreshThumbnails;
	const loadThumbnailRef = useRef(loadThumbnail);
	loadThumbnailRef.current = loadThumbnail;
	const hasRefreshThumbnails = Boolean(refreshThumbnails);
	const hasLoadThumbnail = Boolean(loadThumbnail);
	const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>(
		{},
	);
	const thumbnailUrlsRef = useRef(thumbnailUrls);
	thumbnailUrlsRef.current = thumbnailUrls;

	const visibleFiles = useMemo(
		() => inspection.files.filter((file) => file.folder_id === draftFolder),
		[draftFolder, inspection.files],
	);
	useEffect(() => {
		setThumbnailUrls((current) => {
			for (const url of Object.values(current)) URL.revokeObjectURL(url);
			return {};
		});
	}, [draftFolder, endpointKey, fixtureId]);
	useEffect(() => {
		if (
			!active ||
			!hasRefreshThumbnails ||
			!hasLoadThumbnail ||
			!fixtureId ||
			!endpointKey ||
			visibleFiles.length === 0
		)
			return;
		let disposed = false;
		void (async () => {
			await refreshThumbnailsRef.current?.(
				fixtureId,
				draftFolder,
				visibleFiles.map((file) => file.id),
			);
			const entries = await Promise.all(
				visibleFiles.map(async (file) => {
					const blob = await loadThumbnailRef.current?.(
						fixtureId,
						file.folder_id,
						file.id,
					);
					if (!blob) throw new Error("Media thumbnail loading is unavailable");
					return [
						`${file.folder_id}:${file.id}`,
						URL.createObjectURL(blob),
					] as const;
				}),
			);
			if (disposed) {
				for (const [, url] of entries) URL.revokeObjectURL(url);
				return;
			}
			setThumbnailUrls((current) => {
				for (const url of Object.values(current)) URL.revokeObjectURL(url);
				return Object.fromEntries(entries);
			});
		})().catch(() => undefined);
		return () => {
			disposed = true;
		};
	}, [
		active,
		draftFolder,
		endpointKey,
		fixtureId,
		hasLoadThumbnail,
		hasRefreshThumbnails,
		loadThumbnailRef,
		refreshThumbnailsRef,
		visibleFiles,
	]);

	useEffect(
		() => () => {
			for (const url of Object.values(thumbnailUrlsRef.current))
				URL.revokeObjectURL(url);
		},
		[],
	);
	return { thumbnailUrls, visibleFiles };
}

export function useMediaPaneData({
	active,
	server,
	layerId,
	inspect,
	refreshPreview,
	refreshThumbnails,
	loadThumbnail,
}: MediaPaneDataInput) {
	const fixtureId = server?.fixture_id;
	const endpointKey = mediaServerEndpointKey(server);
	const serverRef = useRef(server);
	serverRef.current = server;
	const inspectRef = useRef(inspect);
	inspectRef.current = inspect;
	// Do not poll a new fixture with the previous fixture’s source IDs during
	// the render before its first inspection completes.
	const [snapshot, setSnapshot] = useState<{
		endpointKey: string;
		inspection: MediaServerInspection;
	} | null>(null);
	const inspection = snapshot?.endpointKey === endpointKey
		? snapshot.inspection
		: EMPTY_MEDIA_INSPECTION;
	const setInspection = useCallback(
		(next: MediaServerInspection) => setSnapshot({ endpointKey, inspection: next }),
		[endpointKey],
	);
	const [inspectionError, setInspectionError] = useState<string | null>(null);
	const [draftFolderId, setDraftFolderId] = useState("");
	const [draftFileId, setDraftFileId] = useState<string | null>(null);
	const initializedDraftScope = useRef<string | null>(null);

	const reset = useCallback(() => {
		setSnapshot(null);
		setInspectionError(null);
		setDraftFolderId("");
		setDraftFileId(null);
		initializedDraftScope.current = null;
	}, []);

	const initializeLayer = useCallback(
		(nextLayerId: string) => {
			if (nextLayerId === "master") {
				setDraftFolderId("1");
				setDraftFileId(null);
				initializedDraftScope.current = fixtureId
					? JSON.stringify([endpointKey, nextLayerId])
					: null;
				return;
			}
			const draft = mediaDraftForLayer(
				inspection,
				serverRef.current?.layers ?? [],
				nextLayerId,
			);
			setDraftFolderId(draft?.folderId ?? "");
			setDraftFileId(draft?.fileId ?? null);
			initializedDraftScope.current = draft
				? JSON.stringify([endpointKey, nextLayerId])
				: null;
		},
		[endpointKey, fixtureId, inspection],
	);

	useInspectionPolling({
		active,
		fixtureId,
		endpointKey,
		serverRef,
		layerId,
		inspect: inspectRef,
		hasInspect: Boolean(inspect),
		reset,
		setInspection,
		setInspectionError,
		setDraftFolderId,
		setDraftFileId,
		initializedDraftScope,
	});

	const draftFolder = Number(draftFolderId);
	useOutputPreviews(active, fixtureId, endpointKey, inspection, refreshPreview);
	const { thumbnailUrls, visibleFiles } = useMediaThumbnails(
		active, fixtureId, endpointKey, inspection, draftFolder,
		refreshThumbnails, loadThumbnail,
	);

	return {
		endpointKey,
		inspection,
		inspectionError,
		setInspectionError,
		draftFolder,
		draftFolderId,
		setDraftFolderId,
		draftFileId,
		setDraftFileId,
		thumbnailUrls,
		visibleFiles,
		reset,
		initializeLayer,
	};
}
