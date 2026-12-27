import { ErrorAlert } from "../common/ErrorAlert";
import {
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useState,
} from "react";
import { Button } from "../common/controls/foundation";
import type {
	GroupedSelectionGroup,
	GroupedSelectionOption,
} from "../common/controls/GroupedSelectionField";
import { ModalTitleBar } from "../common/ModalTitleBar";
import type { TitleActionGroup } from "../common/TitleChrome";
import { VerticalTouchFaderControl } from "../faders/VerticalTouchFaderControl";
import { ModalLayer } from "../modals/ModalStack";
import { ModalNumberInput, ModalNumberValue, type ThroughMode } from "./ModalInputControls";
import { useNumberShortcuts } from "./NumberShortcuts";
import { UnsavedInputCloseConfirmation } from "./UnsavedInputCloseConfirmation";

export interface ModalNumberFaderConfig {
	label?: string;
	minimum?: number;
	maximum?: number;
	step?: number;
	accentColor?: string;
	valueFromInput?(value: string): number;
	inputFromValue?(value: number): string;
	onChange?(value: number): void;
}

export interface ModalNumberPresetConfig {
	groups: readonly GroupedSelectionGroup<string>[];
	selectedValue?: string;
	valueTabLabel?: string;
	presetsTabLabel?: string;
	emptyMessage?: string;
	showWhenEmpty?: boolean;
	/** A line above the choices, e.g. why only some choices exist. */
	note?: string;
	/** Title actions beside the choices, e.g. Create Point; each closes the editor. */
	actions?: readonly ModalNumberPresetAction[];
}

export interface ModalNumberPresetAction {
	id: string;
	label: string;
	onPress(): void;
}

export interface ModalNumberEditorProps {
	ariaLabel: string;
	title: ReactNode;
	value: string;
	onChange(value: string): void;
	onSubmit(value?: string): void;
	onClose(): void;
	allowDecimal?: boolean;
	allowThrough?: ThroughMode;
	replaceOnFirstInput?: boolean;
	dialogClassName?: string;
	beforeTitle?: ReactNode;
	fader?: ModalNumberFaderConfig;
	presets?: ModalNumberPresetConfig;
	presetsOnly?: boolean;
	onPresetSelect?(value: string): void;
	unit?: ReactNode;
	onRelease?(): void;
	releaseLabel?: string;
	/** Why the last value was refused; the editor stays open so it can be corrected. */
	error?: ReactNode;
}

export function ModalNumberEditor({
	ariaLabel,
	title,
	value,
	onChange,
	onSubmit,
	onClose,
	allowDecimal = true,
	allowThrough = false,
	replaceOnFirstInput = true,
	dialogClassName = "direct-value-modal",
	beforeTitle,
	error,
	fader,
	presets,
	presetsOnly = false,
	onPresetSelect,
	unit,
	onRelease,
	releaseLabel = "Release",
}: ModalNumberEditorProps) {
	const shortcuts = useNumberShortcuts();
	const [initialValue] = useState(value);
	const [caret, setCaret] = useState(value.length);
	const [mode, setMode] = useState<"value" | "presets">(
		presetsOnly ? "presets" : "value",
	);
	const [pressedKey, setPressedKey] = useState<string | null>(null);
	const [faderDirty, setFaderDirty] = useState(false);
	const [confirmClose, setConfirmClose] = useState(false);
	const hasPresets = Boolean(
		presets && (presets.groups.length || presets.showWhenEmpty),
	);
	const hasUnsavedChanges = value !== initialValue || faderDirty;
	const requestClose = () => {
		if (hasUnsavedChanges) {
			setConfirmClose(true);
			return;
		}
		onClose();
	};
	const saveAndClose = () => {
		setConfirmClose(false);
		onSubmit(value);
	};
	const discardAndClose = () => {
		onChange(initialValue);
		restoreFaderValue(fader, initialValue);
		setConfirmClose(false);
		onClose();
	};
	const titleGroups = modalNumberTitleGroups({
		hasPresets,
		mode,
		onClose,
		onRelease,
		presets,
		presetsOnly,
		releaseLabel,
		setMode,
	});
	return (
		<>
			<ModalLayer
				ariaLabel={ariaLabel}
				dialogClassName={numberDialogClasses(dialogClassName, Boolean(fader), hasPresets)}
				onClose={requestClose}
			>
				<ModalTitleBar
					title={title}
					toolbar={beforeTitle}
					groups={titleGroups}
					accept={mode === "value" ? shortcuts.action : undefined}
					closeLabel={`Close ${ariaLabel}`}
					onClose={requestClose}
				/>
				{mode === "presets" && presets ? (
					<ModalNumberPresets
						config={presets}
						onSelect={(next) => {
							if (onPresetSelect) {
								onPresetSelect(next);
								onClose();
								return;
							}
							onChange(next);
							onSubmit(next);
						}}
					/>
				) : (
					<div
						className={`modal-number-editor-content ${fader ? "has-fader" : ""}`}
					>
						{fader && (
							<ModalNumberFader
								ariaLabel={fader.label ?? `${ariaLabel} fader`}
								config={fader}
								inputValue={value}
								onInput={onChange}
								onLiveChange={(next) => {
									setFaderDirty(true);
									fader.onChange?.(next);
								}}
							/>
						)}
						<div className="modal-number-editor-main">
							<ModalNumberValue
								value={value}
								caret={caret}
								onCaretChange={setCaret}
								unit={unit}
								ariaLabel={`${typeof title === "string" ? title : ariaLabel} value`}
								pressedKey={pressedKey}
							/>
							<ModalNumberKeypad
								allowDecimal={allowDecimal}
								allowThrough={allowThrough}
								caret={caret}
								onCaretChange={setCaret}
								onChange={onChange}
								onEnter={() => onSubmit(value)}
								onEscape={requestClose}
								onPressedKeyChange={setPressedKey}
								replaceOnFirstInput={replaceOnFirstInput}
								value={value}
							/>
							{error ? (
								<ErrorAlert as="p" className="modal-number-editor-error" role="alert">
									{error}
								</ErrorAlert>
							) : null}
						</div>
					</div>
				)}
			</ModalLayer>
			{shortcuts.help}
			{confirmClose && (
				<UnsavedInputCloseConfirmation
					ariaLabel={`Unsaved ${ariaLabel} changes`}
					onDiscard={discardAndClose}
					onSave={saveAndClose}
					onStay={() => setConfirmClose(false)}
				/>
			)}
		</>
	);
}

