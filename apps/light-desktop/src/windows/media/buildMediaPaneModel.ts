import type {
	MediaServerInspection,
	NativeMediaEffectSlot,
	NativeMediaVisualizerChannel,
} from "../../api/client/mediaOutput";
import type {
	MediaServerFixture,
	VisualizationSnapshot,
} from "../../api/types";
import { inspectionForOutput } from "../../features/mediaServers/inspectionForOutput";
import type { ProgrammerFixtureValue } from "../../features/programmerValues/contracts";
import { controlSections, selectedClipLength } from "./mediaControlSections";
import { libraryModel, selectionModel } from "./mediaPaneLibraryModel";
import type {
	MediaEffectLibrarySlot,
	MediaPaneModel,
	MediaPointFrameRate,
	MediaSourceFilter,
} from "./mediaPaneModel";
import {
	layerModels,
	previewState,
	serverChoices,
} from "./mediaPaneServerModel";

export { mediaOfflineReason } from "./mediaPaneServerModel";

export interface BuildMediaPaneModelInput {
	inspection: MediaServerInspection;
	inspectionError: string | null;
	servers: MediaServerFixture[];
	selectedServer: MediaServerFixture | undefined;
	selectedServerId: string;
	selectedLayerId: string;
	browserMode: MediaPaneModel["browserMode"];
	sourceFilter?: MediaSourceFilter;
	selectedControlSectionId: string;
	mainSectionId: string;
	rightPaneVisible: boolean;
	draftFolderId: string;
	draftFileId: string | null;
	thumbnailUrls: Record<string, string>;
	previewUrls: Record<string, string>;
	liveProgrammer: readonly ProgrammerFixtureValue[] | undefined;
	/** Selected effective controls with explicit Programmer/Pending overrides; missing is unknown. */
	controlValues?: readonly ProgrammerFixtureValue[];
	/** Accepted normal output only; pending/preload values never represent live layer intensity. */
	liveOutput?: VisualizationSnapshot | null;
	nativeEffects?: NativeMediaEffectSlot[];
	nativeEffectsError?: string | null;
	/** Sparse native-library status; settings remain owned by Pixel's Effects library. */
	effectLibrarySlots?: readonly MediaEffectLibrarySlot[];
	/**
	 * The selected layer's Visualizer Parameter channels as its shown visualizer defines them.
	 * Empty for ordinary media, whose visualizer bytes are inert.
	 */
	visualizerChannels?: readonly NativeMediaVisualizerChannel[];
	/**
	 * The rate the selected server's In and Out points count in. Absent is unknown: the points are
	 * then shown and entered as frame counts with a notice.
	 */
	pointFrameRate?: MediaPointFrameRate;
	/** Asks the selected server for its point frame rate again. */
	retryPointFrameRate?: () => void;
}

export function buildMediaPaneModel(
	raw: BuildMediaPaneModelInput,
): MediaPaneModel {
	const input = {
		...raw,
		inspection: inspectionForOutput(raw.inspection, raw.selectedServer),
	};
	const selectedLayer = input.selectedServer?.layers.find(
		(layer) => layer.fixture_id === input.selectedLayerId,
	);
	const selectedCitpLayer = input.selectedServer?.layers.findIndex(
		(layer) => layer.fixture_id === input.selectedLayerId,
	);
	const selectedStatus = selectedLayer
		? input.inspection.layers.find((layer) => layer.layer === selectedCitpLayer)
		: undefined;
	const capabilities = selectedLayer
		? input.inspection.capabilities.layers.find(
				(candidate) => candidate.layer === selectedLayer.head_index,
			)
		: undefined;
	const liveFolder =
		normalizedAttribute(input.liveProgrammer, "media.folder") ??
		selectedStatus?.folder;
	const liveFile =
		normalizedAttribute(input.liveProgrammer, "media.file") ??
		selectedStatus?.file;
	const sections = controlSections(
		input.controlValues === undefined
			? input
			: { ...input, liveProgrammer: input.controlValues },
		capabilities?.secondary_controls ?? [],
		selectedClipLength(input, selectedStatus, liveFolder, liveFile),
	);
	return {
		hasPatchedServer: input.servers.length > 0,
		hasCitpEndpoint: Boolean(input.selectedServer?.endpoint),
		servers: serverChoices(input),
		selectedServerId: input.selectedServerId,
		selectedLayerId: input.selectedLayerId,
		preview: previewState(input),
		layers: layerModels(input),
		browserMode: input.browserMode,
		sourceFilter: input.sourceFilter ?? "media",
		showSourceFilters: Boolean(input.selectedServer?.native_action),
		maskBrowser: "supported",
		...libraryModel(input),
		...selectionModel(input, liveFolder, liveFile),
		controlSections: sections,
		selectedControlSectionId: sections.some(
			(section) => section.id === input.selectedControlSectionId,
		)
			? input.selectedControlSectionId
			: (sections.find((section) => section.id !== "native")?.id ??
				sections[0]?.id ??
				""),
		mainSectionId: input.mainSectionId,
		rightPaneVisible: input.rightPaneVisible,
		nativeManagementUrl:
			input.selectedServer?.native_action && input.selectedServer.endpoint
				? `http://${input.selectedServer.endpoint.ip_address}:8080`
				: undefined,
	};
}

function normalizedAttribute(
	values: readonly ProgrammerFixtureValue[] | undefined,
	attribute: string,
) {
	const value = values?.find(
		(candidate) => candidate.attribute === attribute,
	)?.value;
	return value?.kind === "normalized" && typeof value.value === "number"
		? Math.round(value.value * 255)
		: undefined;
}
