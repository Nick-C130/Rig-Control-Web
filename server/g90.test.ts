// @vitest-environment node
import { steadyBandwidth } from "./rigComm.ts";
import { describe, it, expect, vi, afterEach } from "vitest";
import { findRadio, pickDigirigDevice, G90_CIV_ADDRESSES } from "./autodetect.ts";
import { buildRigctldArgs } from "./rigctld.ts";
import { sanitizePttSettings } from "./ptt.ts";
import { armTxTimeout, clearTxTimeout, TX_TIMEOUT_MS } from "./rigComm.ts";

const base = { rigNumber: "3088", serialPort: "COM19", portNumber: "4532", ipAddress: "127.0.0.1", serialPortSpeed: "19200" };

describe("G90 rigctld arguments", () => {
  it("holds RTS/DTR low for CAT PTT so a DigiRig is not keyed by opening the port", () => {
    expect(buildRigctldArgs(base)).toContain("--set-conf=rts_state=OFF,dtr_state=OFF");
  });
  it("leaves the lines alone for RTS PTT and for other rigs", () => {
    expect(buildRigctldArgs({ ...base, pttType: "rts" }).join(" ")).not.toContain("rts_state");
    expect(buildRigctldArgs({ ...base, rigNumber: "3073" }).join(" ")).not.toContain("rts_state");
  });
  it("passes a CI-V address override", () => {
    expect(buildRigctldArgs({ ...base, civAddress: "0x88" }).join(" ")).toContain("-c 0x88");
  });
  it("rejects a CI-V address that is not one hex byte", () => {
    const current = { pttType: "rig" as const, pttFile: "auto", pttGpio: 3, civAddress: "0x88" };
    expect(sanitizePttSettings({ civAddress: "0x88 -x" }, current).civAddress).toBe("0x88");
    expect(sanitizePttSettings({ civAddress: "" }, current).civAddress).toBe("");
  });
});

describe("findRadio", () => {
  it("tries each address on a port before moving on, and stops at the first answer", async () => {
    const tried: string[] = [];
    const found = await findRadio(["COM3", "COM19"], async (port, civ) => {
      tried.push(`${port}${civ}`);
      return port === "COM19" && civ === "0x88" ? "14074000" : null;
    });
    expect(found).toEqual({ port: "COM19", civAddress: "0x88", frequency: "14074000" });
    expect(tried).toHaveLength(G90_CIV_ADDRESSES.length + 2);
  });
});

describe("pickDigirigDevice", () => {
  const d = (name: string, hostAPIName: string) => ({ name, hostAPIName });
  it("prefers DirectSound for the DigiRig and ignores other cards", () => {
    const picked = pickDigirigDevice([
      d("Speakers (Realtek)", "Windows DirectSound"),
      d("Digirig (USB Audio Device)", "Windows WASAPI"),
      d("Digirig (USB Audio Device)", "Windows DirectSound"),
    ]);
    expect(JSON.parse(picked!)).toEqual(d("Digirig (USB Audio Device)", "Windows DirectSound"));
  });
  it("does not guess between two generic USB cards", () => {
    expect(pickDigirigDevice([d("USB Audio Device: - (hw:1,0)", "ALSA"), d("USB Audio Device: - (hw:2,0)", "ALSA")])).toBeNull();
  });
});

describe("transmit time limit", () => {
  afterEach(() => vi.useRealTimers());
  it("is not extended by repeated key-ons and is cancelled on release", () => {
    vi.useFakeTimers();
    const ctx: any = {};
    armTxTimeout(ctx);
    const first = ctx.txTimeoutTimer;
    vi.advanceTimersByTime(TX_TIMEOUT_MS / 2);
    armTxTimeout(ctx);
    expect(ctx.txTimeoutTimer).toBe(first);
    clearTxTimeout(ctx);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("stray zero passband", () => {
  it("keeps the last width for the same mode, and leaves a radio without widths alone", () => {
    const ctx = {} as any;
    expect(steadyBandwidth(ctx, "USB", "0")).toBe("0");
    expect(steadyBandwidth(ctx, "USB", "2700")).toBe("2700");
    expect(steadyBandwidth(ctx, "USB", "0")).toBe("2700");
    expect(steadyBandwidth(ctx, "AM", "0")).toBe("0");
  });
});
