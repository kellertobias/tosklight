// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useParameterController } from "./useParameterController";
import type { EncoderOwnerContext } from "./useEncoderNavigation";

const mocks = vi.hoisted(() => ({
	desk: "controller-context-1",
	state: { storeArmed: false },
	dispatch: vi.fn(),
	previewDefaults: vi.fn(async (family: string) => ({ capture_id: "capture", family, head_count: 2, value_count: 2, default_count: 0, show_id: "show" })),
	editor: { session: null as object | null },
	bindings: [] as boolean[],
	projection: { encoderGroups: [], encoderPage: 1, encoderSlots: [], encoderPushTurnSlots: [], programmerValues: [], groupProgrammerValues: [], dynamicProgrammerValues: [], selectedFixtureIds: [], selectedFixtures: [], normalized: new Map(), normalizedByFixture: new Map(), discrete: new Map(), discreteByFixture: new Map(), programmerActions: null },
}));
vi.mock("../../../state/AppContext", () => ({ useApp: () => ({ state: mocks.state, dispatch: mocks.dispatch }) }));
vi.mock("../../../features/programmerActions/ProgrammerActionsContext", () => ({ useProgrammerActions: () => ({ previewFixtureDefaults: mocks.previewDefaults }) }));
vi.mock("../../../features/deskSnapshot/DeskSnapshotState", () => ({ useSessionSnapshot: () => ({ desk: { id: mocks.desk } }) }));
vi.mock("../../../features/dynamics/DynamicEditorSessionContext", () => ({ useDynamicEditorSession: () => mocks.editor }));
vi.mock("../../../features/programmingInteraction/ProgrammingInteractionView", () => ({ useProgrammingCommandLineActions: () => null, useProgrammingAlignmentView: () => null }));
vi.mock("./useParameterProjection", () => ({ useParameterProjection: (_family: string, _page: number, active: boolean) => ({ ...mocks.projection, active }) }));
vi.mock("./useParameterValueActions", () => ({ useParameterValueActions: () => ({ canWriteValues: true }) }));
vi.mock("./familyEncoders/useFamilyEncoderBinding", () => ({ useFamilyEncoderBinding: () => ({ overrides: {}, active: false, selectPage: vi.fn(), detent: vi.fn() }) }));
vi.mock("./useHardwareParameterEncoders", () => ({ useHardwareParameterEncoders: (projection: { active: boolean }) => mocks.bindings.push(projection.active) }));

beforeEach(() => { mocks.state.storeArmed = false; vi.clearAllMocks(); mocks.desk = `controller-context-${Math.random()}`; mocks.editor.session = null; mocks.bindings = []; });
afterEach(cleanup);

describe("shared encoder owner context", () => {
	it("uses the Record family gesture for defaults without navigating or clearing", async () => {
		const controller = renderHook(() => useParameterController(true));
		mocks.state.storeArmed = true;
		controller.rerender();
		act(() => controller.result.current.selectEncoderGroup("Position", 2));
		await waitFor(() => expect(controller.result.current.fixtureDefaults.capture?.family).toBe("Position"));
		expect(mocks.previewDefaults).toHaveBeenCalledWith("Position");
		expect(controller.result.current.family).toBe("Intensity");
		expect(mocks.dispatch).toHaveBeenCalledWith({ type: "SET_STORE_ARMED", value: false });
	});

	it.each([
		["light:parameter-family-key", "3", "Position"],
		["light:encoder-action", { control: "nav", value: "down" }, "Color"],
	] as const)("routes %s family selection through Record defaults", async (event, detail, family) => {
		mocks.state.storeArmed = true;
		const controller = renderHook(() => useParameterController(true));
		act(() => window.dispatchEvent(new CustomEvent(event, { detail })));
		await waitFor(() => expect(mocks.previewDefaults).toHaveBeenCalledWith(family));
		expect(controller.result.current.family).toBe("Intensity");
		expect(mocks.dispatch.mock.calls).toEqual([[{ type: "SET_STORE_ARMED", value: false }]]);
	});

	it("shares Dynamics with a nonowner and exits it from the mirror family controls", () => {
		const owner = renderHook(() => useParameterController(true));
		const mirror = renderHook(() => useParameterController(true, { bindHardware: false }));
		act(() => owner.result.current.setDynamicsMode(true));
		expect(mirror.result.current.dynamicsMode).toBe(true);
		act(() => mirror.result.current.selectEncoderGroup("Color", 1));
		expect(owner.result.current.dynamicsMode).toBe(false);
		expect(owner.result.current.family).toBe("Color");
	});

	it("uses the owner's special context even when the mirror workspace has a different context", () => {
		const owner = renderHook(({ context }) => useParameterController(context === "programmer", { ownerContext: context }), { initialProps: { context: "stage" as EncoderOwnerContext } });
		const mirror = renderHook(() => useParameterController(true, { bindHardware: false, ownerContext: "patch" }));
		expect(mirror.result.current.encoderContext).toBe("stage");
		owner.rerender({ context: "programmer" });
		expect(mirror.result.current.encoderContext).toBe("programmer");
	});

	it("suppresses normal hardware detents during a live Dynamics editor and publishes its context", () => {
		const owner = renderHook(() => useParameterController(true));
		const mirror = renderHook(() => useParameterController(true, { bindHardware: false }));
		mocks.editor.session = { dynamicId: "dynamic-1" };
		mocks.bindings = [];
		owner.rerender();
		expect(owner.result.current.encoderContext).toBe("dynamic-editor");
		expect(mirror.result.current.encoderContext).toBe("dynamic-editor");
		expect(mocks.bindings.length).toBeGreaterThan(0);
		expect(mocks.bindings.every((active) => active === false)).toBe(true);
		mocks.editor.session = null;
		owner.rerender();
		expect(mirror.result.current.encoderContext).toBe("programmer");
	});
});
