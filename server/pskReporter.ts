// The app's one connection to the PSK Reporter MQTT feed (https://mqtt.pskreporter.info/).
// Server modules share it through subscribePsk(); browsers through the psk:* Socket.IO events.
// It connects on the first subscriber and disconnects on the last. The feed is
// live only (no history), so a gap in the connection is a gap in the reports.
import mqtt from "mqtt";
import type { Socket } from "socket.io";

const DEFAULT_URL = "mqtts://mqtt.pskreporter.info:1884";
const RECONNECT_MS = 5000;
const MAX_RECONNECT_MS = 2 * 60 * 1000;
const SEEN_LIMIT = 5000;

export interface PskSpot {
  /** PSK Reporter sequence number (sq), for de-duplication. */
  id: string;
  band: string;
  mode: string;
  snr: number | null;
  freq: number;
  /** Receiver's report time, ms since epoch. */
  time: number;
  /** Start of the transmission, ms since epoch, when the feed can tell. */
  txTime: number | null;
  senderCall: string;
  senderGrid: string;
  senderDxcc: number | null;
  receiverCall: string;
  receiverGrid: string;
  receiverDxcc: number | null;
}

export interface PskHandlers {
  onSpot: (spot: PskSpot) => void;
  /** Called at once and on every change. True means connected and subscribed. */
  onStatus?: (up: boolean) => void;
}

export function parsePskSpot(payload: string, now = Date.now()): PskSpot | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 20) : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  // Never in the future: a receiver with a fast clock must not outlive age filters.
  const ms = (v: unknown) => (typeof v === "number" ? Math.min(v * 1000, now) : null);
  const spot: PskSpot = {
    id: String(raw.sq ?? `${raw.sc}|${raw.rc}|${raw.f}|${raw.t}`),
    band: str(raw.b),
    mode: str(raw.md),
    snr: num(raw.rp),
    freq: num(raw.f) ?? 0,
    time: ms(raw.t) ?? now,
    txTime: ms(raw.t_tx),
    senderCall: str(raw.sc).toUpperCase(),
    senderGrid: str(raw.sl).toUpperCase(),
    senderDxcc: num(raw.sa),
    receiverCall: str(raw.rc).toUpperCase(),
    receiverGrid: str(raw.rl).toUpperCase(),
    receiverDxcc: num(raw.ra),
  };
  return spot.band && spot.senderCall && spot.receiverCall ? spot : null;
}

/**
 * Topic filters for a station: its callsign and 4-character grid at either end.
 * Levels after pskr/filter/v2 are band/mode/senderCall/receiverCall/senderGrid/
 * receiverGrid/senderDxcc/receiverDxcc, and callsign slashes are sent as dots.
 * A suffixed call (/P) also watches the plain one. Anything that isn't a
 * callsign or grid is dropped, so input can't widen the subscription.
 */
export function stationTopics(call: unknown, grid: unknown): string[] {
  const topics: string[] = [];
  const prefix = "pskr/filter/v2/+/+";
  const c = typeof call === "string" ? call.trim().toUpperCase() : "";
  if (/^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9/]{3,20}$/.test(c)) {
    const base = c.split("/").reduce((a, b) => (/[0-9]/.test(b) && b.length > a.length ? b : a), "");
    for (const name of new Set([c, base || c])) {
      const level = name.replace(/\//g, ".");
      topics.push(`${prefix}/${level}/#`, `${prefix}/+/${level}/#`);
    }
  }
  const g = typeof grid === "string" ? grid.trim().toUpperCase().slice(0, 4) : "";
  if (/^[A-R]{2}[0-9]{2}$/.test(g)) {
    topics.push(`${prefix}/+/+/${g}/#`, `${prefix}/+/+/+/${g}/#`);
  }
  return topics;
}

/** MQTT topic filter matching (+ is one level, a trailing # is the rest). */
export function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split("/");
  const t = topic.split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (i >= t.length || (f[i] !== "+" && f[i] !== t[i])) return false;
  }
  return f.length === t.length;
}

type Client = Pick<mqtt.MqttClient, "on" | "subscribe" | "unsubscribe" | "end" | "connected" | "options">;
type Connect = (url: string, options: mqtt.IClientOptions) => Client;

interface Subscriber {
  topics: string[];
  handlers: PskHandlers;
  seen: Set<string>;
}

