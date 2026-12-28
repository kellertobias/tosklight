import { formatErrorDetails } from "@tosklight/ui";
import { ErrorAlert } from "@tosklight/ui";
import {
	Button,
	FormLayout,
	ModalRegistration,
	ModalTitleBar,
	NumberField,
	SelectField,
} from "@tosklight/ui";
import { HorizontalFaderField } from "@tosklight/ui/faders";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type {
	FrequencyPreset,
	SoundLossReason,
	SoundToLightConfig,
	SpeedGroupActionInput,
	SpeedGroupId,
	SpeedGroupSoundState,
	SpeedGroupSource,
} from "../../api/types";
import type { AudioInputDevice, SoundCaptureStatus } from "./soundToLightAnalyzer";
import { formatSpeedGroupBpm } from "./speedGroupFormatting";
import "./SoundToLightModal.css";

const frequencyOptions: Array<{
	value: FrequencyPreset | "custom";
	label: string;
}> = [
	{ value: "sub", label: "Sub · 30–80 Hz" },
	{ value: "low", label: "Low · 60–180 Hz" },
	{ value: "mid", label: "Mid · 180–2,000 Hz" },
	{ value: "high", label: "High · 2,000–12,000 Hz" },
	{ value: "full_range", label: "Full range · 30–18,000 Hz" },
	{ value: "custom", label: "Custom range" },
];

function reasonLabel(reason: SoundLossReason) {
	if (reason === "source_unavailable") return "source unavailable";
	if (reason === "no_usable_signal") return "no usable signal";
	if (reason === "low_confidence") return "confidence below threshold";
	if (reason === "tempo_outside_range") return "tempo outside accepted range";
	return "waiting for tempo analysis";
}

function captureLabel(capture: SoundCaptureStatus) {
	if (capture.phase === "capturing") return "Capturing";
	if (capture.phase === "requesting") return "Requesting access";
	if (capture.phase === "permission_denied") return "Permission denied";
	if (capture.phase === "source_missing") return "Input unavailable";
	if (capture.phase === "unsupported") return "Unsupported";
	if (capture.phase === "error") return "Capture error";
	return "Not assigned";
}

function sourceLabel(state: SpeedGroupSoundState) {
	if (state.source?.type === "manual") return "Manual";
	if (state.source?.type === "speed_group")
		return `Speed Group ${state.source.group}`;
	const status = state.snapshot.sound_status;
	if (status.state === "disabled") return "Manual";
	if (status.state === "active")
		return `Sound · ${formatSpeedGroupBpm(status.detected_bpm)} BPM`;
	if (status.state === "holding")
		return `Holding sound · ${Math.ceil(status.remaining_millis / 100) / 10}s`;
	return `Manual fallback · ${reasonLabel(status.reason)}`;
}

function validationError(configuration: SoundToLightConfig) {
	if (configuration.frequency.type === "custom") {
		if (
			!Number.isInteger(configuration.frequency.low_hz) ||
			!Number.isInteger(configuration.frequency.high_hz) ||
			configuration.frequency.low_hz < 20 ||
			configuration.frequency.high_hz > 20_000 ||
			configuration.frequency.low_hz >= configuration.frequency.high_hz
		)
			return "Custom frequency range must be ordered and stay within 20–20,000 Hz.";
	}
	if (
		!Number.isFinite(configuration.input_gain_db) ||
		configuration.input_gain_db < -60 ||
		configuration.input_gain_db > 60
	)
		return "Input gain must stay between −60 and +60 dB.";
	if (
		!Number.isFinite(configuration.confidence_threshold) ||
		configuration.confidence_threshold < 0 ||
		configuration.confidence_threshold > 1
	)
		return "Confidence threshold must stay between 0 and 1.";
	if (
		!Number.isFinite(configuration.smoothing) ||
		configuration.smoothing < 0 ||
		configuration.smoothing > 0.99
	)
		return "Smoothing must stay between 0 and 0.99.";
	if (
		!Number.isFinite(configuration.minimum_bpm) ||
		!Number.isFinite(configuration.maximum_bpm) ||
		configuration.minimum_bpm < 0.1 ||
		configuration.maximum_bpm > 999 ||
		configuration.minimum_bpm >= configuration.maximum_bpm
	)
		return "Minimum BPM must be lower than maximum BPM, within 0.1–999.";
	if (
		!Number.isInteger(configuration.signal_hold_millis) ||
		configuration.signal_hold_millis < 0 ||
		configuration.signal_hold_millis > 60_000
	)
		return "Signal hold must stay between 0 and 60 seconds.";
	if (!Number.isFinite(configuration.multiplier) || configuration.multiplier < 0.125 || configuration.multiplier > 8)
		return "Multiplier must stay between 0.125× and 8×.";
	return null;
}

