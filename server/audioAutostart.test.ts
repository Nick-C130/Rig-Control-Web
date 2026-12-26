import { describe, it, expect } from "vitest";
import { planAudioStart, isDevicePresent } from "./audioAutostart.ts";

const dev = (name: string, altName = "1", hostAPIName = "Windows DirectSound") => ({ name, altName, hostAPIName });
const saved = (name: string) => JSON.stringify({ name, hostAPIName: "Windows DirectSound" });
const off = { inputDevice: "", outputDevice: "", inboundEnabled: false, outboundEnabled: false, backendLockedToAdmin: false };
const digirig = [dev("Speakers (Laptop)"), dev("Digirig (USB Audio Device)", "2")];

describe("audio auto-start", () => {
  it("selects the DigiRig and starts when nothing is saved", () => {
    const plan = planAudioStart(off, digirig, digirig, false);
    expect(plan).toMatchObject({ changed: true, start: true });
    expect(plan.settings).toMatchObject({
      inputDevice: saved("Digirig (USB Audio Device)"), outputDevice: saved("Digirig (USB Audio Device)"),
      inboundEnabled: true, outboundEnabled: true,
    });
  });

  it("replaces a saved device that has been renamed", () => {
    const old = { ...off, inputDevice: saved("USB Audio Device"), outputDevice: saved("USB Audio Device") };
    expect(planAudioStart(old, digirig, digirig, true).settings.inputDevice).toBe(saved("Digirig (USB Audio Device)"));
  });

  it("keeps a saved device that still exists, including its switches", () => {
    const chosen = { ...off, inputDevice: saved("Speakers (Laptop)"), outputDevice: saved("Speakers (Laptop)") };
    expect(planAudioStart(chosen, digirig, digirig, true)).toEqual({ settings: chosen, changed: false, start: true });
  });

  it("only takes a generically named USB card for a G90, and stays stopped with no match", () => {
    const generic = [dev("USB Audio Device")];
    expect(planAudioStart(off, generic, generic, false)).toMatchObject({ changed: false, start: false });
    expect(planAudioStart(off, generic, generic, true)).toMatchObject({ changed: true, start: true });
  });

  it("recognises every saved format", () => {
    expect(isDevicePresent([dev("A", "7")], "7")).toBe(true);
    expect(isDevicePresent([dev("A", "7")], "A")).toBe(true);
    expect(isDevicePresent([dev("A", "7")], saved("B"))).toBe(false);
  });
});
