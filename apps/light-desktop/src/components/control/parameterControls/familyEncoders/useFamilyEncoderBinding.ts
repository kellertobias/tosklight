import { positionGroupId } from "../positionTargets";
import { useProgrammerCaptureModeView } from "../../../../features/programmerCaptureMode/ProgrammerCaptureModeView";
import { capturesProgrammerWrites } from "../../../../features/programmerCaptureMode/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FamilyEncoderComponentSlot } from "../../../../api/familyEncoderModels";
import {
	useFamilyEncoderPages,
	useFamilyEncodersContext,
} from "../../../../features/familyEncoders/FamilyEncodersProvider";
import {
	type FamilyReadouts,
	useFamilyReadouts,
} from "../../../../features/familyEncoders/useFamilyReadouts";
import { usePatchedFixtures } from "../../../../features/patch/PatchState";
import type { FamilyGestureWriter } from "../../../../features/programmerValues/familyGestureSession";
import { useProgrammerPreloadValuesActions } from "../../../../features/programmerPreloadValues/ProgrammerPreloadValuesView";
import { useProgrammerValuesActions } from "../../../../features/programmerValues/ProgrammerValuesView";
import { withDynamicCenters } from "../dynamicCenters";
import type { ParameterFamily } from "../model";
import {
	immediateParameterTiming,
	type ParameterValuesMutationPort,
	parameterValueTiming,
} from "../parameterValueMutations";
import type { ParameterProjection } from "../useParameterProjection";
import {
	FamilyEncoderBinding,
	type FamilyEncoderTarget,
} from "./familyEncoderBinding";
import {
	type FamilySlotDisplay,
	familySlotDisplay,
	positionSelectionState,
	positionSlotUnsupported,
	type ProgrammerValueEntry,
} from "./familyEncoderDisplay";
import {
	type FamilyLayout,
	familyEncoderLayout,
	familyLayoutSlots,
	SEMANTIC_PARAMETER_FAMILIES,
} from "./familyEncoderLayout";
import { colorAdoptionNotice } from "../../../../features/familyEncoders/colorAdoptionNotice";
import {
	type FamilyPointChoice,
	familyPointChoices,
	pointSlotDisplay,
} from "./familyPointChoices";
import { isNativeSlot } from "./nativeColorSlots";
import { type ColorGroupValueEntry, colorSlotDisplay } from "./colorSlotDisplay";
import {
	type ProgrammerGroupValueEntry,
	selectionPositionEntries,
	withFrameRequests,
} from "./positionReadouts";
import {
	type NativeColorEncoderPages,
	useNativeColorEncoderPages,
} from "./useNativeColorEncoderPages";

/**
 * Mounts the semantic family encoder binding for the parameter controller.
 *
 * Inactive (`active: false`, `overrides: {}`) whenever the backend does not report the semantic
 * contract or the family has no semantic layout: the legacy normalized pages, slots and writes
 * are then untouched. Active, it replaces the family's pages with the published semantic layout
 * and routes component slots (software and hardware/OSC) into family gesture sessions.
 */

/** Adapts a lane's mounted writer to the gesture session; null refuses the gesture quietly. */
export function familyGestureWriter(
	port: ParameterValuesMutationPort | null | undefined,
): FamilyGestureWriter | null {
	const applyIntent = port?.applyIntent?.bind(port);
	const finishGesture = port?.finishGesture?.bind(port);
	if (!applyIntent || !finishGesture) return null;
	return {
		applyIntent: (input) => applyIntent(input),
		cancelGesture: (undoGroup) => port?.cancelGesture?.(undoGroup) ?? 0,
		finishGesture: (input) => finishGesture(input),
	};
}

export type FamilyComponentLayoutSlot = {
	kind: "component";
	slot: FamilyEncoderComponentSlot;
};

