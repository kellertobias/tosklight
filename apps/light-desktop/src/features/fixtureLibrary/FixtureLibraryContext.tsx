import { createContext, type PropsWithChildren, useContext, useEffect } from "react";
import type {
	FixtureAttributeMapping,
	FixturePackageExportTarget,
	FixturePackageExportOutcome,
	FixtureGdtfImportPreview,
	FixtureGdtfImportInput,
	FixturePackageImportOutcome,
	FixtureSourceMapping,
	GelCatalog,
	GelCatalogImportPreview,
	GelCatalogImportTarget,
} from "../../api/client/fixtures";
import type {
	FixtureBodyModel,
	FixtureDefinition,
	FixtureProfile,
	PatchLayer,
	VersionedObject,
} from "../../api/types";

/**
 * Scoped fixture-library desk state and transfer actions for the library and patch setup
 * surfaces: transferable profiles, legacy definitions, warnings, patch layers, and the
 * profile save/delete/revision/package calls.
 */
export interface FixtureLibraryState {
	fixtureLibrary: FixtureDefinition[];
	fixtureProfiles: FixtureProfile[];
	ensureFixtureProfiles?: () => void;
	fixtureProfilesLoading?: boolean;
	fixtureProfilesError?: string | null;
	fixtureProfileWarnings: string[];
	patchLayers: VersionedObject<PatchLayer>[];
	unresolvedMvrFixtures: VersionedObject<Record<string, unknown>>[];
	savePatchLayer: (layer: PatchLayer) => Promise<boolean>;
	saveFixtureProfile: (
		profile: FixtureProfile,
		expectedRevision: number,
	) => Promise<FixtureProfile>;
	deleteFixtureProfile: (id: string, revision: number) => Promise<void>;
	fixtureProfileRevisions: (id: string) => Promise<FixtureProfile[]>;
	/** The generic bodies this build ships, for the profile editor's Body picker. */
	fixtureBodyCatalogue?: () => Promise<FixtureBodyModel[]>;
	saveFixtureProfileSourceGdtf: (
		id: string,
		revision: number,
		source: Uint8Array,
	) => Promise<boolean>;
	previewFixtureGdtf?: (
		source: Uint8Array,
	) => Promise<FixtureGdtfImportPreview>;
	importFixtureGdtf?: (
		input: FixtureGdtfImportInput,
	) => Promise<FixtureProfile>;
	importFixturePackage: (
		source: Uint8Array,
		attributeMappings?: FixtureAttributeMapping[],
	) => Promise<FixturePackageImportOutcome>;
	exportFixturePackage: (id: string, revision: number) => Promise<Blob>;
	exportFixturePackageFile?: (
		id: string,
		revision: number,
		target: FixturePackageExportTarget,
	) => Promise<FixturePackageExportOutcome>;
	fixtureSourceMappings?: () => Promise<FixtureSourceMapping[]>;
	rememberFixtureSourceMapping?: (input: {
		sourceFormat: string;
		sourceAttribute: string;
		targetAttribute: string | null;
	}) => Promise<FixtureSourceMapping | null>;
	gelCatalogs?: (query?: string) => Promise<GelCatalog[]>;
	previewGelCatalogCsvImport?: (input: {
		target: GelCatalogImportTarget;
		catalogName: string;
		csv: Uint8Array;
	}) => Promise<GelCatalogImportPreview>;
	confirmGelCatalogCsvImport?: (input: {
		target: GelCatalogImportTarget;
		catalogName: string;
		csv: Uint8Array;
	}) => Promise<GelCatalog>;
}

const FixtureLibraryContext = createContext<FixtureLibraryState | null>(null);

export function FixtureLibraryProvider({
	children,
	library,
}: PropsWithChildren<{ library: FixtureLibraryState }>) {
	return (
		<FixtureLibraryContext.Provider value={library}>
			{children}
		</FixtureLibraryContext.Provider>
	);
}

/** Only profile consumers should request the full catalogue. Patched fixtures carry their own snapshots. */
export function useFixtureLibrary(loadProfiles = false): FixtureLibraryState | null {
	const library = useContext(FixtureLibraryContext);
	const ensure = library?.ensureFixtureProfiles;
	useEffect(() => {
		if (loadProfiles) ensure?.();
	}, [loadProfiles, ensure]);
	return library;
}
