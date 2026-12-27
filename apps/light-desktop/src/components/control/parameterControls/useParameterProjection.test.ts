import { describe, expect, it } from "vitest";
import type { PatchedFixture } from "../../../api/types";
import { fixtureParameterTargets } from "./useParameterProjection";

function fixture(
	id: string,
	heads: Array<{
		index: number;
		shared: boolean;
		attributes: string[];
	}>,
): PatchedFixture {
	return {
		fixture_id: id,
		logical_heads: heads
			.filter((head) => !head.shared)
			.map((head) => ({
				fixture_id: `${id}.${head.index}`,
				head_index: head.index,
			})),
		definition: {
			heads: heads.map((head) => ({
				index: head.index,
				shared: head.shared,
				parameters: head.attributes.map((attribute) => ({ attribute })),
			})),
		},
	} as PatchedFixture;
}

describe("fixtureParameterTargets", () => {
	it("uses shared motion once per fixture without absorbing other shared channels", () => {
		const washes = ["a", "b"].map((id) =>
			fixture(id, [
				{ index: 0, shared: true, attributes: ["pan", "tilt", "intensity"] },
				{ index: 1, shared: false, attributes: ["color.red"] },
				{ index: 2, shared: false, attributes: ["color.red"] },
			]),
		);
		const targets = fixtureParameterTargets(["b.2", "a.1", "b.1"], washes);
		expect(targets.get("pan")).toEqual(["b", "a"]);
		expect(targets.get("tilt")).toEqual(["b", "a"]);
		expect(targets.has("intensity")).toBe(false);
		expect(targets.get("color.red")).toEqual(["b.2", "a.1", "b.1"]);
	});

	it("keeps local axes and never borrows a sibling's movement", () => {
		const targets = fixtureParameterTargets(["a.2"], [
			fixture("a", [
				{ index: 0, shared: true, attributes: ["pan"] },
				{ index: 1, shared: false, attributes: ["tilt"] },
				{ index: 2, shared: false, attributes: ["pan"] },
			]),
		]);
		expect(targets.get("pan")).toEqual(["a.2"]);
		expect(targets.has("tilt")).toBe(false);
	});

	it("preserves selection order while excluding fixtures and heads without an attribute", () => {
		const fixtures = [
			fixture("wash", [
				{ index: 0, shared: true, attributes: ["pan"] },
				{ index: 1, shared: false, attributes: ["intensity", "color.red"] },
			]),
			fixture("dimmer", [
				{ index: 0, shared: true, attributes: ["intensity"] },
			]),
		];
		const targets = fixtureParameterTargets(
			["dimmer", "wash.1", "wash"],
			fixtures,
		);

		expect(targets.get("intensity")).toEqual(["dimmer", "wash.1"]);
		expect(targets.get("color.red")).toEqual(["wash.1"]);
		expect(targets.get("pan")).toEqual(["wash"]);
	});
});