export interface FamilyEncoderController {
	/** The backend reports the semantic programming contract. */
	semantic: boolean;
	/** A semantic layout is in force for the current family. */
	active: boolean;
	positionOwners?: readonly string[];
	page: number;
	pageCountFor(family: ParameterFamily): number | null;
	selectPage(family: ParameterFamily, page: number): void;
	componentSlot(index: number): FamilyEncoderComponentSlot | null;
	/** Hardware/OSC `encode/N` detent; false when the slot is not semantic. */
	detent(index: number, value: string | undefined): boolean;
	step(index: number, delta: number): void;
	set(index: number, value: number): void;
	/** Ordered `[THRU]` points in descriptor units; ignored by a slot without `spread`. */
	setRange(index: number, points: readonly number[]): void;
	/** The Point slot's ordered choices (Origin, then the show's 3D Points). */
	pointChoices: readonly FamilyPointChoice[];
	/** Picks one Point choice by its value on the Point slot: one complete Target gesture. */
	choosePoint(index: number, value: string): void;
	/**
	 * Explicit release of a software encoder drag: finishes the open encoder gestures now (one
	 * Finish, same Undo group) instead of waiting for the idle end (TL-544 G12).
	 */
	finishGestures(): void;
	display(index: number): FamilySlotDisplay;
	/** Controller fields replaced while active; `{}` keeps the legacy controller byte-for-byte. */
	overrides: Partial<
		Pick<
			ParameterProjection,
			"encoderPage" | "encoderPageCount" | "encoderSlots" | "encoderPushTurnSlots"
		>
	>;
}

function useFamilyLayouts(projection: ParameterProjection): {
	semantic: boolean;
	layouts: Map<ParameterFamily, FamilyLayout>;
	native: NativeColorEncoderPages;
} {
	const snapshot = useFamilyEncoderPages(
		projection.selectedFixtureIds,
		projection.active,
	);
	// TL-554: Direct Color pages 3/4 of the reference head (an inert read).
	const native = useNativeColorEncoderPages(
		snapshot,
		projection.programmerValues as readonly ProgrammerValueEntry[],
		projection.active,
	);
	const supported = projection.supportedFixtureIdsByAttribute;
	const layouts = useMemo(() => {
		const layouts = new Map<ParameterFamily, FamilyLayout>();
		for (const family of Object.keys(SEMANTIC_PARAMETER_FAMILIES) as ParameterFamily[]) {
			const layout = familyEncoderLayout({
				snapshot,
				family,
				registryGroup: projection.encoderGroups.find(
					(group) => group.id === family.toLowerCase(),
				),
				visibleEncoderCount: projection.visibleEncoderCount,
				supportsAttribute: (attribute) => supported.has(attribute),
				...(family === "Color" ? { nativePages: native.pages } : {}),
			});
			if (layout) layouts.set(family, layout);
		}
		return layouts;
	}, [snapshot, projection.encoderGroups, projection.visibleEncoderCount, supported, native.pages]);
	return { semantic: snapshot?.semantic === true, layouts, native };
}

function useBindingInstance(
	projection: ParameterProjection,
	readouts: ReturnType<typeof useFamilyReadouts>,
	native: NativeColorEncoderPages,
	points: readonly FamilyPointChoice[],
) {
	const normal = useProgrammerValuesActions();
	const preload = useProgrammerPreloadValuesActions();
	const context = useFamilyEncodersContext();
	const captureMode = useProgrammerCaptureModeView(true);
	const latest = useRef({ normal, preload, readouts, context, native, points, captureMode });
	latest.current = { normal, preload, readouts, context, native, points, captureMode };
	const [binding, setBinding] = useState<FamilyEncoderBinding | null>(null);
	useEffect(() => {
		if (!projection.active) return;
		const next = new FamilyEncoderBinding({
			writerFor: (lane) =>
				familyGestureWriter(
					(lane === "preload" ? latest.current.preload : latest.current.normal) as
						| ParameterValuesMutationPort
						| null,
				),
			// The covering lease of the edited slot's fixtures, never merely the newest.
			displayedSource: (lane, fixtureIds) =>
				latest.current.context?.readouts.displayedSource(lane, fixtureIds) ?? null,
			onDisplayedSourceHold: () => latest.current.readouts.reread(),
			// Leaving Preload mid-turn continues the turn on the Normal Programmer.
			currentLane: () => {
				const mode = latest.current.captureMode;
				return mode ? (capturesProgrammerWrites(mode) ? "preload" : "normal") : null;
			},
			laneTiming: (lane) => (lane === "normal" ? immediateParameterTiming() : null),
			nativeReference: () => latest.current.native.reference(),
			pointChoices: () => latest.current.points.map((choice) => choice.reference),
			semanticColorAdoption: () => colorAdoptionNotice.semanticInput(),
			onColorHold: (reason) => colorAdoptionNotice.held(reason),
			onColorOutcome: (outcome) => colorAdoptionNotice.outcome(outcome),
		});
		// Window blur and a hidden document end the open encoder gestures (TL-544 G12).
		const detachGuards = next.attachWindowGuards();
		setBinding(next);
		return () => {
			detachGuards();
			next.dispose();
			setBinding((current) => (current === next ? null : current));
		};
	}, [projection.active]);
	return binding;
}

