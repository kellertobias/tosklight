import { useEffect, useRef } from "react";
import { findAsset } from "../automation/AutomationShared";
import type { Playlist } from "../../shared/api/automation";
import { ApiFailure, api } from "../../shared/api/client";
import { requestId } from "../../shared/api/editing";
import type { CatalogView, ImportJobView, ImportsView } from "../../shared/api/generated/media-wire";
import { useTelemetry } from "../../shared/api/telemetry";
import type { SlideDraft } from "./model";
import { renderSlidePng } from "./render";

type PendingFrame = {
	design: SlideDraft["design"];
	name: string;
	job: { jobId: string; address: { folder: number; file: number } };
};

function sameLook(previous: SlideDraft["design"] | undefined, slide: SlideDraft["design"]) {
	return previous?.background === slide.background &&
		JSON.stringify(previous.elements) === JSON.stringify(slide.elements);
}

function freeAddress(
	catalog: CatalogView,
	imports: ImportsView,
	conflicts: readonly { folder: number; file: number }[],
) {
	const folders = new Map<number, Set<number>>();
	const reserve = (folder: number, file: number) => {
		let taken = folders.get(folder);
		if (!taken) folders.set(folder, taken = new Set());
		taken.add(file);
	};
	for (const folder of catalog.folders)
		for (const item of folder.items) reserve(folder.folder, item.file);
	for (const item of imports.pending) reserve(item.address.folder, item.address.file);
	for (const job of imports.jobs)
		if (job.state === "queued" || job.state === "running")
			reserve(job.address.folder, job.address.file);
	for (const address of conflicts) reserve(address.folder, address.file);
	// Use the last available library slots so publishing does not displace addressed clips.
	for (let folder = 199; folder >= 1; folder--) {
		for (let file = 254; file >= 1; file--)
			if (!folders.get(folder)?.has(file)) return { folder, file };
	}
	throw new ApiFailure("slide-library-full", "Free an address in the media library before saving this presentation.", 409);
}

async function uploadSlide(slide: SlideDraft, png: Blob, catalog: CatalogView) {
	const identity = requestId();
	const name = `Pixel slide ${identity}`;
	const media = new File([png], `${name}.png`, { type: "image/png" });
	const conflicts: { folder: number; file: number }[] = [];
	for (let attempt = 0; attempt < 4; attempt++) {
		const imports = await api.imports();
		const address = freeAddress(attempt === 0 ? catalog : await api.catalog(), imports, conflicts);
		const key = requestId();
		const upload = () => api.uploadLibraryItem(address.folder, address.file, key, name, media);
		try {
			const job = await upload().catch((reason: unknown) => {
				if (reason instanceof ApiFailure && reason.disconnected) return upload();
				throw reason;
			});
			return { design: slide.design, name, job };
		} catch (reason) {
			if (!(reason instanceof ApiFailure) || reason.status !== 409) throw reason;
			conflicts.push(address);
		}
	}
	throw new ApiFailure("slide-library-busy", "The chosen media addresses are busy. Save the presentation again.", 409);
}

function publishedAsset(catalog: CatalogView, name: string) {
	return catalog.folders.filter((folder) => folder.folder >= 1 && folder.folder <= 199)
		.flatMap((folder) => folder.items)
		.find((item) => item.name === name && item.kind === "image" && item.enabled !== false);
}

export function useSlidePublisher(active: boolean) {
	const jobs = useRef<ImportJobView[]>([]);
	const pending = useRef(new Map<string, PendingFrame>());
	const telemetry = useTelemetry(active);
	const mounted = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => { mounted.current = false; };
	}, []);
	useEffect(() => {
		if (telemetry.frame) jobs.current = telemetry.frame.imports;
	}, [telemetry.frame]);

	async function publish(
		slides: SlideDraft[],
		previous: Playlist,
		report: (message: string) => void,
	) {
		let catalog = await api.catalog();
		const entries: SlideDraft["entry"][] = [];
		const previousSlides = new Map(previous.presentation?.slides.map((slide) => [slide.id, slide]));
		for (const [index, slide] of slides.entries()) {
			if (!mounted.current) throw new Error("The presentation editor was closed.");
			const saved = previous.entries.find((entry) => entry.id === slide.design.id);
			const existing = saved && findAsset(catalog, saved.assetId);
			if (saved && existing && existing.folder.folder >= 1 && existing.folder.folder <= 199 &&
				existing.item.kind === "image" && existing.item.enabled !== false &&
				sameLook(previousSlides.get(slide.design.id), slide.design)) {
				entries.push({ ...slide.entry, assetId: saved.assetId });
				continue;
			}
			report(`Rendering slide ${index + 1} of ${slides.length}…`);
			let prepared = pending.current.get(slide.design.id);
			if (!prepared || !sameLook(prepared.design, slide.design)) {
				prepared = await uploadSlide(slide, await renderSlidePng(slide.design, catalog), catalog);
				pending.current.set(slide.design.id, prepared);
			}
			let asset = publishedAsset(catalog, prepared.name);
			if (!asset) {
				const result = await waitForImport(prepared.job.jobId, jobs, mounted);
				if (result.state !== "succeeded") {
					pending.current.delete(slide.design.id);
					throw new Error(result.reason ?? `Pixel could not prepare “${slide.design.name}”.`);
				}
				catalog = await api.catalog();
				asset = publishedAsset(catalog, prepared.name);
			}
			if (!asset) throw new Error(`The rendered image for “${slide.design.name}” is unavailable in the library.`);
			entries.push({ ...slide.entry, assetId: asset.id });
		}
		return entries;
	}
	return { publish, committed: () => pending.current.clear() };
}

async function waitForImport(
	id: string,
	jobs: { current: ImportJobView[] },
	mounted: { current: boolean },
) {
	const initial = (await api.imports()).jobs.find((job) => job.id === id);
	if (isFinished(initial)) return initial;
	const deadline = Date.now() + 120_000;
	while (mounted.current && Date.now() < deadline) {
		const job = jobs.current.find((entry) => entry.id === id);
		if (isFinished(job)) return job;
		await new Promise<void>((resolve) => setTimeout(resolve, 200));
	}
	throw new Error("Pixel has not confirmed the slide import. Save again to check the same import job.");
}

function isFinished(job: ImportJobView | undefined): job is ImportJobView {
	return Boolean(job && ["succeeded", "failed", "cancelled"].includes(job.state));
}
