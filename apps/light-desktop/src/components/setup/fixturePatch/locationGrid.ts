import { expandSpreadRanges, parseSpreadRanges } from "@tosklight/ui/input";
import type { VectorAxis } from "./controller";

export const planes = {
	XY: ["x", "y"],
	XZ: ["x", "z"],
	YZ: ["y", "z"],
} as const;
export type Plane = keyof typeof planes;
export type GridRanges = Record<VectorAxis, string>;

export function gridRange(value: string) {
	const ranges = parseSpreadRanges(value);
	if (!ranges) return null;
	const mm = ranges.map((pair) => pair.map((v) => Math.round(v * 1000)));
	return mm.flat().every((n) => n >= -2147483648 && n <= 2147483647) ? mm : null;
}

export function locationGrid(
	count: number,
	plane: Plane,
	ranges: GridRanges,
	columns: number,
) {
	if (!Number.isSafeInteger(columns) || columns < 1 || count < 1) return null;
	const [a, b] = planes[plane];
	const across = gridRange(ranges[a]);
	const down = gridRange(ranges[b]);
	if (!across || !down) return null;
	const x = expandSpreadRanges(across, Math.min(columns, count));
	const y = expandSpreadRanges(down, Math.ceil(count / columns));
	if (!x || !y) return null;
	return Array.from({ length: count }, (_, i) => ({
		[a]: Math.round(x[i % columns]),
		[b]: Math.round(y[Math.floor(i / columns)]),
	}));
}
