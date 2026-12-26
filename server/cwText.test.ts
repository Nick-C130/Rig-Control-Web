// @vitest-environment node
import { describe, it, expect } from "vitest";
import { morseTimeline, sanitizeCwText, CW_TEXT_MAX_LENGTH } from "./cwText.ts";

describe("sanitizeCwText", () => {
  it("upper-cases and drops what Morse can't send", () => {
    expect(sanitizeCwText("cq  pota de vk3abc! {x}")).toBe("CQ POTA DE VK3ABC X");
    expect(sanitizeCwText("__ !")).toBe("");
    expect(sanitizeCwText(42)).toBe("");
    expect(sanitizeCwText("E".repeat(500))).toHaveLength(CW_TEXT_MAX_LENGTH);
  });
});

describe("morseTimeline", () => {
  it("uses 1/3/7 dit spacing (dit = 60 ms at 20 WPM)", () => {
    expect(morseTimeline("A E", 20)).toEqual([
      { atMs: 0, down: true }, { atMs: 60, down: false },     // dit
      { atMs: 120, down: true }, { atMs: 300, down: false },  // dah
      { atMs: 720, down: true }, { atMs: 780, down: false },  // word gap of 7 dits, then E
    ]);
  });

  it("times PARIS as 50 dits per word", () => {
    const events = morseTimeline("PARIS PARIS", 20);
    const secondWord = events[events.length / 2];
    expect(secondWord.atMs).toBe(50 * 60);
  });
});
