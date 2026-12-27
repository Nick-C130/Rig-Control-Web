import { describe, it, expect } from "vitest";
import { txMonitorGain } from "./txMonitor";

describe("txMonitorGain", () => {
  const on = { enabled: true, ptt: true, micMuted: false, clipPlaying: false, volume: 0.5 };

  it("is audible only while enabled, keyed and unmuted", () => {
    expect(txMonitorGain(on)).toBe(0.5);
    expect(txMonitorGain({ ...on, enabled: false })).toBe(0);
    expect(txMonitorGain({ ...on, ptt: false })).toBe(0);
    expect(txMonitorGain({ ...on, micMuted: true })).toBe(0);
    expect(txMonitorGain({ ...on, clipPlaying: true })).toBe(0);
  });

  it("never amplifies the mic", () => {
    expect(txMonitorGain({ ...on, volume: 3 })).toBe(1);
  });
});
