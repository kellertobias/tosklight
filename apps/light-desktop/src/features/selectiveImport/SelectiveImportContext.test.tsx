import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SelectiveImportOutcome } from "../../api/selectiveImportModels";
import {
	type SelectiveImportCapability,
	SelectiveImportProvider,
	type SelectiveImportSource,
	useSelectiveImport,
} from "./SelectiveImportContext";

const unchanged: SelectiveImportOutcome = {
	requestId: "request",
	correlationId: "correlation",
	changed: false,
	showId: "target",
	showRevision: 9,
	eventSequence: null,
	objectChanges: [],
	outcomes: [],
	profileChanges: [],
	managedAssets: [],
};

function source(): SelectiveImportSource {
	return {
		catalog: vi.fn(),
		preview: vi.fn(),
		apply: vi.fn().mockResolvedValue(unchanged),
		refreshCompatibilityState: vi.fn().mockResolvedValue(undefined),
		reportError: vi.fn(),
	};
}

afterEach(cleanup);

describe("SelectiveImportProvider", () => {
	it("keeps merge previews stable across desk refreshes and calls the latest source", async () => {
		const connected = () => ({
			...source(),
			takeOfflineCopy: vi.fn(),
			previewMerge: vi.fn(),
			applyMerge: vi.fn().mockResolvedValue({ changed: true }),
		});
		let capability!: SelectiveImportCapability;
		function Probe() {
			capability = useSelectiveImport();
			return null;
		}
		const view = (value: SelectiveImportSource) => (
			<SelectiveImportProvider source={value}>
				<Probe />
			</SelectiveImportProvider>
		);
		const { rerender } = render(view(connected()));
		const initial = capability;
		const next = connected();
		rerender(view(next));
		expect(capability).toBe(initial);
		await initial.previewMerge?.("target", "copy", []);
		await initial.applyMerge?.("target", "copy", 9, []);
		expect(next.previewMerge).toHaveBeenCalledWith("target", "copy", []);
		expect(next.applyMerge).toHaveBeenCalledWith("target", "copy", 9, []);
		expect(next.refreshCompatibilityState).toHaveBeenCalledOnce();

		rerender(view(source()));
		expect(capability.takeOfflineCopy).toBeUndefined();
		expect(capability.previewMerge).toBeUndefined();
		expect(capability.applyMerge).toBeUndefined();
	});

	it("owns apply refresh and error behavior behind the narrow capability", async () => {
		const capabilitySource = source();
		let capability!: SelectiveImportCapability;
		function Probe() {
			capability = useSelectiveImport();
			return null;
		}
		render(
			<SelectiveImportProvider source={capabilitySource}>
				<Probe />
			</SelectiveImportProvider>,
		);
		await act(() =>
			capability.apply("target", "source", {
				requestId: "request",
				expectedSourceRevision: 4,
				expectedTargetRevision: 9,
				mode: "replace_by_position" as const,
				selectedObjects: [],
				conflictResolutions: [],
				profileConflictResolutions: [],
			}),
		);

		expect(capabilitySource.apply).toHaveBeenCalledOnce();
		expect(capabilitySource.refreshCompatibilityState).not.toHaveBeenCalled();
		expect(capabilitySource.reportError).toHaveBeenLastCalledWith(null);
	});

	it("refreshes changed outcomes and reports failures", async () => {
		const capabilitySource = source();
		const failure = new Error("revision changed");
		failure.stack = "Error: revision changed\n    at applyImport (import.ts:24:6)";
		vi.mocked(capabilitySource.apply)
			.mockResolvedValueOnce({ ...unchanged, changed: true })
			.mockRejectedValueOnce(failure);
		let capability!: SelectiveImportCapability;
		function Probe() {
			capability = useSelectiveImport();
			return null;
		}
		render(
			<SelectiveImportProvider source={capabilitySource}>
				<Probe />
			</SelectiveImportProvider>,
		);
		const request = {
			requestId: "request",
			expectedSourceRevision: 4,
			expectedTargetRevision: 9,
			mode: "replace_by_position" as const,
			selectedObjects: [],
			conflictResolutions: [],
			profileConflictResolutions: [],
		};
		await act(() => capability.apply("target", "source", request));
		expect(capabilitySource.refreshCompatibilityState).toHaveBeenCalledOnce();
		await expect(capability.apply("target", "source", request)).rejects.toThrow(
			"revision changed",
		);
		expect(capabilitySource.reportError).toHaveBeenLastCalledWith(
			`${failure.message}\n${failure.stack}`,
		);
	});
});
