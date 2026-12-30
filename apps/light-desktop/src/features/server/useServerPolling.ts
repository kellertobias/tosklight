import { formatErrorDetails } from "@tosklight/ui";
import { useEffect } from "react";
import { retainEquivalent } from "./pollingEquivalence";
import type { ServerState } from "./useServerState";

function useMediaPreviewCleanup(state: ServerState) {
	const { bootstrap, mediaPreviewUrlsRef, setMediaPreviewUrls } = state;
	useEffect(
		() => () => {
			for (const url of Object.values(mediaPreviewUrlsRef.current))
				URL.revokeObjectURL(url);
		},
		[mediaPreviewUrlsRef],
	);
	useEffect(() => {
		for (const url of Object.values(mediaPreviewUrlsRef.current))
			URL.revokeObjectURL(url);
		mediaPreviewUrlsRef.current = {};
		setMediaPreviewUrls({});
	}, [bootstrap?.active_show?.id, mediaPreviewUrlsRef, setMediaPreviewUrls]);
}

function useDeskLockPolling(state: ServerState) {
	const { api, session, deskLockStore } = state;
	useEffect(() => {
		if (!session) return;
		const controller = new AbortController();
		let pending = false;
		const refresh = async () => {
			if (pending) return;
			pending = true;
			try {
				await deskLockStore.poll(
					revision => api.desk.deskLockIfChanged(revision, controller.signal),
					controller.signal,
				);
			} catch {
				// Keep the last authoritative state until a later refresh succeeds.
			} finally {
				pending = false;
			}
		};
		void refresh();
		const timer = window.setInterval(refresh, 500);
		return () => {
			controller.abort();
			window.clearInterval(timer);
		};
	}, [api, session, deskLockStore]);
}

function useHighlightHydration(state: ServerState) {
	const {
		api,
		session,
		highlightEpoch,
		highlightErrorSticky,
		highlightWrite,
		setHighlight,
		setHighlightError,
	} = state;
	useEffect(() => {
		if (!session) {
			highlightEpoch.current += 1;
			highlightErrorSticky.current = false;
			setHighlight(null);
			setHighlightError(null);
			return;
		}
		let cancelled = false;
		const request = ++highlightEpoch.current;
		void highlightWrite.current
			.catch(() => undefined)
			.then(() => api.mediaOutput.highlight())
			.then((next) => {
				if (cancelled || request !== highlightEpoch.current) return;
				setHighlight((current) => retainEquivalent(current, next));
				if (!highlightErrorSticky.current) setHighlightError(null);
			})
			.catch((reason) => {
				if (!cancelled && request === highlightEpoch.current)
					setHighlightError(
						formatErrorDetails(reason),
					);
			});
		return () => {
			cancelled = true;
		};
	}, [
		api,
		session,
		highlightEpoch,
		highlightErrorSticky,
		highlightWrite,
		setHighlight,
		setHighlightError,
	]);
}

function useMatterPolling(state: ServerState) {
	const { api, configuration, session, setMatter } = state;
	useEffect(() => {
		if (!session || !configuration?.matter_enabled) return;
		let cancelled = false;
		const poll = () =>
			void api.desk
				.matterStatus()
				.then(
					(next) =>
						!cancelled &&
						setMatter((current) => retainEquivalent(current, next)),
				)
				.catch(() => undefined);
		poll();
		const timer = window.setInterval(poll, 1_000);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [api, configuration?.matter_enabled, session, setMatter]);
}

export function useServerPolling(state: ServerState) {
	useMediaPreviewCleanup(state);
	useDeskLockPolling(state);
	useHighlightHydration(state);
	useMatterPolling(state);
}