function numberDialogClasses(base: string, fader: boolean, presets: boolean) {
	return [base, fader && "with-value-fader", presets && "with-value-presets"]
		.filter(Boolean)
		.join(" ");
}

function modalNumberTitleGroups({
	hasPresets,
	mode,
	onClose,
	onRelease,
	presets,
	presetsOnly,
	releaseLabel,
	setMode,
}: {
	hasPresets: boolean;
	mode: "value" | "presets";
	onClose(): void;
	onRelease?: () => void;
	presets?: ModalNumberPresetConfig;
	presetsOnly: boolean;
	releaseLabel: string;
	setMode(mode: "value" | "presets"): void;
}): TitleActionGroup[] {
	const groups: TitleActionGroup[] = [];
	if (hasPresets && !presetsOnly) {
		groups.push({
			id: "mode",
			kind: "tabs",
			activeId: mode,
			onActiveChange: (id) => setMode(id as "value" | "presets"),
			actions: [
				{ id: "value", label: presets?.valueTabLabel ?? "Value" },
				{ id: "presets", label: presets?.presetsTabLabel ?? "Presets" },
			],
		});
	}
	if (mode === "presets" && presets?.actions?.length) {
		groups.push({
			id: "preset-actions",
			actions: presets.actions.map((action) => ({
				id: action.id,
				label: action.label,
				onPress: () => {
					action.onPress();
					onClose();
				},
			})),
		});
	}
	if (onRelease) {
		groups.push({
			id: "release",
			actions: [
				{ id: "release", label: releaseLabel, variant: "danger", onPress: onRelease },
			],
		});
	}
	return groups;
}

function ModalNumberKeypad({
	allowDecimal,
	allowThrough,
	caret,
	onCaretChange,
	onChange,
	onEnter,
	onEscape,
	onPressedKeyChange,
	replaceOnFirstInput,
	value,
}: {
	allowDecimal: boolean;
	allowThrough: ThroughMode;
	caret: number;
	onCaretChange(value: number): void;
	onChange(value: string): void;
	onEnter(): void;
	onEscape(): void;
	onPressedKeyChange(value: string | null): void;
	replaceOnFirstInput: boolean;
	value: string;
}) {
	return (
		<ModalNumberInput
			value={value}
			caret={caret}
			onChange={onChange}
			onCaretChange={onCaretChange}
			onEnter={onEnter}
			onEscape={onEscape}
			allowDecimal={allowDecimal}
			allowThrough={allowThrough}
			replaceOnFirstInput={replaceOnFirstInput}
			onPressedKeyChange={onPressedKeyChange}
		/>
	);
}

function restoreFaderValue(
	fader: ModalNumberFaderConfig | undefined,
	initialValue: string,
) {
	if (!fader?.onChange) return;
	const minimum = fader.minimum ?? 0;
	const maximum = Math.max(minimum, fader.maximum ?? 100);
	const parsed = fader.valueFromInput?.(initialValue) ?? Number(initialValue);
	fader.onChange(
		clamp(Number.isFinite(parsed) ? parsed : minimum, minimum, maximum),
	);
}