function Meter({ label, value }: { label: string; value: number }) {
	const normalized = Math.max(0, Math.min(1, value));
	return (
		<div className="sound-meter">
			<span>{label}</span>
			<div
				role="meter"
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(normalized * 100)}
			>
				<i style={{ width: `${normalized * 100}%` }} />
			</div>
			<output>{Math.round(normalized * 100)}%</output>
		</div>
	);
}

function SoundNumberField({
	value, min, max, precision = 0, onValueChange, ...field
}: {
	label: string;
	"aria-label": string;
	value: number;
	min: number;
	max: number;
	precision?: number;
	step?: number;
	unit: string;
	onValueChange(value: number): void;
}) {
	// Allow partial typing below the lower bound (e.g. "1" on the way to 120 Hz).
	// Only a bounded, rounded number reaches live analysis or the portable settings.
	const [partial, setPartial] = useState<string | null>(null);
	const digits = String(Math.floor(max)).length + (precision ? precision + 1 : 0);
	const change = (text: string) => {
		const parsed = Number(text);
		if (!text || !Number.isFinite(parsed) || parsed < min) {
			setPartial(text);
			return;
		}
		setPartial(null);
		const scale = 10 ** precision;
		onValueChange(Math.min(max, Math.round(parsed * scale) / scale));
	};
	return (
		<NumberField
			{...field}
			min={min}
			max={max}
			allowDecimal={precision > 0}
			maxLength={digits}
			value={partial ?? Number(value.toFixed(precision))}
			onChangeCapture={(event) => {
				const input = event.currentTarget;
				if (!precision) input.value = input.value.split(/[.,]/)[0];
				else if (input.value.includes(",")) input.value = input.value.replace(",", ".");
			}}
			onValueChange={change}
			onBlur={() => setPartial(null)}
			onKeyboardCommit={() => setPartial(null)}
		/>
	);
}

function DeskAudioInput({
	devices = [], deviceId = "", onDeviceChange, unavailable,
}: Pick<SoundToLightModalProps, "devices" | "deviceId" | "onDeviceChange"> & {
	unavailable: boolean;
}) {
	if (!onDeviceChange) return null;
	const options = [
		{ value: "", label: "Not assigned" },
		{ value: "default", label: "System default input" },
		...devices
			.filter(({ deviceId }) => deviceId && deviceId !== "default")
			.map(({ deviceId, label }) => ({ value: deviceId, label })),
	];
	if (!options.some((option) => option.value === deviceId))
		options.push({ value: deviceId, label: unavailable ? "Saved input (unavailable)" : "Saved input" });
	return (
		<SelectField
			label="Audio input on this desk"
			value={deviceId}
			options={options}
			onChange={onDeviceChange}
			description="Shared by all Speed Groups. Changes apply immediately."
		/>
	);
}

