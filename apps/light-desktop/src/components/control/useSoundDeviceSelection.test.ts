import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { soundDeviceStorageKey } from "./soundToLightModel";
import { useSoundDeviceSelection } from "./useSoundDeviceSelection";

const mounted = { current: true };
const selection = (desk: string) => renderHook(() => useSoundDeviceSelection(desk, mounted));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("retunes mounted Speed Groups immediately when Setup changes or clears the local input", () => {
	const values = new Map<string, string>([[soundDeviceStorageKey("desk", "B"), "legacy"]]);
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => values.set(key, value),
		removeItem: (key: string) => values.delete(key),
	});
	const playback = selection("desk");
	const setup = selection("desk");
	const other = selection("another");
	expect(playback.result.current.deviceId).toBe("legacy");
	act(() => setup.result.current.setDeskDevice("mic-2"));
	expect(playback.result.current.deviceIds).toEqual({
		A: "mic-2", B: "mic-2", C: "mic-2", D: "mic-2", E: "mic-2",
	});
	expect(other.result.current.deviceId).toBe("");
	const key = soundDeviceStorageKey("desk");
	values.set(key, "default");
	act(() => window.dispatchEvent(new StorageEvent("storage", { key })));
	expect(playback.result.current.deviceId).toBe("default");
	act(() => playback.result.current.setDeskDevice(""));
	expect(setup.result.current.deviceIds).toEqual({});
	expect(selection("desk").result.current.deviceId).toBe("");
});
