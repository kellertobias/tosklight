import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import { ModalProvider } from "@tosklight/ui/modals";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SoundToLightConfig, SpeedGroupSoundState } from "../../api/types";
import { inactiveCaptureStatus } from "./soundToLightAnalyzer";
import { SoundToLightModal } from "./SoundToLightModal";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: ModalProvider });

const configuration: SoundToLightConfig = {
  enabled: false,
  analysis_mode: "tempo_bpm",
  frequency: { type: "preset", preset: "low" },
  input_gain_db: 0,
  confidence_threshold: 0.65,
  smoothing: 0.35,
  minimum_bpm: 40,
  maximum_bpm: 240,
  signal_hold_millis: 2_000,
  multiplier: 1,
};

const state: SpeedGroupSoundState = {
  group: "A",
  configuration,
  snapshot: {
    manual_bpm: 120,
    sound_bpm: null,
    effective_bpm: 120,
    source: "manual",
    sound_status: { state: "disabled" },
    paused: false,
    phase_advancing: true,
    speed_master_scale: 1,
    sound_multiplier: 1,
    source_available: false,
    usable_signal: false,
    input_level: 0,
    selected_band_level: 0,
  },
};

afterEach(cleanup);

describe("SoundToLightModal", () => {
  it("configures Sound to Light without owning the desk audio input", async () => {
    const onPreview = vi.fn();
    const onSave = vi.fn(async (next: SoundToLightConfig, source: SpeedGroupSoundState["source"]) => ({
      ...state,
      configuration: next,
      source,
    }));
    render(<SoundToLightModal
      group="A"
      state={state}
      capture={{ ...inactiveCaptureStatus, observation: { captured_at_millis: 1, source_available: true, usable_signal: true, level: 0.4, selected_band_level: 0.7, detected_bpm: 128, confidence: 0.91 } }}
      onPreview={onPreview}
      onSave={onSave}
      onAction={vi.fn(async () => state)}
      onClose={vi.fn()}
    />);

    expect(screen.getByRole("dialog", { name: "Speed Group A Sound to Light" })).toBeInTheDocument();
    expect(screen.getByText("128.0 BPM")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Selected band" })).toHaveAttribute("aria-valuenow", "70");
    expect(screen.queryByText(/audio input on this desk/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    fireEvent.click(screen.getByRole("option", { name: "Sound to Light" }));
    fireEvent.click(screen.getByRole("button", { name: "Low · 60–180 Hz" }));
    fireEvent.click(screen.getByRole("option", { name: "Custom range" }));
    const lowControl = screen.getByLabelText("Custom low frequency").closest(".ui-number-control")!;
    fireEvent.click(within(lowControl as HTMLElement).getByRole("button", { name: "Decrease value" }));
    await waitFor(() => expect(onPreview).toHaveBeenCalledWith("A", expect.objectContaining({ frequency: { type: "custom", low_hz: 59, high_hz: 180 } })));
    fireEvent.click(within(lowControl as HTMLElement).getByRole("button", { name: "Open number pad" }));
    let numberPad = screen.getByRole("dialog", { name: "Low frequency" });
    fireEvent.click(within(numberPad).getByRole("button", { name: "⌫" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "⌫" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "4" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "5" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "ENTER" }));
    const highControl = screen.getByLabelText("Custom high frequency").closest(".ui-number-control")!;
    fireEvent.click(within(highControl as HTMLElement).getByRole("button", { name: "Open number pad" }));
    numberPad = screen.getByRole("dialog", { name: "High frequency" });
    fireEvent.click(within(numberPad).getByRole("button", { name: "⌫" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "⌫" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "⌫" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "1" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "4" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "0" }));
    fireEvent.click(within(numberPad).getByRole("button", { name: "ENTER" }));
    fireEvent.input(screen.getByLabelText("Input gain"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Sound multiplier"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0];
    expect(saved).toMatchObject({
      enabled: true,
      frequency: { type: "custom", low_hz: 45, high_hz: 140 },
      input_gain_db: 6,
      multiplier: 2,
    });
    expect(saved).not.toHaveProperty("device_id");
    expect(saved).not.toHaveProperty("deviceId");
    expect(onSave.mock.calls[0][1]).toEqual({ type: "sound_to_light" });
    expect(onPreview).toHaveBeenCalledWith("A", expect.objectContaining({ enabled: true }));
  });

  function renderSoundSettings(overrides: Partial<SoundToLightConfig> = {}) {
    const onPreview = vi.fn();
    const onSave = vi.fn(async () => state);
    render(<SoundToLightModal
      group="A"
      state={{ ...state, configuration: {
        ...configuration, enabled: true, frequency: { type: "custom", low_hz: 60, high_hz: 180 }, ...overrides,
      } }}
      capture={inactiveCaptureStatus}
      onPreview={onPreview}
      onSave={onSave}
      onAction={vi.fn(async () => state)}
      onClose={vi.fn()}
    />);
    return { onPreview, onSave };
  }

  it("uses the desk faders with bounded values and compact readouts", () => {
    const { onPreview } = renderSoundSettings({
      confidence_threshold: 0.6499999761581421,
      smoothing: 0.3499999940395355,
    });
    for (const [label, min, max, step, display] of [
      ["Input gain", "-60", "60", "1", "0 dB"],
      ["Confidence threshold", "0", "1", "0.01", "0.65"],
      ["Tempo smoothing", "0", "0.99", "0.01", "0.35"],
    ]) {
      const slider = screen.getByRole("slider", { name: label });
      expect(slider.closest(".horizontal-touch-fader")).toHaveTextContent(display);
      expect(slider).toHaveAttribute("min", min);
      expect(slider).toHaveAttribute("max", max);
      expect(slider).toHaveAttribute("step", step);
      fireEvent.pointerDown(slider);
      fireEvent.input(slider, { target: { value: max } });
      fireEvent.pointerUp(slider);
    }
    expect(onPreview).toHaveBeenLastCalledWith("A", expect.objectContaining({
      input_gain_db: 60, confidence_threshold: 1, smoothing: 0.99,
    }));
    fireEvent.keyDown(screen.getByLabelText("Input gain"), { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Set Input gain" })).toBeVisible();
  });

  it("keeps frequency and tempo bounds ordered in the preview and on Apply", async () => {
    const { onPreview, onSave } = renderSoundSettings();
    const fill = (name: string, value: string, expected: string) => {
      const input = screen.getByLabelText(name);
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
      expect(input).toHaveValue(expected);
    };
    fill("Custom low frequency", "99999", "179");
    fill("Custom high frequency", "21", "180");
    fill("Custom low frequency", "4", "20");
    fill("Custom high frequency", "99999", "20000");
    fill("Custom low frequency", "12345.7", "12345");
    fill("Minimum accepted BPM", "950", "239.9");
    fill("Maximum accepted BPM", "180", "240");
    fill("Minimum accepted BPM", "40.789123", "40.8");
    fill("Maximum accepted BPM", "123456", "999");
    fill("Signal hold seconds", "100", "60");
    fill("Signal hold seconds", "3,56789", "3.568");
    fill("Sound multiplier", "0.01", "0.125");
    fill("Sound multiplier", "88888", "8");
    fill("Sound multiplier", "1.234567890", "1.235");
    for (const [, next] of onPreview.mock.calls) {
      if (!next) continue;
      expect(next.minimum_bpm).toBeLessThan(next.maximum_bpm);
      expect(next.frequency.low_hz).toBeLessThan(next.frequency.high_hz);
      expect(next.signal_hold_millis).toBeLessThanOrEqual(60_000);
      expect(next.multiplier).toBeGreaterThanOrEqual(0.125);
      expect(next.multiplier).toBeLessThanOrEqual(8);
    }
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      frequency: { type: "custom", low_hz: 12345, high_hz: 20000 },
      minimum_bpm: 40.8, maximum_bpm: 999, signal_hold_millis: 3568, multiplier: 1.235,
    }), { type: "sound_to_light" }));
  });

  it("keeps partial typing editable and constrains text lengths and steppers", () => {
    renderSoundSettings();
    const low = screen.getByLabelText("Custom low frequency");
    fireEvent.change(low, { target: { value: "" } });
    fireEvent.change(low, { target: { value: "1" } });
    expect(low).toHaveValue("1");
    fireEvent.change(low, { target: { value: "12" } });
    fireEvent.change(low, { target: { value: "179" } });
    fireEvent.blur(low);
    fireEvent.click(within(low.closest<HTMLElement>(".ui-number-control")!).getByRole("button", { name: "Increase value" }));
    expect(low).toHaveValue("179");
    expect(screen.getByLabelText("Custom high frequency")).toHaveAttribute("maxlength", "5");
    expect(screen.getByLabelText("Maximum accepted BPM")).toHaveAttribute("maxlength", "5");
    expect(screen.getByLabelText("Signal hold seconds")).toHaveAttribute("maxlength", "6");
    expect(screen.getByLabelText("Sound multiplier")).toHaveAttribute("maxlength", "5");
  });

  it("offers a shared desk input only for Sound to Light and preserves a missing selection", () => {
    const onDeviceChange = vi.fn();
    const onSave = vi.fn(async () => state);
    render(<SoundToLightModal
      group="A"
      state={state}
      capture={{ ...inactiveCaptureStatus, phase: "source_missing" }}
      deviceId="gone"
      devices={[
        { deviceId: "default", label: "Duplicate default" },
        { deviceId: "usb", label: "USB microphone" },
      ]}
      onDeviceChange={onDeviceChange}
      onPreview={vi.fn()}
      onSave={onSave}
      onAction={vi.fn(async () => state)}
      onClose={vi.fn()}
    />);
    expect(screen.queryByText("Audio input on this desk")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    fireEvent.click(screen.getByRole("option", { name: "Sound to Light" }));
    fireEvent.click(screen.getByRole("button", { name: "Saved input (unavailable)" }));
    expect(screen.getByRole("option", { name: "Not assigned" })).toBeVisible();
    expect(screen.getByRole("option", { name: "System default input" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Duplicate default" })).toBeNull();
    expect(onDeviceChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: "USB microphone" }));
    expect(onDeviceChange).toHaveBeenCalledExactlyOnceWith("usb");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps Learn out of settings and exposes title actions without a Cancel footer", async () => {
    const onAction = vi.fn(async () => state);
    render(<SoundToLightModal
      group="A"
      state={state}
      capture={inactiveCaptureStatus}
      onPreview={vi.fn()}
      onSave={vi.fn(async () => state)}
      onAction={onAction}
      onClose={vi.fn()}
    />);
    expect(screen.queryByRole("button", { name: "Learn" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    const half = screen.getByRole("button", { name: "Half Speed Group speed" });
    const double = screen.getByRole("button", { name: "Double Speed Group speed" });
    expect(half).toHaveClass("sound-speed-scale-action");
    expect(double).toHaveClass("sound-speed-scale-action");
    fireEvent.click(half);
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ action: "half" }));
    fireEvent.click(double);
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ action: "double" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause Speed Group" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ action: "pause" }));
  });

  it("guards dirty close with discard, save, and stay choices", async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async (next: SoundToLightConfig, source: SpeedGroupSoundState["source"]) => ({
      ...state,
      configuration: next,
      source,
    }));
    render(<SoundToLightModal
      group="A"
      state={state}
      capture={inactiveCaptureStatus}
      onPreview={vi.fn()}
      onSave={onSave}
      onAction={vi.fn(async () => state)}
      onClose={onClose}
    />);
    fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    fireEvent.click(screen.getByRole("option", { name: "Sound to Light" }));
    fireEvent.pointerDown(
      screen
        .getByRole("dialog", { name: "Speed Group A Sound to Light" })
        .closest("[data-modal-id]")!,
    );
    const confirmation = screen.getByRole("alertdialog", { name: "Unsaved Speed Group settings" });
    expect(within(confirmation).getByRole("button", { name: "Close and discard" })).toBeInTheDocument();
    expect(within(confirmation).getByRole("button", { name: "Close and save" })).toBeInTheDocument();
    fireEvent.pointerDown(confirmation.closest("[data-modal-id]")!);
    expect(screen.queryByRole("alertdialog", { name: "Unsaved Speed Group settings" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close Speed Group settings" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Unsaved Speed Group settings" })).getByRole("button", { name: "Close and save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }), { type: "sound_to_light" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
