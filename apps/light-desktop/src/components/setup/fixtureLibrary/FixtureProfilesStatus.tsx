import { Button, ErrorAlert } from "@tosklight/ui";
import type { PropsWithChildren } from "react";
import type { FixtureLibraryState } from "../../../features/fixtureLibrary/FixtureLibraryContext";

export function FixtureProfilesStatus({
	library,
	children,
}: PropsWithChildren<{ library: FixtureLibraryState | null }>) {
	if (library?.fixtureProfilesLoading)
		return <p role="status">Loading fixture profiles…</p>;
	if (!library?.fixtureProfilesError) return children ?? null;
	return (
		<div>
			<ErrorAlert as="p" role="alert">
				Could not load fixture profiles. {library.fixtureProfilesError}
			</ErrorAlert>
			{library.ensureFixtureProfiles && (
				<Button onClick={library.ensureFixtureProfiles}>
					Retry loading profiles
				</Button>
			)}
		</div>
	);
}
