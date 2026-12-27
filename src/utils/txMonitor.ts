/**
 * How loud the operator's own mic is played back to them. Only ever audible while they are sending
 * from this device: monitor switched on, PTT down, the mic unmuted and no voice clip replacing it.
 */
export function txMonitorGain(o: { enabled: boolean; ptt: boolean; micMuted: boolean; clipPlaying: boolean; volume: number }): number {
  if (!o.enabled || !o.ptt || o.micMuted || o.clipPlaying) return 0;
  return Math.min(1, Math.max(0, o.volume));
}
