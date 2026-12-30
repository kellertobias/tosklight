import { type PropsWithChildren, useCallback, useMemo } from "react";
import { AttributeConfigurationActionsProvider } from "../features/attributeConfiguration/AttributeConfigurationActions";
import { CueRecordingProvider } from "../features/cueRecording/CueRecordingProvider";
import { ConnectionRetryProvider } from "../features/deskConnection/ConnectionRetryContext";
import { DeskConnectionProvider } from "../features/deskConnection/DeskConnectionContext";
import { DeskLoadingStateProvider } from "../features/deskLoading/DeskLoadingState";
import { DeskStateDiagnosticsProvider } from "../features/deskState/DeskStateDiagnosticsState";
import { useTimecodeClockBoundary } from "../features/deskSnapshot/useTimecodeClockBoundary";
import { DmxDiagnosticsProvider } from "../features/dmxDiagnostics/DmxDiagnosticsContext";
import { DynamicsActionsProvider } from "../features/dynamics/DynamicsActionsContext";
import { FilesProvider } from "../features/files/FilesContext";
import { FixtureLibraryProvider } from "../features/fixtureLibrary/FixtureLibraryContext";
import { GroupRecordingProvider } from "../features/groupRecording/GroupRecordingProvider";
import {
	HighlightActionsProvider,
	HighlightStateProvider,
} from "../features/highlight/HighlightState";
import { MacroActionsProvider } from "../features/macros/MacroActionsContext";
import { MediaServersProvider } from "../features/mediaServers/MediaServersContext";
import { PsnProvider } from "../features/psn/PsnContext";
import type { PsnEdit } from "./client/psn";
import { PlaybackTopologyProvider } from "../features/playbackTopology/PlaybackTopologyProvider";
import { PresetRecordingProvider } from "../features/presetRecording/PresetRecordingProvider";
import { ProgrammerActionsProvider } from "../features/programmerActions/ProgrammerActionsContext";
import { RunningRuntimeActionsProvider } from "../features/running/RunningRuntimeActionsContext";
import { SchedulerProvider } from "../features/scheduler/SchedulerContext";
import { useServerSchedulerController } from "../features/scheduler/useServerSchedulerController";
import { ScreensProvider } from "../features/screens/ScreensContext";
import {
	SelectiveImportProvider,
	type SelectiveImportSource,
} from "../features/selectiveImport/SelectiveImportContext";
import { createServerCapabilities } from "../features/server/createServerCapabilities";
import { useCommandLineController } from "../features/server/useCommandLineController";
import { useFileAccess } from "../features/server/useFileAccess";
import { useServerConnection } from "../features/server/useServerConnection";
import { useServerPolling } from "../features/server/useServerPolling";
import { useServerState } from "../features/server/useServerState";
import {
	useServerRefresh,
	useShowObjects,
} from "../features/server/useShowData";
import type { SessionRole } from "../features/session/ownership";
import { useSessionHandoff } from "../features/session/SessionHandoffContext";
import { ShellStatusActionsProvider } from "../features/shellStatus/ShellStatusActionsProvider";
import { ShowLifecycleProvider } from "../features/showLifecycle/ShowLifecycleContext";
import { ShowObjectsViewProvider } from "../features/showObjects/ShowObjectsView";
import { SoundToLightProvider } from "../features/soundToLight/SoundToLightContext";
import { TimecodeActionsProvider } from "../features/timecode/TimecodeActionsContext";
import { PreloadScopeProvider } from "../features/playbackPreloadScope/PreloadScopeContext";
import { PlaybackSoloEditorProvider } from "../features/playbackSolo/PlaybackSoloEditorContext";
import { PlaybackSoloProvider } from "../features/playbackSolo/PlaybackSoloContext";
import { VisualizerViewProvider } from "../features/visualizerView/VisualizerViewContext";
import type { VisualizerViewPatch } from "./client/visualizerView";
import { supplementalEventSource } from "./runtimeModels";
import { ServerDeskBoundaries } from "./ServerDeskBoundaries";
import { ServerProgrammingProviders } from "./ServerProgrammingProviders";
import { ServerVisualizationRuntimeBoundary } from "./ServerVisualizationRuntimeBoundary";
import type { BootstrapSnapshot } from "./types/desk";
import type { TimecodeTransportSnapshot } from "./types/timecode";
import { useServerFeatureBoundaries } from "./useServerFeatureBoundaries";
import { FamilyEncodersProvider } from "../features/familyEncoders/FamilyEncodersProvider";
import { runningShowId } from "../features/deskSnapshot/selectors";

