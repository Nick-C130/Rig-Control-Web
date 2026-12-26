// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  activationCount, adifMode, adifRecord, adifText, bandForHz, logModeFromRig, parseParks, potaFiles, type Qso,
} from "./adif.ts";

const qso = (over: Partial<Qso> = {}): Qso => ({
  id: "1", time: "2026-12-26T23:59:00.000Z", call: "VK3XYZ", freqHz: 14_285_000, band: "20m", mode: "SSB",
  submode: "USB", rstSent: "59", rstRcvd: "57", name: "", comment: "", grid: "", myPark: "AU-0001", theirPark: "",
  stationCallsign: "VK2ABC/P", operator: "", myState: "NSW", myGrid: "", txPower: "", ...over,
});

describe("ADIF", () => {
  it("writes the fields POTA requires with UTC date and time", () => {
    const record = adifRecord(qso());
    expect(record).toContain("<CALL:6>VK3XYZ");
    expect(record).toContain("<QSO_DATE:8>20261226<TIME_ON:6>235900");
    expect(record).toContain("<BAND:3>20m<FREQ:9>14.285000<MODE:3>SSB<SUBMODE:3>USB");
    expect(record).toContain("<STATION_CALLSIGN:8>VK2ABC/P");
    expect(record).toContain("<MY_SIG:4>POTA<MY_SIG_INFO:7>AU-0001");
    expect(record).not.toContain("<SIG:4>");
  });

  it("keeps field lengths right for non-ASCII and multi-line text", () => {
    expect(adifText("José\nMüller 😀")).toBe("Jose Muller ?");
  });

  it("maps bands, rig modes and submodes", () => {
    expect(bandForHz(7_074_000)).toBe("40m");
    expect(bandForHz(13_000_000)).toBe("");
    expect(logModeFromRig("PKTUSB")).toBe("FT8");
    expect(logModeFromRig("CWR")).toBe("CW");
    expect(adifMode("FT4")).toEqual({ mode: "MFSK", submode: "FT4" });
  });

  it("counts an activation per UTC day without duplicates", () => {
    const qsos = [
      qso(), qso({ id: "2" }), // duplicate
      qso({ id: "3", call: "VK4AAA" }),
      qso({ id: "4", call: "VK5BBB", time: "2026-12-27T00:01:00.000Z" }), // next UTC day
      qso({ id: "5", call: "VK6CCC", myPark: "AU-0002" }),
    ];
    expect(activationCount(qsos, "AU-0001", "2026-12-26")).toBe(2);
    expect(activationCount(qsos, "", "2026-12-26")).toBe(0);
  });

  it("makes one file per park per UTC day, splitting n-fers", () => {
    const files = potaFiles([
      qso({ myPark: "AU-0001,AU-0002", theirPark: "AU-0100,AU-0101" }),
      qso({ id: "2", time: "2026-12-27T00:01:00.000Z" }),
      qso({ id: "3", myPark: "" }),
    ]);
    expect(files.map((f) => f.filename)).toEqual([
      "VK2ABC-P@AU-0001-20261227.adi",
      "VK2ABC-P@AU-0001-20261226.adi",
      "VK2ABC-P@AU-0002-20261226.adi",
    ]);
    const nfer = files[2].content;
    expect(nfer.match(/<EOR>/g)).toHaveLength(2); // one per park of theirs
    expect(nfer).toContain("<MY_SIG_INFO:7>AU-0002");
    expect(nfer).not.toContain("AU-0001");
    expect(nfer).toContain("<SIG_INFO:7>AU-0101");
    expect(nfer).toContain("<EOH>");
  });

  it("normalizes park lists", () => {
    expect(parseParks(" au-0001, au-0001 K-1234 ")).toEqual(["AU-0001", "K-1234"]);
  });
});
