import { formatErrorDetails } from "@tosklight/ui";
import {
  type Dispatch,
  type MutableRefObject,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  createHttpNativeHardwareBridge,
  type NativeHardwareBridge,
} from "../transport/nativeBridge";
import type { NativeSimulatorBridge } from "../transport/nativeSimulatorBridge";
import { tauriNativeSimulatorBridge } from "../transport/nativeSimulatorBridge";
import type { OscBridge } from "../transport/oscBridge";
import { tauriOscBridge } from "../transport/oscBridge";
import type { LinkAttempt } from "./linkLifecycle";
import type { FeedbackAction } from "./feedbackReducer";
import { feedbackReducer } from "./feedbackReducer";
import { nativeStatusIntervalMs, openLink } from "./linkLifecycle";
import {
  loadControllerSettings,
  type SettingsStorage,
  saveControllerSettings,
} from "./settings";
import type {
  ControllerSettings,
  DeviceStatus,
  FeedbackState,
  HardwareMode,
  LastInput,
  SendControl,
} from "./types";
import { initialFeedbackState } from "./types";

export { nativeStatusIntervalMs };

export interface HardwareController {
  feedback: FeedbackState;
  settings: ControllerSettings;
  /** The mode whose transport is currently running. */
  activeMode: HardwareMode;
  device: DeviceStatus;
  lastInput: LastInput | null;
  /** Why the desk link could not be opened, until the next connect. */
  linkError: string | null;
  updateSettings: (changes: Partial<ControllerSettings>) => void;
  setTopRowVisible: (visible: boolean) => void;
  setMode: (mode: HardwareMode) => Promise<void>;
  connect: () => Promise<void>;
  send: SendControl;
}

interface ControllerDependencies {
  bridge?: OscBridge;
  nativeBridge?: NativeHardwareBridge;
  simulatorBridge?: NativeSimulatorBridge;
  storage?: SettingsStorage;
}

const inactiveDevice: DeviceStatus = { state: "stopped" };
const defaultNativeBridge = createHttpNativeHardwareBridge();

/**
 * Keeps the surface listening to what the desk sends back, so lamps and displays on the
 * wing follow the desk without the operator touching anything. Swapping the transport
 * drops the old subscription; a subscription that only arrives after the swap is closed
 * immediately instead of leaking feedback from the previous link.
 */
function useFeedbackListener(
  bridge: OscBridge,
  dispatch: Dispatch<FeedbackAction>,
  mode: MutableRefObject<HardwareMode>,
): void {
  useEffect(() => {
    let disposed = false;
    let disposeListener: (() => void) | undefined;
    void bridge
      .listenFeedback((message) => {
        if (!disposed && mode.current === "osc")
          dispatch({ type: "feedback-received", feedback: message });
      })
      .then((dispose) => {
        if (disposed) dispose();
        else disposeListener = dispose;
      });
    return () => {
      disposed = true;
      disposeListener?.();
    };
  }, [bridge, dispatch, mode]);
}

