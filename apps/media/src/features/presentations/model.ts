import { DEFAULT_PLAYLIST_TRANSFORM } from "../automation/playlistTransform";
import { requestId } from "../../shared/api/editing";
import type {
	PlaylistEntryView,
	PresentationElementView,
	PresentationSlideView,
	PlaylistTransitionView,
} from "../../shared/api/generated/media-wire";

export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;
export const DEFAULT_HOLD_MILLIS = 5000;
export const DEFAULT_TRANSITION_MILLIS = 600;

export const ELEMENT_TYPES = [
	{ kind: "rectangle", label: "Rectangle" },
	{ kind: "circle", label: "Circle" },
	{ kind: "image", label: "Image" },
	{ kind: "line", label: "Line" },
	{ kind: "text", label: "Text" },
] as const;

export const TRANSITIONS: { value: PlaylistTransitionView; label: string }[] = [
	{ value: "cut", label: "Cut" },
	{ value: "crossfade", label: "Crossfade" },
	{ value: "zoom-in", label: "Zoom in" },
	{ value: "zoom-out", label: "Zoom out" },
	{ value: "move-down", label: "Top to bottom" },
	{ value: "move-up", label: "Bottom to top" },
	{ value: "move-right", label: "Left to right" },
	{ value: "move-left", label: "Right to left" },
];

export const FONTS = [
	{ label: "System", value: "system-ui" },
	...["Arial", "Helvetica", "Verdana", "Georgia", "Times New Roman", "Courier New"].map(
		(face) => ({ label: face, value: face }),
	),
];

export interface SlideDraft {
	design: PresentationSlideView;
	entry: PlaylistEntryView;
}

export function newSlide(name: string): SlideDraft {
	const id = requestId();
	return {
		design: { id, name, background: "#161616", elements: [] },
		entry: {
			id,
			assetId: "",
			plays: 1,
			holdMillis: DEFAULT_HOLD_MILLIS,
			fadeMillis: DEFAULT_TRANSITION_MILLIS,
			transition: "cut",
			transform: { ...DEFAULT_PLAYLIST_TRANSFORM },
		},
	};
}

export function newElement(
	kind: PresentationElementView["kind"],
): PresentationElementView {
	const line = kind === "line";
	const text = kind === "text";
	const circle = kind === "circle";
	return {
		id: requestId(),
		kind,
		x: 180,
		y: 150,
		width: circle ? 240 : text ? 1180 : 480,
		height: line ? 0 : text ? 240 : circle ? 240 : 270,
		fill: line || kind === "image" ? null : "#ffffff",
		stroke: line ? "#ffffff" : null,
		strokeWidth: 6,
		...(text ? { text: "Text", fontFamily: "system-ui", fontSize: 88 } : {}),
	};
}

export function moveBy<T>(items: readonly T[], index: number, offset: number): T[] {
	const next = index + offset;
	if (index < 0 || next < 0 || next >= items.length) return [...items];
	const moved = [...items];
	[moved[index], moved[next]] = [moved[next], moved[index]];
	return moved;
}
