import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { ReceptionSpot, Station } from "../utils/propagation";

export const SPOT_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_SPOTS = 1000;
const FLUSH_MS = 1000;

export type FeedStatus = "off" | "connecting" | "live" | "offline";

// Kept outside the hook so collapsing the panel or switching layout doesn't
// throw away what was already heard. The feed has no history to replay.
let cache: { key: string; spots: Map<string, ReceptionSpot> } = { key: "", spots: new Map() };

function prune(spots: Map<string, ReceptionSpot>): void {
  const oldest = Date.now() - SPOT_MAX_AGE_MS;
  for (const [id, spot] of spots) if (spot.time < oldest) spots.delete(id);
  // Maps iterate in insertion order, so this drops the longest-held first.
  for (const id of spots.keys()) {
    if (spots.size <= MAX_SPOTS) break;
    spots.delete(id);
  }
}

/** Live PSK Reporter spots for the station, relayed by the server (server/pskReporter.ts). */
export function usePskReporter(socket: Socket | null, station: Station): { spots: ReceptionSpot[]; status: FeedStatus } {
  const { call, grid } = station;
  const key = `${call ?? ""}|${grid?.slice(0, 4) ?? ""}`;
  const [spots, setSpots] = useState<ReceptionSpot[]>([]);
  const [status, setStatus] = useState<FeedStatus>("off");

  useEffect(() => {
    if (cache.key !== key) cache = { key, spots: new Map() };
    const store = cache.spots;
    prune(store);
    setSpots([...store.values()]);

    if (!socket || (!call && !grid)) {
      setStatus("off");
      return;
    }
    setStatus("connecting");

    let dirty = false;
    let wasLive = false;
    const watch = () => { socket.emit("psk:watch", { call, grid }); };
    const onSpot = (spot: ReceptionSpot) => {
      if (store.has(spot.id)) return;
      store.set(spot.id, spot);
      dirty = true;
    };
    const onStatus = ({ up }: { up: boolean }) => {
      wasLive ||= up;
      setStatus(up ? "live" : wasLive ? "offline" : "connecting");
    };
    const onDisconnect = () => setStatus("offline");
    socket.on("psk:spot", onSpot);
    socket.on("psk:status", onStatus);
    socket.on("disconnect", onDisconnect);
    // settings-data follows every sign-in, when the server starts listening for psk events.
    socket.on("settings-data", watch);
    watch();

    // Batch updates so a busy band doesn't re-render the map on every spot.
    let ticks = 0;
    const flush = setInterval(() => {
      // Once a minute also drop spots that have aged out.
      if (!dirty && ++ticks < 60) return;
      ticks = 0;
      dirty = false;
      prune(store);
      setSpots([...store.values()]);
    }, FLUSH_MS);

    return () => {
      clearInterval(flush);
      socket.off("psk:spot", onSpot);
      socket.off("psk:status", onStatus);
      socket.off("disconnect", onDisconnect);
      socket.off("settings-data", watch);
      socket.emit("psk:unwatch");
    };
  }, [socket, key, call, grid]);

  return { spots, status };
}
