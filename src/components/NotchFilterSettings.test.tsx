// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NotchFilterSettings from "./NotchFilterSettings";
import { getNotch, resetNotchForTests } from "../utils/notchFilter";

beforeEach(() => {
  localStorage.clear();
  resetNotchForTests();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** An analyser hearing a steady tone near 1500 Hz over flat noise. */
const analyser = {
  frequencyBinCount: 2048,
  context: { sampleRate: 48000 },
  getFloatFrequencyData(out: Float32Array) {
    out.fill(-90);
    out[128] = -30; // 128 * 11.72 Hz = 1500 Hz
  },
} as unknown as AnalyserNode;

describe("NotchFilterSettings", () => {
  it("turns the notch on and sets its frequency and width", () => {
    render(<NotchFilterSettings analyserNodeRef={{ current: null }} canListen={false} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Notch filter" }));
    const box = screen.getByRole("spinbutton", { name: "Notch frequency in Hz" });
    fireEvent.change(box, { target: { value: "620" } });
    fireEvent.blur(box);
    fireEvent.click(screen.getByRole("button", { name: "Narrow" }));
    expect(getNotch()).toEqual({ enabled: true, freq: 620, width: 30 });
    expect(screen.getByRole("button", { name: "Find tone" })).toHaveProperty("disabled", true);
  });

  it("finds the steady tone and notches it", async () => {
    render(<NotchFilterSettings analyserNodeRef={{ current: analyser }} canListen />);
    fireEvent.click(screen.getByRole("button", { name: "Find tone" }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(getNotch()).toMatchObject({ enabled: true, freq: 1500 });
    expect(screen.getByRole("status").textContent).toBe("Notching 1500 Hz.");
  });
});
