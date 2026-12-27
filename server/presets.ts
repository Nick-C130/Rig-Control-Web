// Saved frequencies and their notes, one file per callsign in <dataDir>/freq-presets/. They live
// on the server so that restarting, clearing the browser or using another device keeps them.
// Temporary ones are only held in memory, so restarting the app clears them.
import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";

export interface SavedPreset { id: string; label: string; freq: number; mode: string; note?: string; temp?: boolean }

const MAX_PRESETS = 200;
const MAX_NOTE = 500;

export function presetsFile(dataDir: string, callsign: string): string {
  const safe = callsign.toUpperCase().replace(/[^A-Z0-9]/g, "_").slice(0, 32) || "_";
  return path.join(dataDir, "freq-presets", `${safe}.json`);
}

/** The list as it may be stored, or null if it is not a list. Bad entries are dropped. */
export function parsePresets(raw: unknown): SavedPreset[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, MAX_PRESETS).flatMap((item) => {
    const { id, label, freq, mode, note, temp } = (item ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || typeof label !== "string" || typeof mode !== "string" || !Number.isFinite(freq)) return [];
    const preset: SavedPreset = { id: id.slice(0, 40), label: label.slice(0, 60), freq: freq as number, mode: mode.slice(0, 12) };
    if (typeof note === "string" && note) preset.note = note.slice(0, MAX_NOTE);
    if (temp === true) preset.temp = true;
    return [preset];
  });
}

/** Temporary presets by file, one set per running server. */
const temporary = new WeakMap<ServerContext, Map<string, SavedPreset[]>>();

/** null when this callsign has never saved any. */
function load(file: string): SavedPreset[] | null {
  try {
    return parsePresets(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[PRESETS] Could not read saved frequencies:", err);
    return null;
  }
}

export function registerPresetHandlers(socket: Socket, ctx: ServerContext): void {
  const callsignOf = (id: string) => ctx.authenticatedSockets.get(id)?.callsign ?? "";
  const file = () => presetsFile(ctx.dataDir, callsignOf(socket.id));

  const temps = temporary.get(ctx) ?? new Map<string, SavedPreset[]>();
  temporary.set(ctx, temps);

  socket.on("presets:get", () => {
    const target = file();
    const kept = load(target);
    const temp = temps.get(target) ?? [];
    socket.emit("presets:state", { presets: kept || temp.length ? [...(kept ?? []), ...temp] : null });
  });

  socket.on("presets:save", (msg: { presets?: unknown } = {}) => {
    const presets = parsePresets(msg.presets);
    if (!presets) return;
    try {
      const target = file();
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Written aside and renamed, so that a power cut cannot leave half a list.
      fs.writeFileSync(`${target}.tmp`, JSON.stringify(presets.filter((p) => !p.temp), null, 2));
      fs.renameSync(`${target}.tmp`, target);
      temps.set(target, presets.filter((p) => p.temp));
    } catch (err) {
      console.error("[PRESETS] Failed to save:", err);
      socket.emit("rig-op-error", "Could not save the frequency list.");
      return;
    }
    // The same operator may have the app open elsewhere.
    for (const id of ctx.authenticatedSockets.keys()) {
      if (id !== socket.id && callsignOf(id) === callsignOf(socket.id)) ctx.io.to(id).emit("presets:state", { presets });
    }
  });
}
