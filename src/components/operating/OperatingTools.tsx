import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { Star, Trash2 } from "lucide-react";
import { cn } from "../../utils";
import {
  BANDS, DEFAULT_PRESETS, bandForFreq, classHasBand,
} from "../../utils/bandPlan";
import { OperatingContext } from "./OperatingContext";
import BandBar from "./BandBar";
import BandPickerDialog from "../BandPickerDialog";
import MacroEditor from "./MacroEditor";
import MacroRow from "./MacroRow";
import TxPowerSlider from "./TxPowerSlider";

const chip = "px-2 py-1 rounded border text-xs font-bold disabled:opacity-40";

/** Band bar, presets, TX macros and band buttons, shown under the VFO frequency. */
export default function OperatingTools() {
  const ctx = useContext(OperatingContext);
  const [showPresets, setShowPresets] = useState(false);
  const [editPresets, setEditPresets] = useState(false);
  const [showBandPicker, setShowBandPicker] = useState(false);
  if (!ctx) return null;
  const { connected, frequencyHz, mode, licence, macros, presets, setPresets } = ctx;
  const current = bandForFreq(frequencyHz);

  const addPreset = () => {
    const label = window.prompt("Name for this preset", `${(frequencyHz / 1e6).toFixed(3)} ${mode}`)?.trim();
    if (label) setPresets(prev => [...prev, { id: `${Date.now()}`, label, freq: frequencyHz, mode }]);
  };

  return (
    <div className="space-y-2 border-t border-line pt-2" data-testid="operating-tools">
      <BandBar frequencyHz={frequencyHz} mode={mode} bandwidthHz={ctx.bandwidthHz} licence={licence} onTune={connected ? ctx.tune : undefined} />

      {ctx.warnings.map(w => (
        <div key={w} role="alert" data-testid="privilege-warning" className="text-xs font-bold text-red-500 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">{w}</div>
      ))}

      <TxPowerSlider />

      {/* Voice clips or CW macros on the left, bands on the right. */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        {macros.kind && <MacroRow connected={connected} macros={macros} />}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1" data-testid="band-buttons">
          {BANDS.filter(b => classHasBand(licence, b)).map(b => (
            <button
              key={b.id}
              type="button"
              disabled={!connected}
              onClick={() => ctx.goToBand(b)}
              data-testid={`band-${b.id}`}
              title={`${b.id}: return to your last frequency`}
              className={cn(chip, current?.id === b.id ? "bg-emerald-500 border-emerald-500 text-white" : "bg-app border-line hover:border-emerald-500/50")}
            >{b.label}</button>
          ))}
          <button type="button" onClick={() => setShowBandPicker(true)} data-testid="band-picker-open" className={cn(chip, "bg-app border-line hover:border-emerald-500/50")}>
            Band picker
          </button>
        </div>
      </div>
      {showBandPicker && createPortal(
        <BandPickerDialog
          socket={ctx.socket}
          currentPowerWatts={ctx.powerWatts}
          onClose={() => setShowBandPicker(false)}
          onPick={ctx.goTo}
        />,
        document.body,
      )}

      <div className="space-y-1">
        <button type="button" onClick={() => setShowPresets(v => !v)} aria-expanded={showPresets} className="flex items-center gap-1 text-xs font-bold text-muted hover:text-ink">
          <Star size={12} /> Presets {showPresets ? "▾" : "▸"}
        </button>
        {showPresets && (
          <div className="flex flex-wrap gap-1">
            {presets.map(p => (
              <span key={p.id} className="flex">
                <button
                  type="button"
                  disabled={!connected}
                  onClick={() => ctx.goTo(p.freq, p.mode)}
                  title={`${(p.freq / 1000).toFixed(1)} kHz ${p.mode}`}
                  className={cn(chip, "bg-app border-line hover:border-emerald-500/50", p.freq === frequencyHz && "border-emerald-500 text-emerald-500")}
                >{p.label}</button>
                {editPresets && (
                  <button type="button" onClick={() => setPresets(prev => prev.filter(x => x.id !== p.id))} aria-label={`Delete ${p.label}`} className="px-1 text-red-500"><Trash2 size={12} /></button>
                )}
              </span>
            ))}
            <button type="button" disabled={!connected} onClick={addPreset} className={cn(chip, "border-dashed border-line")}>+ Save current</button>
            <button type="button" onClick={() => setEditPresets(v => !v)} className={cn(chip, "border-line text-muted")}>{editPresets ? "Done" : "Remove..."}</button>
            {editPresets && (
              <button type="button" onClick={() => setPresets(DEFAULT_PRESETS)} className={cn(chip, "border-line text-muted")}>Restore defaults</button>
            )}
          </div>
        )}
      </div>

      {macros.isEditing && <MacroEditor macros={macros} onClose={() => macros.setIsEditing(false)} />}
    </div>
  );
}
