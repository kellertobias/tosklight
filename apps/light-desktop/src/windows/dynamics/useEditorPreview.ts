import { useEffect, useRef, useState } from "react";
import { formatErrorDetails } from "@tosklight/ui";
import type { DynamicsApiClient } from "../../api/client/dynamics";
import type { ShowObject } from "../../features/showObjects/contracts";

export interface PreviewOutput {
	api: DynamicsApiClient;
	showId: string;
	enabled: boolean;
	live: boolean;
}

// Only an explicit press can start output. Changing show, leaving Preload or
// reconnecting must never promote a local animation to a live audition.
export function useEditorPreview(
	dynamic: ShowObject<"dynamic">,
	selection: readonly string[],
	output?: PreviewOutput,
) {
	const [preview, setPreview] = useState<{
		id: string;
		api?: DynamicsApiClient;
		live: boolean;
		showId?: string;
		dynamicId: string;
	} | null>(null);
	const [error, setError] = useState<string | null>(null);
	const hasTarget =
		dynamic.body.target_binding.type !== "targetless" || selection.length > 0;
	const canOutput = Boolean(output?.enabled && output.live && hasTarget);
	const api = output?.api;
	const showId = output?.showId;
	const enabled = output?.enabled ?? true;
	const current =
		preview &&
		enabled &&
		preview.dynamicId === dynamic.id &&
		preview.showId === showId &&
		(!preview.live || (canOutput && preview.api === api));
	const renew = useRef<(() => void) | null>(null);
	const selectionKey = selection.join(",");
	useEffect(() => {
		renew.current?.();
	}, [dynamic.revision, selectionKey]);
	useEffect(() => {
		if (!preview) return;
		if (!current) {
			setPreview(null);
			return;
		}
		if (!preview.live || !api || !showId) return;
		const { id, dynamicId } = preview;
		let closed = false;
		let pending = false;
		const send = async (operation: "start" | "renew") => {
			if (pending || closed) return;
			pending = true;
			try {
				const active = await api.preview(showId, dynamicId, id, operation);
				if (!closed && !active) setPreview(null);
			} catch (reason) {
				if (!closed) {
					setPreview(null);
					setError(formatErrorDetails(reason));
				}
			} finally {
				pending = false;
			}
		};
		void send("start");
		const refresh = () => void send("renew");
		renew.current = refresh;
		const timer = window.setInterval(refresh, 1000);
		return () => {
			closed = true;
			renew.current = null;
			window.clearInterval(timer);
			// The server also expires the audition if this socket has disappeared.
			void api.preview(showId, dynamicId, id, "stop").catch(() => {});
		};
	}, [api, current, preview, showId]);
	return {
		previewing: Boolean(current),
		live: preview ? preview.live && Boolean(current) : canOutput,
		error,
		toggle: () => {
			setError(null);
			setPreview(
				preview
					? null
					: {
							id: crypto.randomUUID(),
							api,
							live: canOutput,
							dynamicId: dynamic.id,
							showId,
						},
			);
		},
	};
}
