import { describe, it, expect } from "vitest";
import { captureDeviceName, clampLevel } from "./inputLevel.ts";

describe("DigiRig receive level", () => {
  it("reads the device name from the saved setting", () => {
    expect(captureDeviceName(JSON.stringify({ name: "Digirig (USB Audio Device)", hostAPIName: "Windows DirectSound" })))
      .toBe("Digirig (USB Audio Device)");
    expect(captureDeviceName("17")).toBe("");
    expect(captureDeviceName("")).toBe("");
  });

  it("clamps a level and treats rubbish as read-only", () => {
    expect(clampLevel(140)).toBe(100);
    expect(clampLevel("35.4")).toBe(35);
    expect(clampLevel(-5)).toBe(0);
    expect(clampLevel("loud")).toBe(-1);
  });
});
