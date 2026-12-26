// @vitest-environment node
import fs from "fs";
import os from "os";
import path from "path";
import { describe, it, expect } from "vitest";
import type { ServerContext } from "./context.ts";
import { toAppMode, toRigMode } from "./dataModeAlias.ts";

const makeCtx = (rigNumber: string, dataDir = "") =>
  ({ rigctldSettings: { rigNumber }, dataDir, dataModeAlias: null, rigMode: "" }) as unknown as ServerContext;

describe("G90 USB/LSB over U-D/L-D", () => {
  it("sends U-D for USB, keeps calling it USB, and keeps digital apart", () => {
    const ctx = makeCtx("3088");
    expect(toRigMode(ctx, "USB")).toEqual({ mode: "PKTUSB", bandwidth: "2700" });
    expect(toAppMode(ctx, "PKTUSB")).toBe("USB");
    expect(toRigMode(ctx, "PKTUSB")).toEqual({ mode: "PKTUSB", bandwidth: "3000" });
    expect(toAppMode(ctx, "PKTUSB")).toBe("PKTUSB");
    expect(toRigMode(ctx, "LSB", "2400")).toEqual({ mode: "PKTLSB", bandwidth: "2400" });
    expect(toRigMode(ctx, "USB")).toEqual({ mode: "PKTUSB", bandwidth: "2400" });
  });

  it("remembers the choice and width across restarts", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-alias-"));
    toRigMode(makeCtx("3088", dir), "USB", "1800");
    const restarted = makeCtx("3088", dir);
    expect(toAppMode(restarted, "PKTUSB")).toBe("USB");
    expect(toRigMode(restarted, "USB").bandwidth).toBe("1800");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("leaves other radios and other modes alone", () => {
    expect(toRigMode(makeCtx("1"), "USB")).toEqual({ mode: "USB", bandwidth: "-1" });
    expect(toRigMode(makeCtx("3088"), "CW", "500")).toEqual({ mode: "CW", bandwidth: "500" });
    expect(toAppMode(makeCtx("3088"), "USB")).toBe("USB");
  });
});
