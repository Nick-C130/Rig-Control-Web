// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "events";
import { createPskHub, parsePskSpot, registerPskHandlers, releasePskForSocket, stationTopics, topicMatches } from "./pskReporter";

const payload = (sq: number) => Buffer.from(JSON.stringify({
  sq, f: 14074123, md: "FT8", rp: -12, t: 1_700_000_000, t_tx: 1_699_999_985, b: "20m",
  sc: "VK2ABC", sl: "QF56od", sa: 150, rc: "JA1XYZ", rl: "PM95", ra: 339,
}));
const TOPIC = "pskr/filter/v2/20m/FT8/VK2ABC/JA1XYZ/QF56/PM95/150/339";

describe("stationTopics", () => {
  it("watches both ends for call and 4-character grid", () => {
    expect(stationTopics("vk2abc", "qf56od")).toEqual([
      "pskr/filter/v2/+/+/VK2ABC/#",
      "pskr/filter/v2/+/+/+/VK2ABC/#",
      "pskr/filter/v2/+/+/+/+/QF56/#",
      "pskr/filter/v2/+/+/+/+/+/QF56/#",
    ]);
  });

  it("also watches the plain call of a suffixed one", () => {
    expect(stationTopics("VK2ABC/P", "")).toEqual([
      "pskr/filter/v2/+/+/VK2ABC.P/#",
      "pskr/filter/v2/+/+/+/VK2ABC.P/#",
      "pskr/filter/v2/+/+/VK2ABC/#",
      "pskr/filter/v2/+/+/+/VK2ABC/#",
    ]);
  });

  it("drops anything that could widen the subscription", () => {
    expect(stationTopics("#", "+")).toEqual([]);
    expect(stationTopics("VK2/#", "QF+6")).toEqual([]);
    expect(stationTopics(undefined, 5)).toEqual([]);
  });
});

describe("topicMatches", () => {
  it("handles + and #", () => {
    expect(topicMatches("pskr/filter/v2/+/FT8/+/+/+/+/150/+", TOPIC)).toBe(true);
    expect(topicMatches("pskr/filter/v2/+/+/VK2ABC/#", TOPIC)).toBe(true);
    expect(topicMatches("pskr/filter/v2/+/+/+/VK2ABC/#", TOPIC)).toBe(false);
    expect(topicMatches("pskr/filter/v2/+/FT4/#", TOPIC)).toBe(false);
  });
});

describe("parsePskSpot", () => {
  it("reads the feed fields", () => {
    expect(parsePskSpot(payload(7).toString(), 1_900_000_000_000)).toMatchObject({
      id: "7", band: "20m", snr: -12, time: 1_700_000_000_000, txTime: 1_699_999_985_000,
      senderDxcc: 150, receiverDxcc: 339,
    });
  });

  it("clamps future times and rejects junk", () => {
    expect(parsePskSpot(payload(1).toString(), 1000)!.time).toBe(1000);
    for (const junk of ["not json", "null", "{}"]) expect(parsePskSpot(junk)).toBeNull();
  });
});

function fakeBroker() {
  const clients: any[] = [];
  const connect = vi.fn(() => {
    const client: any = Object.assign(new EventEmitter(), {
      connected: false,
      options: {},
      subscribe: vi.fn((_topics: string[], done: () => void) => done()),
      unsubscribe: vi.fn(),
      end: vi.fn(),
    });
    clients.push(client);
    return client;
  });
  const goLive = () => { clients.at(-1).connected = true; clients.at(-1).emit("connect"); };
  return { connect, clients, goLive };
}

describe("shared connection", () => {
  it("connects once, delivers each spot once per subscriber, and closes with the last", () => {
    const broker = fakeBroker();
    const hub = createPskHub(broker.connect as any, () => "mqtt://test");
    const a = { onSpot: vi.fn(), onStatus: vi.fn() };
    const b = { onSpot: vi.fn(), onStatus: vi.fn() };

    const stopA = hub.subscribe(stationTopics("VK2ABC", "QF56"), a);
    broker.goLive();
    const stopB = hub.subscribe(["pskr/filter/v2/+/FT8/+/+/+/+/150/+"], b);
    expect(broker.connect).toHaveBeenCalledTimes(1);
    expect(a.onStatus.mock.calls).toEqual([[false], [true]]);
    expect(b.onStatus.mock.calls).toEqual([[false], [true]]);

    // The broker sends one copy per matching filter.
    broker.clients[0].emit("message", TOPIC, payload(1));
    broker.clients[0].emit("message", TOPIC, payload(1));
    expect(a.onSpot).toHaveBeenCalledTimes(1);
    expect(b.onSpot).toHaveBeenCalledTimes(1);

    broker.clients[0].emit("close");
    expect(a.onStatus).toHaveBeenLastCalledWith(false);

    stopA();
    expect(broker.clients[0].end).not.toHaveBeenCalled();
    stopB();
    expect(broker.clients[0].end).toHaveBeenCalled();
  });
});

describe("socket watch", () => {
  it("replaces the watch when the station changes and ignores repeats", () => {
    const socket: any = Object.assign(new EventEmitter(), { id: "s1" });
    const sent: unknown[][] = [];
    const incoming = new EventEmitter();
    socket.on = incoming.on.bind(incoming);
    socket.emit = (...args: unknown[]) => { sent.push(args); return true; };
    const stop = vi.fn();
    const subscribe = vi.fn(() => stop);

    registerPskHandlers(socket, subscribe);
    incoming.emit("psk:watch", { call: "VK2ABC" });
    incoming.emit("psk:watch", { call: "VK2ABC" });
    expect(subscribe).toHaveBeenCalledTimes(1);
    incoming.emit("psk:watch", { call: "VK2ABC", grid: "QF56" });
    expect(stop).toHaveBeenCalledTimes(1);
    releasePskForSocket("s1");
    expect(stop).toHaveBeenCalledTimes(2);
  });
});
