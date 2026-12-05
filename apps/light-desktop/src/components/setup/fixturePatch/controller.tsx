import {
	createContext,
	type PropsWithChildren,
	type MouseEvent as ReactMouseEvent,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { FixtureDefinition, MultiPatchInstance, PatchedFixture } from "../../../api/types";
import type { PatchColumn } from "../../../types";
import { useFixtureLibrary } from "../../../features/fixtureLibrary/FixtureLibraryContext";
import {
	usePatch,
	usePatchView,
	useReplacementReviewAuthority,
} from "../../../features/patch/PatchContext";
import { useStageLayoutActions } from "../../../features/stageLayout/StageLayoutActions";
import { useStagePositions3d } from "../../../features/stageLayout/StageLayoutState";
import { useApp } from "../../../state/AppContext";
import { parsePatchAddress } from "../../input/ConsoleFields";
import { normalizeFixtureSearch } from "../fixtureLibrary/model";
import {
	fixtureDefinitionKey,
	fixtureDefinitionsFromProfiles,
	mergeFixtureDefinitions,
} from "../fixtureProfileModel";
import {
	compareFixtureManufacturers,
	groupFixtureFamilies,
} from "../patchUtils";
import { definitionSplits } from "./patchModel";
import { usePatchSelection } from "./selection";
import { positionReferenceColumnAvailable } from "./positionReference";
import { useShowPatchDeleteTarget } from "./showPatchDelete";
import { DEFAULT_PATCH_SORT, type PatchSort, sortPatchFixtures } from "./tableSort";
import type { ShowPatchView } from "./showPatchHeader";

export type EditKind =
	| "number"
	| "name"
	| "address"
	| "location"
	| "rotation"
	| "scenery_width"
	| "scenery_height"
	| "scenery_depth"
	| "crowd_width"
	| "crowd_depth"
	| "scenery_colour"
	| "chain"
	| "model_scale"
	| "position_reference"
	| "mode"
	| "mib"
	| "masters"
	| "pan_tilt"
	| "bracket_angle"
	| "shaper_angle"
	| "internal_bindings"
	| null;

export type VectorAxis = "x" | "y" | "z";

export type MultiPatchEdit = {
	fixtureId: string;
	instanceId: string;
	kind:
		| "address"
		| "location"
		| "rotation"
		| "pan_tilt"
		| "bracket_angle"
		| "shaper_angle";
	axis?: VectorAxis;
	physicalTargets?: string[];
} | null;

export type AppearanceEditTarget = {
	fixtureId: string;
	multipatchInstanceId: string | null;
} | null;

export type PlacementBaseline = {
	draft: { name: string; fixtureNumber: string; count: string; patch: string };
	splitDrafts: Record<number, string>;
	definitionKey: string;
	empty: boolean;
};

export type FixturePatchSetupProps = {
	active?: boolean;
	/** Switches Show Patch to another view; without it the view switch is not shown (a pane). */
	onView?: (view: Exclude<ShowPatchView, "fixtures">) => void;
	stagePreviewOpen?: boolean;
	stagePreviewClearance?: number;
	onStagePreview?: () => void;
	onOpenStageWindow?: () => void;
	onOpenPaperwork?: () => void;
	/** A pane: its own settings button owns the column choice, so the header has none. */
	compact?: boolean;
	/** The pane's hidden columns; the desk-wide choice applies when this is not a pane. */
	hiddenColumns?: PatchColumn[];
	/**
	 * Import CSV requests from outside the Fixtures header (another Show Patch view or pane
	 * settings). Each new non-zero value opens the import.
	 */
	csvImportRequest?: number;
};

/** Layer, browser, import and library-filter choices of the Fixtures screen. */
function usePatchBrowseState(csvImportRequest: number) {
	const [activeLayer, setActiveLayer] = useState("all");
	const [selectedFixture, setSelectedFixture] = useState<string | null>(null);
	const [browserOpen, setBrowserOpen] = useState(false);
	const [csvImportOpen, setCsvImportOpen] = useState(false);
	useEffect(() => {
		if (csvImportRequest > 0) setCsvImportOpen(true);
	}, [csvImportRequest]);
	const [placementOpen, setPlacementOpen] = useState(false);
	const [placementAddressOpen, setPlacementAddressOpen] = useState(false);
	const [layerModal, setLayerModal] = useState<"add" | "select" | null>(null);
	const [layerName, setLayerName] = useState("");
	const [query, setQuery] = useState("");
	const [sort, setSort] = useState<PatchSort>(DEFAULT_PATCH_SORT);
	const [typeFilter, setTypeFilter] = useState("");
	const [manufacturer, setManufacturer] = useState("");
	const [familyKey, setFamilyKey] = useState("");
	const [definitionKey, setDefinitionKey] = useState("");
	return {
		activeLayer,
		setActiveLayer,
		selectedFixture,
		setSelectedFixture,
		browserOpen,
		setBrowserOpen,
		csvImportOpen,
		setCsvImportOpen,
		placementOpen,
		setPlacementOpen,
		placementAddressOpen,
		setPlacementAddressOpen,
		layerModal,
		setLayerModal,
		layerName,
		setLayerName,
		query,
		setQuery,
		sort,
		setSort,
		typeFilter,
		setTypeFilter,
		manufacturer,
		setManufacturer,
		familyKey,
		setFamilyKey,
		definitionKey,
		setDefinitionKey,
	};
}

/** The placement draft and its confirmation state. */
function usePatchPlacementState() {
	const [draft, setDraft] = useState({
		name: "Fixture 1",
		fixtureNumber: "1",
		count: "1",
		patch: "1.1",
	});
	const [splitDrafts, setSplitDrafts] = useState<Record<number, string>>({});
	const [batchPatches, setBatchPatches] = useState(["1.1"]);
	const [placementOverrides, setPlacementOverrides] = useState<
		Record<number, string>
	>({});
	const [placementEmpty, setPlacementEmpty] = useState(false);
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const [placementBaseline, setPlacementBaseline] =
		useState<PlacementBaseline | null>(null);
	const [placementCloseConfirm, setPlacementCloseConfirm] = useState(false);
	return {
		draft,
		setDraft,
		splitDrafts,
		setSplitDrafts,
		batchPatches,
		setBatchPatches,
		placementOverrides,
		setPlacementOverrides,
		placementEmpty,
		setPlacementEmpty,
		status,
		setStatus,
		busy,
		setBusy,
		placementBaseline,
		setPlacementBaseline,
		placementCloseConfirm,
		setPlacementCloseConfirm,
	};
}

/** Inline edits, calibration/appearance targets, physical selection and deletion. */
function usePatchEditState() {
	const [edit, setEdit] = useState<EditKind>(null);
	const [editText, setEditText] = useState("");
	const [replacingFixture, setReplacingFixture] = useState(false);
	const [replacementQuery, setReplacementQuery] = useState("");
	const [replacementHeads, setReplacementHeads] = useState<Record<string, string>>({});
	const replacementReviewRequest = useRef(0);
	const [replacementReviewLoading, setReplacementReviewLoading] = useState(false);
	const [replacementReviewSource, setReplacementReviewSource] =
		useState<PatchedFixture | null>(null);
	useEffect(
		() => () => {
			replacementReviewRequest.current++;
		},
		[],
	);
	const [replacementRevision, setReplacementRevision] = useState<{show: number; patch: number} | null>(null);
	const [editSplitDrafts, setEditSplitDrafts] = useState<
		Record<number, string>
	>({});
	const [editError, setEditError] = useState("");
	const [vector, setVector] = useState({ x: 0, y: 0, z: 0 });
	const [editAxis, setEditAxis] = useState<VectorAxis | null>(null);
	const [pending, setPending] = useState<Partial<PatchedFixture> | null>(null);
	const [blockedBy, setBlockedBy] = useState<PatchedFixture[]>([]);
	const [multipatchEdit, setMultipatchEdit] = useState<MultiPatchEdit>(null);
	const [positionCalibrationEdit, setPositionCalibrationEdit] = useState<AppearanceEditTarget>(null);
	const [colorCalibrationEdit, setColorCalibrationEdit] = useState<AppearanceEditTarget>(null);
	const [appearanceEdit, setAppearanceEdit] =
		useState<AppearanceEditTarget>(null);
	const [physicalSelectionFixture, setPhysicalSelectionFixture] = useState<
		string | null
	>(null);
	const [physicalSelectionIds, setPhysicalSelectionIds] = useState<string[]>(
		[],
	);
	const [editCloseConfirm, setEditCloseConfirm] = useState<
		"fixture" | "multipatch" | null
	>(null);
	const [deleteConfirm, setDeleteConfirm] = useState<{
		fixture: PatchedFixture;
		instance: MultiPatchInstance | null;
	} | null>(null);
	const [editingSplit, setEditingSplit] = useState<number | null>(null);
	const selectionAnchor = useRef<string | null>(null);
	const physicalSelectionAnchor = useRef<string | null>(null);
	return {
		edit,
		setEdit,
		editText,
		setEditText,
		replacingFixture, setReplacingFixture,
		replacementQuery, setReplacementQuery,
		replacementHeads, setReplacementHeads,
		replacementRevision, setReplacementRevision,
		replacementReviewRequest,
		replacementReviewLoading,
		setReplacementReviewLoading,
		replacementReviewSource,
		setReplacementReviewSource,
		editSplitDrafts,
		setEditSplitDrafts,
		editError,
		setEditError,
		vector,
		setVector,
		editAxis,
		setEditAxis,
		pending,
		setPending,
		blockedBy,
		setBlockedBy,
		multipatchEdit,
		setMultipatchEdit,
		positionCalibrationEdit,
		setPositionCalibrationEdit,
		colorCalibrationEdit,
		setColorCalibrationEdit,
		appearanceEdit,
		setAppearanceEdit,
		physicalSelectionFixture,
		setPhysicalSelectionFixture,
		physicalSelectionIds,
		setPhysicalSelectionIds,
		editCloseConfirm,
		setEditCloseConfirm,
		deleteConfirm,
		setDeleteConfirm,
		editingSplit,
		setEditingSplit,
		selectionAnchor,
		physicalSelectionAnchor,
	};
}

function usePatchUiState(csvImportRequest = 0) {
	return {
		...usePatchBrowseState(csvImportRequest),
		...usePatchPlacementState(),
		...usePatchEditState(),
	};
}

/** Mode edits use the immutable profile embedded with the selected fixture, never a library substitute. */
export function fixtureModeEditDefinitions(
	definition: FixtureDefinition,
	available: readonly FixtureDefinition[] = [],
): FixtureDefinition[] {
	const profile = definition.profile_snapshot;
	if (
		!profile ||
		profile.id !== (definition.profile_id ?? profile.id) ||
		profile.revision !== definition.revision ||
		!profile.modes.some((mode) => mode.id === definition.mode_id)
	)
		return [...available];
	try {
		const embedded = fixtureDefinitionsFromProfiles([profile]);
		const keys = new Set(embedded.map(fixtureDefinitionKey));
		return [
			...embedded,
			...available.filter((mode) => !keys.has(fixtureDefinitionKey(mode))),
		];
	} catch {
		return [...available];
	}
}

function useModeEditDefinitions(
	server: ReturnType<typeof useFixtureLibrary>,
	selected: PatchedFixture | null,
	edit: EditKind,
) {
	const selectedDefinition = selected?.definition;
	const embeddedModes = useMemo(
		() =>
			edit === "mode" && selectedDefinition
				? fixtureModeEditDefinitions(selectedDefinition)
				: [],
		[edit, selectedDefinition],
	);
	const availableDefinitions = useMemo(() => {
		const library = mergeFixtureDefinitions(
			server?.fixtureProfiles ?? [],
			server?.fixtureLibrary ?? [],
		);
		const embeddedKeys = new Set(embeddedModes.map(fixtureDefinitionKey));
		return [
			...embeddedModes,
			...library.filter(
				(mode) => !embeddedKeys.has(fixtureDefinitionKey(mode)),
			),
		];
	}, [server?.fixtureProfiles, server?.fixtureLibrary, embeddedModes]);
	const modeEditUnavailable =
		edit === "mode" && !embeddedModes.length
			? "Embedded fixture profile or current mode is unavailable. Reopen the show or restore its profile before setting a mode."
			: null;
	return { availableDefinitions, modeEditUnavailable };
}

function usePatchDerivedState(
	server: ReturnType<typeof useFixtureLibrary>,
	patch: ReturnType<typeof usePatch>,
	ui: ReturnType<typeof usePatchUiState>,
) {
	const layers = [...(server?.patchLayers ?? [])]
		.sort((a, b) => a.body.order - b.body.order)
		.map((item) => item.body);
	const all = [...patch.fixtures];
	// Range selection walks this list, so it follows whatever order the table shows.
	const visible = sortPatchFixtures(
		all.filter(
			(fixture) =>
				ui.activeLayer === "all" ||
				(fixture.layer_id || "default") === ui.activeLayer,
		),
		ui.sort,
		new Map(layers.map((layer) => [layer.id, layer.order])),
	);
	const selected =
		ui.edit === "mode" && ui.replacementReviewSource
			? ui.replacementReviewSource
			: (all.find((fixture) => fixture.fixture_id === ui.selectedFixture) ?? null);
	const { availableDefinitions, modeEditUnavailable } = useModeEditDefinitions(
		server,
		selected,
		ui.edit,
	);
	const groupedDefinitions = useMemo(
		() => groupFixtureFamilies(availableDefinitions),
		[availableDefinitions],
	);
	const selectedModeFamily = selected
		? (groupedDefinitions.find((item) =>
				item.modes.some(
					(mode) =>
						fixtureDefinitionKey(mode) ===
						fixtureDefinitionKey(selected.definition),
				),
			) ?? null)
		: null;
	const types = useMemo(
		() =>
			[
				...new Set(
					availableDefinitions.map((item) => item.device_type || "other"),
				),
			].sort(),
		[availableDefinitions],
	);
	const filtered = useMemo(
		() => filterDefinitions(availableDefinitions, ui),
		[availableDefinitions, ui.query, ui.typeFilter, ui.manufacturer],
	);
	const families = useMemo(() => groupFixtureFamilies(filtered), [filtered]);
	const manufacturers = useMemo(
		() =>
			[...new Set(availableDefinitions.map((item) => item.manufacturer))].sort(
				compareFixtureManufacturers,
			),
		[availableDefinitions],
	);
	const family =
		families.find((item) => item.key === ui.familyKey) ?? families[0] ?? null;
	const definition = modeEditUnavailable
		? null
		: (availableDefinitions.find(
				(item) => fixtureDefinitionKey(item) === ui.definitionKey,
			) ?? (ui.edit === "mode" ? null : (family?.modes[0] ?? null)));
	const multipatchAddressFixture =
		ui.multipatchEdit?.kind === "address"
			? (all.find((item) => item.fixture_id === ui.multipatchEdit?.fixtureId) ??
				null)
			: null;
	const multipatchAddressInstance =
		multipatchAddressFixture?.multipatch?.find(
			(item) => item.id === ui.multipatchEdit?.instanceId,
		) ?? null;
	const previewPatch =
		definition && definitionSplits(definition).length > 1
			? (ui.splitDrafts[definitionSplits(definition)[0].number] ?? "")
			: ui.draft.patch;
	return {
		layers,
		all,
		visible,
		availableDefinitions,
		selected,
		selectedModeFamily,
		modeEditUnavailable,
		types,
		filtered,
		families,
		manufacturers,
		family,
		definition,
		multipatchAddressFixture,
		multipatchAddressInstance,
		shownUniverse: parsePatchAddress(previewPatch)?.universe ?? 1,
		shownAddress: parsePatchAddress(previewPatch)?.address ?? 0,
	};
}

function filterDefinitions(
	definitions: ReturnType<typeof mergeFixtureDefinitions>,
	ui: Pick<
		ReturnType<typeof usePatchUiState>,
		"query" | "typeFilter" | "manufacturer"
	>,
) {
	const needle = normalizeFixtureSearch(ui.query);
	return definitions.filter(
		(item) =>
			(!ui.typeFilter || item.device_type === ui.typeFilter) &&
			(!ui.manufacturer || item.manufacturer === ui.manufacturer) &&
			(!needle ||
				normalizeFixtureSearch(
					`${item.manufacturer} ${item.name} ${item.model} ${item.mode} ${item.device_type}`,
				).includes(needle)),
	);
}

function useFixturePatchController(props: FixturePatchSetupProps) {
	const server = useFixtureLibrary();
	const patch = usePatch();
	const refreshReplacementReviewAuthority = useReplacementReviewAuthority();
	usePatchView(props.active ?? true);
	const selection = usePatchSelection(props.active ?? true);
	const stagePositions3d = useStagePositions3d();
	const stageActions = useStageLayoutActions();
	const app = useApp();
	const deleteTarget = useShowPatchDeleteTarget(props.active ?? true);
	const ui = usePatchUiState(props.csvImportRequest);
	const data = usePatchDerivedState(server, patch, ui);
	useEffect(() => {
		if (!data.family || ui.replacingFixture || ui.edit === "mode") return;
		if (
			!data.family.modes.some(
				(item) => fixtureDefinitionKey(item) === ui.definitionKey,
			)
		)
			ui.setDefinitionKey(fixtureDefinitionKey(data.family.modes[0]));
	}, [data.family, ui.definitionKey, ui.replacingFixture, ui.edit]);
	return {
		server,
		patch,
		refreshReplacementReviewAuthority,
		selection,
		deleteTarget,
		stagePositions3d,
		stageActions,
		appState: app.state,
		dispatch: app.dispatch,
		ui,
		data,
		props: {
			active: props.active ?? true,
			onView: props.onView,
			stagePreviewOpen: props.stagePreviewOpen ?? false,
			stagePreviewClearance: props.stagePreviewClearance ?? 0,
			onStagePreview: props.onStagePreview,
			onOpenStageWindow: props.onOpenStageWindow,
			onOpenPaperwork: props.onOpenPaperwork,
			compact: props.compact ?? false,
			hiddenColumns: new Set<PatchColumn>([
				...(props.compact
					? (props.hiddenColumns ?? [])
					: (app.state.patchHiddenColumns ?? [])),
				// The Position Reference column appears once a 3D Point is in the show; until then
				// there is nothing to reference and the column is left out of the header and rows.
				...(positionReferenceColumnAvailable(data.all)
					? []
					: (["position_reference"] as const)),
			]),
		},
	};
}

export type PatchController = ReturnType<typeof useFixturePatchController>;

const PatchControllerContext = createContext<PatchController | null>(null);

export function PatchControllerProvider({
	children,
	...props
}: PropsWithChildren<FixturePatchSetupProps>) {
	const controller = useFixturePatchController(props);
	return (
		<PatchControllerContext.Provider value={controller}>
			{children}
		</PatchControllerContext.Provider>
	);
}

export function usePatchController() {
	const controller = useContext(PatchControllerContext);
	if (!controller)
		throw new Error(
			"usePatchController must be used inside PatchControllerProvider",
		);
	return controller;
}

export type PatchRowMouseEvent = ReactMouseEvent<HTMLTableRowElement>;
