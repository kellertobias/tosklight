import { Button } from "@tosklight/ui/controls";
import { useState } from "react";
import { ResourceState } from "../../app/ResourceState";
import { MediaErrorToast } from "../../app/ToastContext";
import { MediaScreenHeader } from "../../operator/MediaServerSurface";
import { acceptAutomationSnapshot, automationApi, useAutomation } from "../../shared/api/automation";
import { useEditing } from "../../shared/api/editing";
import { useCatalog, useOutputs } from "../../shared/api/queries";
import { emptyPlaylist } from "../automation/PlaylistsPage";
import { PresentationEditor } from "./PresentationEditor";
import "../automation/automation.css";
import "./presentations.css";

export function PresentationsPage() {
	const automation = useAutomation();
	const catalog = useCatalog();
	const outputs = useOutputs();
	const editing = useEditing(automation.reload);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [publishing, setPublishing] = useState(false);
	const busy = editing.busy || publishing;

	function create() {
		void editing.save(async () => {
			const snapshot = await automationApi.createPlaylist({
				...emptyPlaylist(), name: "New presentation", layers: [1, 2],
				presentation: { slides: [] },
			});
			const added = snapshot.configuration.playlists.at(-1);
			if (!added?.presentation) throw new Error("Pixel did not confirm the new presentation.");
			acceptAutomationSnapshot(snapshot);
			setSelectedId(added.id);
		});
	}

	return <section className="media-page pixel-automation-page pixel-presentations-page" data-ui="app">
		<MediaScreenHeader title="Presentations" detail="Slides for scheduled playback"
			groups={[{ id: "presentation-actions", actions: [{
				id: "new-presentation", label: "New presentation",
				disabled: busy || !automation.data, onPress: create,
			}] }]} />
		{editing.failure && <MediaErrorToast message={editing.failure.message} onDismiss={editing.dismiss} />}
		<ResourceState resource={automation} subject="presentations">{(data) => {
			const presentations = data.configuration.playlists.filter((playlist) => playlist.presentation);
			const selected = presentations.find(({ id }) => id === selectedId) ?? presentations[0];
			const layerCount = Math.max(2, ...(outputs.data ?? []).map((output) => output.layerCount));
			if (!selected) return <p className="media-state">Create a presentation to arrange slides for a Pixel schedule.</p>;
			return <div className="pixel-presentation-workspace">
				<nav className="pixel-object-list pixel-presentation-list" aria-label="Presentations">
					{presentations.map((presentation) => <Button key={presentation.id}
						active={presentation.id === selected.id} aria-pressed={presentation.id === selected.id} contentAlign="left"
						disabled={busy} onClick={() => setSelectedId(presentation.id)}>
						<span>{presentation.name}<small>{presentation.presentation?.slides.length ?? 0} slides
							{presentation.enabled ? "" : " · Disabled"}</small></span>
					</Button>)}
				</nav>
				<PresentationEditor key={selected.id} playlist={selected} catalog={catalog.data}
					layerCount={layerCount} reload={automation.reload} locked={editing.busy} onBusyChange={setPublishing}
					onDelete={() => void editing.save(async () => {
						if (!globalThis.confirm(`Delete presentation “${selected.name}”? Remove its schedule and fallback references first.`)) return;
						acceptAutomationSnapshot(await automationApi.deletePlaylist(selected.id));
						setSelectedId(null);
					})} />
			</div>;
		}}</ResourceState>
	</section>;
}
