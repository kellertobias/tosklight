import type { FixtureDefaultsActions } from "../fixtureDefaults/contracts";
import type { ServerController } from "./model";

/** Default changes persist show intent without changing the Programmer. */
export function createFixtureDefaultsActions(
	model: ServerController,
): FixtureDefaultsActions {
	return {
		previewFixtureDefaults: (family) =>
			model.api.programming.previewFixtureDefaults(
				family,
				model.bootstrap?.active_show?.id,
			),
		updateFixtureDefaults: async (capture, operation) => {
			await model.api.programming.updateFixtureDefaults(capture, operation);
		},
	};
}
