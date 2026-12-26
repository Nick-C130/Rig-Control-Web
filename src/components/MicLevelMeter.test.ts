import { describe, expect, it } from "vitest";
import { micLevel } from "./MicLevelMeter";

describe("micLevel", () => {
  it("maps silence to empty and full scale to full", () => {
    expect(micLevel(new Float32Array(960))).toBe(0);
    expect(micLevel(Float32Array.from([0, -1, 0.2]))).toBe(1);
  });
  it("is linear in dB with a -60 dB floor", () => {
    expect(micLevel(Float32Array.from([0.0316228]))).toBeCloseTo(0.5, 3);
    expect(micLevel(Float32Array.from([0.0001]))).toBe(0);
  });
});
