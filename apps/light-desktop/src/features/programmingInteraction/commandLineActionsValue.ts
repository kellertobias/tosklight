import type { CommandPoolTapProjection } from "../../api/types";
import { useMemo } from "react";
import {
	type CommandExecutionOutcome,
	createCommandLineExecution,
	type ExecuteCommandLine,
} from "./commandExecution";
import type {
	CommandLineExecutionResult,
	ProgrammingCommandLineWriter,
} from "./commandLineWriter";
import type { CommandLinePatch } from "./contracts";
import type { ProgrammingSelectionWriter } from "./selectionWriter";
import type { ProgrammingInteractionStore } from "./store";

export interface ProgrammingCommandLineActions {
	replace(text: string): Promise<boolean>;
	reset(): Promise<boolean>;
	flush(): Promise<boolean>;
	recordSubset?: () => Promise<boolean>;
	pendingRecord?: () => Promise<boolean> | null;
	/** Settles pending edits, then runs the command against scoped authority. */
	execute(value?: string, poolTap?: CommandPoolTapProjection): Promise<CommandExecutionOutcome>;
	executeAfterPendingWrites(
		execute: () => Promise<boolean>,
		optimisticReset: CommandLinePatch,
	): Promise<CommandLineExecutionResult>;
}

export function useProgrammingCommandLineActionsValue(
	commandLineWriter: ProgrammingCommandLineWriter | null,
	selectionWriter: ProgrammingSelectionWriter | null,
	store: ProgrammingInteractionStore,
	executeCommand?: ExecuteCommandLine,
	pressRecordKey?: () => Promise<boolean>,
) {
	// Keep the in-flight REC alive if a live projection refreshes callbacks.
	const record = useMemo<{ pending: Promise<boolean> | null }>(
		() => ({ pending: null }),
		[commandLineWriter, selectionWriter],
	);
	return useMemo<ProgrammingCommandLineActions | null>(() => {
		if (!commandLineWriter) return null;
		const executeAfterPendingWrites: ProgrammingCommandLineActions["executeAfterPendingWrites"] =
			(execute, optimisticReset) => {
				const run = () =>
					commandLineWriter.executeAfterPendingWrites(execute, optimisticReset);
				return selectionWriter
					? selectionWriter.runAfterPendingWrites(run, "write_failed")
					: run();
			};
		// A fast tap on a Group tile may arrive before the desk confirms REC.
		// Keep the command barrier local to this desk and shared by every tile.
		const recordSubset = () => {
			if (!pressRecordKey) return Promise.resolve(false);
			if (record.pending) return record.pending;
			const scope = store.captureScope();
			record.pending = executeAfterPendingWrites(pressRecordKey, {
				text: "RECORD ",
				pristine: false,
				pendingChoice: null,
			}).then((result) => {
				record.pending = null;
				return result === "executed" && store.isScopeCurrent(scope);
			});
			return record.pending;
		};
		return {
			recordSubset: pressRecordKey ? recordSubset : undefined,
			pendingRecord: () => record.pending,
			replace: (text) => commandLineWriter.replace(text),
			reset: () => commandLineWriter.replace(""),
			flush: () => commandLineWriter.flush(),
			execute: createCommandLineExecution({
				store,
				// Selection writes share this barrier, so Enter settles every pending
				// desk edit before command execution.
				executeAfterPendingWrites,
				execute: executeCommand,
			}),
			executeAfterPendingWrites,
		};
	}, [commandLineWriter, executeCommand, pressRecordKey, record, selectionWriter, store]);
}
