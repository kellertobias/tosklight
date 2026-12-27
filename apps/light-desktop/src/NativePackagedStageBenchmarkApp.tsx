import { useEffect, useMemo, useRef, useState } from "react";
import { ServerRuntime } from "./api/ServerRuntime";
import { ConnectionState } from "./components/shell/ConnectionState";
import { DeskLoadingOverlay } from "./components/shell/DeskLoadingOverlay";
import { PatchFeatureBoundary } from "./features/patch/PatchFeatureBoundary";
import {
	benchmarkStageEnabled,
	benchmarkSurfaces,
	NativeHostObservations,
	nativeBenchmarkObservationPolicy,
	nativeBenchmarkRetentionLimits,
	retainNativeHistory,
} from "./nativePackagedBenchmarkMode";
import { recordStaticCompositorBatch, newBaselinePhaseReport, runBaselinePhases, validateBaselinePhases, type BaselinePhaseReport } from "./nativePackagedStagePhases";
import { NativeStageReadiness } from "./nativePackagedStageReadiness";
import {
	NativeStageGpuObservations,
	nativeStageMeasurementBoundaries,
} from "./nativeStageGpuObservations";
import { DesktopProvider, useDesktopBridge } from "./platform/desktop";
import { baselineStageBridge, baselineStageLayout } from "./nativePackagedStageLayout";
import type {
	DesktopBridge,
	PackagedStageBenchmarkConfig,
	StagePaneBenchmarkHeartbeat,
	StagePaneBenchmarkObservations,
	StagePaneBenchmarkSample,
} from "./platform/desktop/types";
import { AppProvider, useApp } from "./state/AppContext";
import { FixtureSheetBenchmarkDiagnostics } from "./windows/FixtureSheetBenchmarkDiagnostics";
import { FixtureSheetWindow } from "./windows/FixtureSheetWindow";
import { StageWindow } from "./windows/StageWindow";
import { PackagedStageCaptureExercise, usePackagedStageCaptureExercise } from "./nativePackagedStageCapture";

interface NativeFrameSample extends StagePaneBenchmarkSample {
	lane: "normal" | "preload";
	sourceGeneratedAt: string | null;
	settledCanvasSubmittedAt: number;
	sourceToSettledCanvasMs: number | null;
}

function appendNativeFrames(
	target: NativeFrameSample[],
	samples: StagePaneBenchmarkSample[],
	latestByPane: Map<string, NativeFrameSample>,
	overflow: { frames: number },
) {
	for (const frame of samples) {
		const converted: NativeFrameSample = {
			...frame,
			lane: frame.followPreload ? "preload" : "normal",
			sourceGeneratedAt:
				frame.sourceInputEpochMicros > 0
					? new Date(frame.sourceInputEpochMicros / 1_000).toISOString()
					: null,
			settledCanvasSubmittedAt: frame.presentedEpochMicros / 1_000,
			sourceToSettledCanvasMs:
				frame.sourceInputEpochMicros > 0
					? Math.max(
							0,
							(frame.presentedEpochMicros - frame.sourceInputEpochMicros) /
								1_000,
						)
					: null,
		};
		const previous = latestByPane.get(frame.paneId);
		if (
			previous &&
			frame.attachmentId === previous.attachmentId &&
			frame.sequence > previous.sequence &&
			frame.sourceFrame === previous.sourceFrame &&
			frame.quality === previous.quality &&
			frame.mode === previous.mode &&
			frame.width === previous.width &&
			frame.height === previous.height
		) {
			continue;
		}
		if (!retainNativeHistory(target, converted, nativeBenchmarkRetentionLimits.frames)) overflow.frames += 1;
		latestByPane.set(frame.paneId, converted);
	}
}