export function createPskHub(connect: Connect = mqtt.connect, url = () => process.env.RCW_PSK_URL || DEFAULT_URL) {
  const subscribers = new Set<Subscriber>();
  let client: Client | null = null;

  const status = (sub: Subscriber, up: boolean) => sub.handlers.onStatus?.(up);
  const wanted = () => [...new Set([...subscribers].flatMap(s => s.topics))];

  // Tells the given subscribers they are live once the broker has their topics.
  const subscribeTopics = (c: Client, topics: string[], targets: () => Iterable<Subscriber>) => {
    c.subscribe(topics, err => {
      if (err) return console.warn("[PSK Reporter] subscribe failed:", err.message);
      if (c !== client) return;
      for (const sub of targets()) if (subscribers.has(sub)) status(sub, true);
    });
  };

  const open = () => {
    const c = connect(url(), {
      // PSK Reporter asks clients to identify themselves; IDs must be unique.
      clientId: `RigControlWeb_${Math.random().toString(16).slice(2, 10)}`,
      keepalive: 60,
      reconnectPeriod: RECONNECT_MS,
      connectTimeout: 30_000,
      resubscribe: false,
    });
    client = c;
    c.on("connect", () => {
      c.options.reconnectPeriod = RECONNECT_MS;
      subscribeTopics(c, wanted(), () => subscribers);
    });
    // Back off while the network is down, as the feed's operators ask.
    c.on("reconnect", () => {
      c.options.reconnectPeriod = Math.min((c.options.reconnectPeriod ?? RECONNECT_MS) * 2, MAX_RECONNECT_MS);
    });
    c.on("close", () => {
      if (c === client) for (const sub of subscribers) status(sub, false);
    });
    c.on("error", err => console.warn("[PSK Reporter]", err.message));
    c.on("message", (topic, payload) => {
      let spot: PskSpot | null | undefined;
      for (const sub of subscribers) {
        if (!sub.topics.some(f => topicMatches(f, topic))) continue;
        spot ??= parsePskSpot(payload.toString());
        if (!spot) return;
        // Overlapping filters deliver duplicates; each subscriber sees a spot once.
        if (sub.seen.has(spot.id)) continue;
        sub.seen.add(spot.id);
        if (sub.seen.size > SEEN_LIMIT) sub.seen.delete(sub.seen.values().next().value!);
        try {
          sub.handlers.onSpot(spot);
        } catch (e) {
          console.error("[PSK Reporter] subscriber failed:", e);
        }
      }
    });
  };

  const close = () => {
    const c = client;
    client = null;
    c?.end(true);
  };

  /** Receive every spot matching any of the topic filters. Returns an unsubscribe function. */
  const subscribe = (topics: string[], handlers: PskHandlers): (() => void) => {
    if (topics.length === 0) return () => {};
    const sub: Subscriber = { topics, handlers, seen: new Set() };
    subscribers.add(sub);
    status(sub, false);
    if (!client) open();
    else if (client.connected) subscribeTopics(client, topics, () => [sub]);

    return () => {
      if (!subscribers.delete(sub)) return;
      if (subscribers.size === 0) return close();
      const still = new Set(wanted());
      const unused = sub.topics.filter(t => !still.has(t));
      if (unused.length && client?.connected) client.unsubscribe(unused);
    };
  };

  return { subscribe, close };
}

const hub = createPskHub();
export const subscribePsk = hub.subscribe;
export const closePsk = hub.close;

const watches = new Map<string, { key: string; stop: () => void }>();

export function releasePskForSocket(socketId: string): void {
  watches.get(socketId)?.stop();
  watches.delete(socketId);
}

/** The browser map: watches one station per socket, pushing psk:spot and psk:status. */
export function registerPskHandlers(socket: Socket, subscribe = subscribePsk): void {
  let up = false;
  socket.on("psk:watch", (data: { call?: unknown; grid?: unknown } = {}) => {
    const topics = stationTopics(data?.call, data?.grid);
    const key = topics.join(" ");
    // Clients re-send this after every sign-in and settings change.
    if (watches.get(socket.id)?.key === key) {
      socket.emit("psk:status", { up });
      return;
    }
    releasePskForSocket(socket.id);
    up = false;
    if (!topics.length) return;
    watches.set(socket.id, {
      key,
      stop: subscribe(topics, {
        onSpot: spot => socket.emit("psk:spot", spot),
        onStatus: next => {
          up = next;
          socket.emit("psk:status", { up });
        },
      }),
    });
  });
  socket.on("psk:unwatch", () => releasePskForSocket(socket.id));
}
