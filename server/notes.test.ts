// @vitest-environment node
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestContext, createServerSocket } from "../tests/helpers/serverContext";
import { createNotes, type Note } from "./notes";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-notes-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

function start(signedIn = true) {
  const { ctx } = createTestContext();
  const emitted: string[] = [];
  Object.assign(ctx.io, { to: () => ({ emit: (event: string) => emitted.push(event) }) });
  const client = createServerSocket();
  if (signedIn) ctx.authenticatedSockets.set(client.socket.id, { role: "user" } as any);
  createNotes(ctx, dir).register(client.socket);
  const call = (event: string, data: unknown = {}) => {
    const ack = vi.fn();
    client.receive(event, data, ack);
    return ack.mock.calls[0][0] as { ok: boolean; error?: string; notes: Note[] };
  };
  return { call, emitted };
}

describe("notes", () => {
  it("keeps entries across a restart", () => {
    const first = start();
    expect(first.call("notes:add", { kind: "request", text: "  Volume slider\r\nfor the headset  " }).ok).toBe(true);
    const [note] = start().call("notes:get").notes;
    expect(note).toMatchObject({ kind: "request", text: "Volume slider\nfor the headset", done: false });
    expect(note.created).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("edits, ticks off and deletes, telling signed-in clients", () => {
    const { call, emitted } = start();
    call("notes:add", { text: "one" });
    const [{ id }] = call("notes:get").notes;
    call("notes:update", { id, text: "two" });
    call("notes:update", { id, done: true });
    expect(call("notes:get").notes[0]).toMatchObject({ kind: "note", text: "two", done: true });
    call("notes:delete", { id });
    expect(call("notes:get").notes).toEqual([]);
    expect(emitted).toContain("notes:state");
    // Flagged, not removed.
    expect(JSON.parse(fs.readFileSync(path.join(dir, "notes.json"), "utf-8")).notes).toHaveLength(1);
  });

  it("refuses empty text, unknown ids and signed-out clients", () => {
    const { call } = start();
    expect(call("notes:add", { text: "   " }).ok).toBe(false);
    expect(call("notes:update", { id: "nope", done: true }).ok).toBe(false);
    expect(start(false).call("notes:get")).toEqual({ ok: false, error: "Not signed in" });
  });

  it("sets an unreadable file aside and recovers from the backup", () => {
    const { call } = start();
    call("notes:add", { text: "one" });
    call("notes:add", { text: "two" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, "notes.json"), "{half");
    expect(start().call("notes:get").notes.map((n) => n.text)).toEqual(["one"]);
    expect(fs.readdirSync(dir).some((f) => f.startsWith("notes.json.corrupt-"))).toBe(true);
  });
});
