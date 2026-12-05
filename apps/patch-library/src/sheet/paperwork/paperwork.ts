import { CHANNEL_LEVELS, slotRows } from "../../library/channelSlots";
import type { FixtureDefinition, FixtureMode, GelAssignment, PatchedFixture } from "../../wire";
import { fixtureDisplayId } from "../fixturePatch/fixtureIds";
import { isVisualOnly } from "../patchUtils";

export type PaperworkKind = "fixture_list" | "dmx_sheet" | "packing_list";

export const PAPERWORK_REPORTS: ReadonlyArray<{ kind: PaperworkKind; title: string }> = [
	{ kind: "fixture_list", title: "Fixture List" },
	{ kind: "dmx_sheet", title: "DMX Sheet" },
	{ kind: "packing_list", title: "Packing List" },
];

export interface PaperworkReport {
	kind: PaperworkKind;
	title: string;
	columns: string[];
	rows: string[][];
}

export interface PaperworkOptions {
	includeNotes?: boolean;
	fixtureNotes?: ReadonlyMap<string, { note: string }>;
}

export const UNPATCHED = "Unpatched";
const NO_POSITION = "No position";

type PatchOwner = Pick<PatchedFixture, "universe" | "address" | "split_patches" | "installed_appearance" | "location" | "stage_position_set">;

interface FixturePlacement {
	id: string;
	name: string;
	definition: FixtureDefinition;
	type: string;
	position: string;
	note: string;
	patch: PatchOwner;
}

const naturally = (left: string, right: string) => left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });

function selectedMode(definition: FixtureDefinition) {
	const modes = definition.profile_snapshot?.modes;
	return modes?.find((mode) => mode.id === definition.mode_id)
		?? modes?.find((mode) => mode.name === definition.mode)
		?? modes?.[0];
}

function addressAssignments({ patch, definition }: FixturePlacement) {
	return patch.split_patches?.length
		? patch.split_patches
		: [{ split: selectedMode(definition)?.splits[0]?.number ?? 1, universe: patch.universe, address: patch.address }];
}

function dmxLabel(placement: FixturePlacement) {
	const addresses = addressAssignments(placement).flatMap(({ universe, address }) =>
		universe == null || address == null ? [] : [`${universe}.${address}`],
	);
	return addresses.join(", ") || UNPATCHED;
}

function gelLabel(gel: GelAssignment | undefined) {
	if (!gel || gel.type === "open_white") return "Open white";
	if (gel.type === "built_in") return `${gel.embedded_fallback.number} ${gel.embedded_fallback.name}`.trim();
	return gel.name;
}

function positionLabel(patch: PatchOwner, reference?: PatchedFixture) {
	if (reference) return reference.name || String(fixtureDisplayId(reference));
	const { location, stage_position_set: placed } = patch;
	if (!location || !(placed ?? Object.values(location).some((value) => value !== 0))) return NO_POSITION;
	const { x, y, z } = location;
	return `${x / 1000}, ${y / 1000}, ${z / 1000} m`;
}

/** Each physical placement uses its own patch, stage position and gel. */
function fixturePlacements(fixtures: readonly PatchedFixture[], options: PaperworkOptions): FixturePlacement[] {
	const byId = new Map(fixtures.map((fixture) => [fixture.fixture_id, fixture]));
	return fixtures.flatMap((fixture) => {
		if (fixture.virtual_fixture_number != null || isVisualOnly(fixture.definition)) return [];
		const { definition } = fixture;
		const id = String(fixtureDisplayId(fixture));
		const type = `${definition.manufacturer} ${definition.name}`.trim();
		const reference = fixture.position_master ? byId.get(fixture.position_master) : undefined;
		const note = options.fixtureNotes?.get(fixture.fixture_id)?.note ?? fixture.note ?? "";
		return [
			{ id, name: fixture.name ?? "", definition, type, note, position: positionLabel(fixture, reference), patch: fixture },
			...(fixture.multipatch ?? []).map((instance, index) => ({
				id,
				name: instance.name || `Multi-patch ${index + 1}`,
				definition,
				type,
				note,
				position: positionLabel(instance, reference),
				patch: instance,
			})),
		];
	});
}

interface DmxLayout {
	footprint: number;
	channels: Map<number, string>;
}

