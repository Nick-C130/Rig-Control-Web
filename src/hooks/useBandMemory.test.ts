import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useBandMemory, BAND_MEMORY_DELAY_MS } from "./useBandMemory";
import { BANDS } from "../utils/bandPlan";

const band20 = BANDS.find(b => b.id === "20m")!;

describe("useBandMemory", () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it("ignores the frequency left on screen until the radio reports", () => {
    const hook = renderHook(
      (p: { connected: boolean; freq: string; stamp: number }) => useBandMemory("T", p.connected, p.freq, "USB", p.stamp),
      { initialProps: { connected: false, freq: "14074000", stamp: 1 } },
    );
    hook.rerender({ connected: true, freq: "14074000", stamp: 1 });
    act(() => { vi.advanceTimersByTime(BAND_MEMORY_DELAY_MS * 2); });
    expect(hook.result.current(band20).freq).toBe(band20.defaultFreq);

    hook.rerender({ connected: true, freq: "14200000", stamp: 2 });
    act(() => { vi.advanceTimersByTime(BAND_MEMORY_DELAY_MS); });
    expect(hook.result.current(band20).freq).toBe(14_200_000);
  });
});
