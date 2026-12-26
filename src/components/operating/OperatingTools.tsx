import { useContext, useState } from "react";
import { Pencil, Square, Star, Trash2 } from "lucide-react";
import { cn } from "../../utils";
import {
  BANDS, DEFAULT_PRESETS, LICENCE_LABELS, bandForFreq, classHasBand, type LicenceClass,
} from "../../utils/bandPlan";
import { OperatingContext } from "./OperatingContext";
import BandBar from "./BandBar";
import PowerControl from "./PowerControl";
import MacroEditor from "./MacroEditor";

const chip = "px-2 py-1 rounded border text-xs font-bold disabled:opacity-40";

/** Band bar, band buttons, presets, power and TX macros, shown under the VFO frequency. */
export default function OperatingTools() {
  const ctx = useContext(OperatingContext);
  const [showPresets, setShowPresets] = useState(false);
  const [editPresets, setEditPresets] = useState(false);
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
      {ctx.note && <div data-testid="bandplan-note" className="text-[0.625rem] text-amber-500">{ctx.note}</div>}

      <div className="flex flex-wrap items-center gap-1">
        {BANDS.map(b => {
          const allowed = classHasBand(licence, b);
          return (
            <button
              key={b.id}
              type="button"
              disabled={!connected}
              onClick={() => ctx.goToBand(b)}
              data-testid={`band-${b.id}`}
              title={allowed ? `${b.id}: return to your last frequency` : `${b.id}: receive only for ${LICENCE_LABELS[licence]}`}
              className={cn(chip,
                current?.id === b.id ? "bg-emerald-500 border-emerald-500 text-white" : "bg-app border-line hover:border-emerald-500/50",
                !allowed && current?.id !== b.id && "text-muted line-through")}
            >{b.label}</button>
          );
        })}
        <label className="ml-auto flex items-center gap-1 text-[0.625rem] text-muted">
          Licence
          <select
            value={licence}
            onChange={e => ctx.setLicence(e.target.value as LicenceClass)}
            data-testid="licence-class"
            className="bg-app border border-line rounded px-1 py-0.5 text-xs"
          >
            {Object.entries(LICENCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>

      <PowerControl
        connected={connected}
        rfPower={ctx.rfPower}
        maxWatts={ctx.radioMaxWatts}
        setMaxWatts={ctx.setRadioMaxWatts}
        licence={licence}
        mode={mode}
        setPower={ctx.setPower}
      />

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

      {macros.kind && (
        <div className="flex flex-wrap items-center gap-1" data-testid="tx-macros">
          {macros.buttons.map(b => (
            <button
              key={b.slot}
              type="button"
              disabled={!connected || !b.ready || (macros.sending && !b.active)}
              onClick={() => (b.active ? macros.stop() : macros.send(b.slot))}
              title={b.title}
              data-testid={`macro-${b.slot + 1}`}
              className={cn(chip, "py-2 min-w-[4.5rem]", b.active ? "bg-red-500 border-red-500 text-white" : "bg-app border-line hover:border-emerald-500/50")}
            >
              <span className="text-[0.5625rem] opacity-60 mr-1">F{b.slot + 1}</span>{b.label}
            </button>
          ))}
          <button type="button" onClick={macros.stop} disabled={!macros.sending} data-testid="macro-stop" className={cn(chip, "py-2 flex items-center gap-1 border-red-500/50 text-red-500")}>
            <Square size={12} /> Stop
          </button>
          <button type="button" onClick={() => macros.setIsEditing(true)} disabled={macros.sending} data-testid="macro-edit" className={cn(chip, "py-2 flex items-center gap-1 border-line text-muted")}>
            <Pencil size={12} /> Edit
          </button>
          {macros.cwSending && <span className="w-full text-[0.625rem] text-red-500">Sending: {macros.cwSending}</span>}
        </div>
      )}
      {macros.isEditing && <MacroEditor macros={macros} onClose={() => macros.setIsEditing(false)} />}
    </div>
  );
}
