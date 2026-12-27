import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../utils";
import {
  BANDS, bandForFreq, classHasBand,
} from "../../utils/bandPlan";
import { OperatingContext } from "./OperatingContext";
import BandBar from "./BandBar";
import BandPickerDialog from "../BandPickerDialog";
import MacroEditor from "./MacroEditor";
import MacroRow from "./MacroRow";
import ScanControls from "./ScanControls";
import Presets from "./Presets";

const chip = "px-2 py-1 rounded border text-xs font-bold disabled:opacity-40";

/** Band bar, presets, TX macros and band buttons, shown under the VFO frequency. */
export default function OperatingTools() {
  const ctx = useContext(OperatingContext);
  const [showBandPicker, setShowBandPicker] = useState(false);
  if (!ctx) return null;
  const { connected, frequencyHz, mode, licence, macros } = ctx;
  const current = bandForFreq(frequencyHz);

  return (
    <div className="space-y-2 border-t border-line pt-2" data-testid="operating-tools">
      <BandBar frequencyHz={frequencyHz} mode={mode} bandwidthHz={ctx.bandwidthHz} licence={licence} onTune={connected ? ctx.tune : undefined} />

      <ScanControls />

      {ctx.warnings.map(w => (
        <div key={w} role="alert" data-testid="privilege-warning" className="text-xs font-bold text-red-500 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">{w}</div>
      ))}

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

      <Presets />

      {macros.isEditing && <MacroEditor macros={macros} onClose={() => macros.setIsEditing(false)} />}
    </div>
  );
}