/**
 * TL-652: the Programmer's values with the selected group's Position projected onto the
 * Position slot's fixtures, so a group-held Target reads and edits like a fixture-held one.
 */
function programmedValues(
	projection: ParameterProjection,
	positionFixtures: readonly string[],
): readonly ProgrammerValueEntry[] {
	return selectionPositionEntries({
		fixtureValues: projection.programmerValues as readonly ProgrammerValueEntry[],
		groupValues: projection.groupProgrammerValues as readonly ProgrammerGroupValueEntry[],
		groupId: positionGroupId(projection.selectedGroupId, projection.selectedFixtureIds, positionFixtures),
		fixtureIds: positionFixtures,
	});
}

/**
 * TL-653: the Programmer values a semantic Color slot reads (fixture and selected group), and
 * TL-657: the displayed frame's Color for fixtures the Programmer holds none for.
 */
function colorValues(projection: ParameterProjection, readouts: FamilyReadouts) {
	return {
		programmerValues: projection.programmerValues as readonly ProgrammerValueEntry[],
		groupValues: projection.groupProgrammerValues as readonly ColorGroupValueEntry[],
		groupId: projection.selectedGroupId,
		readouts: readouts.snapshot,
	};
}

function editTarget(
	projection: ParameterProjection,
	values: readonly ProgrammerValueEntry[],
	positionFixtures: readonly string[],
): FamilyEncoderTarget | null {
	const lane = projection.programmerValuesRoute;
	if (!lane || !projection.programmerValuesReady) return null;
	const position = positionSelectionState(values, positionFixtures);
	return {
		lane,
		groupId: projection.selectedGroupId,
		timing:
			lane === "preload"
				? parameterValueTiming(projection.programmerFadeMillis)
				: immediateParameterTiming(),
		positionRepresentation: position.representation,
		positionTargetReference: position.reference,
	};
}

/** Only visible source-adopting encoders claim output; Zoom lives in the Focus family. */
function sourceReadoutFixtures(
	layout: FamilyLayout | null,
	page: number,
	position: readonly string[],
): readonly string[] {
	if (layout?.family === "position") return position;
	if (layout?.family !== "focus") return EMPTY;
	return [
		...new Set(
			(layout.pages[page - 1] ?? []).flatMap((slot) =>
				slot?.kind === "component" && slot.slot.component.kind === "zoom"
					? slot.slot.fixture_ids
					: [],
			),
		),
	];
}