function SoundToLightFields({
	group,
	state,
	capture,
	audioInput,
	draft,
	source,
	frequency,
	inputLevel,
	bandLevel,
	detectedBpm,
	confidence,
	onSourceTypeSelect,
	onSourceChange,
	onUpdate,
	onCustomFrequencyChange,
}: {
	group: SpeedGroupId;
	state: SpeedGroupSoundState;
	capture: SoundCaptureStatus;
	audioInput: ReactNode;
	draft: SoundToLightConfig;
	source: SpeedGroupSource;
	frequency: FrequencyPreset | "custom";
	inputLevel: number;
	bandLevel: number;
	detectedBpm: number | null;
	confidence: number;
	onSourceTypeSelect: (value: string) => void;
	onSourceChange: (source: SpeedGroupSource) => void;
	onUpdate: <Key extends keyof SoundToLightConfig>(
		key: Key,
		value: SoundToLightConfig[Key],
	) => void;
	onCustomFrequencyChange: (change: {
		low_hz?: number;
		high_hz?: number;
	}) => void;
}) {
	return (
		<>
			<SelectField
				label="Speed Group source"
				value={source.type}
				options={[
					{ value: "manual", label: "Manual" },
					{ value: "speed_group", label: "Speed Group" },
					{ value: "sound_to_light", label: "Sound to Light" },
				]}
				onChange={onSourceTypeSelect}
			/>
			{source.type === "speed_group" && (
				<SelectField
					label="Source Speed Group"
					value={source.group}
					options={(["A", "B", "C", "D", "E"] as const)
						.filter((candidate) => candidate !== group)
						.map((candidate) => ({
							value: candidate,
							label: `Speed Group ${candidate}`,
						}))}
					onChange={(sourceGroup) =>
						onSourceChange({ type: "speed_group", group: sourceGroup })
					}
				/>
			)}
			<SoundLivePanel
				{...{
					state,
					source,
					frequency,
					inputLevel,
					bandLevel,
					detectedBpm,
					confidence,
					onUpdate,
				}}
			/>
			{source.type === "sound_to_light" && (
				<SoundConfigurationFields
					{...{ state, capture, audioInput, draft, onUpdate, onCustomFrequencyChange }}
				/>
			)}
		</>
	);
}

function SoundLivePanel({
	state,
	source,
	frequency,
	inputLevel,
	bandLevel,
	detectedBpm,
	confidence,
	onUpdate,
}: {
	state: SpeedGroupSoundState;
	source: SpeedGroupSource;
	frequency: FrequencyPreset | "custom";
	inputLevel: number;
	bandLevel: number;
	detectedBpm: number | null;
	confidence: number;
	onUpdate: <Key extends keyof SoundToLightConfig>(
		key: Key,
		value: SoundToLightConfig[Key],
	) => void;
}) {
	return (
		<section className="sound-live-panel" aria-label="Live sound analysis">
			<div className="sound-meter-stack">
				<Meter label="Input level" value={inputLevel} />
				<div>
					<Meter label="Selected band" value={bandLevel} />
					{source.type === "sound_to_light" && (
						<SelectField
							label="Frequency region"
							value={frequency}
							options={frequencyOptions}
							onChange={(value) =>
								onUpdate(
									"frequency",
									value === "custom"
										? { type: "custom", low_hz: 60, high_hz: 180 }
										: { type: "preset", preset: value },
								)
							}
						/>
					)}
				</div>
			</div>
			<dl>
				<div>
					<dt>Detected tempo</dt>
					<dd>
						{detectedBpm == null
							? "—"
							: `${formatSpeedGroupBpm(detectedBpm)} BPM`}
					</dd>
				</div>
				<div>
					<dt>Confidence</dt>
					<dd>{Math.round(confidence * 100)}%</dd>
				</div>
				<div>
					<dt>Effective speed</dt>
					<dd>{formatSpeedGroupBpm(state.snapshot.effective_bpm)} BPM</dd>
				</div>
				<div>
					<dt>Authoritative source</dt>
					<dd>{sourceLabel(state)}</dd>
				</div>
			</dl>
		</section>
	);
}

