import { Button, OperationBusyOverlay } from "@tosklight/ui";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { useFiles } from "../../features/files/FilesContext";
import { useDesktopBridge } from "../../platform/desktop";
import {
	extension,
	FileProperties,
	formatSize,
	formatTime,
	imageExtensions,
	pickerSelectionIsValid,
	RasterThumbnail,
	textExtensions,
	validItemName,
} from "./fileUtilities";
import { FileKindIcon, fileKind, rootKind, TreeChevron } from "./FileKindIcon";
import {
	fileOperationOwnership,
	fileOperationOwnershipRevision,
	subscribeFileOperationOwnership,
} from "./operationOwnership";
import type { FileManagerController } from "./useFileManagerController";

function FileManagerToolbar({
	controller,
}: {
	controller: FileManagerController;
}) {
	const { state, navigation, operations } = controller;
	return (
		<>
			<div className="file-toolbar">
				<Button
					className="file-navigation-toggle"
					active={state.sidePanel === "navigation"}
					onClick={() =>
						state.setSidePanel((value) =>
							value === "navigation" ? "none" : "navigation",
						)
					}
				>
					Navigation
				</Button>
				<nav aria-label="Breadcrumb" className="file-breadcrumb">
					<Button
						variant="ghost"
						className="file-breadcrumb-root"
						aria-current={
							controller.breadcrumbs.length ? undefined : "location"
						}
						onClick={() =>
							navigation.rootId &&
							navigation.navigate({ rootId: navigation.rootId, path: "" })
						}
					>
						{navigation.currentRoot && (
							<FileKindIcon kind={rootKind(navigation.currentRoot)} />
						)}
						{navigation.currentRoot?.label ?? "Location"}
					</Button>
					{controller.breadcrumbs.map((part, index) => (
						<span className="file-breadcrumb-step" key={`${part}-${index}`}>
							<TreeChevron expanded={false} />
							<Button
								variant="ghost"
								aria-current={
									index === controller.breadcrumbs.length - 1
										? "location"
										: undefined
								}
								onClick={() =>
									navigation.navigate({
										rootId: navigation.rootId,
										path: controller.breadcrumbs.slice(0, index + 1).join("/"),
									})
								}
							>
								{part}
							</Button>
						</span>
					))}
				</nav>
				<Button
					className="file-info-toggle"
					active={state.sidePanel === "info"}
					onClick={() => {
						state.setPropertiesVisible(true);
						state.setSidePanel((value) => (value === "info" ? "none" : "info"));
					}}
				>
					Info
				</Button>
				{state.operation && (
					<div
						className="file-operation-actions"
						aria-label={`${controller.operationLabel} operation`}
						role="toolbar"
					>
						{(state.operation.kind === "copy" ||
							state.operation.kind === "move") && (
							<Button
								variant="primary"
								disabled={!state.operation.sources.length || state.busy}
								onClick={() => void operations.completeOperation()}
							>
								{controller.operationLabel} Here
							</Button>
						)}
						{state.operation.kind === "rename" && (
							<Button
								variant="primary"
								disabled={
									!state.operation.sources.length ||
									!validItemName(state.operation.renameDraft) ||
									state.busy
								}
								onClick={() => void operations.completeOperation()}
							>
								Rename
							</Button>
						)}
						{state.operation.kind === "delete" && (
							<Button
								variant="primary"
								disabled={!state.operation.sources.length || state.busy}
								onClick={() => void operations.completeOperation()}
							>
								Delete
							</Button>
						)}
						<Button
							disabled={state.busy}
							onClick={() => operations.cancelOperation()}
						>
							Cancel
						</Button>
					</div>
				)}
			</div>
			{(state.message || state.busy || state.operation) && (
				<div
					className={`file-message ${state.busy ? "is-busy" : ""}`}
					role="status"
				>
					{state.busy
						? "Working…"
						: state.message ||
							`${controller.operationLabel}: ${state.operation?.sources.length ?? 0} source item(s) selected.`}
				</div>
			)}
		</>
	);
}

