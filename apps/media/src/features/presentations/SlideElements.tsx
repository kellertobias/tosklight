import { Button, NumberField, SelectField, SwitchField, TextAreaField } from "@tosklight/ui/controls";
import { AssetPicker } from "../automation/AutomationShared";
import type { CatalogView, PresentationElementView } from "../../shared/api/generated/media-wire";
import { ELEMENT_TYPES, FONTS, SLIDE_HEIGHT, SLIDE_WIDTH } from "./model";

type ElementPatch = Partial<PresentationElementView>;

export function elementName(element: PresentationElementView) {
	return ELEMENT_TYPES.find(({ kind }) => element.kind === kind)?.label ?? "Object";
}

export function SlideElements({
	elements, selected, catalog, onSelect, onEdit, onRemove, onMove,
}: {
	elements: PresentationElementView[];
	selected: PresentationElementView | undefined;
	catalog: CatalogView | undefined;
	onSelect: (id: string) => void;
	onEdit: (change: ElementPatch) => void;
	onRemove: () => void;
	onMove: (offset: number) => void;
}) {
	const index = elements.findIndex(({ id }) => id === selected?.id);
	return <aside className="pixel-slide-inspector" aria-label="Slide objects">
		<h3>Objects</h3>
		{elements.length ? <div className="pixel-slide-object-list">
			{elements.map((element, itemIndex) => <Button
				key={element.id} contentAlign="left" active={selected?.id === element.id} aria-pressed={selected?.id === element.id}
				aria-label={`Select ${elementName(element)} ${itemIndex + 1}`}
				onClick={() => onSelect(element.id)}
			>{elementName(element)}{element.kind === "text" && element.text && ` · ${element.text.slice(0, 30)}`}</Button>)}
		</div> : <p className="media-settings-note">Add a shape, image, line or text to the slide.</p>}
		{selected && <div className="pixel-slide-object-properties">
			<ElementProperties element={selected} catalog={catalog} onEdit={onEdit} />
			<div className="pixel-row-actions">
				<Button size="compact" disabled={index < 1} onClick={() => onMove(-1)}>Send back</Button>
				<Button size="compact" disabled={index === elements.length - 1} onClick={() => onMove(1)}>Bring forward</Button>
				<Button size="compact" variant="danger" onClick={onRemove}>Remove object</Button>
			</div>
		</div>}
	</aside>;
}

function ElementProperties({ element, catalog, onEdit }: {
	element: PresentationElementView;
	catalog: CatalogView | undefined;
	onEdit: (change: ElementPatch) => void;
}) {
	const line = element.kind === "line";
	const imageCatalog = catalog && {
		...catalog,
		folders: catalog.folders.map((folder) => ({
			...folder, items: folder.items.filter((item) => item.kind === "image"),
		})),
	};
	return <>
		<h4>{elementName(element)} properties</h4>
		{element.kind === "text" && <>
			<TextAreaField label="Text" value={element.text ?? ""} maxLength={4000} rows={2}
				onChange={(event) => onEdit({ text: event.target.value })} />
			<SelectField label="Font" ariaLabel="Font" value={element.fontFamily ?? "system-ui"} options={FONTS}
				onChange={(fontFamily) => onEdit({ fontFamily })} />
			<NumberField label="Font size" value={element.fontSize ?? 88} min={1} max={SLIDE_HEIGHT} showStepButtons={false}
				onChange={(event) => onEdit({ fontSize: numberInRange(event.target.value, 1, SLIDE_HEIGHT) })} />
		</>}
		{element.kind === "image" && <AssetPicker label="Image source" catalog={imageCatalog}
			assetId={element.imageAssetId ?? null} onChange={(imageAssetId) => onEdit({ imageAssetId })} />}
		<div className="pixel-slide-geometry">
			<NumberField label="X" min={-SLIDE_WIDTH} max={SLIDE_WIDTH} value={element.x} showStepButtons={false}
				onChange={(event) => onEdit({ x: numberInRange(event.target.value, -SLIDE_WIDTH, SLIDE_WIDTH) })} />
			<NumberField label="Y" min={-SLIDE_HEIGHT} max={SLIDE_HEIGHT} value={element.y} showStepButtons={false}
				onChange={(event) => onEdit({ y: numberInRange(event.target.value, -SLIDE_HEIGHT, SLIDE_HEIGHT) })} />
			<NumberField label={line ? "Horizontal length" : "Width"} min={0} max={SLIDE_WIDTH} value={element.width} showStepButtons={false}
				onChange={(event) => onEdit({ width: numberInRange(event.target.value, 0, SLIDE_WIDTH) })} />
			<NumberField label={line ? "Vertical length" : "Height"} min={0} max={SLIDE_HEIGHT} value={element.height} showStepButtons={false}
				onChange={(event) => onEdit({ height: numberInRange(event.target.value, 0, SLIDE_HEIGHT) })} />
		</div>
		{!line && <PaintToggle label={element.kind === "text" ? "Text fill" : "Fill"}
			value={element.fill ?? null} onChange={(fill) => onEdit({ fill })} />}
		<PaintToggle label={line ? "Line color" : "Outline"} value={element.stroke ?? null}
			onChange={(stroke) => onEdit({ stroke })} fixed={line} />
		<NumberField label={line ? "Line width" : "Outline width"} value={element.strokeWidth}
			min={1} max={200} disabled={!element.stroke} showStepButtons={false}
			onChange={(event) => onEdit({ strokeWidth: numberInRange(event.target.value, 1, 200) })} />
	</>;
}

function numberInRange(value: string, min: number, max: number) {
	return Math.max(min, Math.min(max, Number(value) || 0));
}

function PaintToggle({ label, value, onChange, fixed = false }: {
	label: string;
	value: string | null;
	onChange: (value: string | null) => void;
	fixed?: boolean;
}) {
	return <div className="pixel-slide-paint">
		{!fixed && <SwitchField label={label} checked={value !== null}
			onChange={(event) => onChange(event.target.checked ? "#ffffff" : null)} />}
		<ColorField label={fixed ? label : `${label} color`} value={value ?? "#ffffff"}
			disabled={!fixed && !value} onChange={onChange} />
	</div>;
}

export function ColorField({ label, value, onChange, disabled }: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
}) {
	const color = /^#[\da-f]{6}/i.test(value) ? value.slice(0, 7) :
		/^#[\da-f]{3}/i.test(value) ? `#${value.slice(1, 4).split("").map((part) => part + part).join("")}` : "#ffffff";
	return <label className="pixel-slide-color"><span>{label}</span>
		<input type="color" value={color} disabled={disabled}
			onChange={(event) => onChange(event.target.value)} />
	</label>;
}
