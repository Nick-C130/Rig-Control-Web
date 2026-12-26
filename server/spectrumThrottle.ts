// Caps how often spectrum frames are processed and sent to clients. Radios and the I/Q FFT can
// produce 20-90+ frames a second; each one costs the server a parse and a send, and every client
// a parse and a canvas redraw. Ten a second still reads as a live scope and saves battery.
export const SPECTRUM_MIN_INTERVAL_MS = 100;

/** Returns a gate that answers true when enough time has passed to handle another frame. */
export function createFrameGate(minIntervalMs = SPECTRUM_MIN_INTERVAL_MS): (nowMs?: number) => boolean {
  let last = -Infinity;
  return (nowMs = Date.now()) => {
    // A clock that steps backwards (NTP) must not freeze the scope.
    if (nowMs >= last && nowMs - last < minIntervalMs) return false;
    last = nowMs;
    return true;
  };
}
