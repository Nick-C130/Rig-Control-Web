// Posting a spot to the DX cluster. It is public and goes out under the cluster login callsign,
// so it only ever happens on an explicit request from a signed-in user who may use that callsign.

import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { bandForHz } from "./adif.ts";
import { vlogDx } from "./vlog.ts";

export const SPOT_GAP_MS = 30_000;
export const REPEAT_MS = 10 * 60_000;
export const MAX_COMMENT = 30;
const CALL_RE = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{1,4}(\/[A-Z0-9]{1,10}){0,2}$|^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{3,10}(\/[A-Z0-9]{1,4}){0,2}$/;

export interface DxSpotInfo {
  ok: true;
  connected: boolean;
  /** The callsign the spot would be posted under. */
  as: string;
  allowed: boolean;
}

export interface DxSpotReply {
  ok: boolean;
  sent?: string;
  error?: string;
}

/** The callsign without portable prefixes or suffixes: the longest part. */
const baseOf = (call: string) => call.toUpperCase().split("/").reduce((a, b) => (b.length > a.length ? b : a), "");

/** The cluster's `DX <kHz> <call> <comment>` line, or why it can't be built. */
export function spotCommand(data: { call?: unknown; freqHz?: unknown; comment?: unknown }): { line: string } | { error: string } {
  const call = String(data?.call ?? "").trim().toUpperCase();
  if (!CALL_RE.test(call)) return { error: "That doesn't look like a callsign" };
  const freqHz = Number(data?.freqHz);
  if (!Number.isFinite(freqHz) || !bandForHz(freqHz)) return { error: "That frequency isn't in an amateur band" };
  // One printable line: a newline here would be a second command to the cluster.
  const comment = String(data?.comment ?? "").replace(/[^\x20-\x7e]+/g, " ").trim().slice(0, MAX_COMMENT).trim();
  return { line: `DX ${(freqHz / 1000).toFixed(1)} ${call}${comment ? ` ${comment}` : ""}` };
}

export function createDxSpot(ctx: ServerContext, now: () => number = Date.now) {
  let lastAt = -Infinity;
  const recent = new Map<string, number>();

  const info = (socket: Socket): DxSpotInfo | null => {
    const session = ctx.authenticatedSockets.get(socket.id);
    if (!session) return null;
    const as = ctx.dxClusterSettings.loginCallsign.trim().toUpperCase();
    const valid = CALL_RE.test(as) && as !== "N0CALL";
    return {
      ok: true,
      connected: ctx.dxClusterConnected,
      as: valid ? as : "",
      allowed: valid && (session.role === "admin" || baseOf(session.callsign) === baseOf(as)),
    };
  };

  const spot = (socket: Socket, data: any): DxSpotReply => {
    const who = info(socket);
    if (!who) return { ok: false, error: "Not signed in" };
    if (!who.as) return { ok: false, error: "Set your callsign as the DX Cluster login first" };
    if (!who.allowed) return { ok: false, error: `Only ${who.as} or an admin can spot under ${who.as}` };
    const sock = ctx.dxClusterSocket;
    if (!who.connected || !sock || sock.destroyed) return { ok: false, error: "The DX Cluster isn't connected" };
    const command = spotCommand(data);
    if ("error" in command) return { ok: false, error: command.error };
    const at = now();
    if (at - lastAt < SPOT_GAP_MS) return { ok: false, error: "Wait 30 seconds between spots" };
    const key = command.line.split(" ").slice(1, 3).join(" ");
    if (at - (recent.get(key) ?? -Infinity) < REPEAT_MS) return { ok: false, error: "You spotted that in the last 10 minutes" };
    lastAt = at;
    recent.set(key, at);
    vlogDx(`[DXCLUSTER] Spotting as ${who.as}: ${command.line}`);
    sock.write(`${command.line}\r\n`);
    return { ok: true, sent: command.line };
  };

  const register = (socket: Socket) => {
    socket.on("dx-cluster:spot-info", (_data: unknown, ack?: (r: unknown) => void) => ack?.(info(socket) ?? { ok: false }));
    socket.on("dx-cluster:spot", (data: unknown, ack?: (r: unknown) => void) => {
      // Without an answer to give, nothing is posted.
      if (typeof ack === "function") ack(spot(socket, data));
    });
  };

  return { register };
}