export function useFamilyEncoderBinding(
	projection: ParameterProjection,
	family: ParameterFamily,
): FamilyEncoderController {
	const { semantic, layouts, native } = useFamilyLayouts(projection);
	const [pages, setPages] = useState<Partial<Record<ParameterFamily, number>>>({});
	const layout = layouts.get(family) ?? null;
	const page = layout
		? Math.min(Math.max(pages[family] ?? 1, 1), layout.pages.length)
		: 1;
	const positionFixtures =
		layouts.get("Position")?.group.fixture_ids ?? EMPTY;
	const readouts = useFamilyReadouts(
		projection.programmerValuesRoute ?? "normal",
		sourceReadoutFixtures(layout, page, positionFixtures),
		{ enabled: layout?.family === "position" || layout?.family === "focus", consumerId: "family-source-encoders" },
	);
	// TL-657: the Color encoders read the displayed frame's Color (a running Cue or Playback).
	const colorReadouts = useFamilyReadouts(
		projection.programmerValuesRoute ?? "normal",
		layouts.get("Color")?.group.fixture_ids ?? EMPTY,
		{ enabled: layout?.family === "color", consumerId: "color-encoders" },
	);
	const patchFixtures = usePatchedFixtures(layout?.family === "position");
	const points = useMemo(() => familyPointChoices(patchFixtures), [patchFixtures]);
	const binding = useBindingInstance(projection, readouts, native, points);
	const slots = layout ? familyLayoutSlots(layout, page) : null;
	const componentSlot = (index: number) =>
		slots?.componentSlots[index]?.slot ?? null;
	const values = useMemo(
		() => programmedValues(projection, positionFixtures),
		[
			projection.programmerValues,
			projection.groupProgrammerValues,
			projection.selectedGroupId,
			projection.selectedFixtureIds,
			positionFixtures,
		],
	);
	// Leases and edit targets keep the actual accepted frame. Only presentation
	// uses ordinary centers, and Pending never borrows a Live frame.
	const centers = projection.programmerValuesRoute === "normal" ? projection.centers : undefined;
	const displayValues = useMemo(() => withDynamicCenters(values, centers), [values, centers]);
	const target = () => {
		const edit = editTarget(projection, values, positionFixtures);
		if (!edit || layout?.family !== "position") return edit;
		return {
			...edit,
			groupId: positionGroupId(edit.groupId, projection.selectedFixtureIds, positionFixtures),
		};
	};
	const withSlot = (
		index: number,
		run: (slot: FamilyEncoderComponentSlot, target: FamilyEncoderTarget) => void,
	) => {
		const slot = componentSlot(index);
		const edit = target();
		if (!slot || !edit || !binding) return Boolean(slot);
		const positionUnsupported = positionSlotUnsupported(slot, {
			programmerValues: values,
			readouts: readouts.snapshot,
		});
		run(slot, positionUnsupported ? { ...edit, positionUnsupported } : edit);
		return true;
	};
	return {
		semantic,
		active: Boolean(layout),
		positionOwners: layout?.family === "position" ? positionFixtures : undefined,
		page,
		pageCountFor: (name) => layouts.get(name)?.pages.length ?? null,
		selectPage: (name, next) => {
			if (layouts.has(name)) setPages((current) => ({ ...current, [name]: next }));
		},
		componentSlot,
		detent: (index, value) =>
			withSlot(index, (slot, edit) => binding?.detent(slot, value, edit)),
		step: (index, delta) => {
			withSlot(index, (slot, edit) => binding?.step(slot, delta, edit));
		},
		set: (index, value) => {
			withSlot(index, (slot, edit) => binding?.set(slot, value, edit));
		},
		setRange: (index, values) => {
			withSlot(index, (slot, edit) => binding?.spread(slot, values, edit));
		},
		pointChoices: points,
		choosePoint: (index, value) => {
			const choice = points.find((entry) => entry.value === value);
			if (choice)
				withSlot(index, (slot, edit) => binding?.chooseTarget(slot, choice.reference, edit));
		},
		finishGestures: () => {
			binding?.finishGestures();
		},
		display: (index) => {
			const slot = componentSlot(index);
			if (isNativeSlot(slot) && slot) return native.display(slot);
			const color = slot && colorSlotDisplay(slot, { ...colorValues(projection, colorReadouts), centers });
			if (color) return color;
			if (slot?.edit === "target_reference") {
				const shown = pointSlotDisplay(
					slot,
					withFrameRequests(displayValues, readouts.snapshot, slot.fixture_ids, centers),
					points,
				);
				const unsupported =
					shown.source === "none" &&
					positionSlotUnsupported(slot, { programmerValues: values, readouts: readouts.snapshot });
				return unsupported ? { ...shown, unsupported: true } : shown;
			}
			return slot
				? familySlotDisplay(slot, { programmerValues: displayValues, readouts: readouts.snapshot, centers })
				: { value: null, text: "—", source: "none" };
		},
		overrides:
			layout && slots
				? {
						encoderPage: page,
						encoderPageCount: layout.pages.length,
						encoderSlots: slots.encoderSlots,
						encoderPushTurnSlots: slots.encoderPushTurnSlots,
					}
				: {},
	};
}

const EMPTY: readonly string[] = [];