type ConfigurationFieldsProps = {
	state: SpeedGroupSoundState;
	capture: SoundCaptureStatus;
	audioInput: ReactNode;
	draft: SoundToLightConfig;
	onUpdate: <Key extends keyof SoundToLightConfig>(
		key: Key,
		value: SoundToLightConfig[Key],
	) => void;
	onCustomFrequencyChange(change: { low_hz?: number; high_hz?: number }): void;
};

function SoundConfigurationFields({
	state,
	capture,
	audioInput,
	draft,
	onUpdate,
	onCustomFrequencyChange,
}: ConfigurationFieldsProps) {
	const usable =
		capture.observation?.usable_signal || state.snapshot.usable_signal;
	return (
		<>
			<div className="sound-status-grid" aria-label="Audio status">
				{audioInput}
				<article className={`status-${capture.phase}`}>
					<small>Audio source</small>
					<strong>{captureLabel(capture)}</strong>
				</article>
				<article className={usable ? "status-usable" : "status-waiting"}>
					<small>Selected-band signal</small>
					<strong>{usable ? "Usable" : "Waiting / quiet"}</strong>
				</article>
			</div>
			<p className="sound-capture-message">{capture.message}</p>
			<FormLayout
				columns={2}
				minColumnWidth={300}
				className="sound-configuration-grid"
			>
				{draft.frequency.type === "custom" && (
					<>
						<SoundNumberField
							label="Low frequency"
							aria-label="Custom low frequency"
							value={draft.frequency.low_hz}
							min={20}
							max={draft.frequency.high_hz - 1}
							unit="Hz"
							onValueChange={(low_hz) => onCustomFrequencyChange({ low_hz })}
						/>
						<SoundNumberField
							label="High frequency"
							aria-label="Custom high frequency"
							value={draft.frequency.high_hz}
							min={draft.frequency.low_hz + 1}
							max={20_000}
							unit="Hz"
							onValueChange={(high_hz) => onCustomFrequencyChange({ high_hz })}
						/>
					</>
				)}
				<SelectField
					label="Analysis"
					value="tempo_bpm"
					disabled
					options={[{ value: "tempo_bpm", label: "Tempo / BPM" }]}
					onChange={() => undefined}
				/>
				<HorizontalFaderField
					label="Input gain"
					value={draft.input_gain_db}
					minimum={-60}
					maximum={60}
					step={1}
					display={Number(draft.input_gain_db.toFixed(1)) + " dB"}
					exactInput={{ unit: "dB" }}
					onChange={(value) => onUpdate("input_gain_db", value)}
				/>
				<HorizontalFaderField
					label="Confidence threshold"
					value={draft.confidence_threshold}
					minimum={0}
					maximum={1}
					step={0.01}
					displayFormat="decimal"
					exactInput={{}}
					onChange={(value) => onUpdate("confidence_threshold", value)}
				/>
				<HorizontalFaderField
					label="Tempo smoothing"
					value={draft.smoothing}
					minimum={0}
					maximum={0.99}
					step={0.01}
					displayFormat="decimal"
					exactInput={{}}
					onChange={(value) => onUpdate("smoothing", value)}
				/>
				<SoundNumberField
					label="Minimum accepted tempo"
					aria-label="Minimum accepted BPM"
					value={draft.minimum_bpm}
					min={0.1}
					max={Math.round(draft.maximum_bpm * 10 - 1) / 10}
					step={0.1}
					precision={1}
					unit="BPM"
					onValueChange={(value) => onUpdate("minimum_bpm", value)}
				/>
				<SoundNumberField
					label="Maximum accepted tempo"
					aria-label="Maximum accepted BPM"
					value={draft.maximum_bpm}
					min={Math.round(draft.minimum_bpm * 10 + 1) / 10}
					max={999}
					step={0.1}
					precision={1}
					unit="BPM"
					onValueChange={(value) => onUpdate("maximum_bpm", value)}
				/>
				<SoundNumberField
					label="Signal-loss hold"
					aria-label="Signal hold seconds"
					value={draft.signal_hold_millis / 1_000}
					min={0}
					max={60}
					step={0.5}
					precision={3}
					unit="s"
					onValueChange={(seconds) => onUpdate("signal_hold_millis", Math.round(seconds * 1_000))}
				/>
				<SoundNumberField
					label="Sound speed ratio"
					aria-label="Sound multiplier"
					value={draft.multiplier}
					min={0.125}
					max={8}
					step={0.125}
					precision={3}
					unit="×"
					onValueChange={(value) => onUpdate("multiplier", value)}
				/>
			</FormLayout>
		</>
	);
}