export type {
	CommandChoiceOption,
	PendingCommandChoice,
	StagePosition3d,
	StoredDeskLayout,
	StoredStageLayout,
} from "../features/server/contracts";
export {
	cueOnlyRestoration,
	deskLayoutScopeKey,
} from "../features/server/contracts";

function ServerConnectionOwner({
	children,
	state,
	loadShowObjects,
	sessionRole,
}: PropsWithChildren<{
	state: ReturnType<typeof useServerState>;
	loadShowObjects: ReturnType<typeof useShowObjects>;
	sessionRole: SessionRole;
}>) {
	useTimecodeClockBoundary(state);
	const sessionHandoff = useSessionHandoff();
	const retry = useServerConnection(
		state,
		loadShowObjects,
		sessionRole,
		sessionHandoff,
	);
	const connection = useMemo(
		() => ({ role: sessionRole, retry }),
		[sessionRole, retry],
	);
	return (
		<ConnectionRetryProvider value={connection}>
			{children}
		</ConnectionRetryProvider>
	);
}

function useFixtureLibrarySource(
	state: ReturnType<typeof useServerState>,
	value: ReturnType<typeof createServerCapabilities>,
) {
	return useMemo(
		() => ({
			fixtureLibrary: value.fixtureLibrary,
			fixtureProfiles: value.fixtureProfiles,
			ensureFixtureProfiles: state.status === "connected" ? state.ensureFixtureProfiles : undefined,
			fixtureProfilesLoading: state.fixtureProfilesLoading,
			fixtureProfilesError: state.fixtureProfilesError,
			fixtureProfileWarnings: value.fixtureProfileWarnings,
			patchLayers: value.patchLayers,
			unresolvedMvrFixtures: value.unresolvedMvrFixtures,
			savePatchLayer: value.savePatchLayer,
			saveFixtureProfile: value.saveFixtureProfile,
			deleteFixtureProfile: value.deleteFixtureProfile,
			fixtureProfileRevisions: value.fixtureProfileRevisions,
			saveFixtureProfileSourceGdtf: value.saveFixtureProfileSourceGdtf,
			previewFixtureGdtf: value.previewFixtureGdtf,
			importFixtureGdtf: value.importFixtureGdtf,
			importFixturePackage: value.importFixturePackage,
			exportFixturePackage: value.exportFixturePackage,
			exportFixturePackageFile: value.exportFixturePackageFile,
			fixtureSourceMappings: value.fixtureSourceMappings,
			rememberFixtureSourceMapping: value.rememberFixtureSourceMapping,
			gelCatalogs: value.gelCatalogs,
			previewGelCatalogCsvImport: value.previewGelCatalogCsvImport,
			confirmGelCatalogCsvImport: value.confirmGelCatalogCsvImport,
		}),
		[
			value.fixtureLibrary,
			value.fixtureProfiles,
			state.status,
			state.ensureFixtureProfiles,
			state.fixtureProfilesLoading,
			state.fixtureProfilesError,
			value.fixtureProfileWarnings,
			value.patchLayers,
			value.unresolvedMvrFixtures,
			value.savePatchLayer,
			value.saveFixtureProfile,
			value.deleteFixtureProfile,
			value.fixtureProfileRevisions,
			value.saveFixtureProfileSourceGdtf,
			value.previewFixtureGdtf,
			value.importFixtureGdtf,
			value.importFixturePackage,
			value.exportFixturePackage,
			value.exportFixturePackageFile,
			value.fixtureSourceMappings,
			value.rememberFixtureSourceMapping,
			value.gelCatalogs,
			value.previewGelCatalogCsvImport,
			value.confirmGelCatalogCsvImport,
		],
	);
}

