// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildPowerMeterCommand, parsePowerMeterReply } from "./g90PowerMeter.ts";

describe("G90 power meter", () => {
  it("builds the read-only 15 11 frame for the default and a chosen CI-V address", () => {
    expect(buildPowerMeterCommand()).toBe("send_raw ICOM xfexfexa4xe0x15x11xfd");
    expect(buildPowerMeterCommand("0x70")).toBe("send_raw ICOM xfexfex70xe0x15x11xfd");
  });

  // Reply text as the bundled rigctld printed it for a simulated radio.
  it("reads the radio's reply", () => {
    expect(parsePowerMeterReply("0xfe 0xfe 0xe0 0x70 0x15 0x11 0x01 0x43 0xfd")).toBeCloseTo(0.5);
  });

  it("skips an echo of the request and caps at full power", () => {
    const echo = "0xfe 0xfe 0x70 0xe0 0x15 0x11 0xfd";
    expect(parsePowerMeterReply(`${echo} 0xfe 0xfe 0xe0 0x70 0x15 0x11 0x02 0x55 0xfd`)).toBe(1);
  });

  it("rejects a refusal and a non-decimal byte", () => {
    expect(() => parsePowerMeterReply("0xfe 0xfe 0xe0 0x70 0xfa 0xfd")).toThrow();
    expect(() => parsePowerMeterReply("0xfe 0xfe 0xe0 0x70 0x15 0x11 0x00 0x5f 0xfd")).toThrow();
  });
});
