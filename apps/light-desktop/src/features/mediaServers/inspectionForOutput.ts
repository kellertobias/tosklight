import type { MediaServerInspection } from "../../api/client/mediaOutput";
import type { MediaServerFixture } from "../../api/types";

/** Pixel numbers enabled outputs in the same order in its native API and CITP.
 * Source IDs and layer numbers are independent of this physical output number. */
export function inspectionForOutput(
	inspection: MediaServerInspection,
	server: MediaServerFixture | undefined,
): MediaServerInspection {
	const binding = server?.output_binding?.trim();
	if (!server?.native_action || !binding || binding === "default")
		return inspection;
	const physical = inspection.capabilities.native_outputs?.findIndex(
		(id) => id.toLowerCase() === binding.toLowerCase(),
	);
	const matches = (entry: { physical_output: number }) =>
		physical != null && physical >= 0 && entry.physical_output === physical;
	return {
		...inspection,
		preview_sources: inspection.preview_sources.filter(matches),
		layers: inspection.layers.filter(matches),
	};
}