function DirtyCloseConfirmation({
	visible,
	invalid,
	onDiscard,
	onSave,
	onStay,
}: {
	visible: boolean;
	invalid: boolean;
	onDiscard: () => void;
	onSave: () => void;
	onStay: () => void;
}) {
	if (!visible) return null;
	return (
		<ModalRegistration onClose={onStay}>
			<div
				className="stacked-modal-layer"
				onPointerDown={(event) =>
					event.target === event.currentTarget && onStay()
				}
			>
				<section
					className="nested-modal"
					role="alertdialog"
					aria-modal="true"
					aria-label="Unsaved Speed Group settings"
				>
					<ModalTitleBar title="Save Speed Group changes?" onClose={onStay} />
					<p>This Speed Group has unapplied settings.</p>
					<footer className="modal-actions">
						<Button onClick={onDiscard}>Close and discard</Button>
						<Button variant="primary" disabled={invalid} onClick={onSave}>
							Close and save
						</Button>
						<Button onClick={onStay}>Stay</Button>
					</footer>
				</section>
			</div>
		</ModalRegistration>
	);
}

function selectedSource(value: string, group: SpeedGroupId): SpeedGroupSource {
	if (value === "sound_to_light") return { type: "sound_to_light" };
	if (value === "speed_group")
		return { type: "speed_group", group: group === "A" ? "B" : "A" };
	return { type: "manual" };
}

interface SoundToLightModalProps {
	group: SpeedGroupId;
	state: SpeedGroupSoundState;
	capture: SoundCaptureStatus;
	permission?: unknown;
	devices?: readonly AudioInputDevice[];
	deviceId?: string;
	onDeviceChange?: (deviceId: string) => void;
	onRefreshInputs?: () => Promise<void>;
	controllerError?: string | null;
	onPreview(
		group: SpeedGroupId,
		configuration: SoundToLightConfig | null,
	): void;
	onSave(
		configuration: SoundToLightConfig,
		source: SpeedGroupSource,
	): Promise<SpeedGroupSoundState>;
	onAction(input: SpeedGroupActionInput): Promise<SpeedGroupSoundState>;
	onClose(): void;
}

