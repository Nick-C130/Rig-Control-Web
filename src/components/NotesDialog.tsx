import React, { useCallback, useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { Check, Copy, Download, Pencil, Trash2, X } from "lucide-react";
import changelog from "../../CHANGELOG.md?raw";
import type { Note, NoteKind } from "../../server/notes";
import { parseChangelog } from "../utils/changelog";
import { notesToText } from "../utils/notesText";
import { cn } from "../utils";

const NOTE_MAX_CHARS = 4000;
const SECTIONS = parseChangelog(changelog);
/** What is being typed, kept in the browser until the app has saved it. */
const DRAFT_KEY = "notes-draft";

const readDraft = () => {
  try { return localStorage.getItem(DRAFT_KEY) ?? ""; } catch { return ""; }
};
const writeDraft = (text: string) => {
  try {
    if (text) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
  } catch { /* private browsing: the draft just isn't kept */ }
};

const button = "px-2 py-1 rounded border border-line text-[0.625rem] font-bold uppercase text-muted hover:text-ink hover:bg-ink/5 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-1";

export default function NotesDialog({ socket, onClose }: { socket: Socket | null; onClose: () => void }) {
  const [tab, setTab] = useState<"notes" | "changes">("notes");
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [draft, setDraft] = useState(readDraft);
  const [kind, setKind] = useState<NoteKind>("note");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const request = useCallback(
    (event: string, data: unknown = {}) =>
      new Promise<{ ok: boolean; error?: string; notes?: Note[] }>((resolve) => {
        if (!socket?.connected) return resolve({ ok: false, error: "Not connected to the app" });
        socket.timeout(10_000).emit(event, data, (err: unknown, reply: { ok: boolean }) =>
          resolve(err ? { ok: false, error: "The app did not answer" } : reply),
        );
      }),
    [socket],
  );

  const send = useCallback(async (event: string, data: unknown) => {
    const reply = await request(event, data);
    setMessage(reply.ok ? null : { error: true, text: reply.error ?? "Could not save" });
    return reply.ok;
  }, [request]);

  useEffect(() => {
    if (!socket) return;
    const load = () => void request("notes:get").then((reply) => {
      if (reply.ok) setNotes(reply.notes ?? []);
      else setMessage({ error: true, text: reply.error ?? "Could not load" });
    });
    socket.on("notes:state", setNotes);
    // settings-data follows every sign-in, including the one after a reconnect.
    socket.on("settings-data", load);
    load();
    return () => {
      socket.off("notes:state", setNotes);
      socket.off("settings-data", load);
    };
  }, [socket, request]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const type = (text: string) => { setDraft(text); writeDraft(text); };

  const add = async () => {
    if (!draft.trim() || saving) return;
    setSaving(true);
    const ok = await send("notes:add", { kind, text: draft });
    setSaving(false);
    if (ok) type("");
  };

  const saveEdit = async () => {
    if (editing && await send("notes:update", editing)) setEditing(null);
  };

  const list = notes ?? [];
  const open = list.filter((n) => !n.done);

  const copy = async (which: Note[]) => {
    try {
      await navigator.clipboard.writeText(notesToText(which));
      setMessage({ error: false, text: `Copied ${which.length}` });
    } catch {
      setMessage({ error: true, text: "Could not copy. Use Download instead." });
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([notesToText(list)], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `rigcontrol-notes-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const tabButton = (id: typeof tab, label: string) => (
    <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={cn("px-3 py-1.5 rounded text-xs font-bold uppercase", tab === id ? "bg-ink/10 text-ink" : "text-muted hover:text-ink")}>
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm">
      <div role="dialog" aria-label="Notes and changelog" data-testid="notes-dialog"
        className="bg-panel border border-line rounded-2xl w-full max-w-xl shadow-2xl flex flex-col max-h-full">
        <div className="p-3 border-b border-line flex items-center justify-between">
          <div role="tablist" className="flex gap-1">
            {tabButton("notes", "Notes")}
            {tabButton("changes", "What's new")}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="p-1.5 rounded text-muted hover:text-ink hover:bg-ink/5">
            <X size={16} />
          </button>
        </div>

        {tab === "changes" ? (
          <div className="p-4 overflow-y-auto custom-scrollbar space-y-4" data-testid="changelog">
            {SECTIONS.map((s) => (
              <section key={s.title} className="space-y-1">
                <h3 className="text-xs font-bold uppercase text-emerald-500">{s.title}</h3>
                <ul className="list-disc pl-4 space-y-1 text-xs">
                  {s.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <>
            <div className="p-3 space-y-2 border-b border-line">
              <textarea
                autoFocus rows={3} maxLength={NOTE_MAX_CHARS} value={draft}
                onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void add(); }}
                aria-label="New note" placeholder="Jot a field note or a change you want…"
                className="w-full bg-app border border-line rounded px-2 py-1.5 text-xs focus:outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-2 flex-wrap">
                <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as NoteKind)}
                  className="bg-app border border-line rounded px-2 py-1 text-xs">
                  <option value="note">Field note</option>
                  <option value="request">Request</option>
                </select>
                <button type="button" className={button} disabled={!draft.trim() || saving} onClick={() => void add()}>Add</button>
                <span role="status" className={cn("text-[0.625rem]", message?.error ? "text-red-500" : "text-muted")}>{message?.text}</span>
              </div>
            </div>

            <ul className="p-3 overflow-y-auto custom-scrollbar space-y-2 flex-1 min-h-0" data-testid="notes-list">
              {notes === null && <li className="text-xs text-faint">Loading…</li>}
              {notes?.length === 0 && <li className="text-xs text-faint">Nothing yet. Entries are saved on this computer.</li>}
              {[...list].reverse().map((n) => (
                <li key={n.id} className="border border-line rounded p-2 flex gap-2 items-start">
                  <input type="checkbox" checked={n.done} aria-label={`Done: ${n.text}`} className="mt-0.5"
                    onChange={(e) => void send("notes:update", { id: n.id, done: e.target.checked })} />
                  <div className="flex-1 min-w-0">
                    <p className="text-[0.625rem] text-faint uppercase">
                      {n.kind === "request" ? "Request" : "Field note"} · {new Date(n.created).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                    </p>
                    {editing?.id === n.id ? (
                      <textarea autoFocus rows={3} maxLength={NOTE_MAX_CHARS} value={editing.text} aria-label="Edit note"
                        onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                        className="w-full bg-app border border-line rounded px-2 py-1 text-xs" />
                    ) : (
                      <p className={cn("text-xs whitespace-pre-wrap break-words", n.done && "line-through text-muted")}>{n.text}</p>
                    )}
                  </div>
                  {editing?.id === n.id ? (
                    <button type="button" className={button} aria-label="Save edit" onClick={() => void saveEdit()}><Check size={12} /></button>
                  ) : (
                    <button type="button" className={button} aria-label="Edit" onClick={() => setEditing({ id: n.id, text: n.text })}><Pencil size={12} /></button>
                  )}
                  <button type="button" className={cn(button, confirmDelete === n.id && "text-red-500 border-red-500")}
                    aria-label={confirmDelete === n.id ? "Confirm delete" : "Delete"}
                    onClick={() => {
                      if (confirmDelete !== n.id) return setConfirmDelete(n.id);
                      setConfirmDelete(null);
                      void send("notes:delete", { id: n.id });
                    }}>
                    <Trash2 size={12} />{confirmDelete === n.id && "Sure?"}
                  </button>
                </li>
              ))}
            </ul>

            <div className="p-3 border-t border-line flex gap-2 flex-wrap">
              <button type="button" className={button} disabled={!open.length} onClick={() => void copy(open)}><Copy size={12} />Copy open</button>
              <button type="button" className={button} disabled={!list.length} onClick={() => void copy(list)}><Copy size={12} />Copy all</button>
              <button type="button" className={button} disabled={!list.length} onClick={download}><Download size={12} />Download</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
