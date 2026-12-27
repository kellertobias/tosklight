// A plus separates independent THRU pairs. Continuous multipoint expressions
// still use the caller's existing spread resolver.
export function parseSpreadRanges(text: string): number[][] | null {
	const ranges: number[][] = [];
	for (const segment of text.split("+")) {
		const pair = segment.trim().split(/\s*THRU\s*/i);
		if (
			pair.length !== 2 ||
			pair.some((part) => !/^-?(?:\d+\.?\d*|\.\d+)$/.test(part))
		)
			return null;
		const numbers = pair.map(Number);
		if (!numbers.every(Number.isFinite)) return null;
		ranges.push(numbers);
	}
	return ranges;
}

export function expandSpreadRanges(ranges: number[][], count: number) {
	if (!ranges.length || !Number.isSafeInteger(count) || count < 1) return null;
	const size = Math.floor(count / ranges.length);
	// A single grid row/column uses its start. With breaks, keep both
	// endpoints of every segment and give spare slots to the first ranges.
	if (ranges.length > 1 && size < 2) return null;
	const points = ranges.flatMap(([start, end], index) => {
		const length = size + (index < count % ranges.length ? 1 : 0);
		return Array.from({ length }, (_, i) =>
			i === 0 ? start : i === length - 1 ? end :
				start + ((end - start) * i) / (length - 1),
		);
	});
	return points.every(Number.isFinite) ? points : null;
}

export function splitSpread(text: string, count: number) {
	const ranges = parseSpreadRanges(text);
	return ranges && expandSpreadRanges(ranges, count);
}

export const splitSpreadError =
	"Use two endpoints per range, e.g. -4 THRU -2 + 2 THRU 4. Select at least two fixtures per range.";
