import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useProgrammingCommandLineActionsValue } from "./commandLineActionsValue";
import { ProgrammingCommandLineWriter } from "./commandLineWriter";
import { ProgrammingInteractionStore } from "./store";
import { commandLine, DESK_ID, programmingSnapshot, SHOW_ID } from "./testFixtures";

describe("pending selection before Group recording", () => {
	it.each([true, false])("waits for the final digit and shares the Record result (%s) with fast tile taps", async (accepted) => {
		const store = new ProgrammingInteractionStore();
		store.reset(SHOW_ID, DESK_ID);
		store.installSnapshot(programmingSnapshot({ command: commandLine(1, "G1 DIV") }));
		let settle!: () => void;
		const lastDigit = new Promise<void>((resolve) => { settle = resolve; });
		const writer = new ProgrammingCommandLineWriter({
			deskId: DESK_ID,
			store,
			replace: async () => {
				await lastDigit;
				return commandLine(2, "G1 DIV 2");
			},
			loadSnapshot: async () => programmingSnapshot({
				sequence: 11,
				command: commandLine(3, accepted ? "RECORD " : "G1 DIV 2"),
			}),
		});
		const press = vi.fn(async () => accepted);
		const { result, rerender } = renderHook(() =>
			useProgrammingCommandLineActionsValue(writer, null, store, async () => true, press),
		);
		const digit = result.current!.replace("G1 DIV 2");
		const armed = result.current!.recordSubset!();
		rerender();
		expect(result.current!.pendingRecord!()).toBe(armed);
		expect(store.getSnapshot().commandLine?.text).toBe("RECORD ");
		expect(press).not.toHaveBeenCalled();
		settle();
		await digit;
		await expect(armed).resolves.toBe(accepted);
		expect(press).toHaveBeenCalledOnce();
		expect(result.current!.pendingRecord!()).toBeNull();
		expect(store.getSnapshot().commandLine?.text).toBe(accepted ? "RECORD " : "G1 DIV 2");
	});
});
