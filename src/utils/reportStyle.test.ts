// @vitest-environment node
import { describe, it, expect } from "vitest";
import { reportStyle } from "./reportStyle";

const hue = (report: string) => Number(/hsl\((\d+)/.exec(reportStyle(report).color ?? "")?.[1]);

describe("signal report styling", () => {
  it("colours by strength: S1 red, S9 green, S9+40 blue, graduated", () => {
    expect(["51", "55", "59", "59+10", "59+20", "59+40", "59+60"].map(hue)).toEqual([0, 60, 120, 150, 180, 240, 240]);
    expect(hue("599")).toBe(120);
    expect(hue("5 9 +20 dB")).toBe(180);
  });

  it("dashes by readability: solid at 5, small dots at 1", () => {
    expect(["19", "29", "39", "49", "59"].map((r) => reportStyle(r).line)).toEqual(["2 4", "5 4", "9 4", "16 4", undefined]);
    expect(reportStyle("19").ring).toBe("1.5 3");
  });

  it("leaves other kinds of report plain", () => {
    for (const report of ["-12", "+05", "", "RR73"]) expect(reportStyle(report).color).toBeNull();
  });
});
