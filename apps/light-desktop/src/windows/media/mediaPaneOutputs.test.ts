import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MediaServerFixture } from "../../api/types";
import { buildMediaPaneModel } from "./buildMediaPaneModel";
import { EMPTY_MEDIA_INSPECTION, useMediaPaneData } from "./useMediaPaneData";

const outputs = ["output-a", "output-b"];
const servers: MediaServerFixture[] = outputs.map((output_binding, index) => ({
	fixture_id: String(1001 + index),
	name: "Pixel",
	native_action: "tosklight_media_v2",
	output_binding,
	endpoint: { protocol: "citp", ip_address: "127.0.0.1", port: 4809 },
	layers: [{ fixture_id: output_binding + "/first", head_index: 7 }],
	status: { online: true, last_success: null, last_error: null },
}));

const sharedInspection = {
	...EMPTY_MEDIA_INSPECTION,
	capabilities: { ...EMPTY_MEDIA_INSPECTION.capabilities, native_outputs: outputs },
	preview_sources: outputs.flatMap((name, physical_output) =>
		[null, 0].map((layer, index) => ({
			id: 700 + physical_output * 50 + index,
			name, physical_output, layer,
			width: physical_output ? 1536 : 1280, height: 512,
		})),
	),
	layers: outputs.map((name, physical_output) => ({
		layer: 0, physical_output, folder: physical_output + 1,
		file: 20 + physical_output, name, position_frames: 0, length_frames: 500,
		fps: 25, flags: physical_output ? 4 : 8,
	})),
};

function show(server: MediaServerFixture, active = outputs, inspectionError: string | null = null) {
	return buildMediaPaneModel({
		inspection: {
			...sharedInspection,
			capabilities: { ...sharedInspection.capabilities, native_outputs: active },
		},
		inspectionError,
		servers, selectedServer: server, selectedServerId: server.fixture_id,
		selectedLayerId: server.layers[0].fixture_id,
		browserMode: "media", selectedControlSectionId: "playback", mainSectionId: "content",
		rightPaneVisible: false, draftFolderId: "0", draftFileId: null,
		thumbnailUrls: {}, liveProgrammer: undefined,
		previewUrls: Object.fromEntries(sharedInspection.preview_sources.map(({id}) =>
			[server.fixture_id + ":" + id, "blob:" + id])),
	});
}

describe("Pixel outputs sharing a CITP endpoint", () => {
	it("keeps the composite, isolated picture, status and selected source on the patched output", () => {
		const second = show(servers[1]);
		expect(second.preview).toMatchObject({ kind: "ready", imageSrc: "blob:750", outputSize: {width: 1536} });
		expect(second.layers[0]).toMatchObject({
			name: "output-b", thumbnailSrc: "blob:751", statusLabel: "Loading",
			liveSourceLabel: "Folder 2 · File 21",
		});
		expect(second.liveSelection).toMatchObject({ folderId: "2", fileId: "21" });
		expect(show(servers[0]).layers[0]).toMatchObject({ name: "output-a", status: "failed", thumbnailSrc: "blob:701" });
		expect(show({...servers[1],output_binding:"OUTPUT-B"}).preview).toEqual(second.preview);
	});

	it("only polls the selected output and initializes its draft when switching fixtures", async () => {
		const refreshPreview = vi.fn().mockResolvedValue(true);
		const inspect = vi.fn().mockResolvedValue(sharedInspection);
		const hook = renderHook(
			(server: MediaServerFixture) =>
				useMediaPaneData({
					active: true,
					server,
					layerId: server.layers[0].fixture_id,
					inspect,
					refreshPreview,
					refreshThumbnails: undefined,
					loadThumbnail: undefined,
				}),
			{ initialProps: servers[1] },
		);
		await waitFor(() => expect(hook.result.current.draftFolderId).toBe("2"));
		expect(refreshPreview.mock.calls).toEqual([["1002", 750], ["1002", 751]]);
		refreshPreview.mockClear();
		hook.rerender(servers[0]);
		await waitFor(() => expect(hook.result.current.draftFolderId).toBe("1"));
		expect(refreshPreview.mock.calls).toEqual([["1001", 700], ["1001", 701]]);
		hook.unmount();
	});

	it("never substitutes the first output when the binding disappears or the endpoint disconnects", () => {
		const missing = show(servers[1], [outputs[0]]);
		expect(missing.preview).toMatchObject({ kind: "unsupported", detail: expect.stringMatching(/refresh discovery/i) });
		expect(missing.layers[0].thumbnailSrc).toBeUndefined();
		expect(missing.liveSelection.folderId).toBeNull();
		const offline = show(servers[1], [], "Connection refused");
		expect(offline.preview).toMatchObject({ kind: "offline", detail: "Connection refused" });
		expect(offline.layers[0].thumbnailSrc).toBeUndefined();
		expect(show(servers[1]).preview).toMatchObject({ imageSrc: "blob:750" });
	});

	it("keeps the advertised fallback for unbound Pixel and generic CITP fixtures", () => {
		for (const server of [{...servers[1],output_binding:"default"}, {...servers[1],native_action:null,output_binding:null}]) {
			expect(show(server, []).preview).toMatchObject({ imageSrc: "blob:700" });
		}
	});
});
