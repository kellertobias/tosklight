import { findAsset } from "../automation/AutomationShared";
import { api } from "../../shared/api/client";
import type {
	CatalogView,
	PresentationElementView,
	PresentationSlideView,
} from "../../shared/api/generated/media-wire";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "./model";

export function imageUrl(catalog: CatalogView | undefined, id: string | null) {
	const asset = findAsset(catalog, id);
	if (!asset || asset.folder.folder < 1 || asset.folder.folder > 199 ||
		asset.item.kind !== "image" || asset.item.enabled === false)
		return null;
	return api.previewUrl(asset.folder.folder, asset.item.file, 0);
}

function lineWrap(context: CanvasRenderingContext2D, text: string, width: number) {
	return text.split("\n").flatMap((paragraph) => {
		const lines: string[] = [];
		let line = "";
		for (const word of paragraph.split(/\s+/)) {
			const joined = line ? `${line} ${word}` : word;
			if (line && context.measureText(joined).width > width) {
				lines.push(line);
				line = word;
			} else line = joined;
		}
		return [...lines, line];
	});
}

function drawText(context: CanvasRenderingContext2D, element: PresentationElementView) {
	const { x, y, width, height, fill, stroke, strokeWidth } = element;
	const size = element.fontSize ?? 88;
	context.font = `${size}px ${element.fontFamily ?? "system-ui"}`;
	context.textBaseline = "top";
	const lines = lineWrap(context, element.text ?? "", width);
	context.beginPath();
	context.rect(x, y, width, height);
	context.clip();
	lines.forEach((line, index) => {
		const top = y + index * size * 1.16;
		if (stroke && strokeWidth > 0) context.strokeText(line, x, top);
		if (fill) context.fillText(line, x, top);
	});
}

function drawImage(
	context: CanvasRenderingContext2D,
	element: PresentationElementView,
	image: HTMLImageElement | undefined,
) {
	const { x, y, width, height } = element;
	if (element.fill) context.fillRect(x, y, width, height);
	if (image) {
		const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
		const fittedWidth = image.naturalWidth * scale;
		const fittedHeight = image.naturalHeight * scale;
		context.drawImage(
			image, x + (width - fittedWidth) / 2, y + (height - fittedHeight) / 2,
			fittedWidth, fittedHeight,
		);
	}
	if (element.stroke && element.strokeWidth > 0) context.strokeRect(x, y, width, height);
}

function drawElement(
	context: CanvasRenderingContext2D,
	element: PresentationElementView,
	images: ReadonlyMap<string, HTMLImageElement>,
) {
	const { kind, x, y, width, height, fill, stroke, strokeWidth } = element;
	context.save();
	context.lineWidth = Math.max(1, strokeWidth);
	context.lineJoin = "round";
	context.lineCap = "round";
	if (fill) context.fillStyle = fill;
	if (stroke) context.strokeStyle = stroke;
	if (kind === "text") drawText(context, element);
	else if (kind === "image") drawImage(context, element, images.get(element.imageAssetId ?? ""));
	else {
		context.beginPath();
		if (kind === "line") {
			context.moveTo(x, y);
			context.lineTo(x + width, y + height);
		} else if (kind === "circle") {
			context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
		} else context.rect(x, y, width, height);
		if (fill && kind !== "line") context.fill();
		if (stroke && strokeWidth > 0) context.stroke();
	}
	context.restore();
}

export function drawSlide(
	canvas: HTMLCanvasElement,
	slide: PresentationSlideView,
	images: ReadonlyMap<string, HTMLImageElement>,
) {
	const context = canvas.getContext("2d");
	if (!context) throw new Error("The browser cannot render a slide.");
	context.save();
	context.clearRect(0, 0, canvas.width, canvas.height);
	context.scale(canvas.width / SLIDE_WIDTH, canvas.height / SLIDE_HEIGHT);
	context.fillStyle = slide.background;
	context.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
	for (const element of slide.elements) drawElement(context, element, images);
	context.restore();
}

async function loadPicture(url: string) {
	const image = new Image();
	image.src = url;
	await image.decode();
	return image;
}

export async function slideImages(slide: PresentationSlideView, catalog: CatalogView | undefined) {
	const ids = [...new Set(slide.elements
		.filter((element) => element.kind === "image" && element.imageAssetId)
		.map((element) => element.imageAssetId!))];
	const entries = await Promise.all(ids.map(async (id) => {
		const url = imageUrl(catalog, id);
		if (!url) throw new Error(`An image in “${slide.name}” is unavailable. Choose it again from the library.`);
		try {
			return [id, await loadPicture(url)] as const;
		} catch {
			throw new Error(`An image in “${slide.name}” could not be decoded.`);
		}
	}));
	return new Map(entries);
}

export async function renderSlidePng(slide: PresentationSlideView, catalog: CatalogView) {
	if (slide.elements.some((element) => element.kind === "image" && !element.imageAssetId))
		throw new Error(`Choose an image for every image object in “${slide.name}”.`);
	const canvas = document.createElement("canvas");
	canvas.width = SLIDE_WIDTH;
	canvas.height = SLIDE_HEIGHT;
	await document.fonts?.ready;
	drawSlide(canvas, slide, await slideImages(slide, catalog));
	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) resolve(blob);
			else reject(new Error(`Pixel could not render “${slide.name}” as a PNG.`));
		}, "image/png");
	});
}