export function useHardwareController(
  dependencies: ControllerDependencies = {},
): HardwareController {
  const bridge = dependencies.bridge ?? tauriOscBridge;
  const nativeBridge = dependencies.nativeBridge ?? defaultNativeBridge;
  const simulatorBridge =
    dependencies.simulatorBridge ?? tauriNativeSimulatorBridge;
  const storage = dependencies.storage ?? window.localStorage;
  const [feedback, dispatch] = useReducer(
    feedbackReducer,
    initialFeedbackState,
  );
  const [settings, setSettings] = useState(() =>
    loadControllerSettings(storage),
  );
  const [activeMode, setActiveMode] = useState<HardwareMode>(settings.mode);
  const [device, setDevice] = useState<DeviceStatus>(inactiveDevice);
  const [lastInput, setLastInput] = useState<LastInput | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  // Each connect starts a new generation; work of a superseded one is dropped.
  const generation = useRef(0);
  const activeModeRef = useRef<HardwareMode>(settings.mode);
  const statusTimer = useRef<ReturnType<typeof setInterval> | undefined>(
    undefined,
  );

  useFeedbackListener(bridge, dispatch, activeModeRef);

  const stopStatusPolling = useCallback(() => {
    clearInterval(statusTimer.current);
    statusTimer.current = undefined;
  }, []);

  const connectWith = useCallback(
    async (target: ControllerSettings) => {
      const current = ++generation.current;
      const isCurrent = () => current === generation.current;
      activeModeRef.current = target.mode;
      setActiveMode(target.mode);
      setLastInput(null);
      setLinkError(null);
      setDevice(
        target.mode === "native" ? { state: "starting" } : inactiveDevice,
      );
      dispatch({ type: "connection-requested" });
      await openLink(
        target,
        { bridge, nativeBridge, simulatorBridge, storage },
        {
          isCurrent,
          onFrame: simulatorFeedback(isCurrent, dispatch, setDevice, setLinkError),
          setLinkError,
          setDevice,
          setConnected: () => dispatch({ type: "connection-established" }),
          stopPolling: stopStatusPolling,
          startPolling: (refresh) => {
            statusTimer.current = setInterval(() => {
              void refresh();
            }, nativeStatusIntervalMs);
          },
        },
      );
    },
    [bridge, nativeBridge, simulatorBridge, storage, stopStatusPolling],
  );

  const connect = useCallback(
    () => connectWith(settings),
    [connectWith, settings],
  );

  const setMode = useCallback(
    async (mode: HardwareMode) => {
      if (mode === activeModeRef.current) return;
      const next = { ...settings, mode };
      setSettings(next);
      // The chosen mode is kept for the next launch even if its link fails now.
      saveControllerSettings(storage, next);
      await connectWith(next);
    },
    [connectWith, settings, storage],
  );

  useSimulatorReconnect(activeMode, device, connectWith, settings);

  const initialConnect = useRef(connect);
  useEffect(() => {
    void initialConnect.current();
    return () => {
      generation.current += 1;
      stopStatusPolling();
      void nativeBridge.close().catch(() => undefined);
      void simulatorBridge.close().catch(() => undefined);
    };
  }, [nativeBridge, simulatorBridge, stopStatusPolling]);

  const setTopRowVisible = useCallback(
    (visible: boolean) => {
      setSettings((current) => {
        const next = { ...current, top: visible };
        saveControllerSettings(storage, next);
        return next;
      });
    },
    [storage],
  );

  const updateSettings = useCallback((changes: Partial<ControllerSettings>) => {
    setSettings((current) => ({ ...current, ...changes }));
  }, []);

  const send = useCallback<SendControl>(
    (path, arguments_) => {
      // In Native Hardware mode the attached device is the only input path; an
      // on-screen press would be a second, competing source.
      const mode = activeModeRef.current;
      if (mode === "native") return;
      const current = generation.current;
      setLinkError(null);
      setLastInput((shown) => (shown?.path === path ? shown : { path }));
      void (
        mode === "native-simulator"
          ? simulatorBridge.send(path, arguments_)
          : bridge.send(path, arguments_)
      ).catch((error: unknown) => {
        if (current === generation.current)
          setLinkError(formatErrorDetails(error));
      });
    },
    [bridge, simulatorBridge],
  );

  return {
    feedback,
    settings,
    activeMode,
    device,
    lastInput,
    linkError,
    updateSettings,
    setTopRowVisible,
    setMode,
    connect,
    send,
  };
}


function simulatorFeedback(
  isCurrent: LinkAttempt["isCurrent"],
  dispatch: Dispatch<FeedbackAction>,
  setDevice: LinkAttempt["setDevice"],
  setLinkError: LinkAttempt["setLinkError"],
): LinkAttempt["onFrame"] {
  return (frame) => {
    if (!isCurrent()) return;
    if (frame.type === "error" || frame.type === "disconnected") {
      setLinkError(frame.detail);
      if (frame.type === "disconnected") {
        dispatch({ type: "connection-requested" });
        setDevice({ state: "error", message: frame.detail });
      }
      return;
    }
    if (frame.type === "feedback_delta" && Array.isArray(frame.body?.changes)) {
      const error = frame.body.changes.find(change => change?.value?.value?.error);
      if (error) setLinkError(String(error.value?.value?.text || "Desk rejected this control."));
    }
    dispatch({ type: "native-feedback", frame });
  };
}

function useSimulatorReconnect(
  mode: HardwareMode,
  device: DeviceStatus,
  connectWith: (target: ControllerSettings) => Promise<void>,
  settings: ControllerSettings,
) {
  useEffect(() => {
    if (mode !== "native-simulator" || device.state !== "error") return;
    const retry = setTimeout(() => void connectWith(settings), 2000);
    return () => clearTimeout(retry);
  }, [mode, device, connectWith, settings]);
}