function retainNativeObservations(
	batch: StagePaneBenchmarkObservations,
	activity: StagePaneBenchmarkSample[],
	heartbeats: StagePaneBenchmarkHeartbeat[],
	overflow: { activity: number; heartbeats: number; errors: number },
) {
	// Preserve actual presentation activity before appendNativeFrames filters unchanged
	// source frames. One latest observation per attachment per poll is sufficient for
	// liveness; it is not a renderer-FPS sample stream.
	const latest = new Map<string, StagePaneBenchmarkSample>();
	for (const frame of batch.frames) {
		latest.set(`${frame.paneId}\0${frame.attachmentId}`, frame);
	}
	for (const frame of latest.values()) {
		if (!retainNativeHistory(activity, frame, nativeBenchmarkRetentionLimits.activity)) overflow.activity += 1;
	}
	// Keep every heartbeat in arrival order so foreign/reordered generations cannot be
	// hidden by deduplication. An overflow preserves a bounded prefix and fails validation.
	for (const heartbeat of batch.heartbeats) {
		if (!retainNativeHistory(heartbeats, heartbeat, nativeBenchmarkRetentionLimits.heartbeats)) overflow.heartbeats += 1;
	}
}

interface LiveRecreation {
	releasedAt: number;
	requestedAt: number | null;
}

interface NativeObservationContext {
	liveRecreation: { current: LiveRecreation | null };
	captureExercise?: PackagedStageCaptureExercise | null;
	phases: { current: BaselinePhaseReport | null };
	phaseRun: { current: Promise<void> | null };
	samplingPaused: { current: boolean };
	config: PackagedStageBenchmarkConfig;
	hostObservations: { current: NativeHostObservations };
	modeAcknowledged: { current: boolean };
	desktop: DesktopBridge;
	frames: { current: NativeFrameSample[] };
	gpuObservations: { current: NativeStageGpuObservations };
	latestFrameByPane: { current: Map<string, NativeFrameSample> };
	activity: { current: StagePaneBenchmarkSample[] };
	heartbeats: { current: StagePaneBenchmarkHeartbeat[] };
	observerOverflow: {
		current: { activity: number; heartbeats: number; errors: number; frames: number; timeline: number };
	};
	timeline: { current: Array<Record<string, unknown>> };
	quality: { current: StagePaneBenchmarkSample["quality"] };
	sampleInFlight: { current: Promise<void> | null };
	finishing: { current: boolean };
	readiness: { current: NativeStageReadiness };
	stageBeganAt: { current: number | null };
}

function sampleNativeBenchmark(context: NativeObservationContext) {
	const { desktop, observerOverflow, sampleInFlight, finishing } = context;
	if (finishing.current || sampleInFlight.current || context.samplingPaused.current) return;
	sampleInFlight.current = desktop
		.takeStagePaneBenchmarkSamples()
		.then(async (batch) => {
			await consumeNativeBatch(context, batch);
		})
		.catch(() => {
			observerOverflow.current.errors += 1;
		})
		.finally(() => {
			sampleInFlight.current = null;
		});
}

async function consumeNativeBatch(context: NativeObservationContext, batch: StagePaneBenchmarkObservations, recordedAt = Date.now()) {
	const { desktop, frames, latestFrameByPane, activity, heartbeats, observerOverflow, timeline, quality, readiness, stageBeganAt } = context;
	recordStaticCompositorBatch(context.phases.current, batch, recordedAt);
	context.gpuObservations.current.record(batch.frames, batch.compositors);
	context.hostObservations.current.record(batch, recordedAt);
	if (!context.modeAcknowledged.current) {
		await desktop.appendPackagedStageBenchmarkSample({
			schemaVersion: 2,
			kind: "stage-mode-ack",
			measurementSurface: "packaged-tauri-native-stage",
			stageEnabled: context.config.stageEnabled,
			profile: context.config.profile,
			recordedAt: new Date().toISOString(),
			hostObservationCount: context.hostObservations.current.rows.length,
		});
		context.modeAcknowledged.current = true;
	}
	retainNativeObservations(
		batch,
		activity.current,
		heartbeats.current,
		observerOverflow.current,
	);
	const ready =
		context.config.stageEnabled &&
		readiness.current.observe(
			batch,
			stageBeganAt.current,
			recordedAt,
			Object.values(observerOverflow.current).some((value) => value !== 0),
		);
	if (ready) {
		context.captureExercise?.acceptReady(ready, context.config);
		await desktop.appendPackagedStageBenchmarkSample({ ...ready });
	}
	const first = frames.current.length;
	appendNativeFrames(
		frames.current,
		batch.frames,
		latestFrameByPane.current,
		observerOverflow.current,
	);
	const renderSamples = frames.current.slice(first).map((frame) => ({
		benchmarkSequence: `${frame.paneId}:${frame.sequence}`,
		paneId: frame.paneId,
		submittedAt: frame.presentedEpochMicros / 1_000,
		recordedAt: frame.presentedEpochMicros / 1_000,
		renderQuality: frame.quality,
		durationMs: frame.cpuMicros / 1_000,
		calls: frame.drawCalls,
		geometries: frame.instances,
		textures: 0,
	}));
	if (!retainNativeHistory(timeline.current, {
		recordedAt: recordedAt,
		quality: quality.current,
		renders: frames.current.length,
		newRenders: renderSamples,
		latestRender: renderSamples.at(-1) ?? null,
		mainDocumentFocused: document.hasFocus(),
	}, nativeBenchmarkRetentionLimits.timeline)) observerOverflow.current.timeline += 1;
}

