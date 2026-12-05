import { Button, SelectField, SwitchField, TextField } from "@tosklight/ui/controls";
import { useState } from "react";
import { MediaErrorToast } from "../../app/ToastContext";
import { acceptAutomationSnapshot, automationApi, type Playlist, type PlaylistEntry } from "../../shared/api/automation";
import { useEditing } from "../../shared/api/editing";
import type {
	CatalogView,
	PlaylistTransitionView,
	PresentationElementView,
	PresentationSlideView,
} from "../../shared/api/generated/media-wire";
import { SecondsField } from "../automation/AutomationShared";
import { DEFAULT_HOLD_MILLIS, DEFAULT_TRANSITION_MILLIS, ELEMENT_TYPES, moveBy, newElement, newSlide, type SlideDraft, TRANSITIONS } from "./model";
import { useSlidePublisher } from "./publish";
import { SlideCanvas } from "./SlideCanvas";
import { ColorField, SlideElements } from "./SlideElements";

function slidesFor(playlist: Playlist): SlideDraft[] {
	const byId = new Map(playlist.entries.map((entry) => [entry.id, entry]));
	return playlist.presentation?.slides.map((design) => ({
		design, entry: byId.get(design.id)!,
	})) ?? [];
}

export function PresentationEditor({
	playlist, catalog, layerCount, reload, locked, onBusyChange, onDelete,
}: {
	playlist: Playlist;
	catalog: CatalogView | undefined;
	layerCount: number;
	reload: () => void;
	locked: boolean;
	onBusyChange: (busy: boolean) => void;
	onDelete: () => void;
}) {
	const editing = useEditing(reload);
	const publisher = useSlidePublisher(editing.busy);
	const busy = locked || editing.busy;
	const [saved, setSaved] = useState(playlist);
	const [name, setName] = useState(playlist.name);
	const [layers, setLayers] = useState(playlist.layers);
	const [enabled, setEnabled] = useState(playlist.enabled);
	const [slides, setSlides] = useState(() => slidesFor(playlist));
	const [slideId, setSlideId] = useState(playlist.presentation?.slides[0]?.id ?? null);
	const [elementId, setElementId] = useState<string | null>(null);
	const [progress, setProgress] = useState<string | null>(null);
	const slideIndex = slides.findIndex(({ design }) => design.id === slideId);
	const slide = slides[slideIndex];
	const selected = slide?.design.elements.find((element) => element.id === elementId);
	const dirty = name !== saved.name || enabled !== saved.enabled ||
		layers.some((layer, index) => layer !== saved.layers[index]) ||
		JSON.stringify(slides) !== JSON.stringify(slidesFor(saved));
	const valid = Boolean(name.trim()) && slides.every(({ design }) => design.name.trim()) &&
		layers[0] !== layers[1] && (!enabled || slides.length > 0);

	function select(id: string | null) {
		setSlideId(id);
		setElementId(null);
	}

	function addSlide() {
		const next = newSlide(`Slide ${slides.length + 1}`);
		setSlides((current) => [...current, next]);
		select(next.design.id);
	}

	function removeSlide() {
		const remaining = slides.filter(({ design }) => design.id !== slideId);
		setSlides(remaining);
		select(remaining[Math.min(slideIndex, remaining.length - 1)]?.design.id ?? null);
		if (!remaining.length) setEnabled(false);
	}

	function changeSlide(change: (current: SlideDraft) => SlideDraft) {
		setSlides((current) => current.map((candidate) =>
			candidate.design.id === slideId ? change(candidate) : candidate));
	}

	function changeDesign(change: Partial<PresentationSlideView>) {
		changeSlide((current) => ({ ...current, design: { ...current.design, ...change } }));
	}

	function changeElement(id: string, change: Partial<PresentationElementView>) {
		changeSlide((current) => ({
			...current, design: {
				...current.design,
				elements: current.design.elements.map((element) =>
					element.id === id ? { ...element, ...change } : element),
			},
		}));
	}

	function save() {
		onBusyChange(true);
		void editing.save(async () => {
			try {
				const entries = await publisher.publish(slides, saved, setProgress);
				setProgress("Saving presentation…");
				const snapshot = await automationApi.updatePlaylist(playlist.id, {
					name: name.trim(), enabled, layers, entries,
					presentation: { slides: slides.map(({ design }) => design) },
				});
				const confirmed = snapshot.configuration.playlists.find(({ id }) => id === playlist.id);
				if (!confirmed) throw new Error("Pixel did not confirm the saved presentation.");
				publisher.committed();
				setSaved(confirmed);
				setName(confirmed.name);
				setSlides(slidesFor(confirmed));
				acceptAutomationSnapshot(snapshot);
			} finally {
				setProgress(null);
			}
		}).finally(() => onBusyChange(false));
	}
	return <article className="pixel-presentation-editor" aria-label="Presentation editor">
		<div className="pixel-presentation-toolbar">
			<TextField label="Presentation name" value={name} maxLength={120} disabled={busy}
				onChange={(event) => setName(event.target.value)} />
			<SwitchField label="Available to schedule" checked={enabled} disabled={!slides.length || busy}
				onChange={(event) => setEnabled(event.target.checked)} />
			<div className="pixel-presentation-save">
				<span role="status">{progress ?? (dirty ? "Unsaved changes" : "Saved")}</span>
				<Button variant="primary" loading={editing.busy} disabled={!dirty || !valid || busy} onClick={save}>
					Save presentation
				</Button>
			</div>
		</div>
		{editing.failure && <MediaErrorToast message={editing.failure.message} onDismiss={editing.dismiss} />}
		<fieldset className="pixel-presentation-fields" disabled={busy}>
			<div className="pixel-slide-sequence">
				<div className="pixel-slide-strip" aria-label="Slides in playback order">
					{slides.map(({ design, entry }, index) => <Button key={design.id} active={slideId === design.id} aria-pressed={slideId === design.id}
						contentAlign="left" onClick={() => select(design.id)}>
						<span className="pixel-slide-order">{index + 1}</span>
						<span>{design.name}<small>{(entry.holdMillis ?? DEFAULT_HOLD_MILLIS) / 1000} s</small></span>
					</Button>)}
				</div>
				<Button onClick={addSlide} disabled={slides.length >= 100}>Add slide</Button>
			</div>
			{slide ? <div className="pixel-slide-workspace">
				<section className="pixel-slide-stage" aria-label="Edit slide">
					<SlideTiming slide={slide} onDesign={changeDesign}
						onEntry={(change) => changeSlide((current) => ({ ...current, entry: { ...current.entry, ...change } }))} />
					<div className="pixel-slide-tools" aria-label="Add objects">
						{ELEMENT_TYPES.map(({ kind, label }) => <Button key={kind} size="compact"
							disabled={slide.design.elements.length >= 128} onClick={() => {
								const element = newElement(kind);
								changeDesign({ elements: [...slide.design.elements, element] });
								setElementId(element.id);
							}}>Add {label.toLowerCase()}</Button>)}
					</div>
					<SlideCanvas slide={slide.design} catalog={catalog} selected={selected}
						onSelect={setElementId} onMove={changeElement} busy={busy} />
					<div className="pixel-row-actions">
						<Button size="compact" disabled={slideIndex < 1} onClick={() => setSlides(moveBy(slides, slideIndex, -1))}>Move slide earlier</Button>
						<Button size="compact" disabled={slideIndex === slides.length - 1} onClick={() => setSlides(moveBy(slides, slideIndex, 1))}>Move slide later</Button>
						<Button size="compact" variant="danger" onClick={removeSlide}>Remove slide</Button>
					</div>
				</section>
				<SlideElements key={slide.design.id} elements={slide.design.elements} selected={selected} catalog={catalog}
					onSelect={setElementId} onEdit={(change) => selected && changeElement(selected.id, change)}
					onRemove={() => {
						changeDesign({ elements: slide.design.elements.filter(({ id }) => id !== elementId) });
						setElementId(null);
					}}
					onMove={(offset) => changeDesign({
						elements: moveBy(slide.design.elements, slide.design.elements.findIndex(({ id }) => id === elementId), offset),
					})} />
			</div> : <p className="media-settings-note">Add a slide to begin the presentation.</p>}
			<PresentationLayers layers={layers} layerCount={layerCount} onChange={setLayers} />
			<div className="pixel-editor-footer"><Button variant="danger" onClick={onDelete}>Delete presentation</Button></div>
		</fieldset>
	</article>;
}