/** Data-shaped provider sources, extracted from ServerRuntime for size. */
function useProviderDataSources(
	state: ReturnType<typeof useServerState>,
	value: ReturnType<typeof createServerCapabilities>,
) {
	const fileSource = {
		status: state.status,
		fileRoots: value.fileRoots,
		fileEntries: value.fileEntries,
		fileMetadata: value.fileMetadata,
		readFileNote: value.readFileNote,
		saveFileNote: value.saveFileNote,
		readTextFile: value.readTextFile,
		saveTextFile: value.saveTextFile,
		fileOperation: value.fileOperation,
		fileContent: value.fileContent,
		fileStreamUrl: value.fileStreamUrl,
		fileThumbnail: value.fileThumbnail,
		claimFileInput: value.claimFileInput,
		releaseFileInput: value.releaseFileInput,
		systemPickerFallback:
			state.configuration?.file_manager_system_picker_fallback ?? false,
	};
	const screenAttachment = useMemo(
		() => (value.session ? state.api.runtime.screenAttachment() : null),
		[state.api, value.session],
	);
	const screenSource = {
		screens: value.screens,
		bootstrap: value.bootstrap,
		session: value.session,
		screenAttachment,
		saveScreen: value.saveScreen,
		deleteScreen: value.deleteScreen,
		surfaces: value.screens?.surfaces ?? null,
		setSurfacePage: value.setSurfacePage,
		selectSurface: value.selectSurface,
		updatePlaybackSurface: value.updatePlaybackSurface,
		updateProgrammerControlSurface: value.updateProgrammerControlSurface,
		updateControlDesk: value.updateControlDesk,
		selectControlDesk: value.selectControlDesk,
		removeClient: value.removeClient,
	};
	const showLifecycle = useShowLifecycleSource(value);
	const deskConnection = useMemo(
		() => ({
			setServerUrl: value.setServerUrl,
			setDeskToken: value.setDeskToken,
			deskLayout: value.deskLayout,
			deskLayoutScope: value.deskLayoutScope,
			saveDeskLayout: value.saveDeskLayout,
		}),
		[
			value.setServerUrl,
			value.setDeskToken,
			value.deskLayout,
			value.deskLayoutScope,
			value.saveDeskLayout,
		],
	);
	const fixtureLibraryState = useFixtureLibrarySource(state, value);
	const mediaServersState = useMemo(
		() => ({
			discoverMediaServers: value.discoverMediaServers,
			updateDiscoveredMediaAddress: value.updateDiscoveredMediaAddress,
			mediaServers: value.mediaServers,
			mediaPreviewUrls: value.mediaPreviewUrls,
			refreshMediaPreview: value.refreshMediaPreview,
			refreshMediaThumbnails: value.refreshMediaThumbnails,
			clearMediaThumbnailCache: value.clearMediaThumbnailCache,
			inspectMediaServer: value.inspectMediaServer,
			nativeMedia: value.nativeMedia,
			updateNativeMediaText: value.updateNativeMediaText,
			updateNativeMediaEffect: value.updateNativeMediaEffect,
			applyMediaLibrarySelection: value.applyMediaLibrarySelection,
			mediaThumbnail: value.mediaThumbnail,
			matter: value.matter,
		}),
		[
			value.discoverMediaServers,
			value.updateDiscoveredMediaAddress,
			value.mediaServers,
			value.mediaPreviewUrls,
			value.refreshMediaPreview,
			value.refreshMediaThumbnails,
			value.clearMediaThumbnailCache,
			value.inspectMediaServer,
			value.nativeMedia,
			value.updateNativeMediaText,
			value.updateNativeMediaEffect,
			value.applyMediaLibrarySelection,
			value.mediaThumbnail,
			value.matter,
		],
	);
	return {
		fileSource,
		screenSource,
		showLifecycle,
		deskConnection,
		fixtureLibraryState,
		mediaServersState,
	};
}

