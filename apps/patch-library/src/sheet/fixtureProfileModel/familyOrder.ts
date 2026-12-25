import type { FixtureDefinition } from "../../wire";

export function compareFixtureManufacturers(a: string, b: string) {
	const rank = (value: string) => {
		switch (value.toLowerCase()) {
			case "generic":
				return 0;
			case "venue":
				return 1;
			case "tosklight":
				return 2;
			default:
				return 3;
		}
	};
	return rank(a) - rank(b) || a.localeCompare(b);
}

type Family<T> = {
	key: string;
	manufacturer: string;
	name: string;
	deviceType: string;
	modes: T[];
};

// Generic names may start with the colour system, and some dimmers are typed as washes.
function genericGroup({ name, deviceType }: Family<unknown>) {
	if (/^dimmer\b/i.test(name) || /^dimmer\b/i.test(deviceType)) return 0;
	if (/\bled\b/i.test(name)) return 1;
	if (deviceType === "blinder" || /^blinder\b/i.test(name)) return 2;
	if (
		/pan tilt|scanner/i.test(name) ||
		/^(moving_head|scanner)$/.test(deviceType)
	)
		return 3;
	if (
		/^(effect|fogger|scenery)$/.test(deviceType) ||
		/\b(fogger|hazer|flame|spark|kabuki|fan)\b/i.test(name)
	)
		return 5;
	return 4;
}

export function groupFixtureFamilies<
	T extends Pick<
		FixtureDefinition,
		"manufacturer" | "model" | "name" | "device_type"
	>,
>(definitions: readonly T[]) {
	const grouped = new Map<string, Family<T>>();
	for (const definition of definitions) {
		const key = `${definition.manufacturer}\0${definition.model || definition.name}`;
		const family = grouped.get(key) ?? {
			key,
			manufacturer: definition.manufacturer,
			name: definition.name || definition.model,
			deviceType: definition.device_type || "other",
			modes: [] as T[],
		};
		family.modes.push(definition);
		grouped.set(key, family);
	}
	return [...grouped.values()].sort((a, b) => {
		const manufacturer = compareFixtureManufacturers(
			a.manufacturer,
			b.manufacturer,
		);
		if (manufacturer) return manufacturer;
		if (a.manufacturer.toLowerCase() === "generic") {
			return (
				genericGroup(a) - genericGroup(b) ||
				a.name.localeCompare(b.name, undefined, { numeric: true })
			);
		}
		return a.name.localeCompare(b.name);
	});
}
