import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SpectrumAudioPanel from './SpectrumAudioPanel';

describe('SpectrumAudioPanel redraw rate', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads the analyser about 15 times a second, not on every display refresh', () => {
    const getFloatFrequencyData = vi.fn();
    const analyser = { fftSize: 4096, frequencyBinCount: 2048, context: { sampleRate: 48000 }, getFloatFrequencyData } as unknown as AnalyserNode;
    const { unmount } = render(
      <SpectrumAudioPanel analyserNodeRef={{ current: analyser }} audioStatus="playing" isCollapsed={false} setIsCollapsed={() => {}} />,
    );
    getFloatFrequencyData.mockClear();
    vi.advanceTimersByTime(2000);
    expect(getFloatFrequencyData.mock.calls.length).toBeGreaterThanOrEqual(24);
    expect(getFloatFrequencyData.mock.calls.length).toBeLessThanOrEqual(34);

    unmount();
    getFloatFrequencyData.mockClear();
    vi.advanceTimersByTime(1000);
    expect(getFloatFrequencyData).not.toHaveBeenCalled();
  });
});