function useBaselinePhaseExercise(context: NativeObservationContext, enabled: boolean) {
	const { config, desktop } = context;
	useEffect(() => {
		if (!enabled || !config.baselinePhases) return;
		const controller = new AbortController();
		const report = newBaselinePhaseReport();
		context.phases.current = report;
		const exercise = runBaselinePhases({
			config, desktop, report, signal: controller.signal,
			compositorSnapshot: () => ({
				totals: context.gpuObservations.current.report().compositor.totals,
				observedEpochMillis: context.hostObservations.current.rows.at(-1)?.recordedAt ?? null,
			}),
			panes: () => [...context.latestFrameByPane.current.values()].map(({ paneId, attachmentId }) => ({ paneId, attachmentId })),
			beforeHidden: async () => {
				context.samplingPaused.current = true;
				await context.sampleInFlight.current;
			},
			collectHidden: async (batches) => {
				for (const batch of batches) await consumeNativeBatch(context, batch.samples, batch.observedEpochMicros / 1_000);
			},
			afterHidden: () => { context.samplingPaused.current = false; },
		});
		let timeout: ReturnType<typeof setTimeout>;
		const bounded = new Promise<void>((resolve) => {
			timeout = setTimeout(() => {
				controller.abort();
				report.status = "failed";
				report.error = "Baseline phase exercise exceeded its 60-second collection bound";
				resolve();
			}, 60_000);
		});
		context.phaseRun.current = Promise.race([exercise, bounded]).finally(() => clearTimeout(timeout));
		return () => controller.abort();
	}, [enabled, config, desktop]);
}

async function finishNativeBenchmark(
	context: NativeObservationContext,
	config: PackagedStageBenchmarkConfig,
	startedAt: string | null,
	onFinished: () => void,
) {
	const {
		desktop,
		frames,
		latestFrameByPane,
		activity,
		heartbeats,
		observerOverflow,
		timeline,
		sampleInFlight,
		finishing,
	} = context;
	await context.phaseRun.current;
	finishing.current = true;
	await sampleInFlight.current;
	const batch = await desktop
		.takeStagePaneBenchmarkSamples()
		.then((batch) => {
			context.gpuObservations.current.record(batch.frames, batch.compositors);
			context.hostObservations.current.record(batch);
			return batch;
		})
		.catch(() => {
			observerOverflow.current.errors += 1;
			return null;
		});
	if (batch)
		retainNativeObservations(
			batch,
			activity.current,
			heartbeats.current,
			observerOverflow.current,
		);
	const samples = batch?.frames ?? [];
	appendNativeFrames(frames.current, samples, latestFrameByPane.current, observerOverflow.current);
	const stageCompletedEpochMillis = Date.now();
	await desktop.appendPackagedStageBenchmarkSample({
		schemaVersion: 2,
		kind: "complete",
		measurementSurface: "packaged-tauri-native-stage",
		profile: config.profile,
		config,
		stageEnabled: config.stageEnabled,
		startedAt,
		recordedAt: new Date(stageCompletedEpochMillis).toISOString(),
		activeUiSurfaces: benchmarkSurfaces(config),
		nativeStage: {
			stageStartedEpochMillis: context.stageBeganAt.current,
			liveRecreation: context.liveRecreation.current,
			stageCompletedEpochMillis,
			requestedStageDurationMillis: config.durationSeconds * 1_000,
			observationPolicy: nativeBenchmarkObservationPolicy(config),
			hostObservationOverflow: context.hostObservations.current.overflow,
			collectorIntegrity: {
				passed: context.hostObservations.current.overflow === 0 && Object.values(observerOverflow.current).every((count) => count === 0),
				reason: "Every rejected retained row or observation error invalidates collector evidence; bounded prefixes are never complete-run evidence after overflow.",
			},
			phases: context.phases.current,
			measurementBoundaries: nativeStageMeasurementBoundaries,
			gpuObservations: context.gpuObservations.current.report(),
			frames: frames.current,
			activity: activity.current,
			heartbeats: heartbeats.current,
			observerOverflow: observerOverflow.current,
			hostObservationCount: context.hostObservations.current.rows.length,
			hostObservations: context.hostObservations.current.rows,
			rendererLifecycleExercise:
				config.stageEnabled && !config.baselineLayout
					? "unmount-and-recreate"
					: "disabled",
		},
		timeline: timeline.current,
		capabilities: {
			userAgent: navigator.userAgent,
			renderer: config.stageEnabled ? "native-helper" : "disabled",
		},
	});
	onFinished();
}

