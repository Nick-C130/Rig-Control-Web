import { useEffect, useRef, useState } from "react";
import { Circle, Pencil, Square, Trash2 } from "lucide-react";
import { cn } from "../../utils";
import type { TxMacros } from "../../hooks/useTxMacros";
import { startRecording, type Recorder } from "../../utils/voiceRecord";

const chip = "px-2 py-1 rounded border text-xs font-bold disabled:opacity-40";
const quiet = "py-2 flex items-center gap-1 border-line text-muted";

/** The F1-F8 send buttons. Voice clips are only shown once recorded, and can be added and removed here. */
export default function MacroRow({ connected, macros }: { connected: boolean; macros: TxMacros }) {
  const voice = macros.kind === "voice";
  const [removing, setRemoving] = useState(false);
  const [recording, setRecording] = useState<number | null>(null);
  const [error, setError] = useState("");
  const recorder = useRef<{ slot: number; rec: Recorder } | null>(null);
  const alive = useRef(true);

  const finish = async () => {
    const current = recorder.current;
    if (!current) return;
    recorder.current = null;
    setRecording(null);
    try {
      await macros.uploadClip(current.slot, await current.rec.stop());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the recording.");
    }
  };
  // Leaving the row mid-recording must still release the microphone.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void recorder.current?.rec.stop().catch(() => {});
    };
  }, []);

  const freeSlot = macros.buttons.find(b => !b.ready)?.slot;
  const record = async (slot: number) => {
    setError("");
    setRemoving(false);
    setRecording(slot);
    try {
      const rec = await startRecording(localStorage.getItem("local-audio-input"), () => void finish());
      if (!alive.current) return void rec.stop();
      recorder.current = { slot, rec };
    } catch {
      setRecording(null);
      setError("Could not open the microphone.");
    }
  };

  const remove = (slot: number, label: string) => {
    if (!window.confirm(`Delete the recording "${label}"?`)) return;
    macros.deleteClip(slot);
    macros.setVoiceLabels(prev => prev.map((l, i) => (i === slot ? "" : l)));
  };

  const buttons = voice ? macros.buttons.filter(b => b.ready) : macros.buttons;

  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="tx-macros">
      {buttons.map(b => (
        <span key={b.slot} className="flex items-center">
          <button
            type="button"
            disabled={!connected || !b.ready || (macros.sending && !b.active)}
            onClick={() => (b.active ? macros.stop() : macros.send(b.slot))}
            title={b.title}
            data-testid={`macro-${b.slot + 1}`}
            className={cn(chip, "py-2 min-w-[4.5rem]", b.active ? "bg-red-500 border-red-500 text-white" : "bg-app border-line hover:border-emerald-500/50")}
          >
            <span className="text-[0.5625rem] opacity-60 mr-1">F{b.slot + 1}</span>{b.label}
          </button>
          {voice && removing && (
            <button type="button" onClick={() => remove(b.slot, b.label)} aria-label={`Remove ${b.label}`} className="px-1 text-red-500"><Trash2 size={12} /></button>
          )}
        </span>
      ))}
      {voice && (recording !== null ? (
        <button type="button" onClick={() => void finish()} data-testid="macro-record-stop" className={cn(chip, "py-2 flex items-center gap-1 bg-red-500 border-red-500 text-white")}>
          <Square size={12} /> Stop recording F{recording + 1}
        </button>
      ) : freeSlot !== undefined && (
        <button type="button" onClick={() => void record(freeSlot)} data-testid="macro-add" title="Record a new clip from this computer's microphone (does not transmit)" className={cn(chip, "py-2 flex items-center gap-1 border-dashed border-line")}>
          <Circle size={12} className="text-red-500" /> Record new
        </button>
      ))}
      {voice && buttons.length > 0 && (
        <button type="button" onClick={() => setRemoving(v => !v)} aria-pressed={removing} data-testid="macro-remove" className={cn(chip, quiet)}>
          {removing ? "Done" : "Remove..."}
        </button>
      )}
      <button type="button" onClick={macros.stop} disabled={!macros.sending} data-testid="macro-stop" className={cn(chip, "py-2 flex items-center gap-1 border-red-500/50 text-red-500")}>
        <Square size={12} /> Stop
      </button>
      <button type="button" onClick={() => macros.setIsEditing(true)} disabled={macros.sending || recording !== null} data-testid="macro-edit" className={cn(chip, quiet)}>
        <Pencil size={12} /> Edit
      </button>
      {macros.cwSending && <span className="w-full text-[0.625rem] text-red-500">Sending: {macros.cwSending}</span>}
      {error && <span className="w-full text-xs text-red-500" role="alert">{error}</span>}
    </div>
  );
}
