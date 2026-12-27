import { describe, expect, it } from "vitest";
import { splitSpread } from "./spreadRanges";

describe("separate numeric ranges", () => {
	it("leaves a gap between ranges and includes every endpoint", () => {
		expect(splitSpread("-4 THRU -2 + 2 THRU 4", 6)).toEqual([-4, -3, -2, 2, 3, 4]);
		expect(splitSpread("5thru3+1thru-1+-3thru-5", 8)).toEqual([
			5, 4, 3, 1, 0, -1, -3, -5,
		]);
	});
	it("refuses incomplete expressions and insufficient targets", () => {
		expect(splitSpread("-4 THRU -2 + 2 THRU 4", 3)).toBeNull();
		expect(splitSpread("-4 THRU -2 + 2", 6)).toBeNull();
		expect(splitSpread("-4 THRU -2 + THRU 4", 6)).toBeNull();
	});
});
