// How loud this browser plays receive audio (0..2). Only this app's own output; the system volume is left alone.
const KEY = "local-audio-inbound-volume";
const listeners = new Set<() => void>();

function load(): number {
  try {
    const saved = parseFloat(localStorage.getItem(KEY) ?? "");
    return Number.isFinite(saved) ? Math.min(2, Math.max(0, saved)) : 1;
  } catch { return 1; }
}

let volume: number | null = null;

export function getVolume(): number {
  return volume ?? (volume = load());
}

export function setVolume(next: number): void {
  volume = Math.min(2, Math.max(0, next));
  try { localStorage.setItem(KEY, String(volume)); } catch { /* ignore */ }
  listeners.forEach(l => l());
}

export function subscribeVolume(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
