/** Immutable server-captured scope for recording one family of head defaults. */
export interface FixtureDefaultsPreview {
	capture_id: string;
	family: string;
	head_count: number;
	value_count: number;
	default_count: number;
	show_id: string;
}
export interface FixtureDefaultsActions {
	previewFixtureDefaults(family: string): Promise<FixtureDefaultsPreview>;
	updateFixtureDefaults(
		capture: FixtureDefaultsPreview,
		operation: "overwrite" | "reset",
	): Promise<void>;
}
