import { ErrorAlert, ModalFrame } from "@tosklight/ui";
import type { ReactNode } from "react";
import type { ShowEntry } from "../../api/types";
import {
	useAttributeRegistry,
	useBootstrapSnapshot,
	useColorModel,
	useFrameRateHz,
} from "../../features/deskSnapshot/DeskSnapshotState";
import { useDmxDiagnostics } from "../../features/dmxDiagnostics/DmxDiagnosticsContext";
import { usePatchStatus } from "../../features/patch/PatchState";
import { deskIdentity, showDate, type ShowPatchSummary } from "./showSummary";
import "./show-information.css";

export function ShowInformationModal({
	show,
	lastNamedRevision,
	patch,
	onClose,
}: {
	show: ShowEntry;
	lastNamedRevision: string;
	patch: ShowPatchSummary;
	onClose: () => void;
}) {
	const colorModel = useColorModel();
	const history = show.version_history;
	const attributes = useAttributeRegistry();
	const frameRate = useFrameRateHz();
	const outputRoutes = useDmxDiagnostics()?.outputRoutes;
	const patchStatus = usePatchStatus();
	const patchReady = patchStatus.status === "ready";
	const configuredUniverses = outputRoutes
		? [...new Set(outputRoutes.map(({ body }) => body.logical_universe))].sort(
				(a, b) => a - b,
			)
		: null;
	return (
		<ModalFrame
			title="Show Information"
			ariaLabel="Show Information"
			dialogClassName="show-information-modal"
			bodyClassName="show-information-body"
			closeLabel="Close Show Information"
			onClose={onClose}
		>
			<div className="show-information-content">
				<section aria-label="Current show">
					<h3>{show.name}</h3>
					<ShowFacts
						entries={[
							["Created", showDate(show.created_at)],
							["Previously loaded", showDate(show.last_loaded_at)],
							["Last saved", showDate(show.updated_at)],
							["Last named revision", lastNamedRevision],
							["Created with", history?.created_with ?? "Not recorded"],
							["Show file version", history?.file_version ?? "Not recorded"],
							["Last saved with", history?.last_saved_with ?? "Not recorded"],
							["File revision", show.file_revision ?? "Not recorded"],
						]}
					/>
					<ShowFacts
						entries={[["Saved with", history?.saved_with.join(", ") || "Not recorded"]]}
					/>
				</section>
				<section aria-labelledby="show-information-programming">
					<h3 id="show-information-programming">Programming</h3>
					<ShowFacts
						entries={[
							[
								"Color programming model",
								colorModel === "intent" ? "Color Intent" : "Direct Color",
							],
							[
								"Attributes",
								attributes?.filter(({ retired }) => !retired).length ??
									"Unavailable",
							],
						]}
					/>
				</section>
				<section aria-labelledby="show-information-dmx">
					<h3 id="show-information-dmx">DMX</h3>
					<ShowFacts
						entries={[
							[
								"Patched DMX universes",
								patchReady ? formatUniverses(patch.universeNumbers) : "—",
							],
							[
								"Configured output universes",
								configuredUniverses
									? formatUniverses(configuredUniverses)
									: "Unavailable",
							],
							["Parameters sent", patchReady ? patch.parameters : "—"],
							[
								"Enabled output routes",
								outputRoutes?.filter(({ body }) => body.enabled).length ??
									"Unavailable",
							],
							[
								"Output frame rate",
								frameRate == null ? "Unavailable" : `${frameRate} Hz`,
							],
						]}
					/>
				</section>
				<section aria-labelledby="show-information-fixtures">
					<h3 id="show-information-fixtures">Fixture patch</h3>
					{patchReady ? (
						<>
							<ShowFacts
								entries={[
									["Fixtures", patch.fixtureCount],
									["Fixture types", patch.fixtureTypes.length],
									["Patched fixtures", patch.patchedFixtureCount],
									[
										"Unpatched fixtures",
										patch.fixtureCount - patch.patchedFixtureCount,
									],
									["Multi-patch copies", patch.copyCount],
									["Venue objects", patch.venueObjectCount],
								]}
							/>
							{patch.fixtureTypes.length > 0 && (
								<table
									className="show-information-fixture-types"
									aria-label="Fixture counts by type"
								>
									<thead>
										<tr>
											<th scope="col">Fixture type</th>
											<th scope="col">Count</th>
										</tr>
									</thead>
									<tbody>
										{patch.fixtureTypes.map(([type, count]) => (
											<tr key={type}>
												<th scope="row">{type}</th>
												<td>{count}</td>
											</tr>
										))}
									</tbody>
								</table>
							)}
						</>
					) : patchStatus.status === "error" ? (
						<ErrorAlert as="p" role="alert">
							{patchStatus.error ?? "Fixture patch is unavailable."}
						</ErrorAlert>
					) : (
						<p role="status">Loading patch statistics…</p>
					)}
				</section>
				<DeskInformation />
			</div>
		</ModalFrame>
	);
}

function DeskInformation() {
	const desk = deskIdentity(useBootstrapSnapshot());
	return (
		<section aria-labelledby="show-information-desk">
			<h3 id="show-information-desk">Desk</h3>
			<ShowFacts
				entries={[
					["Current desk", desk.name],
					["IP address", desk.address],
					["Software version", desk.version],
					["Software build", desk.build],
				]}
			/>
		</section>
	);
}

function ShowFacts({
	entries,
}: {
	entries: readonly (readonly [string, ReactNode])[];
}) {
	return (
		<dl className="show-information-facts">
			{entries.map(([label, value]) => (
				<div key={label}>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}

function formatUniverses(universes: readonly number[]) {
	return universes.length > 0
		? `${universes.length} (${universes.join(", ")})`
		: "None";
}
