import type { Action } from "../../../state/appActions";

/** The Point encoder's **Manage Points** opens Show Patch › Tracking. */
export const OPEN_POINTS_PATCH_ACTION = {
	type: "OPEN_BUILTIN",
	kind: "patch",
	patchView: "tracking",
} as const satisfies Action;

/** Open Tracking and create one aim point from the encoder picker. */
export const CREATE_POINT_ACTION = {
	type: "OPEN_BUILTIN",
	kind: "patch",
	patchView: "tracking",
	patchRequest: "create_point",
} as const satisfies Action;
