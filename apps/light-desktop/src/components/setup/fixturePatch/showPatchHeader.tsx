import type { TitleActionGroup } from "@tosklight/ui";
import { WindowHeader } from "@tosklight/ui/window-kit";
import { useState } from "react";
import {
	ShowPatchSettings,
	type ShowPatchSettingsTab,
} from "./ShowPatchSettings";

export type ShowPatchView = "fixtures" | "media" | "tracking";

/** Every Show Patch view, in the order the view switch shows them. */
export const SHOW_PATCH_VIEWS: readonly ShowPatchView[] = [
	"fixtures",
	"media",
	"tracking",
];

const VIEW_LABELS: Record<ShowPatchView, string> = {
	fixtures: "Fixtures",
	media: "Media Servers",
	tracking: "Tracking",
};

/**
 * The Fixtures / Media Servers / Tracking switch, built the same way on every Show Patch view so
 * it keeps its place and width when the operator moves between them.
 */
export function showPatchViewGroup(
	active: ShowPatchView,
	views: readonly ShowPatchView[],
	onChange: (view: ShowPatchView) => void,
): TitleActionGroup {
	return {
		id: "patch-kind",
		kind: "tabs",
		activeId: active,
		onActiveChange: (id) => {
			if (id !== active) onChange(id as ShowPatchView);
		},
		actions: views.map((view) => ({ id: view, label: VIEW_LABELS[view] })),
	};
}

/** Which Settings page the ⚙ opens first on a view. */
export function settingsTabFor(view: ShowPatchView): ShowPatchSettingsTab {
	if (view === "tracking") return "tracking";
	return view === "media" ? "media" : "columns";
}

/** Fixtures uses the same header layout with its own actions. */
export function ShowPatchViewHeader({
	view,
	compact,
	onView,
	groups = [],
	onImportCsv,
	onOpenPaperwork,
	onOpenStageWindow,
}: {
	view: Exclude<ShowPatchView, "fixtures">;
	compact: boolean;
	onView: (view: ShowPatchView) => void;
	/** The view's own action groups; they sit before the view switch so it never moves. */
	groups?: TitleActionGroup[];
	/** Import CSV from Settings; it switches to Fixtures and opens the import there. */
	onImportCsv?: () => void;
	onOpenPaperwork: () => void;
	onOpenStageWindow?: () => void;
}) {
	const [anchor, setAnchor] = useState<DOMRect | null>(null);
	return (
		<>
			<WindowHeader
				title="Show Patch"
				settings={!compact}
				onSettings={(button) => setAnchor(button.getBoundingClientRect())}
				info={{ primary: VIEW_LABELS[view] }}
				groups={[
					...groups,
					showPatchViewGroup(view, SHOW_PATCH_VIEWS, onView),
				]}
			/>
			{anchor ? (
				<ShowPatchSettings
					anchor={anchor}
					initialTab={settingsTabFor(view)}
					onClose={() => setAnchor(null)}
					onImportCsv={onImportCsv}
					onOpenPaperwork={onOpenPaperwork}
					onOpenStageWindow={onOpenStageWindow}
				/>
			) : null}
		</>
	);
}