function beginNativeStage(
	desktop: DesktopBridge,
	profile: string,
	enable: () => void,
) {
	void desktop.appendPackagedStageBenchmarkSample({
		schemaVersion: 2,
		kind: "stage-started",
		measurementSurface: "packaged-tauri-native-stage",
		profile,
		recordedAt: new Date().toISOString(),
	});
	enable();
}

export function NativePackagedStageBenchmarkApp({
	config,
}: {
	config: PackagedStageBenchmarkConfig;
}) {
	nativeBenchmarkObservationPolicy(config);
	validateBaselinePhases(config);
	const desktop = useDesktopBridge();
	const captureExercise = useMemo(() => config.captureExercise ? new PackagedStageCaptureExercise(desktop) : null, [config.captureExercise, desktop]);
	const benchmarkDesktop = useMemo(
		() => baselineStageBridge(captureExercise?.bridge ?? desktop, config),
		[desktop, config, captureExercise],
	);
	return (
		<DesktopProvider bridge={benchmarkDesktop}>
			<ServerRuntime sessionRole="primary">
				<AppProvider>
					<PatchFeatureBoundary>
						<NativeBenchmark config={config} captureExercise={captureExercise} />
						<ConnectionState />
						<DeskLoadingOverlay />
					</PatchFeatureBoundary>
				</AppProvider>
			</ServerRuntime>
		</DesktopProvider>
	);
}

function useNativeFrameObservations() {
	const hostObservations = useRef(new NativeHostObservations());
	const frames = useRef<NativeFrameSample[]>([]);
	const gpuObservations = useRef(new NativeStageGpuObservations());
	const activity = useRef<StagePaneBenchmarkSample[]>([]);
	const phases = useRef<BaselinePhaseReport | null>(null);
	const phaseRun = useRef<Promise<void> | null>(null);
	const samplingPaused = useRef(false);
	return { hostObservations, frames, gpuObservations, activity, phases, phaseRun, samplingPaused };
}

