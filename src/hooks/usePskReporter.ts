import { useEffect, useState } from "react";
import { parsePskSpot, pskTopics, type ReceptionSpot, type Station } from "../utils/propagation";

export const PSK_REPORTER_URL = "wss://mqtt.pskreporter.info:1886";
export const SPOT_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_SPOTS = 1000;
const FLUSH_MS = 1000;
const MAX_RECONNECT_MS = 2 * 60 * 1000;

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

/** Live PSK Reporter spots for the station, over one MQTT-over-WebSocket connection. */
export function usePskReporter(station: Station): { spots: ReceptionSpot[]; status: FeedStatus } {
  const { call, grid } = station;
  const key = `${call ?? ""}|${grid?.slice(0, 4) ?? ""}`;
  const [spots, setSpots] = useState<ReceptionSpot[]>([]);
  const [status, setStatus] = useState<FeedStatus>("off");

  useEffect(() => {
    if (cache.key !== key) cache = { key, spots: new Map() };
    const store = cache.spots;
    prune(store);
    setSpots([...store.values()]);

    const topics = pskTopics({ call, grid });
    if (topics.length === 0) {
      setStatus("off");
      return;
    }
    setStatus("connecting");

    let stopped = false;
    let dirty = false;
    let end: (() => void) | null = null;

    // Loaded on demand: most sessions never need an MQTT client.
    import("mqtt").then(mod => {
      if (stopped) return;
      const connect = mod.default?.connect ?? mod.connect;
      const client = connect(PSK_REPORTER_URL, {
        // PSK Reporter asks clients to identify themselves; IDs must be unique.
        clientId: `RigControlWeb_${(call ?? grid ?? "").replace(/\//g, ".")}_${Math.random().toString(16).slice(2, 8)}`,
        keepalive: 60,
        reconnectPeriod: 5000,
        connectTimeout: 30_000,
      });
      end = () => { client.end(true); };

      client.on("connect", () => {
        client.options.reconnectPeriod = 5000;
        setStatus("live");
        client.subscribe(topics);
      });
      // Back off while the network is down, as the feed's operators ask.
      client.on("reconnect", () => {
        client.options.reconnectPeriod = Math.min((client.options.reconnectPeriod ?? 5000) * 2, MAX_RECONNECT_MS);
      });
      client.on("close", () => { if (!stopped) setStatus("offline"); });
      client.on("error", err => console.warn("[PSK Reporter]", err.message));
      client.on("message", (_topic, payload) => {
        const spot = parsePskSpot(payload.toString());
        // Overlapping subscriptions deliver duplicates; the sequence number dedupes them.
        if (!spot || store.has(spot.id)) return;
        store.set(spot.id, spot);
        dirty = true;
      });
    }).catch(err => {
      console.warn("[PSK Reporter] could not load the MQTT client:", err);
      if (!stopped) setStatus("offline");
    });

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
      stopped = true;
      clearInterval(flush);
      end?.();
    };
  }, [key, call, grid]);

  return { spots, status };
}
