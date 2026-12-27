import { describe, expect, it } from "vitest";
import { nearlyMatches, parseHeard } from "./callsignParse";

describe("parseHeard", () => {
  it.each([
    ["Victor Kilo three Alpha Bravo Charlie.", "VK3ABC", ""],
    ["Victor Kilo 3, Alfa Bravo Charlie, you are five nine.", "VK3ABC", "59"],
    ["VICTOR KILO SIX FOXTROT OSCAR OSCAR PAPA YOU ARE FOUR FOUR", "VK6FOOP", "44"],
    ["CQ Parks on the air. This is Papa Yankee Seven Kilo Fox Alpha. You are Five Seven.", "PY7KFA", "57"],
    ["VK3 X-ray Yankee Zulu portable", "VK3XYZ/P", ""],
    ["Whiskey three X ray Bravo", "W3XB", ""],
    ["nine mike six tango alpha", "9M6TA", ""],
    ["Victor Kilo's for Victor Hotel", "VK4VH", ""],
    ["Victer Kilo two Foxtra Golf", "VK2FG", ""],
  ])("reads %j", (heard, call, rst) => {
    expect(parseHeard(heard)).toEqual({ call, rst });
  });

  it.each(["", "Yeah.", "thanks for the contact, have a good one", "you are five nine"])("finds no callsign in %j", (heard) => {
    expect(parseHeard(heard).call).toBe("");
  });

  it("spots a one-letter difference", () => {
    expect(nearlyMatches("VK3ABD", "VK3ABC")).toBe(true);
    expect(nearlyMatches("VK3AB", "VK3ABC")).toBe(true);
    expect(nearlyMatches("VK3ABC", "VK3ABC")).toBe(false);
    expect(nearlyMatches("VK2XYZ", "VK3ABC")).toBe(false);
  });
});