/** The show library and its lifecycle, extracted from the data sources for size. */
function useShowLifecycleSource(
	value: ReturnType<typeof createServerCapabilities>,
) {
	return useMemo(
		() => ({
			setShowDescription: value.setShowDescription,
			networkSaveFolders: value.networkSaveFolders,
			saveShowCopy: value.saveShowCopy,
			exportMvrFile: value.exportMvrFile,
			networkShows: value.networkShows,
			networkShowMenu: value.networkShowMenu,
			iphoneRemotes: value.iphoneRemotes,
			importRemoteShow: value.importRemoteShow,
			prepareShowRevision: value.prepareShowRevision,
			prepareShowFile: value.prepareShowFile,
			openShowFile: value.openShowFile,
			shows: value.shows,
			openShow: value.openShow,
			openCleanDefaultShow: value.openCleanDefaultShow,
			discoveredVisualizers: value.discoveredVisualizers,
			loadFromVisualizer: value.loadFromVisualizer,
			initializeEmptyShow: value.initializeEmptyShow,
			saveShowAs: value.saveShowAs,
			overwriteShow: value.overwriteShow,
			uploadShow: value.uploadShow,
			downloadShow: value.downloadShow,
			listShowRevisions: value.listShowRevisions,
			saveShowRevision: value.saveShowRevision,
			openShowRevision: value.openShowRevision,
			previewMvr: value.previewMvr,
			applyMvr: value.applyMvr,
			shutdownServer: value.shutdownServer,
		}),
		[
			value.setShowDescription,
			value.networkSaveFolders,
			value.saveShowCopy,
			value.exportMvrFile,
			value.networkShows,
			value.networkShowMenu,
			value.iphoneRemotes,
			value.importRemoteShow,
			value.prepareShowRevision,
			value.prepareShowFile,
			value.openShowFile,
			value.shows,
			value.openShow,
			value.openCleanDefaultShow,
			value.discoveredVisualizers,
			value.loadFromVisualizer,
			value.initializeEmptyShow,
			value.saveShowAs,
			value.overwriteShow,
			value.uploadShow,
			value.downloadShow,
			value.listShowRevisions,
			value.saveShowRevision,
			value.openShowRevision,
			value.previewMvr,
			value.applyMvr,
			value.shutdownServer,
		],
	);
}