function ModalNumberFader({
	ariaLabel,
	config,
	inputValue,
	onInput,
	onLiveChange,
}: {
	ariaLabel: string;
	config: ModalNumberFaderConfig;
	inputValue: string;
	onInput(value: string): void;
	onLiveChange(value: number): void;
}) {
	const minimum = config.minimum ?? 0;
	const maximum = Math.max(minimum, config.maximum ?? 100);
	const parsed = config.valueFromInput?.(inputValue) ?? Number(inputValue);
	const value = clamp(
		Number.isFinite(parsed) ? parsed : minimum,
		minimum,
		maximum,
	);
	const fraction =
		maximum === minimum ? 0 : (value - minimum) / (maximum - minimum);
	const update = (next: number) => {
		const stepped = snapToStep(
			clamp(next, minimum, maximum),
			config.step ?? 0.1,
		);
		onInput(config.inputFromValue?.(stepped) ?? formatNumber(stepped));
		onLiveChange(stepped);
	};
	const updateFromPointer = (event: ReactPointerEvent<HTMLInputElement>) => {
		event.preventDefault();
		const bounds = event.currentTarget.getBoundingClientRect();
		const travel = Math.max(1, bounds.height);
		const offset = clamp(event.clientY - bounds.top, 0, travel);
		const endpointZone = Math.min(32, travel * 0.08);
		if (offset <= endpointZone) {
			update(maximum);
			return;
		}
		if (offset >= travel - endpointZone) {
			update(minimum);
			return;
		}
		const usableTravel = Math.max(1, travel - endpointZone * 2);
		update(
			maximum - ((offset - endpointZone) / usableTravel) * (maximum - minimum),
		);
	};
	return (
		<div className="modal-number-editor-fader vertical-touch-fader-stack">
			<VerticalTouchFaderControl
				label={config.label ?? ariaLabel}
				display={formatNumber(value)}
				fraction={fraction}
				accentColor={config.accentColor}
			>
				<input
					type="range"
					aria-label={ariaLabel}
					min={minimum}
					max={maximum}
					step={config.step ?? 0.1}
					value={value}
					onInput={(event) => update(Number(event.currentTarget.value))}
					onPointerDown={(event) => {
						event.currentTarget.setPointerCapture?.(event.pointerId);
						updateFromPointer(event);
					}}
					onPointerMove={(event) => {
						if (event.currentTarget.hasPointerCapture?.(event.pointerId))
							updateFromPointer(event);
					}}
					onPointerUp={(event) => {
						updateFromPointer(event);
						if (event.currentTarget.hasPointerCapture?.(event.pointerId))
							event.currentTarget.releasePointerCapture(event.pointerId);
					}}
				/>
			</VerticalTouchFaderControl>
		</div>
	);
}

function ModalNumberPresets({
	config,
	onSelect,
}: {
	config: ModalNumberPresetConfig;
	onSelect(value: string): void;
}) {
	return (
		<div className="ui-grouped-selection-groups modal-number-presets">
			{config.note ? <p className="modal-number-presets-note">{config.note}</p> : null}
			{config.groups.every((group) => group.options.length === 0) && (
				<p>{config.emptyMessage ?? "No choices are available."}</p>
			)}
			{config.groups.map((group) => (
				<section key={group.label}>
					<h3>{group.label}</h3>
					<div className="ui-grouped-selection-options">
						{group.options.map((option) => (
							<PresetButton
								key={option.value}
								option={option}
								selected={option.value === config.selectedValue}
								onSelect={onSelect}
							/>
						))}
					</div>
				</section>
			))}
		</div>
	);
}

function PresetButton({
	option,
	selected,
	onSelect,
}: {
	option: GroupedSelectionOption<string>;
	selected: boolean;
	onSelect(value: string): void;
}) {
	return (
		<Button
			active={selected}
			aria-pressed={selected}
			disabled={option.disabled}
			contentAlign="left"
			onClick={() => onSelect(option.value)}
		>
			<span
				className={`ui-grouped-selection-option ${option.icon ? "has-icon" : "has-no-icon"}`}
			>
				{option.icon && (
					<span className="ui-grouped-selection-icon" aria-hidden="true">
						{option.icon}
					</span>
				)}
				<span className="ui-grouped-selection-copy">
					<b>{option.label}</b>
					{option.description && <small>{option.description}</small>}
				</span>
			</span>
		</Button>
	);
}

function clamp(value: number, minimum: number, maximum: number) {
	return Math.max(minimum, Math.min(maximum, value));
}

function snapToStep(value: number, step: number) {
	if (!Number.isFinite(step) || step <= 0) return value;
	return Math.round(value / step) * step;
}

function formatNumber(value: number) {
	return String(Number(value.toFixed(4)));
}
