import { useLayoutEffect, useRef } from "react";
import type { HighlightState } from "../api/types";
import type { FixtureSheetRow } from "./fixtureSheetProjection";

export interface FixtureStepPresentation {
	base: boolean;
	containedBase: boolean;
	containedCurrent: boolean;
	current: boolean;
}

export type FixtureStepPresenter = (
	fixture: FixtureSheetRow,
) => FixtureStepPresentation;

const noStep: FixtureStepPresentation = {
	base: false,
	containedBase: false,
	containedCurrent: false,
	current: false,
};

function stepFixtureId(highlight: HighlightState | null | undefined) {
	if (highlight?.mode !== "step") return null;
	return (
		highlight.active_fixture?.fixture_id ??
		(highlight.active_index == null
			? null
			: (highlight.remembered[highlight.active_index]?.fixture_id ?? null))
	);
}

export function useFixtureStepReveal(
	highlight: HighlightState | null,
	rows: readonly FixtureSheetRow[],
	rowHeight: number,
) {
	const root = useRef<HTMLDivElement>(null);
	const revealed = useRef<string | null>(null);
	const id = stepFixtureId(highlight);
	useLayoutEffect(() => {
		if (!id) {
			revealed.current = null;
			return;
		}
		// New value snapshots and manual scrolling must not reassert the step.
		if (revealed.current === id) return;
		const viewport = root.current?.querySelector<HTMLElement>(
			".fixture-table .ui-window-scroller",
		);
		if (!viewport || !viewport.clientHeight) return;
		let index = rows.findIndex((row) => row.fixtureId === id);
		if (index < 0) {
			index = rows.findIndex(
				(row) => row.targetKind === "master" && row.childFixtureIds.includes(id),
			);
		}
		if (index < 0) return;
		revealed.current = id;
		// Offscreen rows may be virtualized. Scroll only this pane and keep
		// keyboard focus on the control that issued the step.
		const header = viewport.querySelector<HTMLElement>(".ui-data-table-row.header");
		const height = viewport.clientHeight - (header?.offsetHeight ?? 0);
		const top = index * rowHeight;
		const bottom = top + rowHeight;
		if (top < viewport.scrollTop) viewport.scrollTop = top;
		else if (bottom > viewport.scrollTop + height)
			viewport.scrollTop = bottom - Math.max(height, rowHeight);
	}, [id, rows, rowHeight]);
	return root;
}

export function createFixtureStepPresenter(
	highlight: HighlightState | null | undefined,
): FixtureStepPresenter {
	if (highlight?.mode !== "step") return () => noStep;

	const rememberedIds = new Set(
		highlight.remembered.map((fixture) => fixture.fixture_id),
	);
	const currentId = stepFixtureId(highlight);

	return (fixture) => ({
		base: rememberedIds.has(fixture.fixtureId),
		containedBase:
			fixture.targetKind === "master" &&
			fixture.childFixtureIds.some((fixtureId) => rememberedIds.has(fixtureId)),
		containedCurrent:
			fixture.targetKind === "master" &&
			currentId != null &&
			fixture.childFixtureIds.includes(currentId),
		current: currentId === fixture.fixtureId,
	});
}
