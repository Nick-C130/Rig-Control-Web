import { describe, it, expect } from "vitest";
import { expandMacro } from "./macros";

describe("expandMacro", () => {
  it("fills in the callsign and park", () => {
    expect(expandMacro("cq de {MYCALL} at {park}", { myCall: "vk3abc", park: "AU-0001" })).toBe("CQ DE VK3ABC AT AU-0001");
  });
  it("leaves no gap when there is no park", () => {
    expect(expandMacro("UR 599 {PARK} {PARK} BK", { myCall: "VK3ABC", park: "" })).toBe("UR 599 BK");
  });
});
