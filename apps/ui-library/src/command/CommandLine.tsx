import { ErrorAlert, CopyErrorButton } from "../common/ErrorAlert";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { Button, Input } from "../controls";
import {
	useCommandFeedback,
	type CommandErrorKind,
} from "./useCommandFeedback";
import { ModalTitleBar } from "../common/ModalTitleBar";
import "./CommandContext.css";
import { CommandModeToggle } from "./CommandModeToggle";

export type CommandLineMode = "programmer" | "playbacks";
export type CommandConnectionStatus =
	| "connecting"
	| "connected"
	| "offline"
	| "error";
export type CommandRecordState =
	| "empty"
	| "ready"
	| "record-armed"
	| "update-armed";

export interface CommandHistoryItem {
	id: string;
	command: string;
	status: "accepted" | "rejected";
	feedback: string;
	source: "software" | "osc" | "window";
	at: string;
}

export interface CommandStatus {
	connection: CommandConnectionStatus;
	frequency: number | "—";
	timecode: string | null;
	timecodeDetail?: string | null;
	blackout: boolean;
	highlight: boolean;
	/** An actionable Desk State fault adds a warning beside the DMX opener. */
	deskError?: string | null;
}

export interface CommandLineProps {
	commandContext?: { name: string; page: number | null };
	programmerAssignment?: string;
	replacementContent?: ReactNode;
	onModeSettings?: () => void;
	mode: CommandLineMode;
	hardware: boolean;
	ready: boolean;
	completed: boolean;
	commandError: string | null;
	commandErrorKind?: CommandErrorKind;
	commandErrorSummary?: string;
	commandErrorRevision?: number;
	persistentError: string | null;
	persistentErrorOpen: boolean;
	commandLine: string;
	commandTarget: string;
	preloadArmed: boolean;
	preloadActive: boolean;
	preloadReady: boolean;
	preloadLabel: string;
	pendingSummary: string;
	recordState: CommandRecordState;
	recordShiftArmed: boolean;
	history: readonly CommandHistoryItem[];
	historyOpen: boolean;
	status: CommandStatus;
	onReplace: (value: string, pristine?: boolean) => void;
	onExecute: (value?: string) => void | Promise<void>;
	/** Omitted while the surface carries one section only, which hides the mode toggle. */
	onToggleMode?: () => void;
	onHistoryOpenChange: (open: boolean) => void;
	onReuseHistory: (command: string) => void;
	onOpenStatus: () => void;
	onAcknowledgeCommandError: () => void;
	onPersistentErrorOpenChange: (open: boolean) => void;
	onAcknowledgePersistentError: () => void;
	onRecordStart: (shifted: boolean) => void;
	onRecordEnd: () => void;
	onRecordCancel: () => void;
	onRecordComplete: (shifted: boolean) => void;
	onAdvancePreload: (shifted: boolean) => void | Promise<void>;
	onInspectPreload: () => void | Promise<void>;
	onEscape?: () => void;
	onClearCommand?: () => void;
}

export function CommandLine(props: CommandLineProps) {
	const historyPanel = useRef<HTMLElement | null>(null);
	useHistoryDismissal(
		props.historyOpen,
		historyPanel,
		props.onHistoryOpenChange,
	);
	return (
		<header
			className={`command-line-bar command-line-left ${props.hardware ? "hardware-mode" : ""} ${props.mode === "playbacks" ? "playback-mode" : ""} ${props.historyOpen ? "has-command-history" : ""} ${props.commandError ? "has-command-error" : ""}`}
			aria-busy={!props.ready}
			data-command-authority={props.ready ? "ready" : "loading"}
		>
			{props.replacementContent ?? <CommandInputSurface {...props} historyPanel={historyPanel} />}
			<PersistentErrorPopover
				message={props.persistentError}
				open={props.persistentErrorOpen}
				onClose={() => props.onPersistentErrorOpenChange(false)}
				onAcknowledge={props.onAcknowledgePersistentError}
			/>
			{!props.replacementContent && <CommandRecordPreload {...props} />}
		</header>
	);
}