function SlideTiming({ slide, onDesign, onEntry }: {
	slide: SlideDraft;
	onDesign: (change: Partial<PresentationSlideView>) => void;
	onEntry: (change: Partial<PlaylistEntry>) => void;
}) {
	const transition = slide.entry.transition ?? "cut";
	return <div className="pixel-slide-timing">
		<TextField label="Slide name" value={slide.design.name} maxLength={120}
			onChange={(event) => onDesign({ name: event.target.value })} />
		<ColorField label="Background" value={slide.design.background} onChange={(background) => onDesign({ background })} />
		<SecondsField label="Hold (s)" millis={slide.entry.holdMillis ?? DEFAULT_HOLD_MILLIS}
			min={0.1} showStepButtons={false} onChange={(holdMillis) => onEntry({ holdMillis })} />
		<SelectField label="Transition to next slide" ariaLabel="Transition to next slide" value={transition} options={TRANSITIONS}
			onChange={(value) => onEntry({ transition: value as PlaylistTransitionView })} />
		{transition !== "cut" && <SecondsField label="Transition (s)" millis={slide.entry.fadeMillis || DEFAULT_TRANSITION_MILLIS}
			min={0.1} showStepButtons={false} onChange={(fadeMillis) => onEntry({ fadeMillis })} />}
	</div>;
}

function PresentationLayers({ layers, layerCount, onChange }: {
	layers: [number, number];
	layerCount: number;
	onChange: (layers: [number, number]) => void;
}) {
	const options = Array.from({ length: layerCount }, (_, index) => ({
		value: String(index + 1), label: `Layer ${index + 1}`,
	}));
	return <details className="pixel-presentation-layers">
		<summary>Playback layers</summary>
		<div className="pixel-slide-geometry">
			<SelectField label="First playback layer" ariaLabel="First playback layer" value={String(layers[0])} options={options}
				onChange={(value) => onChange([Number(value), layers[1]])} />
			<SelectField label="Second playback layer" ariaLabel="Second playback layer" value={String(layers[1])} options={options}
				onChange={(value) => onChange([layers[0], Number(value)])} />
		</div>
		{layers[0] === layers[1] && <p role="status">Choose two different playback layers.</p>}
	</details>;
}
