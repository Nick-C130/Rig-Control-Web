// Requests and field notes jotted inside the app. They live in <dataDir>/notes.json, so they
// survive restarts and need no internet. Deletes are flags, so a mistake can be recovered.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { readJson, writeJsonAtomic } from "./logbook.ts";

export const NOTE_KINDS = ["note", "request"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface Note {
  id: string;
  kind: NoteKind;
  text: string;
  /** ISO time it was first written. */
  created: string;
  done: boolean;
  deleted?: boolean;
}

interface NotesFile {
  version: 1;
  notes: Note[];
}

const NOTE_MAX_CHARS = 4000;

/** Keeps line breaks and tabs; other control characters are dropped. */
function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, NOTE_MAX_CHARS);
}

function loadNotes(file: string): Note[] {
  if (!fs.existsSync(file) && !fs.existsSync(`${file}.bak`)) return [];
  let data = readJson<NotesFile>(file);
  if (!data || !Array.isArray(data.notes)) {
    // Keep the unreadable file for recovery; never overwrite notes we couldn't read.
    if (fs.existsSync(file)) {
      const aside = `${file}.corrupt-${Date.now()}`;
      fs.renameSync(file, aside);
      console.error(`[NOTES] ${file} was unreadable; moved to ${aside}`);
    }
    data = readJson<NotesFile>(`${file}.bak`);
  }
  return data && Array.isArray(data.notes) ? data.notes : [];
}

export function createNotes(ctx: ServerContext, dataDir: string) {
  const file = path.join(dataDir, "notes.json");
  let notes = loadNotes(file);

  const visible = () => notes.filter((n) => !n.deleted);

  /** Saves `next` and tells every signed-in client; nothing changes if the save fails. */
  const commit = (next: Note[]): { ok: boolean; error?: string } => {
    try {
      writeJsonAtomic(file, { version: 1, notes: next } satisfies NotesFile);
    } catch (e: any) {
      console.error("[NOTES] Failed to save:", e);
      return { ok: false, error: `Could not save: ${e?.message ?? e}` };
    }
    notes = next;
    for (const id of ctx.authenticatedSockets.keys()) ctx.io.to(id).emit("notes:state", visible());
    return { ok: true };
  };

  const add = (input: any) => {
    const text = cleanText(input?.text);
    if (!text) return { ok: false, error: "Write something first" };
    const kind: NoteKind = input?.kind === "request" ? "request" : "note";
    return commit([...notes, { id: crypto.randomUUID(), kind, text, created: new Date().toISOString(), done: false }]);
  };

  const change = (id: unknown, patch: (note: Note) => Partial<Note>) => {
    const note = notes.find((n) => n.id === id && !n.deleted);
    if (!note) return { ok: false, error: "That entry no longer exists" };
    return commit(notes.map((n) => (n === note ? { ...n, ...patch(note) } : n)));
  };

  const update = (input: any) => {
    const text = input?.text === undefined ? undefined : cleanText(input.text);
    if (text === "") return { ok: false, error: "Write something first" };
    return change(input?.id, (note) => ({
      text: text ?? note.text,
      done: typeof input?.done === "boolean" ? input.done : note.done,
    }));
  };

  const register = (socket: Socket) => {
    // Handlers outlive a logout on the same socket, so every event re-checks the session.
    const on = (event: string, handler: (data: any) => unknown) => {
      socket.on(event, (data: any, ack?: (reply: unknown) => void) => {
        const result = ctx.authenticatedSockets.has(socket.id) ? handler(data) : { ok: false, error: "Not signed in" };
        if (typeof ack === "function") ack(result);
      });
    };
    on("notes:get", () => ({ ok: true, notes: visible() }));
    on("notes:add", add);
    on("notes:update", update);
    on("notes:delete", (data) => change(data?.id, () => ({ deleted: true })));
  };

  return { register };
}
