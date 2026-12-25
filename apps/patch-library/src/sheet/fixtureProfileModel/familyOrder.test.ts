import { describe, expect, it } from "vitest";
import { groupFixtureFamilies } from "./familyOrder";

function fixture(name: string, device_type: string, manufacturer = "Generic") {
	return { manufacturer, name, model: name, device_type };
}

describe("fixture library family order", () => {
	it("keeps all Generic dimmers and LED colour systems together, with special effects last", () => {
		const families = groupFixtureFamilies([
			fixture("Fogger", "fogger"),
			fixture("RGBWAUV LED", "wash"),
			fixture("Blinder 8", "blinder"),
			fixture("Dimmer Profile", "dimmer profile"),
			fixture("Hazer", "fogger"),
			fixture("CCT LED", "wash"),
			fixture("Mirror Mover Scanner", "scanner"),
			fixture("Dimmer Fresnel", "dimmer fresnel"),
			fixture("RGBW LED", "wash"),
			fixture("Fan", "other"),
			fixture("Blinder 2", "blinder"),
			fixture("RGB LED", "wash"),
			fixture("Dimmer", "dimmer"),
			fixture("Flame Jet", "effect"),
			fixture("Dimmer PAR Can", "dimmer par can"),
			fixture("CMY LED", "wash"),
			fixture("ACL", "acl"),
			fixture("RGBCCT LED", "wash"),
			fixture("Strobe", "strobe"),
			fixture("RGBWA LED", "wash"),
			{ ...fixture("Dimmer RGB Control PAR", "wash"), model: "LED PAR 56 SB" },
		]);

		expect(families.map(({ name }) => name)).toEqual([
			"Dimmer",
			"Dimmer Fresnel",
			"Dimmer PAR Can",
			"Dimmer Profile",
			"Dimmer RGB Control PAR",
			"CCT LED",
			"CMY LED",
			"RGB LED",
			"RGBCCT LED",
			"RGBW LED",
			"RGBWA LED",
			"RGBWAUV LED",
			"Blinder 2",
			"Blinder 8",
			"Mirror Mover Scanner",
			"ACL",
			"Strobe",
			"Fan",
			"Flame Jet",
			"Fogger",
			"Hazer",
		]);
	});

	it("keeps manufacturer priority and alphabetical model sorting outside Generic", () => {
		const families = groupFixtureFamilies([
			fixture("Dimmer", "dimmer", "ROBE"),
			fixture("Cold Spark Fountain", "effect", "ROBE"),
			fixture("Audio Player", "internal", "ToskLight"),
			fixture("Profile", "profile", "ETC"),
			fixture("Fogger", "fogger"),
			fixture("Scenery", "scenery", "Venue"),
		]);
		expect(families.map(({ name }) => name)).toEqual([
			"Fogger",
			"Scenery",
			"Audio Player",
			"Profile",
			"Cold Spark Fountain",
			"Dimmer",
		]);
	});

	it("retains the original modes in authored order when families move", () => {
		const modes = ["Fan, Fog", "Fog, Fan", "Fog 8-bit"].map((mode) => ({
			...fixture("Fogger", "fogger"),
			mode,
		}));
		const families = groupFixtureFamilies([
			modes[0],
			{ ...fixture("Dimmer", "dimmer"), mode: "16-bit" },
			modes[1],
			modes[2],
		]);
		expect(families).toHaveLength(2);
		expect(families[1].key).toBe("Generic\0Fogger");
		expect(families[1].modes).toEqual(modes);
	});
});
