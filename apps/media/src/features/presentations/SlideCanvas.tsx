import { type PointerEvent, useEffect, useRef, useState } from "react";
import type { CatalogView, PresentationElementView, PresentationSlideView } from "../../shared/api/generated/media-wire";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "./model";
import { drawSlide, slideImages } from "./render";

type Point = { x: number; y: number };
type Drag = { pointer: number; id: string; topLeft: Point; start: Point };

function coordinates(event: PointerEvent<HTMLCanvasElement>): Point {
	const rect = event.currentTarget.getBoundingClientRect();
	return {
		x: (event.clientX - rect.left) * SLIDE_WIDTH / rect.width,
		y: (event.clientY - rect.top) * SLIDE_HEIGHT / rect.height,
	};
}

function contains(element: PresentationElementView, point: Point) {
	const { x, y, width, height, kind, strokeWidth } = element;
	if (kind === "line") {
		const lengthSquared = width * width + height * height;
		const ratio = lengthSquared === 0 ? 0 : ((point.x - x) * width + (point.y - y) * height) / lengthSquared;
		const t = Math.max(0, Math.min(1, ratio));
		return Math.hypot(point.x - x - t * width, point.y - y - t * height) <= Math.max(16, strokeWidth / 2);
	}
	return point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height;
}

export function SlideCanvas({
	slide, catalog, selected, onSelect, onMove, busy,
}: {
	slide: PresentationSlideView;
	catalog: CatalogView | undefined;
	selected: PresentationElementView | undefined;
	onSelect: (id: string | null) => void;
	onMove: (id: string, point: Point) => void;
	busy: boolean;
}) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const drag = useRef<Drag | null>(null);
	const [pictures, setPictures] = useState<ReadonlyMap<string, HTMLImageElement>>(new Map());
	const [error, setError] = useState<string | null>(null);
	const imageIds = slide.elements.map((element) => element.imageAssetId).filter(Boolean).join(",");
	const latest = useRef(slide);
	latest.current = slide;
	useEffect(() => {
		let cancelled = false;
		setError(null);
		if (!catalog && imageIds) return;
		void slideImages(latest.current, catalog).then(
			(images) => { if (!cancelled) setPictures(images); },
			(reason: unknown) => {
				if (cancelled) return;
				setPictures(new Map());
				setError(reason instanceof Error ? reason.message : "The slide images could not be loaded.");
			},
		);
		return () => { cancelled = true; };
	}, [catalog, imageIds]);
	useEffect(() => {
		if (canvas.current) drawSlide(canvas.current, slide, pictures);
	}, [slide, pictures]);

	function begin(event: PointerEvent<HTMLCanvasElement>) {
		if (busy || event.button !== 0) return;
		const start = coordinates(event);
		const element = [...slide.elements].reverse().find((candidate) => contains(candidate, start));
		onSelect(element?.id ?? null);
		if (!element) return;
		drag.current = {
			pointer: event.pointerId, id: element.id, start,
			topLeft: { x: element.x, y: element.y },
		};
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	function move(event: PointerEvent<HTMLCanvasElement>) {
		const current = drag.current;
		if (busy || !current || current.pointer !== event.pointerId) return;
		const point = coordinates(event);
		const x = current.topLeft.x + point.x - current.start.x;
		const y = current.topLeft.y + point.y - current.start.y;
		onMove(current.id, {
			x: Math.round(Math.max(-SLIDE_WIDTH, Math.min(x, SLIDE_WIDTH))),
			y: Math.round(Math.max(-SLIDE_HEIGHT, Math.min(y, SLIDE_HEIGHT))),
		});
	}

	return <>
		<div className="pixel-slide-canvas">
			<canvas ref={canvas} width={SLIDE_WIDTH} height={SLIDE_HEIGHT} role="img"
				aria-label={`Slide preview: ${slide.name}`}
				onPointerDown={begin} onPointerMove={move}
				onLostPointerCapture={() => { drag.current = null; }} />
			{selected && <div className="pixel-slide-selection" aria-hidden="true" style={{
				left: `${Math.min(selected.x, selected.x + selected.width) / SLIDE_WIDTH * 100}%`,
				top: `${Math.min(selected.y, selected.y + selected.height) / SLIDE_HEIGHT * 100}%`,
				width: `${Math.abs(selected.width) / SLIDE_WIDTH * 100}%`,
				height: `${Math.abs(selected.height) / SLIDE_HEIGHT * 100}%`,
			}} />}
		</div>
		{error && <p className="media-settings-note" role="alert">{error}</p>}
	</>;
}
