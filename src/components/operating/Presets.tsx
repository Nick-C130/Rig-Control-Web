import { useContext, useState, type FormEvent } from "react";
import { Clock, Pencil, Star, Trash2 } from "lucide-react";
import { cn } from "../../utils";
import { DEFAULT_PRESETS, type Preset } from "../../utils/bandPlan";
import { OperatingContext } from "./OperatingContext";

const chip = "px-2 py-1 rounded border text-xs font-bold disabled:opacity-40";
const field = "bg-app border border-line rounded px-2 py-1 text-xs text-ink";

/** Saved frequencies, each with an optional note. Temporary ones are cleared by a restart. */
export default function Presets() {
  const ctx = useContext(OperatingContext);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  // The preset in the form: a new one, or a saved one being changed.
  const [draft, setDraft] = useState<Preset | null>(null);
  if (!ctx) return null;
  const { connected, frequencyHz, mode, presets, setPresets } = ctx;

  // Not window.prompt: the desktop app doesn't have it.
  const add = () => setDraft({ id: `${Date.now()}`, label: `${(frequencyHz / 1e6).toFixed(3)} ${mode}`, freq: frequencyHz, mode, note: "" });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const saved = { ...draft, label: draft.label.trim(), note: draft.note?.trim() || undefined, temp: draft.temp || undefined };
    if (!saved.label) return;
    setPresets(prev => prev.some(p => p.id === saved.id) ? prev.map(p => (p.id === saved.id ? saved : p)) : [...prev, saved]);
    setDraft(null);
  };

  return (
    <div className="space-y-1">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="flex items-center gap-1 text-xs font-bold text-muted hover:text-ink">
        <Star size={12} /> Presets {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="flex flex-wrap items-stretch gap-1">
          {presets.map(p => (
            <span key={p.id} className="flex">
              <button
                type="button"
                disabled={!connected}
                onClick={() => ctx.goTo(p.freq, p.mode)}
                title={[`${(p.freq / 1000).toFixed(1)} kHz ${p.mode}`, p.note, p.temp && "Temporary: cleared when the app restarts"].filter(Boolean).join("\n")}
                aria-label={p.label}
                className={cn(chip, "flex flex-col items-start bg-app border-line hover:border-emerald-500/50", p.temp && "border-dashed border-amber-500 bg-amber-500/10", p.freq === frequencyHz && "border-emerald-500 text-emerald-500")}
              >
                {p.temp ? (
                  <span className="flex items-center gap-1">
                    <Clock size={12} className="text-amber-500" />{p.label}
                    <span className="text-[10px] uppercase text-amber-500" data-testid="preset-temp">temp</span>
                  </span>
                ) : p.label}
                {p.note && <span className="max-w-[12rem] truncate font-normal text-muted" data-testid="preset-note">{p.note}</span>}
              </button>
              {editing && (
                <>
                  <button type="button" onClick={() => setDraft({ ...p, note: p.note ?? "" })} aria-label={`Edit ${p.label}`} className="px-1 text-muted"><Pencil size={12} /></button>
                  <button type="button" onClick={() => setPresets(prev => prev.filter(x => x.id !== p.id))} aria-label={`Delete ${p.label}`} className="px-1 text-red-500"><Trash2 size={12} /></button>
                </>
              )}
            </span>
          ))}
          <button type="button" disabled={!connected} onClick={add} className={cn(chip, "border-dashed border-line")}>+ Save current</button>
          <button type="button" onClick={() => { setEditing(v => !v); setDraft(null); }} className={cn(chip, "border-line text-muted")}>{editing ? "Done" : "Edit..."}</button>
          {editing && (
            <button type="button" onClick={() => setPresets(DEFAULT_PRESETS)} className={cn(chip, "border-line text-muted")}>Restore defaults</button>
          )}
          {draft && (
            <form onSubmit={save} className="flex w-full flex-wrap items-center gap-1" data-testid="preset-form">
              <input className={field} aria-label="Preset name" placeholder="Name" maxLength={60} autoFocus
                value={draft.label} onChange={e => setDraft({ ...draft, label: e.target.value })} />
              <input className={cn(field, "min-w-0 flex-1")} aria-label="Note" placeholder="Note (optional)" maxLength={500}
                value={draft.note ?? ""} onChange={e => setDraft({ ...draft, note: e.target.value })} />
              <label className="flex items-center gap-1 text-xs text-muted">
                <input type="checkbox" checked={draft.temp ?? false} onChange={e => setDraft({ ...draft, temp: e.target.checked })} />
                Temporary (cleared on restart)
              </label>
              <button type="submit" className={cn(chip, "border-emerald-500 text-emerald-500")}>Save</button>
              <button type="button" onClick={() => setDraft(null)} className={cn(chip, "border-line text-muted")}>Cancel</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