function NativeBenchmark({ config, captureExercise }: { config: PackagedStageBenchmarkConfig; captureExercise: PackagedStageCaptureExercise | null }) {
	const desktop = useDesktopBridge();
	const stageMode = benchmarkStageEnabled(config);
	const { dispatch } = useApp();
	const [prepared, setPrepared] = useState(false);
	const [stageEnabled, setStageEnabled] = useState(false);
	const [liveVisible, setLiveVisible] = useState(true);
	const [surfaceInset, setSurfaceInset] = useState(false);
	const { hostObservations, frames, gpuObservations, activity, phases, phaseRun, samplingPaused } =
		useNativeFrameObservations();
	const modeAcknowledged = useRef(false);
	const heartbeats = useRef<StagePaneBenchmarkHeartbeat[]>([]);
	const observerOverflow = useRef({ activity: 0, heartbeats: 0, errors: 0, frames: 0, timeline: 0 });
	const sampleInFlight = useRef<Promise<void> | null>(null);
	const finishing = useRef(false);
	const readiness = useRef(new NativeStageReadiness());
	const stageBeganAt = useRef<number | null>(null);
	const liveRecreation = useRef<LiveRecreation | null>(null);
	const latestFrameByPane = useRef(new Map<string, NativeFrameSample>());
	const timeline = useRef<Array<Record<string, unknown>>>([]);
	const startedAt = useRef<string | null>(null);
	const quality = useRef<StagePaneBenchmarkSample["quality"]>(
		config.baselineQuality ?? "draft",
	);
	const observation: NativeObservationContext = {
		liveRecreation,
		captureExercise,
		phases, phaseRun, samplingPaused,
		config,
		hostObservations,
		modeAcknowledged,
		desktop,
		frames,
		gpuObservations,
		latestFrameByPane,
		activity,
		heartbeats,
		observerOverflow,
		timeline,
		quality,
		sampleInFlight,
		finishing,
		readiness,
		stageBeganAt,
	};
	useBaselinePhaseExercise(observation, stageEnabled);
	usePackagedStageCaptureExercise(captureExercise, stageEnabled, desktop, () => setStageEnabled(false));

	useEffect(() => {
		let cancelled = false;
		const poll = async () => {
			if (await desktop.packagedStageBenchmarkPrepared()) {
				if (!cancelled) setPrepared(true);
				return;
			}
			if (!cancelled) window.setTimeout(() => void poll(), 100);
		};
		void poll();
		return () => {
			cancelled = true;
		};
	}, [desktop]);

	useEffect(() => {
		if (!prepared) return;
		startedAt.current = new Date().toISOString();
		void desktop.appendPackagedStageBenchmarkSample({
			schemaVersion: 2,
			kind: "started",
			measurementSurface: "packaged-tauri-native-stage",
			profile: config.profile,
			startedAt: startedAt.current,
			stageEnabled: stageMode,
			config,
		});
		const beginStage = stageMode
			? window.setTimeout(
					() =>
						beginNativeStage(desktop, config.profile, () =>
							setStageEnabled(true),
						),
					config.controlDurationSeconds * 1_000,
				)
			: undefined;

		sampleNativeBenchmark(observation);
		const sample = window.setInterval(
			() => sampleNativeBenchmark(observation),
			stageMode ? nativeBenchmarkObservationPolicy(config).pollingIntervalMillis : 1_000,
		);

		return () => {
			if (beginStage !== undefined) window.clearTimeout(beginStage);
			window.clearInterval(sample);
		};
	}, [config, desktop, prepared]);

	useEffect(() => {
		if (captureExercise || !(stageMode ? stageEnabled : prepared)) return;
		const finish = window.setTimeout(() => {
			void finishNativeBenchmark(observation, config, startedAt.current, () =>
				setStageEnabled(false),
			).catch(() => {
				observerOverflow.current.errors += 1;
			});
		}, config.durationSeconds * 1_000);
		return () => window.clearTimeout(finish);
	}, [config, desktop, stageEnabled, stageMode, prepared, captureExercise]);

	useNativeStageLifecycle(config, stageMode, stageEnabled, stageBeganAt, liveRecreation, dispatch, setLiveVisible, setSurfaceInset);

	return (
		<NativeBenchmarkSurfaces
			config={config}
			stageMode={stageMode}
			stageEnabled={stageEnabled}
			prepared={prepared}
			liveVisible={liveVisible}
			surfaceInset={surfaceInset}
		/>
	);
}

