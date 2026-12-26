// @vitest-environment node
import { describe, expect, it } from "vitest";
import { peakReceivers, spread, summarize } from "./analysis.ts";
import type { PskSpot } from "../pskReporter.ts";
import type { Session, SessionRecord } from "./types.ts";

// Simulated stations with known differences: the summary has to recover them.
const T0 = Date.UTC(2026, 11, 26, 9);
const MIN = 60_000;
const ME = "VK2ABC";

function spot(over: Partial<PskSpot>): PskSpot {
  return {
    id: Math.random().toString(), band: "20m", mode: "FT8", snr: -10, freq: 14_074_000,
    time: T0 + MIN, txTime: null, senderCall: ME, senderGrid: "QF56", senderDxcc: 150,
    receiverCall: "R0", receiverGrid: "PF95", receiverDxcc: 150, ...over,
  };
}

const rec = (over: Partial<PskSpot>): SessionRecord => ({ k: "spot", spot: spot(over) });

const start = (over: Partial<Extract<SessionRecord, { k: "start" }>> = {}): SessionRecord =>
  ({ k: "start", at: T0, call: ME, grid: "QF56ab", antenna: "dipole", hang: "8 m", powerW: 20, ...over });

/** Six receivers, each with its own noise floor, hear two neighbors and me `gain` dB above them. */
function outing(id: string, gain: number, first: SessionRecord = start(), heardBy = 6): Session {
  const records: SessionRecord[] = [first, { k: "tx", at: T0 + MIN, until: T0 + MIN + 13_000, band: "20m" }];
  for (let i = 0; i < 6; i++) {
    const floor = -4 * i;
    const receiverCall = `R${i}`;
    records.push(
      rec({ receiverCall, senderCall: "VK2XX", snr: floor }),
      rec({ receiverCall, senderCall: "VK2YY", snr: floor + 2 }),
    );
    if (i < heardBy) records.push(rec({ receiverCall, snr: floor + 1 + gain }));
  }
  return { id, records };
}

describe("summarize", () => {
  it("recovers the difference from neighbors whatever each receiver's noise is", () => {
    const [setup] = summarize([outing("1", -5)]).setups;
    expect(setup.antenna).toBe("dipole");
    expect(setup.bands).toEqual([expect.objectContaining({
      band: "20m", reportsOfMe: 6, receiversOfMe: 6, compared: 6, medianDiff: -5, scatter: 0, missed: 0,
    })]);
  });

  it("counts receivers that heard neighbors during a transmission but not me", () => {
    const [setup] = summarize([outing("1", 0, start(), 4)]).setups;
    expect(setup.bands[0]).toMatchObject({ receiversOfMe: 4, missed: 2 });
  });

  it("does not call silence a miss when nothing was transmitted", () => {
    const session = outing("1", 0, start(), 0);
    session.records = session.records.filter(r => r.k !== "tx");
    expect(summarize([session]).setups[0].bands[0].missed).toBe(0);
  });

  it("stays the same however many times only the dipole is used", () => {
    const once = summarize([outing("1", -5)]).setups[0].bands[0];
    const many = summarize(Array.from({ length: 25 }, (_, i) => outing(String(i), -5)));
    expect(many.setups).toHaveLength(1);
    expect(many.setups[0].sessions).toBe(25);
    // Repeats add reports, not independent receivers, so confidence isn't inflated.
    expect(many.setups[0].bands[0]).toMatchObject({ compared: once.compared, medianDiff: -5, scatter: 0 });
  });

  it("keeps antennas, parks and power levels apart", () => {
    const { setups } = summarize([
      outing("1", -5),
      outing("2", 3, start({ antenna: "efhw" })),
      outing("3", -1, start({ grid: "QF44" })),
      outing("4", -9, start({ powerW: 5 })),
    ]);
    expect(setups.map(s => [s.antenna, s.grid, s.powerW, s.bands[0].medianDiff])).toEqual([
      ["dipole", "QF56", 20, -5], ["efhw", "QF56", 20, 3], ["dipole", "QF44", 20, -1], ["dipole", "QF56", 5, -9],
    ]);
  });

  it("files a late report under the antenna in use when it was sent", () => {
    const records: SessionRecord[] = [
      start(),
      { k: "setup", at: T0 + 10 * MIN, antenna: "efhw", hang: "", powerW: 20 },
      rec({ time: T0 + 2 * MIN, receiverCall: "LATE" }),
    ];
    const { setups } = summarize([{ id: "1", records }]);
    expect(setups.find(s => s.antenna === "dipole")!.bands[0].reportsOfMe).toBe(1);
    expect(setups.find(s => s.antenna === "efhw")).toBeUndefined();
  });

  it("leaves out reports from before the session and from other modes", () => {
    const records = [start(), rec({ time: T0 - 5 * MIN }), rec({ mode: "FT4" })];
    expect(summarize([{ id: "1", records }]).setups[0].bands).toEqual([]);
  });

  it("only treats stations inside the radius as neighbors", () => {
    const session = outing("1", 0);
    for (const r of session.records) if (r.k === "spot" && r.spot.senderCall !== ME) r.spot.senderGrid = "OF78";
    expect(summarize([session], 1000).setups[0].bands[0]).toMatchObject({ compared: 0, medianDiff: null });
  });

  it("passes the gate at 10 receivers within 15 minutes", () => {
    const records: SessionRecord[] = [start()];
    for (let i = 0; i < 10; i++) records.push(rec({ senderCall: "VK2XX", receiverCall: `R${i}`, time: T0 + i * MIN }));
    for (const gate of summarize([{ id: "1", records }]).gate) expect(gate.bands).toEqual(["20m"]);
    expect(summarize([{ id: "1", records: records.slice(0, -1) }]).gate[0].bands).toEqual([]);
  });
});

describe("statistics", () => {
  it("needs five receivers before quoting a scatter, and ignores an outlier", () => {
    expect(spread([1, 2, 3, 4])).toBeNull();
    expect(spread([0, 0, 1, -1, 40])).toBeCloseTo(1.48, 1);
  });

  it("finds the busiest window", () => {
    const at = (receiver: string, m: number) => ({ receiver, time: m * MIN });
    expect(peakReceivers([at("a", 0), at("b", 14), at("b", 15), at("c", 29), at("d", 60)])).toBe(2);
  });
});