function useSoundToLightDraft({
	group,
	state,
	capture,
	onPreview,
}: Pick<SoundToLightModalProps, "group" | "state" | "capture" | "onPreview">) {
	const initialSource = () =>
		state.source ??
		(state.configuration.enabled
			? ({ type: "sound_to_light" } as const)
			: ({ type: "manual" } as const));
	const [draft, setDraft] = useState<SoundToLightConfig>(() =>
		structuredClone(state.configuration),
	);
	const [source, setSource] = useState<SpeedGroupSource>(initialSource);
	const [baseline, setBaseline] = useState(() => ({
		configuration: structuredClone(state.configuration),
		source: initialSource(),
	}));
	const [confirmClose, setConfirmClose] = useState(false);
	const [busy, setBusy] = useState(false);
	const [localError, setLocalError] = useState<string | null>(null);
	useEffect(() => onPreview(group, draft), [draft, group, onPreview]);
	useEffect(() => () => onPreview(group, null), [group, onPreview]);
	const observation = capture.observation;
	const invalid = validationError(draft);
	const dirty =
		JSON.stringify({ configuration: draft, source }) !==
		JSON.stringify(baseline);
	const update = <Key extends keyof SoundToLightConfig>(
		key: Key,
		value: SoundToLightConfig[Key],
	) => setDraft((current) => ({ ...current, [key]: value }));
	const updateCustomFrequency = (change: {
		low_hz?: number;
		high_hz?: number;
	}) =>
		setDraft((current) => {
			const frequency =
				current.frequency.type === "custom"
					? current.frequency
					: { type: "custom" as const, low_hz: 60, high_hz: 180 };
			return { ...current, frequency: { ...frequency, ...change } };
		});
	const selectSource = (value: string) => {
		const next = selectedSource(value, group);
		setSource(next);
		setDraft((current) => ({
			...current,
			enabled: next.type === "sound_to_light",
		}));
	};
	return {
		draft,
		setDraft,
		source,
		setSource,
		baseline,
		setBaseline,
		confirmClose,
		setConfirmClose,
		busy,
		setBusy,
		localError,
		setLocalError,
		invalid,
		dirty,
		update,
		updateCustomFrequency,
		selectSource,
		frequency:
			draft.frequency.type === "preset"
				? draft.frequency.preset
				: ("custom" as const),
		inputLevel: observation?.level ?? state.snapshot.input_level,
		bandLevel:
			observation?.selected_band_level ?? state.snapshot.selected_band_level,
		detectedBpm: observation?.detected_bpm ?? state.snapshot.sound_bpm,
		confidence:
			observation?.confidence ??
			(state.snapshot.sound_status.state === "active"
				? state.snapshot.sound_status.confidence
				: 0),
	};
}

export function SoundToLightModal({
	group,
	state,
	capture,
	devices,
	deviceId,
	onDeviceChange,
	permission,
	controllerError,
	onPreview,
	onSave,
	onAction,
	onClose,
}: SoundToLightModalProps) {
	const controller = useSoundToLightDraft({ group, state, capture, onPreview });
	const {
		draft,
		setDraft,
		source,
		setSource,
		baseline,
		setBaseline,
		setConfirmClose,
		setBusy,
		setLocalError,
		invalid,
		dirty,
	} = controller;
	const apply = async (closeAfterSave = true) => {
		if (invalid) {
			setLocalError(invalid);
			return;
		}
		setBusy(true);
		try {
			const saved = await onSave(
				{ ...draft, enabled: source.type === "sound_to_light" },
				source,
			);
			const savedSource = saved.source ?? source;
			setDraft(structuredClone(saved.configuration));
			setSource(savedSource);
			setBaseline({
				configuration: structuredClone(saved.configuration),
				source: savedSource,
			});
			setLocalError(null);
			setConfirmClose(false);
			if (closeAfterSave) onClose();
		} catch (reason) {
			setLocalError(formatErrorDetails(reason));
		} finally {
			setBusy(false);
		}
	};
	const action = async (input: SpeedGroupActionInput) => {
		setBusy(true);
		try {
			const next = await onAction(input);
			const nextSource = next.source ?? baseline.source;
			setDraft((current) => {
				const merged = structuredClone(current);
				for (const key of Object.keys(current) as Array<
					keyof SoundToLightConfig
				>) {
					if (
						JSON.stringify(current[key]) ===
						JSON.stringify(baseline.configuration[key])
					) {
						(merged as unknown as Record<string, unknown>)[key] =
							structuredClone(next.configuration[key]);
					}
				}
				return merged;
			});
			if (JSON.stringify(source) === JSON.stringify(baseline.source))
				setSource(nextSource);
			setBaseline({
				configuration: structuredClone(next.configuration),
				source: nextSource,
			});
			setLocalError(null);
		} catch (reason) {
			setLocalError(formatErrorDetails(reason));
		} finally {
			setBusy(false);
		}
	};
	const requestClose = () => (dirty ? setConfirmClose(true) : onClose());
	return createPortal(
		<SoundToLightDialog
			audioInput={<DeskAudioInput
				devices={devices}
				deviceId={deviceId}
				onDeviceChange={onDeviceChange}
				unavailable={capture.phase === "source_missing" || permission === "granted"}
			/>}
			{...{
				group,
				state,
				capture,
				controllerError,
				onClose,
				controller,
				action,
				apply,
				requestClose,
			}}
		/>,
		document.body,
	);
}

