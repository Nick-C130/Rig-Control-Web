import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Circle, Play, Square, Trash2, X } from "lucide-react";
import type { TxMacros } from "../../hooks/useTxMacros";
import { MACRO_SLOTS } from "../../utils/macros";
import { MAX_RECORD_SECONDS, playLocally, startRecording, type Recorder } from "../../utils/voiceRecord";

const input = "bg-app border border-line rounded px-2 py-1 text-xs";
const iconButton = "p-1.5 rounded border border-line bg-app hover:border-emerald-500/50 disabled:opacity-40";

export default function MacroEditor({ macros, onClose }: { macros: TxMacros; onClose: () => void }) {
  const voice = macros.kind !== "cw";
  const [recording, setRecording] = useState<number | null>(null);
  const [error, setError] = useState("");
  const recorder = useRef<{ slot: number; rec: Recorder } | null>(null);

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
  // Closing the dialog mid-recording must still release the microphone.
  useEffect(() => () => { void recorder.current?.rec.stop().catch(() => {}); }, []);

  const record = async (slot: number) => {
    setError("");
    try {
      const rec = await startRecording(localStorage.getItem("local-audio-input"), () => void finish());
      recorder.current = { slot, rec };
      setRecording(slot);
    } catch {
      setError("Could not open the microphone.");
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-black/80 overflow-y-auto font-mono text-ink">
      <div className="bg-panel border border-line rounded-2xl w-full max-w-xl shadow-2xl" role="dialog" aria-label="Edit macros">
        <div className="p-4 border-b border-line flex justify-between items-center">
          <h2 className="text-sm font-bold uppercase">{voice ? "Voice keyer clips" : "CW macros"}</h2>
          <button type="button" onClick={onClose} disabled={recording !== null} className={iconButton} aria-label="Close"><X size={14} /></button>
        </div>
        <div className="p-4 space-y-2">
          <p className="text-[0.625rem] text-muted">
            {voice
              ? `Record up to ${MAX_RECORD_SECONDS} seconds per button. Send with F1-F8, stop with Esc.`
              : "{MYCALL} is your login callsign and {PARK} your park reference. Send with F1-F8, stop with Esc or the paddle. Speed follows the keyer's WPM."}
          </p>
          {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
          {Array.from({ length: MACRO_SLOTS }, (_, slot) => (
            <div key={slot} className="flex items-center gap-2">
              <span className="text-[0.625rem] font-bold text-muted w-5">F{slot + 1}</span>
              {voice ? (
                <>
                  <input
                    className={`${input} flex-1 min-w-0`}
                    value={macros.voiceLabels[slot] ?? ""}
                    placeholder={`Clip ${slot + 1}`}
                    maxLength={16}
                    onChange={e => macros.setVoiceLabels(prev => Array.from({ length: MACRO_SLOTS }, (_, i) => (i === slot ? e.target.value : prev[i] ?? "")))}
                  />
                  {recording === slot ? (
                    <button type="button" className={`${iconButton} text-red-500`} onClick={() => void finish()} aria-label={`Stop recording F${slot + 1}`}><Square size={14} /></button>
                  ) : (
                    <button type="button" className={`${iconButton} text-red-500`} disabled={recording !== null} onClick={() => void record(slot)} aria-label={`Record F${slot + 1}`}><Circle size={14} /></button>
                  )}
                  <button
                    type="button"
                    className={iconButton}
                    disabled={!macros.buttons[slot].ready || recording !== null}
                    onClick={async () => { const pcm = await macros.fetchClip(slot); if (pcm) await playLocally(pcm); }}
                    aria-label={`Listen to F${slot + 1}`}
                    title="Listen here (does not transmit)"
                  ><Play size={14} /></button>
                  <button type="button" className={iconButton} disabled={!macros.buttons[slot].ready || recording !== null} onClick={() => macros.deleteClip(slot)} aria-label={`Delete F${slot + 1}`}><Trash2 size={14} /></button>
                </>
              ) : (
                (["label", "text"] as const).map(field => (
                  <input
                    key={field}
                    className={`${input} ${field === "text" ? "flex-1 min-w-0 uppercase" : "w-24"}`}
                    value={macros.cwMacros[slot]?.[field] ?? ""}
                    placeholder={field}
                    maxLength={field === "text" ? 120 : 16}
                    aria-label={`F${slot + 1} ${field}`}
                    onChange={e => macros.setCwMacros(prev => Array.from({ length: MACRO_SLOTS }, (_, i) => ({
                      label: "", text: "", ...prev[i], ...(i === slot && { [field]: e.target.value }),
                    })))}
                  />
                ))
              )}
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
