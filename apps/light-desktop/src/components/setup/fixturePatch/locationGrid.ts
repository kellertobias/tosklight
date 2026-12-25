import type { VectorAxis } from "./controller";

export const planes = {
	XY: ["x", "y"],
	XZ: ["x", "z"],
	YZ: ["y", "z"],
} as const;
export type Plane = keyof typeof planes;
export type GridRanges = Record<VectorAxis, string>;

export function gridRange(value: string) {
	const parts = value.trim().split(/\s*THRU\s*/i);
	if (
		parts.length !== 2 ||
		parts.some((part) => !/^-?(?:\d+\.?\d*|\.\d+)$/.test(part))
	)
		return null;
	const mm = parts.map((part) => Math.round(Number(part) * 1000));
	return mm.every((n) => n >= -2147483648 && n <= 2147483647) ? mm : null;
}

function interpolate([start, end]: number[], index: number, count: number) {
	return count === 1
		? start
		: start + Math.round(((end - start) * index) / (count - 1));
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
	const rows = Math.ceil(count / columns);
	return Array.from({ length: count }, (_, i) => ({
		[a]: interpolate(across, i % columns, Math.min(columns, count)),
		[b]: interpolate(down, Math.floor(i / columns), rows),
	}));
}