function SoundToLightDialog({
	group,
	state,
	capture,
	audioInput,
	controllerError,
	onClose,
	controller,
	action,
	apply,
	requestClose,
}: Pick<
	SoundToLightModalProps,
	"group" | "state" | "capture" | "controllerError" | "onClose"
> & {
	controller: ReturnType<typeof useSoundToLightDraft>;
	audioInput: ReactNode;
	action(input: SpeedGroupActionInput): Promise<void>;
	apply(closeAfterSave?: boolean): Promise<void>;
	requestClose(): void;
}) {
	const {
		draft,
		source,
		setSource,
		confirmClose,
		setConfirmClose,
		busy,
		localError,
		invalid,
		dirty,
		update,
		updateCustomFrequency,
		selectSource,
		frequency,
		inputLevel,
		bandLevel,
		detectedBpm,
		confidence,
	} = controller;
	return (
		<ModalRegistration onClose={requestClose}>
			<div
				className="stacked-modal-layer"
				onPointerDown={(event) =>
					event.target === event.currentTarget && requestClose()
				}
			>
				<section
					className="nested-modal sound-to-light-modal"
					role="dialog"
					aria-modal="true"
					aria-label={`Speed Group ${group} Sound to Light`}
				>
					<ModalTitleBar
						title={`Speed Group ${group}`}
						groups={[
							{
								id: "speed",
								actions: [
									{
										id: "half",
										label: "÷2",
										ariaLabel: "Half Speed Group speed",
										className: "sound-speed-scale-action",
										disabled: busy,
										onPress: () => void action({ action: "half" }),
									},
									{
										id: "double",
										label: "×2",
										ariaLabel: "Double Speed Group speed",
										className: "sound-speed-scale-action",
										disabled: busy,
										onPress: () => void action({ action: "double" }),
									},
									{
										id: "pause",
										label: state.snapshot.paused ? "Resume" : "Pause",
										ariaLabel: state.snapshot.paused
											? "Resume Speed Group"
											: "Pause Speed Group",
										active: state.snapshot.paused,
										disabled: busy,
										onPress: () => void action({ action: "pause" }),
									},
								],
							},
						]}
						accept={{
							id: "apply",
							label: "Apply",
							variant: "primary",
							loading: busy,
							disabled: Boolean(invalid) || !dirty,
							onPress: () => void apply(),
						}}
						closeLabel="Close Speed Group settings"
						onClose={requestClose}
					/>
					<SoundToLightFields
						group={group}
						state={state}
						capture={capture}
						audioInput={audioInput}
						draft={draft}
						source={source}
						frequency={frequency}
						inputLevel={inputLevel}
						bandLevel={bandLevel}
						detectedBpm={detectedBpm}
						confidence={confidence}
						onSourceTypeSelect={selectSource}
						onSourceChange={setSource}
						onUpdate={update}
						onCustomFrequencyChange={updateCustomFrequency}
					/>
					{(invalid || localError || controllerError) && (
						<ErrorAlert as="p" className="sound-error" role="alert">
							{localError ?? invalid ?? controllerError}
						</ErrorAlert>
					)}
					<DirtyCloseConfirmation
						visible={confirmClose}
						invalid={Boolean(invalid)}
						onDiscard={onClose}
						onSave={() => void apply(true)}
						onStay={() => setConfirmClose(false)}
					/>
				</section>
			</div>
		</ModalRegistration>
	);
}
