import { describe, expect, it, vi } from 'vitest';
import { getVolume, setVolume, subscribeVolume } from './playbackVolume';

describe('receive audio volume', () => {
  it('is saved, clamped to 0..2 and announced', () => {
    const heard = vi.fn();
    const off = subscribeVolume(heard);
    setVolume(5);
    expect(getVolume()).toBe(2);
    setVolume(0.4);
    expect(localStorage.getItem('local-audio-inbound-volume')).toBe('0.4');
    expect(heard).toHaveBeenCalledTimes(2);
    off();
  });
});