function CommandInputSurface(
	props: CommandLineProps & {
		historyPanel: RefObject<HTMLElement | null>;
	},
) {
	const feedback = useCommandFeedback(
		props.commandError,
		props.commandErrorRevision,
	);
	return (
		<>
			{(props.onToggleMode || props.onModeSettings) && (
				<CommandModeToggle
					mode={props.mode}
					onToggle={props.onToggleMode}
					onSettings={props.onModeSettings}
				/>
			)}
			<div
				className={`command-field ${props.commandContext || props.programmerAssignment ? "has-command-context" : ""} ${props.historyOpen ? "command-history-open" : ""}`}
			>
				{feedback.toast && props.commandErrorKind !== "unexpected" && (
					<div className="command-feedback-toast" role="alert">
						{props.commandErrorSummary ?? props.commandError?.split("\n")[0]}
					</div>
				)}
				{props.programmerAssignment ? (
					<div className="command-context" aria-label="Programmer assignment">
						<span>{props.programmerAssignment}</span>
					</div>
				) : props.commandContext && (
					<div
						className="command-context"
						aria-label="Playback command context"
					>
						<span title={props.commandContext.name}>
							{props.commandContext.name}
						</span>
						<span>Page {props.commandContext.page ?? "—"}</span>
					</div>
				)}
				<Input
					className={`command-input ${props.preloadArmed ? "blind" : ""} ${props.recordState === "update-armed" ? "update-armed" : ""} ${props.completed ? "completed" : ""} ${props.commandError ? "rejected" : ""} ${feedback.blink ? "error" : ""}`}
					aria-label="Command line"
					value={props.commandLine}
					placeholder=""
					onClick={() => props.onHistoryOpenChange(true)}
					onChange={(event) => {
						const value = event.target.value;
						const input = event.nativeEvent as InputEvent;
						// A next typed character starts a fresh command after completion.
						// Paste, drop and replacement already carry the operator's full text.
						const typedCharacter =
							input.inputType === "insertText" &&
							input.data?.length === 1 &&
							!input.isComposing;
						const appendedCharacter =
							!input.inputType &&
							value.startsWith(props.commandLine) &&
							value.length === props.commandLine.length + 1;
						props.onReplace(
							props.completed && (typedCharacter || appendedCharacter)
								? `${props.commandTarget} ${input.data ?? value.slice(-1)}`
								: value,
						);
					}}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.stopPropagation();
						void props.onExecute(event.currentTarget.value);
					}}
				/>
				{!props.hardware && (
					<Button
						className="command-escape"
						aria-label={props.recordShiftArmed ? "ESC, Shift: UNDO" : "ESC"}
						onClick={() =>
							props.recordShiftArmed
								? props.onEscape?.()
								: props.onClearCommand
									? props.onClearCommand()
									: props.onReplace("", true)
						}
					>
						<ShiftedKeyCaption
							primary="ESC"
							secondary={props.recordShiftArmed ? "UNDO" : null}
						/>
					</Button>
				)}
				<CommandStatusButton
					status={props.status}
					onOpen={props.onOpenStatus}
				/>
				<CommandHistoryPanel
					history={props.history}
					open={props.historyOpen}
					panel={props.historyPanel}
					commandError={
						props.commandErrorKind === "unexpected" ? props.commandError : null
					}
					onAcknowledgeCommandError={props.onAcknowledgeCommandError}
					onClose={() => props.onHistoryOpenChange(false)}
					onReuse={props.onReuseHistory}
				/>
			</div>
			{props.completed && (
				<span
					className="command-complete"
					role="img"
					aria-label="Command applied"
				>
					✓
				</span>
			)}
		</>
	);
}