/** Action-shaped provider sources, extracted from ServerRuntime for size. */
function useProviderActionSources(
	value: ReturnType<typeof createServerCapabilities>,
) {
	const highlightActions = useMemo(
		() => ({
			highlightAction: value.highlightAction,
			dismissHighlightError: value.dismissHighlightError,
			setPatchPreviewHighlight: value.setPatchPreviewHighlight,
		}),
		[
			value.highlightAction,
			value.dismissHighlightError,
			value.setPatchPreviewHighlight,
		],
	);
	const programmerActions = useMemo(
		() => ({
			undoProgrammer: value.undoProgrammer,
			toggleFixtureFreeze: value.toggleFixtureFreeze,
			clearProgrammer: value.clearProgrammer,
			controlFixtureAction: value.controlFixtureAction,
			controlFixtureActions: value.controlFixtureActions,
			generateFixturePresets: value.generateFixturePresets,
			alignSelection: value.alignSelection,
			storePreload: value.storePreload,
			previewFixtureDefaults: value.previewFixtureDefaults,
			updateFixtureDefaults: value.updateFixtureDefaults,
		}),
		[
			value.undoProgrammer,
			value.toggleFixtureFreeze,
			value.clearProgrammer,
			value.controlFixtureAction,
			value.controlFixtureActions,
			value.generateFixturePresets,
			value.alignSelection,
			value.storePreload,
			value.previewFixtureDefaults,
			value.updateFixtureDefaults,
		],
	);
	const dmxDiagnostics = useMemo(
		() => ({
			readDmx: value.readDmx,
            readShowHealth: value.readShowHealth,
			readFixtureValueSources: value.readFixtureValueSources,
			readOutputHealth: value.readOutputHealth,
			resetChangeLeadTime: value.resetChangeLeadTime,
			readNetworkEndpoints: value.readNetworkEndpoints,
			setDmxOverride: value.setDmxOverride,
			outputRoutes: value.outputRoutes,
			saveOutputRoute: value.saveOutputRoute,
			createOutputRouteRange: value.createOutputRouteRange,
			deleteOutputRoute: value.deleteOutputRoute,
		}),
		[
			value.readDmx,
            value.readShowHealth,
			value.readFixtureValueSources,
			value.readOutputHealth,
			value.resetChangeLeadTime,
			value.readNetworkEndpoints,
			value.setDmxOverride,
			value.outputRoutes,
			value.saveOutputRoute,
			value.createOutputRouteRange,
			value.deleteOutputRoute,
		],
	);
	const soundToLightActions = useMemo(
		() => ({
			speedGroup: value.speedGroup,
			updateSpeedGroup: value.updateSpeedGroup,
			observeSpeedGroup: value.observeSpeedGroup,
			speedGroupAction: value.speedGroupAction,
		}),
		[
			value.speedGroup,
			value.updateSpeedGroup,
			value.observeSpeedGroup,
			value.speedGroupAction,
		],
	);
	const shellStatusActions = useMemo(
		() => ({
			dismissError: value.dismissError,
			simulateError: value.simulateError,
			readServerLogs: value.readServerLogs,
		}),
		[value.dismissError, value.simulateError, value.readServerLogs],
	);
	return {
		highlightActions,
		programmerActions,
		dmxDiagnostics,
		soundToLightActions,
		shellStatusActions,
	};
}

function useDynamicsActionSource(state: ReturnType<typeof useServerState>) {
	return useMemo(
		() => ({
			dynamics: state.api.dynamics,
			events: state.api.runtime,
			showObjects: state.api.showObjects,
		}),
		[state.api],
	);
}

/// What the Tracking tab may ask of the desk, bound to the one desk connection.
function usePsnSource(state: ReturnType<typeof useServerState>) {
	return useMemo(
		() => ({
			snapshot: () => state.api.psn.snapshot(),
			update: (edit: PsnEdit) => state.api.psn.update(edit),
		}),
		[state.api],
	);
}

/// What the desk sends its connected visualizers, bound to the one desk connection.
function useVisualizerViewActionSource(
	state: ReturnType<typeof useServerState>,
) {
	return useMemo(
		() => ({
			snapshot: () => state.api.visualizerView.snapshot(),
			update: (target: string, patch: VisualizerViewPatch) =>
				state.api.visualizerView.update(target, patch),
			onConnectionChanged: (listener: (connected: boolean) => void) =>
				state.api.runtime.onEvent((event) => {
					if (event.type === "visualizer_connection_changed")
						listener(event.change.connected);
				}),
			architectSync: () => state.api.runtime.architectSyncActive(),
			onArchitectSyncChanged: (listener: (active: boolean) => void) =>
				state.api.runtime.onEvent((event) => {
					if (event.type === "architect_sync_changed")
						listener(event.change.active);
				}),
		}),
		[state.api, state.status],
	);
}