function TreeFolders({
	controller,
	treeRootId,
	path,
	depth,
}: {
	controller: FileManagerController;
	treeRootId: string;
	path: string;
	depth: number;
}): ReactNode {
	const { state, navigation } = controller;
	const key = `${treeRootId}:${path}`;
	if (!state.treeExpanded.has(key)) return null;
	const children = state.treeChildren[key];
	if (!children)
		return (
			<span className="file-tree-loading" role="status">
				Loading…
			</span>
		);
	return children.map((folder) => {
		const childKey = `${treeRootId}:${folder.path}`;
		const expanded = state.treeExpanded.has(childKey);
		return (
			<div className="file-tree-branch" key={childKey}>
				<Button
					variant="ghost"
					className={
						treeRootId === navigation.rootId &&
						folder.path === navigation.currentPath
							? "active"
							: ""
					}
					style={{ paddingInlineStart: `${0.35 + depth * 0.9}rem` }}
					aria-expanded={expanded}
					onClick={() => {
						navigation.navigate({ rootId: treeRootId, path: folder.path });
						void navigation.loadTreeFolder({
							rootId: treeRootId,
							path: folder.path,
						});
					}}
				>
					<TreeChevron expanded={expanded} />
					<FileKindIcon kind="folder" />
					<span className="file-tree-label">{folder.name}</span>
				</Button>
				<TreeFolders
					controller={controller}
					treeRootId={treeRootId}
					path={folder.path}
					depth={depth + 1}
				/>
			</div>
		);
	});
}

function FileRoots({ controller }: { controller: FileManagerController }) {
	const { state, navigation } = controller;
	const { openOsFileManager } = useDesktopBridge();
	const [opening, setOpening] = useState(false);
	// Navigation changes the breadcrumb before the matching listing arrives.
	const directory =
		navigation.currentRoot &&
		state.listing?.root_id === navigation.rootId &&
		state.listing.path === navigation.currentPath
			? state.listing.local_directory
			: undefined;
	const openFolder = async () => {
		if (!openOsFileManager || !directory || opening) return;
		setOpening(true);
		try {
			await openOsFileManager(directory);
		} catch (error) {
			state.setMessage(
				`Could not open this folder in the OS file manager: ${String(error)}`,
			);
		} finally {
			setOpening(false);
		}
	};
	return (
		<aside className="file-roots" aria-label="Folder navigation">
			<Button
				className="file-os-manager"
				disabled={!openOsFileManager || !directory || opening || state.busy}
				title={
					openOsFileManager && directory
						? "Open the current folder in the operating system"
						: "Available for local folders in the desktop app"
				}
				onClick={() => void openFolder()}
			>
				<FileKindIcon kind="folder" />
				{opening ? "Opening…" : "OS File Manager"}
			</Button>
			<h3>Locations</h3>
			{state.roots.map((root) => {
				const key = `${root.id}:`;
				const expanded = state.treeExpanded.has(key);
				return (
					<div className="file-tree-root" key={root.id}>
						<Button
							variant="ghost"
							className={
								root.id === navigation.rootId && !navigation.currentPath
									? "active"
									: ""
							}
							aria-expanded={expanded}
							onClick={() => {
								navigation.navigate({ rootId: root.id, path: "" });
								void navigation.loadTreeFolder({ rootId: root.id, path: "" });
							}}
						>
							<TreeChevron expanded={expanded} />
							<FileKindIcon kind={rootKind(root)} />
							<span className="file-tree-label">
								{root.label}
								{root.removable ? " (Removable)" : ""}
							</span>
						</Button>
						<TreeFolders
							controller={controller}
							treeRootId={root.id}
							path=""
							depth={1}
						/>
					</div>
				);
			})}
			{!state.roots.length && navigation.rootsStatus === "ready" && (
				<p>No configured or removable locations are available.</p>
			)}
		</aside>
	);
}