function CommandStatusButton({
	status,
	onOpen,
}: {
	status: CommandStatus;
	onOpen: () => void;
}) {
	const statusLabel = status.highlight
		? "DMX, Highlight active"
		: `DMX ${status.frequency}Hz`;
	const accessibleLabel = status.deskError
		? `${statusLabel}; Desk State needs attention: ${status.deskError}. Open Running & Output Desk State`
		: `${statusLabel}; ${status.timecodeDetail ?? status.timecode ?? "No Timecode"}. Open Running & Output`;
	return (
		<Button
			aria-label={accessibleLabel}
			className={`command-status ${status.connection} ${status.deskError ? "command-status-desk-error" : ""}`.trim()}
			title={status.deskError ? "Open Desk State" : "Open Running & Output"}
			onClick={onOpen}
		>
			<span
				className={`command-status-primary ${
					status.highlight
						? "highlight-status"
						: status.blackout
							? "blackout-status"
							: ""
				}`.trim()}
			>
				{status.highlight ? (
					<>DMX · Highlight</>
				) : status.blackout ? (
					<>
						<i>
							<span className="status-label-full">DMX </span>
							{status.frequency}Hz
						</i>
						<b>BLACKOUT</b>
					</>
				) : (
					<>
						<span className="status-label-full">DMX {status.frequency}Hz</span>
						<span className="status-label-compact">
							DMX {status.frequency}Hz
						</span>
					</>
				)}
				{status.deskError && (
					<span
						aria-hidden="true"
						className="command-status-warning-triangle"
					/>
				)}
			</span>
			<span
				className={`timecode-status ${status.timecode ? "timecode-active" : "timecode-idle"}`}
				title={status.timecodeDetail ?? undefined}
			>
				{status.timecode ?? (
					<>
						<span className="status-label-full">No Timecode</span>
						<span className="status-label-compact">No TC</span>
					</>
				)}
			</span>
		</Button>
	);
}

function PersistentErrorPopover({
	message,
	open,
	onClose,
	onAcknowledge,
}: {
	message: string | null;
	open: boolean;
	onClose: () => void;
	onAcknowledge: () => void;
}) {
	if (!open || !message) return null;
	return (
		<div className="persistent-error-popover" role="alertdialog">
			<header>
				<b>
					<span>▲</span> Desk error
				</b>
				<Button onClick={onClose}>×</Button>
			</header>
			<pre>{message}</pre>
			<CopyErrorButton text={message} />
			<Button onClick={onAcknowledge}>Acknowledge</Button>
		</div>
	);
}

function CommandRecordPreload(props: CommandLineProps) {
	const preloadHold = useRef<number | null>(null);
	const preloadHeld = useRef(false);
	const cancelPreloadHold = () => {
		if (preloadHold.current !== null) window.clearTimeout(preloadHold.current);
		preloadHold.current = null;
	};
	const recordClass =
		props.recordState === "update-armed"
			? "update-armed"
			: props.recordState === "record-armed"
				? "armed"
				: props.recordState === "ready"
					? "record-ready"
					: "record-empty";
	const recordLabel =
		props.recordState === "update-armed"
			? "UPDATE ARMED"
			: props.recordState === "record-armed"
				? "REC ARMED"
				: "REC";
	return (
		<div className="command-record-preload">
			<Button
				className={`global-store-button ${recordClass}`}
				aria-pressed={
					props.recordState === "update-armed" ||
					props.recordState === "record-armed"
				}
				title="REC · Shift+REC: Update · hold Shift+REC: Update Settings"
				aria-label={
					props.recordShiftArmed ? `${recordLabel}, Shift: UPDATE` : recordLabel
				}
				onPointerDown={(event) =>
					props.onRecordStart(props.recordShiftArmed || event.shiftKey)
				}
				onPointerUp={props.onRecordEnd}
				onPointerCancel={props.onRecordCancel}
				onClick={(event) =>
					props.onRecordComplete(props.recordShiftArmed || event.shiftKey)
				}
			>
				<ShiftedKeyCaption
					primary={recordLabel}
					secondary={props.recordShiftArmed ? "UPDATE" : null}
				/>
			</Button>
			<Button
				className={`preload-button ${props.preloadArmed ? "preload-go" : "preload-enter"}`}
				disabled={!props.preloadReady}
				aria-busy={!props.preloadReady}
				aria-label={
					props.recordShiftArmed
						? `${props.preloadLabel}, Shift: CLEAR PRELOAD`
						: props.preloadLabel
				}
				title={
					props.preloadArmed && props.pendingSummary
						? `Pending Preload: ${props.pendingSummary}`
						: props.preloadActive
							? "Hold to inspect and edit the pending Preload"
							: undefined
				}
				onPointerDown={() => {
					preloadHeld.current = false;
					preloadHold.current = window.setTimeout(() => {
						preloadHeld.current = true;
						void props.onInspectPreload();
					}, 650);
				}}
				onPointerUp={cancelPreloadHold}
				onPointerCancel={cancelPreloadHold}
				onContextMenu={(event) => event.preventDefault()}
				onClick={(event) => {
					if (!preloadHeld.current)
						void props.onAdvancePreload(props.recordShiftArmed || event.shiftKey);
					preloadHeld.current = false;
				}}
			>
				<ShiftedKeyCaption
					primary={props.preloadLabel}
					secondary={props.recordShiftArmed ? "CLEAR PRELOAD" : null}
				/>
				{!props.preloadArmed && props.preloadActive && (
					<small>(Hold: inspect)</small>
				)}
			</Button>
		</div>
	);
}