function ServerActionProviderStack({
	children,
	state,
	data,
	actions,
	dynamicsActions,
	visualizerViewActions,
	psn,
}: PropsWithChildren<{
	state: ReturnType<typeof useServerState>;
	data: ReturnType<typeof useProviderDataSources>;
	actions: ReturnType<typeof useProviderActionSources>;
	dynamicsActions: ReturnType<typeof useDynamicsActionSource>;
	visualizerViewActions: ReturnType<typeof useVisualizerViewActionSource>;
	psn: ReturnType<typeof usePsnSource>;
}>) {
	return (
		<HighlightStateProvider store={state.highlightStore}>
			<HighlightActionsProvider actions={actions.highlightActions}>
				<ProgrammerActionsProvider actions={actions.programmerActions}>
					<DynamicsActionsProvider actions={dynamicsActions}>
						<ShellStatusActionsProvider actions={actions.shellStatusActions}>
							<DmxDiagnosticsProvider diagnostics={actions.dmxDiagnostics}>
								<VisualizerViewProvider actions={visualizerViewActions}>
									<ShowLifecycleProvider lifecycle={data.showLifecycle}>
										<DeskConnectionProvider connection={data.deskConnection}>
											<FixtureLibraryProvider
												library={data.fixtureLibraryState}
											>
												<MediaServersProvider media={data.mediaServersState}>
													<PsnProvider psn={psn}>
														<SoundToLightProvider
															actions={actions.soundToLightActions}
														>
															{children}
														</SoundToLightProvider>
													</PsnProvider>
												</MediaServersProvider>
											</FixtureLibraryProvider>
										</DeskConnectionProvider>
									</ShowLifecycleProvider>
								</VisualizerViewProvider>
							</DmxDiagnosticsProvider>
						</ShellStatusActionsProvider>
					</DynamicsActionsProvider>
				</ProgrammerActionsProvider>
			</HighlightActionsProvider>
		</HighlightStateProvider>
	);
}

function ServerShowProviderStack({
	children,
	state,
	boundaries,
	value,
	data,
	selectiveImportSource,
	sessionRole,
}: PropsWithChildren<{
	state: ReturnType<typeof useServerState>;
	boundaries: ReturnType<typeof useServerFeatureBoundaries>;
	value: ReturnType<typeof createServerCapabilities>;
	data: ReturnType<typeof useProviderDataSources>;
	selectiveImportSource: SelectiveImportSource;
	sessionRole: SessionRole;
}>) {
	// The bootstrap and the session arrive independently, and every surface below reads its Show
	// through a session-backed transport. Naming the Show first asks those surfaces to load
	// through a transport that does not exist yet, and the desk reports a failure for a desk that
	// is only still starting — a blocking alert over a console that is about to be fine.
	const showId = state.session ? runningShowId(state.bootstrap) : null;
	return (
		<ServerDeskBoundaries state={state} sessionRole={sessionRole}>
			<ServerVisualizationRuntimeBoundary
				state={state}
				sessionRole={sessionRole}
			>
				<ShowObjectsViewProvider
					showId={showId}
					authorityKey={boundaries.showObjectsAuthorityKey}
					store={state.showObjectsStore}
					transport={boundaries.showObjectsTransport}
					loadCollection={boundaries.loadShowObjectCollection}
					loadObject={boundaries.loadShowObjectSnapshot}
					onError={boundaries.reportShowObjectError}
				>
					<PlaybackTopologyProvider
						showId={showId}
						store={state.showObjectsStore}
						transport={boundaries.playbackTopologyTransport}
						loadObject={boundaries.loadShowObject}
						onError={boundaries.reportPlaybackTopologyError}
					>
						<PreloadScopeProvider
							authority={boundaries.playbackSoloAuthority}
							transport={boundaries.playbackPreloadScopeTransport}
						>
							<PlaybackSoloProvider
								authority={boundaries.playbackSoloAuthority}
								transport={boundaries.playbackSoloTransport}
							>
								<PlaybackSoloEditorProvider showId={showId}>
								<GroupRecordingProvider
									showId={showId}
									store={state.showObjectsStore}
									transport={boundaries.groupRecordingTransport}
									loadGroup={boundaries.loadGroupForRepair}
									onError={boundaries.reportGroupRecordingError}
								>
									<PresetRecordingProvider
										showId={showId}
										store={state.showObjectsStore}
										transport={boundaries.presetRecordingTransport}
										loadPreset={boundaries.loadPresetForRepair}
										onError={boundaries.reportPresetRecordingError}
									>
										<CueRecordingProvider
											showId={showId}
											store={state.showObjectsStore}
											playbackRuntimeStore={state.playbackRuntimeStore}
											transport={boundaries.cueRecordingTransport}
											selectedPlayback={boundaries.selectedCueRecordingPlayback}
											loadObject={boundaries.loadShowObject}
											onError={boundaries.reportCueRecordingError}
										>
											<ServerProgrammingProviders
												state={state}
												boundaries={boundaries}
												value={value}
											>
												<SelectiveImportProvider source={selectiveImportSource}>
													<FilesProvider source={data.fileSource}>
														<ScreensProvider source={data.screenSource}>
															<DeskLoadingStateProvider
																loading={state.deskLoading}
															>
																<FamilyEncodersProvider
																	client={state.api.familyEncoders}
																	showId={showId}
																	enabled={state.status === "connected"}
																>
																	{children}
																</FamilyEncodersProvider>
															</DeskLoadingStateProvider>
														</ScreensProvider>
													</FilesProvider>
												</SelectiveImportProvider>
											</ServerProgrammingProviders>
										</CueRecordingProvider>
									</PresetRecordingProvider>
								</GroupRecordingProvider>
								</PlaybackSoloEditorProvider>
							</PlaybackSoloProvider>
						</PreloadScopeProvider>
					</PlaybackTopologyProvider>
				</ShowObjectsViewProvider>
			</ServerVisualizationRuntimeBoundary>
		</ServerDeskBoundaries>
	);
}

