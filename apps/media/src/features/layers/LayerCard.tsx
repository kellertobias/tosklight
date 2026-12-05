import { ErrorAlert } from "@tosklight/ui";
// One layer's controls.

import { Button } from "@tosklight/ui/controls";
import { FaderValueInput } from "@tosklight/ui/faders";
import { addressLabel } from "../../entities/catalog";
import { layerName, percent, sourceBadge } from "../../entities/output";
import { sourceLabel } from "../../entities/sourceLabel";
import type {
	CatalogView,
	LayerView,
	OutputView,
	TextSlotView,
	UpdateLayer,
	VisualizerView,
} from "../../shared/api/generated/media-wire";
import { MediaPicker } from "./MediaPicker";

export interface LayerCardProps {
	output: OutputView;
	layer: LayerView;
	catalog: CatalogView | undefined;
	text?: TextSlotView[];
	visualizers?: VisualizerView[];
	/** True while a desk owns the output; every write control is disabled, not hidden. */
	readOnly: boolean;
	onChange: (change: UpdateLayer) => void;
	onReset: () => void;
}

/// What the layer's mask is doing, in the terms an operator would use at the desk.
///
/// "Selected but faded out" and "nothing selected" look the same on screen and are different
/// problems, so they read differently here.
function maskSummary(layer: LayerView): string {
	const { mask } = layer;
	if (mask.address.class === "blank") return "none";
	const address = addressLabel(mask.address.folder, mask.address.file);
	const how = `${mask.source}${mask.invert ? ", inverted" : ""}`;
	if (!mask.active) return `${address} · faded out`;
	return `${address} · ${percent(mask.opacity)} · ${how}`;
}

export function LayerCard({
	output,
	layer,
	catalog,
	text,
	visualizers,
	readOnly,
	onChange,
	onReset,
}: LayerCardProps) {
	const badge = sourceBadge(layer.sourceStatus);
	const label = sourceLabel(layer.address, catalog, text, visualizers);
	const dimmerId = `${output.id}-layer-${layer.index}-dimmer`;

	return (
		<article className="media-layer-card" aria-label={layerName(layer)}>
			<header>
				<h3>{layerName(layer)}</h3>
				<span className={`media-badge is-${badge.tone}`}>{badge.label}</span>
			</header>

			<p className="media-layer-source">
				{label}
				{layer.drawing ? "" : " · not drawing"}
			</p>
			{badge.detail && (
				<ErrorAlert as="p" className="media-state is-error" role="alert">
					{badge.detail}
				</ErrorAlert>
			)}

			<MediaPicker
				catalog={catalog}
				folder={layer.address.folder}
				file={layer.address.file}
				disabled={readOnly}
				onSelect={onChange}
			/>

			<div className="media-layer-dimmer">
				<label htmlFor={dimmerId}>Dimmer</label>
				<FaderValueInput
					id={dimmerId}
					min={0}
					max={100}
					step={1}
					value={Math.round(layer.dimmer * 100)}
					disabled={readOnly}
					exactInput={{
						label: "Dimmer",
						unit: "%",
						onCommit: (value) => onChange({ dimmer: value / 100 }),
					}}
					onChange={(event) =>
						onChange({ dimmer: Number(event.target.value) / 100 })
					}
				/>
				<output htmlFor={dimmerId}>{percent(layer.dimmer)}</output>
			</div>

			<dl className="media-layer-facts">
				<dt>Play mode</dt>
				<dd>{layer.playMode}</dd>
				<dt>Mask</dt>
				<dd>{maskSummary(layer)}</dd>
				<dt>Scale</dt>
				<dd>
					{layer.scaleX.toFixed(2)} × {layer.scaleY.toFixed(2)}
				</dd>
				<dt>Rotation</dt>
				<dd>{layer.rotation.toFixed(1)}°</dd>
			</dl>

			<Button onClick={onReset} disabled={readOnly}>
				Restart media
			</Button>
		</article>
	);
}
