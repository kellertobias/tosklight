import { type RefObject, useCallback, useEffect, useMemo, useState } from "react";
import type { SpeedGroupId } from "../../api/types";
import {
	type AudioInputDevice,
	enumerateAudioInputs,
	type MicrophonePermission,
	microphonePermission,
} from "./soundToLightAnalyzer";
import {
	type SoundGroupMap,
	soundDeviceStorageKey,
	speedGroupIds,
} from "./soundToLightModel";

const selectionChanged = "light:sound-input-changed";

function browserLocalStorage(): Storage | null {
	const storage = globalThis.localStorage;
	return storage &&
		typeof storage.getItem === "function" &&
		typeof storage.setItem === "function"
		? storage
		: null;
}

export function useSoundDeviceSelection(
	deskId: string | null,
	mounted: RefObject<boolean>,
	enabled = true,
) {
	const [devices, setDevices] = useState<AudioInputDevice[]>([]);
	const key = enabled && deskId ? soundDeviceStorageKey(deskId) : null;
	const [selection, setSelection] = useState({ key, value: "" });
	const deviceId = key && selection.key === key ? selection.value : "";
	const deviceIds = useMemo<SoundGroupMap<string>>(
		() => deviceId
			? Object.fromEntries(speedGroupIds.map((group) => [group, deviceId]))
			: {},
		[deviceId],
	);
	const [permission, setPermission] = useState<MicrophonePermission>("unknown");

	const refreshInputs = useCallback(async () => {
		if (!enabled) return;
		const [nextPermission, nextDevices] = await Promise.all([
			microphonePermission(),
			enumerateAudioInputs().catch(() => []),
		]);
		if (!mounted.current) return;
		setPermission(nextPermission);
		setDevices(nextDevices);
	}, [enabled, mounted]);

	useEffect(() => {
		if (!enabled) return;
		void refreshInputs();
		const changed = () => void refreshInputs();
		navigator.mediaDevices?.addEventListener?.("devicechange", changed);
		return () =>
			navigator.mediaDevices?.removeEventListener?.("devicechange", changed);
	}, [enabled, refreshInputs]);

	useEffect(() => {
		if (!key || !deskId) return;
		const storage = browserLocalStorage();
		const legacyKeys = speedGroupIds.map((group) => soundDeviceStorageKey(deskId, group));
		if (storage && storage.getItem(key) == null) {
			const previous = legacyKeys.map((name) => storage.getItem(name)).find(Boolean);
			if (previous) storage.setItem(key, previous);
		}
		// Once migrated, clearing the desk input must not resurrect an old group input.
		for (const name of legacyKeys) storage?.removeItem(name);
		const read = () => setSelection({ key, value: storage?.getItem(key) ?? "" });
		const otherWindow = (event: StorageEvent) => {
			if (event.key === key || event.key === null) read();
		};
		// Storage events only reach other windows. Setup and the playback bank can
		// also be mounted independently in a single window.
		const sameWindow = (event: Event) => {
			const detail = (event as CustomEvent<{ key: string; value: string }>).detail;
			if (detail.key === key) setSelection(detail);
		};
		read();
		window.addEventListener("storage", otherWindow);
		window.addEventListener(selectionChanged, sameWindow);
		return () => {
			window.removeEventListener("storage", otherWindow);
			window.removeEventListener(selectionChanged, sameWindow);
		};
	}, [deskId, key]);

	const setDeskDevice = useCallback(
		(nextDeviceId: string) => {
			if (!key) return;
			const storage = browserLocalStorage();
			if (nextDeviceId) storage?.setItem(key, nextDeviceId);
			else storage?.removeItem(key);
			window.dispatchEvent(new CustomEvent(selectionChanged, {
				detail: { key, value: nextDeviceId },
			}));
		},
		[key],
	);
	const setDevice = useCallback(
		(_group: SpeedGroupId, nextDeviceId: string) =>
			setDeskDevice(nextDeviceId),
		[setDeskDevice],
	);

	return {
		devices,
		deviceId,
		deviceIds,
		permission,
		setPermission,
		refreshInputs,
		setDevice,
		setDeskDevice,
	};
}
