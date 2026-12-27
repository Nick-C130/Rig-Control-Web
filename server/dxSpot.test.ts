// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createDxSpot, REPEAT_MS, SPOT_GAP_MS, spotCommand } from "./dxSpot.ts";
import { createServerSocket, createTestContext } from "../tests/helpers/serverContext.ts";

function setup({ callsign = "VK2XYZ", role = "operator", login = "VK2XYZ", connected = true } = {}) {
  const { ctx } = createTestContext();
  const write = vi.fn();
  ctx.dxClusterSettings.loginCallsign = login;
  ctx.dxClusterConnected = connected;
  ctx.dxClusterSocket = { destroyed: false, write } as any;
  ctx.authenticatedSockets.set("socket-1", { callsign, role } as any);
  const clock = { at: 0 };
  const client = createServerSocket();
  createDxSpot(ctx, () => clock.at).register(client.socket);
  const post = (data: object = { call: "vk3abc", freqHz: 14_250_000, comment: "USB" }) => {
    let reply: any;
    client.receive("dx-cluster:spot", data, (r: unknown) => (reply = r));
    return reply;
  };
  return { ctx, write, post, clock, client };
}

describe("spotCommand", () => {
  it("builds one printable line in kHz", () => {
    expect(spotCommand({ call: "vk3abc/p", freqHz: 7_144_000, comment: "LSB\r\nBYE é" })).toEqual({ line: "DX 7144.0 VK3ABC/P LSB BYE" });
    expect(spotCommand({ call: "FK/VK2XYZ", freqHz: 14_074_000 })).toEqual({ line: "DX 14074.0 FK/VK2XYZ" });
  });

  it("refuses a bad callsign or a frequency outside the bands", () => {
    for (const call of ["", "HELLO", "12345", "VK3ABC\nBYE", "VK3 ABC"]) {
      expect(spotCommand({ call, freqHz: 14_250_000 })).toHaveProperty("error");
    }
    expect(spotCommand({ call: "VK3ABC", freqHz: 13_000_000 })).toHaveProperty("error");
  });
});

describe("dx-cluster:spot", () => {
  it("sends the spot under the cluster login callsign", () => {
    const { post, write } = setup({ callsign: "VK2XYZ/P" });
    expect(post()).toEqual({ ok: true, sent: "DX 14250.0 VK3ABC USB" });
    expect(write).toHaveBeenCalledExactlyOnceWith("DX 14250.0 VK3ABC USB\r\n");
  });

  it.each([
    ["another user's callsign", { callsign: "VK4ZZ" }],
    ["no login callsign", { login: "" }],
    ["the placeholder login", { login: "N0CALL" }],
    ["no cluster connection", { connected: false }],
  ])("sends nothing with %s", (_name, options) => {
    const { post, write } = setup(options);
    expect(post().ok).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it("sends nothing when signed out, or without somewhere to answer", () => {
    const { ctx, post, write, client } = setup();
    client.receive("dx-cluster:spot", { call: "VK3ABC", freqHz: 14_250_000 });
    ctx.authenticatedSockets.clear();
    expect(post().ok).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it("lets an admin spot, but spaces spots out and refuses a repeat", () => {
    const { post, write, clock } = setup({ callsign: "ADMIN", role: "admin" });
    expect(post().ok).toBe(true);
    const other = { call: "VK4DEF", freqHz: 14_260_000 };
    expect(post(other).ok).toBe(false);
    clock.at = SPOT_GAP_MS;
    expect(post().ok).toBe(false);
    expect(post(other).ok).toBe(true);
    clock.at = REPEAT_MS + SPOT_GAP_MS;
    expect(post().ok).toBe(true);
    expect(write).toHaveBeenCalledTimes(3);
  });
});