function channelName(attribute: string, level: number, head?: string) {
	const label = attribute.replace(/^fixture\./, "").replace(/[._-]+/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
	const channel = level ? `${label} ${CHANNEL_LEVELS[Math.min(level, 3)]}` : label;
	return head ? `${head} · ${channel}` : channel;
}

function dmxLayouts(definition: FixtureDefinition, mode?: FixtureMode): Map<number, DmxLayout> {
	if (mode) {
		const headNames = mode.heads.length > 1 ? new Map(mode.heads.map(({ id, name }) => [id, name])) : null;
		return new Map(mode.splits.map((split) => [split.number, {
			footprint: split.footprint,
			channels: new Map(slotRows(mode, split.number).map(({ slot, channel, level }) => [
				slot,
				channelName(channel.fixture_attribute || channel.attribute, level, headNames?.get(channel.head_id)),
			])),
		}]));
	}

	// A legacy definition stores zero-based offsets on its projected head parameters.
	const channels = new Map<number, string>();
	const heads = definition.heads ?? [];
	for (const head of heads) {
		for (const parameter of head.parameters) {
			parameter.components.forEach(({ offset, byte_order }, index) => {
				const level = byte_order === "lsb_first" ? parameter.components.length - index - 1 : index;
				channels.set(offset + 1, channelName(parameter.source_attribute || parameter.attribute, level, heads.length > 1 ? head.name : undefined));
			});
		}
	}
	return new Map([[1, { footprint: definition.footprint, channels }]]);
}

function dmxRows(fixtures: readonly FixturePlacement[]) {
	const cachedLayouts = new Map<FixtureDefinition | FixtureMode, ReturnType<typeof dmxLayouts>>();
	const rows = fixtures.flatMap((fixture) => {
		const { definition } = fixture;
		const mode = selectedMode(definition);
		const key = mode ?? definition;
		let layouts = cachedLayouts.get(key);
		if (!layouts) {
			layouts = dmxLayouts(definition, mode);
			cachedLayouts.set(key, layouts);
		}
		return addressAssignments(fixture).flatMap(({ split, universe, address }) => {
			if (universe == null || address == null) return [];
			const layout = layouts.get(split);
			if (!layout) return [];
			return Array.from({ length: layout.footprint }, (_, offset) => ({
				universe,
				address: address + offset,
				fixture,
				split,
				slot: offset + 1,
				channel: layout.channels.get(offset + 1) ?? "Reserved / unused",
			}));
		});
	});
	return rows
		.sort((left, right) => left.universe - right.universe || left.address - right.address || naturally(left.fixture.id, right.fixture.id))
		.map(({ universe, address, fixture, split, slot, channel }) => [
			String(universe), String(address), fixture.id, fixture.name, fixture.type, String(split), String(slot), channel,
		]);
}

export function buildPaperwork(
	kind: PaperworkKind,
	fixtures: readonly PatchedFixture[],
	options: PaperworkOptions = {},
): PaperworkReport {
	const title = PAPERWORK_REPORTS.find((report) => report.kind === kind)?.title ?? kind;
	const list = fixturePlacements(fixtures, options);
	switch (kind) {
		case "fixture_list":
			return {
				kind,
				title,
				columns: ["Fixture", "Name", "Type", "Mode", "DMX", "Position", "Color / Gel", ...(options.includeNotes ? ["Note"] : [])],
				rows: list
					.sort((left, right) => naturally(left.id, right.id) || naturally(left.name, right.name))
					.map((item) => [
						item.id, item.name, item.type, item.definition.mode, dmxLabel(item), item.position,
						gelLabel(item.patch.installed_appearance?.gel), ...(options.includeNotes ? [item.note] : []),
					]),
			};
		case "dmx_sheet":
			return {
				kind,
				title,
				columns: ["Universe", "Address", "Fixture", "Name", "Type", "Split", "Slot", "Channel"],
				rows: dmxRows(list),
			};
		case "packing_list": {
			const counts = new Map<string, number>();
			for (const { type } of list) counts.set(type, (counts.get(type) ?? 0) + 1);
			return {
				kind,
				title,
				columns: ["Type", "Quantity"],
				rows: [...counts].sort(([left], [right]) => naturally(left, right)).map(([type, count]) => [type, String(count)]),
			};
		}
	}
}

/** RFC 4180 CSV with a header row. */
export function paperworkCsv(report: PaperworkReport) {
	const field = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
	return [report.columns, ...report.rows].map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
}
