import type { FixtureDefaultsPreview } from "../features/fixtureDefaults/contracts";
import type { FixtureDefaultsPreview as WirePreview } from "./generated/light-wire";
import { integerAt, recordAt, stringAt } from "./playbackWirePrimitives";
import { scopedUuidAt } from "./programmingUpdateWireShared";
import { WireValidationError } from "./wireValidation";

export function decodeFixtureDefaultsPreview(
	value: unknown,
	expectedShowId?: string,
): FixtureDefaultsPreview {
	const body = recordAt(value, "$");
	const wire: WirePreview = {
		capture_id: scopedUuidAt(body.capture_id, "$.capture_id"),
		family: stringAt(body.family, "$.family"),
		head_count: integerAt(body.head_count, "$.head_count"),
		value_count: integerAt(body.value_count, "$.value_count"),
		default_count: integerAt(body.default_count, "$.default_count"),
		show_id: scopedUuidAt(body.show_id, "$.show_id"),
	};
	if (expectedShowId && wire.show_id !== expectedShowId)
		throw new WireValidationError(
			"$.show_id",
			`Show ${expectedShowId}`,
			wire.show_id,
		);
	return { ...wire };
}
