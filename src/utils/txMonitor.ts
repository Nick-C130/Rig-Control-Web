/**
 * How loud the operator's own mic is played back to them. Only ever audible while they are sending
 * from this device: monitor switched on, PTT down and the mic unmuted.
 */
export function txMonitorGain(o: { enabled: boolean; ptt: boolean; micMuted: boolean; volume: number }): number {
  if (!o.enabled || !o.ptt || o.micMuted) return 0;
  return Math.min(1, Math.max(0, o.volume));
}
