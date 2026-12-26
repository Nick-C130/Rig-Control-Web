import { useState } from "react";
import { LICENCE_LABELS, type LicenceClass } from "../../utils/bandPlan";

export interface StationSettingsProps {
  licence: LicenceClass;
  setLicence: (licence: LicenceClass) => void;
  radioMaxWatts: number;
  setRadioMaxWatts: (watts: number) => void;
}

const field = "w-full bg-app border border-line rounded px-3 py-2 text-sm focus:outline-none focus:border-emerald-500 text-ink";

/** Licence class and radio maximum power: they set the band warnings and the power slider's watts. */
export default function StationSettings({ licence, setLicence, radioMaxWatts, setRadioMaxWatts }: StationSettingsProps) {
  // Held while typing, so clearing the box does not snap back to the default.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="grid grid-cols-2 gap-4">
      <label className="space-y-1 text-[0.625rem] uppercase text-muted">
        Licence class
        <select value={licence} onChange={e => setLicence(e.target.value as LicenceClass)} data-testid="licence-class" className={field}>
          {Object.entries(LICENCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-[0.625rem] uppercase text-muted">
        Radio max power (W)
        <input
          type="number"
          min={1}
          max={2000}
          value={draft ?? radioMaxWatts}
          onChange={e => { setDraft(e.target.value); setRadioMaxWatts(Number(e.target.value)); }}
          onBlur={() => setDraft(null)}
          data-testid="radio-max-watts"
          className={field}
        />
      </label>
    </div>
  );
}
