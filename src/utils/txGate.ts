// Lets the scopes hold still while the radio transmits, without threading a prop through both layouts.
// A short tail covers the last transmit audio and frames still in flight after the key comes up.
export const TX_TAIL_MS = 500;

let transmitting = false;
let heldUntil = 0;
let transmissions = 0;

export function setTransmitting(on: boolean): void {
  if (transmitting && !on) heldUntil = Date.now() + TX_TAIL_MS;
  if (!transmitting && on) transmissions++;
  transmitting = on;
}

/** Counts key-downs, so a waterfall can mark each one even if it was not drawing at the time. */
export function txCount(): number {
  return transmissions;
}

export function scopesFrozen(): boolean {
  return transmitting || Date.now() < heldUntil;
}
