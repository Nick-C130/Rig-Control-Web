import { describe, it, expect } from "vitest";
import { BANDS, DEFAULT_PRESETS, bandForFreq, bandPlanNote, classHasBand, privilegeWarnings, supportedMode, type LicenceClass } from "./bandPlan";

const check = (licence: LicenceClass, frequencyHz: number, mode: string, rfPower?: number, radioMaxWatts = 20) =>
  privilegeWarnings({ licence, frequencyHz, mode, bandwidthHz: 2400, rfPower, radioMaxWatts });

const bandIds = (licence: LicenceClass) => BANDS.filter(b => classHasBand(licence, b)).map(b => b.id);

describe("licence class bands (Class Licence 2023, Schedule 2)", () => {
  it("lists each class's HF bands", () => {
    expect(bandIds("foundation")).toEqual(["80m", "40m", "15m", "10m"]);
    expect(bandIds("standard")).toEqual(["80m", "40m", "20m", "15m", "10m"]);
    expect(bandIds("advanced")).toEqual(["160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m"]);
  });

  it("keeps the 80 m DX window for Advanced only", () => {
    expect(check("standard", 3_790_000, "LSB")).not.toEqual([]);
    expect(check("advanced", 3_790_000, "LSB")).toEqual([]);
    expect(check("advanced", 3_750_000, "LSB")).not.toEqual([]);
  });
});

describe("privilegeWarnings", () => {
  it("allows for sideband width at the band edges", () => {
    expect(check("standard", 14_349_000, "USB")[0]).toMatch(/cross the Standard band edge/);
    expect(check("standard", 14_347_000, "USB")).toEqual([]);
    expect(check("foundation", 7_001_000, "LSB")[0]).toMatch(/band edge/);
    expect(check("foundation", 7_001_000, "USB")).toEqual([]);
    expect(check("foundation", 7_299_000, "CW")).toEqual([]);
  });

  it("warns outside the class's bands", () => {
    expect(check("foundation", 14_200_000, "USB")[0]).toMatch(/Outside Foundation privileges/);
  });

  it("warns when the power setting is over the class limit", () => {
    expect(check("foundation", 7_100_000, "LSB", 1)[0]).toBe("Power is about 20 W; the Foundation limit here is 10 W.");
    expect(check("foundation", 7_100_000, "LSB", 0.5)).toEqual([]);
    expect(check("standard", 7_030_000, "CW", 0.5, 100)[0]).toMatch(/limit here is 30 W/);
    expect(check("standard", 7_100_000, "LSB", 0.5, 100)).toEqual([]);
  });

  it("stays quiet with no class, no frequency, or above HF", () => {
    expect(check("none", 14_200_000, "USB", 1)).toEqual([]);
    expect(check("foundation", 0, "USB")).toEqual([]);
    expect(check("foundation", 146_500_000, "FM")).toEqual([]);
  });
});

describe("band plan", () => {
  it("notes voice outside the voice segments, but not CW or FT8", () => {
    expect(bandPlanNote(14_030_000, "USB")).toMatch(/CW segment/);
    expect(bandPlanNote(14_030_000, "CW")).toBeNull();
    expect(bandPlanNote(14_285_000, "USB")).toBeNull();
    expect(bandPlanNote(7_090_000, "LSB")).toBeNull();
    for (const b of BANDS.filter(b => b.ft8)) expect(bandPlanNote(b.ft8!, "PKTUSB")).toBeNull();
    for (const b of BANDS.filter(b => b.ft4)) expect(bandPlanNote(b.ft4!, "PKTUSB")).toBeNull();
    expect(bandPlanNote(14_099_500, "CW")).toMatch(/beacon/);
  });

  it("puts every default band frequency and preset inside its band without a note", () => {
    for (const b of BANDS) {
      expect(bandForFreq(b.defaultFreq)?.id).toBe(b.id);
      expect(bandPlanNote(b.defaultFreq, b.defaultMode)).toBeNull();
    }
    for (const p of DEFAULT_PRESETS) expect(bandForFreq(p.freq)).not.toBeNull();
    expect(new Set(DEFAULT_PRESETS.map(p => p.id)).size).toBe(DEFAULT_PRESETS.length);
  });

  it("falls back to plain sideband on radios without the data modes", () => {
    expect(supportedMode("PKTUSB", ["USB", "LSB"])).toBe("USB");
    expect(supportedMode("PKTUSB", ["USB", "PKTUSB"])).toBe("PKTUSB");
  });
});