function DirectoryContents({
	controller,
}: {
	controller: FileManagerController;
}) {
	const server = useFiles();
	const { state, navigation, operations, editor, picker } = controller;
	const normalizedQuery = state.query.trim().toLocaleLowerCase();
	useSyncExternalStore(
		subscribeFileOperationOwnership,
		fileOperationOwnershipRevision,
		fileOperationOwnershipRevision,
	);
	const visibleEntries = (state.listing?.entries ?? []).filter((entry) =>
		entry.name.toLocaleLowerCase().includes(normalizedQuery),
	);
	const targetOperation =
		state.operation?.kind ??
		(fileOperationOwnership.claimed === null
			? fileOperationOwnership.pending
			: null);
	const targetClass = targetOperation
		? `${targetOperation === "rename" ? "set" : targetOperation}-target`
		: "";
	const targetLabel = targetOperation
		? targetOperation === "rename"
			? "Set"
			: `${targetOperation[0].toUpperCase()}${targetOperation.slice(1)}`
		: null;
	return (
		<main
			className={state.view === "grid" ? "file-grid" : "file-list"}
			aria-label="Directory contents"
		>
			{state.view === "list" && (
				// biome-ignore lint/a11y: The CSS grid keeps row semantics without changing its established DOM layout.
				<div className="file-list-head" role="row">
					<b>Name</b>
					<b>Type</b>
					<b>Size</b>
					<b>Modified</b>
				</div>
			)}
			{visibleEntries.map((item) => {
				const value = { rootId: navigation.rootId, entry: item };
				const key = `${value.rootId}:${item.path}`;
				// A pending operation's source is highlighted like a selection but is not one: the
				// Edit menu acts on the selection alone, so only a selected row reports itself
				// pressed and a click on a source row still selects it.
				const selectedItem = controller.selectedKeys.has(key);
				const sourceItem = controller.sourceKeys.has(key);
				const pickerAllowed =
					!picker ||
					pickerSelectionIsValid([value], { ...picker, multiple: false });
				return (
					<Button
						variant="ghost"
						key={item.path}
						className={`file-entry is-${item.kind} ${selectedItem || sourceItem ? "selected" : ""} ${picker && !pickerAllowed ? "picker-invalid" : ""} ${targetClass}`}
						aria-pressed={selectedItem}
						aria-label={`${item.name}, ${item.kind}`}
						onClick={(event) => operations.selectEntry(item, event)}
						onContextMenu={(event) => {
							if (picker || state.busy) return;
							event.preventDefault();
							operations.beginOperation("rename", [value]);
						}}
						onDoubleClick={() => {
							if (item.kind === "folder")
								navigation.navigate({
									rootId: navigation.rootId,
									path: item.path,
								});
							else if (!picker && textExtensions.has(extension(item.name)))
								void editor.openText(value);
						}}
					>
						<span className="file-item-name">
							{state.view === "grid" &&
							item.kind === "file" &&
							imageExtensions.has(extension(item.name)) ? (
								<RasterThumbnail
									rootId={navigation.rootId}
									entry={item}
									load={server.fileThumbnail}
									fallback={<FileKindIcon kind="image" />}
								/>
							) : (
								<span className="file-item-icon">
									<FileKindIcon kind={fileKind(item)} />
								</span>
							)}
							<span className="file-item-label">{item.name}</span>
						</span>
						{state.view === "list" && (
							<>
								<span>
									{item.kind === "folder"
										? "Folder"
										: extension(item.name).toUpperCase() || "File"}
								</span>
								<span>
									{item.kind === "file" ? formatSize(item.size) : "—"}
								</span>
								<span>{formatTime(item.modified_millis)}</span>
							</>
						)}
						{targetLabel && (
							<span className={`file-command-target-badge ${targetClass}`}>
								{targetLabel}
							</span>
						)}
					</Button>
				);
			})}
			{state.listing && !visibleEntries.length && (
				<p className="file-empty-directory">
					<FileKindIcon kind="folder" />
					{normalizedQuery
						? `No files or folders match “${state.query}”.`
						: "This folder is empty."}
				</p>
			)}
			{!state.listing && navigation.rootId && !state.busy && (
				<p className="file-empty-directory">The directory is unavailable.</p>
			)}
		</main>
	);
}

function SelectionProperties({
	controller,
}: {
	controller: FileManagerController;
}) {
	const { state, details, editor, picker } = controller;
	return (
		<aside className="file-properties" aria-label="Selection properties">
			<h3>Properties</h3>
			{state.selected.length === 1 ? (
				<FileProperties
					icon={<FileKindIcon kind={fileKind(state.selected[0].entry)} />}
					selection={state.selected[0]}
					previewUrl={state.previewUrl}
					nativeNote={state.nativeNote}
					noteDraft={state.noteDraft}
					busy={state.busy}
					onNoteDraft={state.setNoteDraft}
					onSaveNote={() => void details.saveNativeNote()}
					onOpenText={picker ? undefined : editor.openText}
				/>
			) : (
				<p className="file-properties-empty">
					{state.selected.length
						? `${state.selected.length} items selected`
						: "Select an item"}
				</p>
			)}
		</aside>
	);
}

function FileLocationsStatus({
	controller,
}: {
	controller: FileManagerController;
}) {
	const { rootsStatus, retryRoots } = controller.navigation;
	if (rootsStatus === "loading" && !controller.state.roots.length) {
		return (
			<OperationBusyOverlay
				label="Locations"
				title="Loading locations…"
				message="Checking configured and removable locations."
				onCancel={
					controller.picker?.onCancel ??
					(controller.closeable && controller.app
						? () => controller.app?.dispatch({ type: "CLOSE_FILE_MANAGER" })
						: undefined)
				}
			/>
		);
	}
	if (rootsStatus !== "failed") return null;
	return (
		<div className="file-message" role="alert">
			<p>Could not load locations. Retry to check available locations.</p>
			<Button onClick={retryRoots}>Retry locations</Button>
		</div>
	);
}

export function FileManagerBrowser({
	controller,
}: {
	controller: FileManagerController;
}) {
	return (
		<>
			<FileManagerToolbar controller={controller} />
			<FileLocationsStatus controller={controller} />
			<div className="file-columns">
				<FileRoots controller={controller} />
				<DirectoryContents controller={controller} />
				<SelectionProperties controller={controller} />
			</div>
		</>
	);
}