function ShiftedKeyCaption({
	primary,
	secondary,
}: {
	primary: string;
	secondary: string | null;
}) {
	return (
		<span className="shifted-key-caption">
			<b>{primary}</b>
			{secondary && <small className="shift-action-label">{secondary}</small>}
		</span>
	);
}

function CommandHistoryPanel({
	history,
	open,
	panel,
	commandError,
	onAcknowledgeCommandError,
	onClose,
	onReuse,
}: {
	history: readonly CommandHistoryItem[];
	open: boolean;
	panel: RefObject<HTMLElement | null>;
	commandError: string | null;
	onAcknowledgeCommandError: () => void;
	onClose: () => void;
	onReuse: (command: string) => void;
}) {
	if (!open) return null;
	return (
		<section
			className="command-history-panel"
			role="dialog"
			aria-modal="false"
			aria-label="Command line history"
			ref={panel}
		>
			<ModalTitleBar
				title="Command Line History"
				details="Newest first · this desk · last 50 results"
				closeLabel="Close command line history"
				onClose={onClose}
			/>
			{commandError && (
				<ErrorAlert
					as="div"
					className="command-history-current-error"
					role="alert"
					copyText={commandError}
				>
					<div>
						<b>Command error</b>
						<p>{commandError}</p>
					</div>
					<Button onClick={onAcknowledgeCommandError}>Acknowledge</Button>
				</ErrorAlert>
			)}
			<div className="command-history-list">
				{history.length === 0 ? (
					<p className="command-history-empty">
						No accepted or rejected commands yet.
					</p>
				) : (
					history.map((entry) => (
						<article
							className={`command-history-entry ${entry.status}`}
							key={entry.id}
						>
							<div className="command-history-entry-main">
								<span className="command-history-status">
									{entry.status === "accepted" ? "Accepted" : "Rejected"}
								</span>
								<code>{entry.command}</code>
								<small>
									{new Date(entry.at).toLocaleTimeString([], {
										hour: "2-digit",
										minute: "2-digit",
										second: "2-digit",
									})}{" "}
									·{" "}
									{entry.source === "osc"
										? "attached hardware"
										: entry.source === "window"
											? "content window"
											: "desk"}
								</small>
							</div>
							<p>{entry.feedback}</p>
							{entry.status === "rejected" && (
								<CopyErrorButton text={`${entry.command}\n${entry.feedback}`} />
							)}
							{entry.source !== "window" && (
								<Button onClick={() => onReuse(entry.command)}>Reuse</Button>
							)}
						</article>
					))
				)}
			</div>
		</section>
	);
}

function useHistoryDismissal(
	open: boolean,
	panel: RefObject<HTMLElement | null>,
	setOpen: (open: boolean) => void,
) {
	useEffect(() => {
		if (!open) return;
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			setOpen(false);
		};
		const closeOutside = (event: PointerEvent) => {
			if (panel.current?.contains(event.target as Node)) return;
			if (
				(event.target as Element | null)?.closest(".command-input, .command-escape")
			) return;
			setOpen(false);
		};
		window.addEventListener("keydown", closeOnEscape, true);
		window.addEventListener("pointerdown", closeOutside, true);
		return () => {
			window.removeEventListener("keydown", closeOnEscape, true);
			window.removeEventListener("pointerdown", closeOutside, true);
		};
	}, [open, panel, setOpen]);
}
