import { formatErrorDetails } from "@tosklight/ui";
import { equalVersionHistory } from "../deskSnapshot/selectors";
import type { ServerController } from "./model";
import type { ServerCapabilities } from "./capabilityContracts";

export function createShowRevisionActions(
	model: ServerController,
): Pick<
	ServerCapabilities,
	| "listShowRevisions"
	| "saveShowRevision"
	| "openShowRevision"
	| "rollbackShow"
	| "downloadShow"
> {
	const { api, setError, bootstrap, refresh } = model;
	return {
		listShowRevisions: async (id, options) => {
			try {
				const { show, revisions } = await api.shows.showRevisions(id);
				if (options?.isCurrent?.() === false) return [];
				// The revision list and file metadata share one library snapshot. A
				// delayed read must not replace a freshly loaded show or a newer save.
				if (show && bootstrap?.active_show?.id === id) {
					model.setBootstrap((current) => {
						const active = current?.active_show;
						if (!active || active !== bootstrap.active_show) return current;
						if (active.file_revision != null && (show.file_revision ?? -1) < active.file_revision)
							return current;
						const file_revision = show.file_revision ?? active.file_revision;
						const version_history = show.version_history ?? active.version_history;
						if (active.file_revision === file_revision && equalVersionHistory(active.version_history, version_history))
							return current;
						return { ...current, active_show: { ...active, file_revision, version_history } };
					});
				}
				setError(null);
				return revisions;
			} catch (reason) {
				if (options?.isCurrent?.() === false) return [];
				setError(formatErrorDetails(reason));
				if (options?.throwOnError) throw reason;
				return [];
			}
		},
		saveShowRevision: async (name) => {
			try {
				if (!bootstrap?.active_show)
					throw new Error("Open a show before saving a named revision");
				const revision = await api.shows.saveShowRevision(
					bootstrap.active_show.id,
					name,
				);
				setError(null);
				return revision;
			} catch (reason) {
				setError(formatErrorDetails(reason));
				return null;
			}
		},
		openShowRevision: async (id, revision) => {
			const operationId = model.beginDeskLoading(
				"Loading show revision…",
				"Creating the revision copy and preparing control surfaces",
			);
			try {
				await api.shows.openShowRevision(id, revision);
				await refresh();
				setError(null);
				return true;
			} catch (reason) {
				setError(formatErrorDetails(reason));
				return false;
			} finally {
				model.finishDeskLoading(operationId);
			}
		},
		rollbackShow: async () => {
			const operationId = model.beginDeskLoading(
				"Rolling back show…",
				"Installing the previous show state and preparing control surfaces",
			);
			try {
				await api.shows.rollbackShow();
				await refresh();
				setError(null);
			} catch (reason) {
				setError(formatErrorDetails(reason));
			} finally {
				model.finishDeskLoading(operationId);
			}
		},
		downloadShow: async (show) => {
			try {
				const blob = await api.shows.downloadShow(show.id);
				const url = URL.createObjectURL(blob);
				const anchor = document.createElement("a");
				anchor.href = url;
				anchor.download = `${show.name}.show`;
				anchor.click();
				URL.revokeObjectURL(url);
				setError(null);
			} catch (reason) {
				setError(formatErrorDetails(reason));
			}
		},
	};
}