function useNativeStageLifecycle(
    config: PackagedStageBenchmarkConfig, stageMode: boolean, stageEnabled: boolean,
    stageBeganAt: { current: number | null }, liveRecreation: NativeObservationContext["liveRecreation"],
    dispatch: ReturnType<typeof useApp>["dispatch"],
    setLiveVisible: (visible: boolean) => void, setSurfaceInset: (inset: boolean) => void,
) {
	useEffect(() => {
		if (!stageMode || !stageEnabled) return;
		stageBeganAt.current = Date.now();
		dispatch({
			type: "SET_STAGE_OPTIONS",
			vizQuality: config.baselineQuality ?? "draft",
		});
		if (config.baselineLayout) return;
		const lifecycleStep = Math.max(
			100,
			Math.min(1_000, (config.durationSeconds * 1_000) / 8),
		);
		const releaseAt = Math.min(15_000, config.durationSeconds * 350);
		const resizeAt = Math.min(8_000, config.durationSeconds * 150);
		const release = window.setTimeout(() => {
			liveRecreation.current = { releasedAt: Date.now(), requestedAt: null };
			setLiveVisible(false);
		}, releaseAt);
		const recreate = window.setTimeout(
			() => {
				if (liveRecreation.current) liveRecreation.current.requestedAt = Date.now();
				setLiveVisible(true);
			},
			releaseAt + Math.max(250, lifecycleStep),
		);
		const resize = window.setTimeout(() => setSurfaceInset(true), resizeAt);
		const restoreSize = window.setTimeout(
			() => setSurfaceInset(false),
			resizeAt + Math.max(250, lifecycleStep),
		);
		return () => {
			window.clearTimeout(release);
			window.clearTimeout(recreate);
			window.clearTimeout(resize);
			window.clearTimeout(restoreSize);
		};
	}, [config, dispatch, stageEnabled, stageMode]);

}

function NativeBenchmarkSurfaces({
	config,
	stageMode,
	stageEnabled,
	prepared,
	liveVisible,
	surfaceInset,
}: {
	config: PackagedStageBenchmarkConfig;
	stageMode: boolean;
	stageEnabled: boolean;
	prepared: boolean;
	liveVisible: boolean;
	surfaceInset: boolean;
}) {
	const [scale, setScale] = useState(window.devicePixelRatio || 1);
	useEffect(() => {
		const resized = () => setScale(window.devicePixelRatio || 1);
		window.addEventListener("resize", resized);
		return () => window.removeEventListener("resize", resized);
	}, []);
	const baseline = config.baselineLayout
		? baselineStageLayout(config.baselineLayout, scale)
		: null;
	return (
		<div
			data-baseline-layout={config.baselineLayout ?? undefined}
			style={{
				display: "grid",
				gridTemplateColumns:
					config.fixtureSheet && !baseline
						? "minmax(0, 2fr) minmax(0, 1fr)"
						: "minmax(0, 1fr)",
				width: baseline?.width ?? "100vw",
				height: baseline?.height ?? "100vh",
				minWidth: 0,
				minHeight: 0,
				overflow: "hidden",
			}}
		>
			{stageMode && stageEnabled ? (
				<div
					style={{
						display: "grid",
						gridTemplateRows:
							baseline?.panes === 1
								? "minmax(0, 1fr)"
								: "minmax(0, 1fr) minmax(0, 1fr)",
						minWidth: 0,
						minHeight: 0,
						paddingRight: surfaceInset ? 48 : 0,
					}}
				>
					{liveVisible ? (
						<StageWindow
							compact
							stageView="3d"
							followPreload={false}
							showGroupShortcuts={false}
							showSelection
							showFloorGrid
						/>
					) : (
						<div data-testid="native-stage-released" />
					)}
					{baseline?.panes !== 1 && (
						<StageWindow
							compact
							stageView={baseline ? "3d" : "2d"}
							followPreload
							showGroupShortcuts={false}
							showSelection={false}
							showFloorGrid
						/>
					)}
				</div>
			) : (
				<div data-testid="packaged-stage-output-baseline" />
			)}
			{config.fixtureSheet && !baseline && (
				<div style={{ minWidth: 0, minHeight: 0, overflow: "hidden" }}>
					<FixtureSheetBenchmarkDiagnostics profile={config.profile}>
						<FixtureSheetWindow
							compact
							active={stageMode ? stageEnabled : prepared}
						/>
					</FixtureSheetBenchmarkDiagnostics>
				</div>
			)}
		</div>
	);
}