function useRuntimeActionSources(state: ReturnType<typeof useServerState>) {
	const runningRuntimeActions = useMemo(
		() => ({
			macros: state.api.macros,
			timecodes: {
				runtime: (showId: string) => state.api.timecodes.runtime(showId),
				stop: (showId: string, timecodeId: string) =>
					state.api.timecodes.transportAction(showId, timecodeId, {
						type: "stop",
					}),
			},
			showObjects: state.api.showObjects,
			events: supplementalEventSource(state.api.runtime),
		}),
		[state.api],
	);
	const timecodeEvents = useMemo(
		() => ({
			onRuntimeChanged: (
				listener: (snapshot: TimecodeTransportSnapshot) => void,
			) =>
				state.api.runtime.onEvent((event) => {
					if (event.type === "timecode_runtime_changed")
						listener(event.snapshot);
				}),
		}),
		[state.api.runtime],
	);
	return { runningRuntimeActions, timecodeEvents };
}

// @tour frontend-slice:10 Compose focused server capabilities
// The root runtime owns connection state and assembles narrow providers for data, actions, and
// feature stores. Views consume focused capabilities instead of one mutable global server object.
export function ServerRuntime({
	children,
	sessionRole = "primary",
}: PropsWithChildren<{ sessionRole?: SessionRole }>) {
	const state = useServerState();
	useServerPolling(state);
	const loadShowObjects = useShowObjects(state);
	const refresh = useServerRefresh(state, loadShowObjects);
	const commandLine = useCommandLineController(state);
	const fileAccess = useFileAccess(state);
	const boundaries = useServerFeatureBoundaries(state);
	const model = {
		...state,
		sessionRole,
		...commandLine,
		...fileAccess,
		loadShowObjects,
		refresh,
	};
	const value = createServerCapabilities(model);
	const {
		fileSource,
		screenSource,
		showLifecycle,
		deskConnection,
		fixtureLibraryState,
		mediaServersState,
	} = useProviderDataSources(state, value);
	const selectiveImportSource = {
		catalog: state.api.selectiveImport.catalog.bind(state.api.selectiveImport),
		preview: state.api.selectiveImport.preview.bind(state.api.selectiveImport),
		apply: state.api.selectiveImport.apply.bind(state.api.selectiveImport),
		takeOfflineCopy: state.api.showMerge.takeOfflineCopy.bind(state.api.showMerge),
		previewMerge: state.api.showMerge.preview.bind(state.api.showMerge),
		applyMerge: state.api.showMerge.apply.bind(state.api.showMerge),
		refreshCompatibilityState: refresh,
		reportError: state.setError,
	};
	const {
		highlightActions,
		programmerActions,
		dmxDiagnostics,
		soundToLightActions,
		shellStatusActions,
	} = useProviderActionSources(value);
	const dynamicsActions = useDynamicsActionSource(state);
	const visualizerViewActions = useVisualizerViewActionSource(state);
	const psn = usePsnSource(state);
	const readDeskStateDiagnostics = useCallback(
		() => state.api.runtime.diagnostics(),
		[state.api],
	);
	const refreshAttributeRegistry = useCallback(async () => {
		const next = await state.api.runtime.bootstrap();
		state.setBootstrap((current) => withAttributeSurface(current, next));
	}, [state.api, state.setBootstrap]);
	const scheduler = useServerSchedulerController({
		api: state.api,
		showId: state.bootstrap?.active_show?.id ?? null,
		showObjectsStore: state.showObjectsStore,
		runtimeStore: state.schedulerRuntimeStore,
		canWrite: sessionRole === "primary" && state.status === "connected",
		reportError: state.setError,
	});
	const { runningRuntimeActions, timecodeEvents } =
		useRuntimeActionSources(state);
	return (
		<MacroActionsProvider
			actions={{
				macros: state.api.macros,
				showObjects: state.api.showObjects,
				events: supplementalEventSource(state.api.runtime),
			}}
		>
			<TimecodeActionsProvider
				api={state.api.timecodes}
				events={timecodeEvents}
			>
				<RunningRuntimeActionsProvider actions={runningRuntimeActions}>
					<AttributeConfigurationActionsProvider
						client={state.api.attributes}
						showId={state.bootstrap?.active_show?.id ?? null}
						canWrite={sessionRole === "primary" && state.status === "connected"}
						onApplied={refreshAttributeRegistry}
					>
						<SchedulerProvider controller={scheduler}>
							<ServerConnectionOwner
								state={state}
								loadShowObjects={loadShowObjects}
								sessionRole={sessionRole}
							>
								<DeskStateDiagnosticsProvider
									enabled={
										state.status === "connected" && state.session !== null
									}
									readDiagnostics={readDeskStateDiagnostics}
									outputRoutes={state.outputRoutes}
								>
									<ServerActionProviderStack
										state={state}
										data={{
											fileSource,
											screenSource,
											showLifecycle,
											deskConnection,
											fixtureLibraryState,
											mediaServersState,
										}}
										actions={{
											highlightActions,
											programmerActions,
											dmxDiagnostics,
											soundToLightActions,
											shellStatusActions,
										}}
										dynamicsActions={dynamicsActions}
										visualizerViewActions={visualizerViewActions}
										psn={psn}
									>
										<ServerShowProviderStack
											state={state}
											boundaries={boundaries}
											value={value}
											data={{
												fileSource,
												screenSource,
												showLifecycle,
												deskConnection,
												fixtureLibraryState,
												mediaServersState,
											}}
											selectiveImportSource={selectiveImportSource}
											sessionRole={sessionRole}
										>
											{children}
										</ServerShowProviderStack>
									</ServerActionProviderStack>
								</DeskStateDiagnosticsProvider>
							</ServerConnectionOwner>
						</SchedulerProvider>
					</AttributeConfigurationActionsProvider>
				</RunningRuntimeActionsProvider>
			</TimecodeActionsProvider>
		</MacroActionsProvider>
	);
}

/** Adopt the attribute surface a show-attribute change produced, keeping the rest of bootstrap. */
function withAttributeSurface(
	current: BootstrapSnapshot | null,
	next: BootstrapSnapshot,
): BootstrapSnapshot {
	if (!current) return next;
	return {
		...current,
		attribute_registry: next.attribute_registry,
		color_model: next.color_model,
	};
}
