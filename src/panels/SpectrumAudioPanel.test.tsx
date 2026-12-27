import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import SpectrumAudioPanel from './SpectrumAudioPanel';
import { setTransmitting } from '../utils/txGate';
import { TX_MARK_PIXEL } from '../utils/spectrumCanvas';

describe('audio waterfall', () => {
  afterEach(() => { cleanup(); setTransmitting(false); vi.useRealTimers(); vi.restoreAllMocks(); });

  function setup(mode: string) {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const painted: number[] = [];
    const ctx: any = new Proxy({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => painted.push(new Uint32Array(img.data.buffer)[0]),
    }, { get: (t: any, k) => t[k] ?? (() => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const analyser: any = {
      fftSize: 4096, frequencyBinCount: 2048, context: { sampleRate: 48000 },
      getFloatFrequencyData: (a: Float32Array) => a.fill(-90),
    };
    const view = render(
      <SpectrumAudioPanel analyserNodeRef={{ current: analyser }} audioStatus="playing"
        isCollapsed={false} setIsCollapsed={() => {}} mode={mode} bandwidth={500} />
    );
    return { view, painted };
  }

  it('keeps the same frequency scale whatever the mode and filter', () => {
    for (const mode of ['USB', 'CW']) {
      const { view } = setup(mode);
      expect(view.getByText('3.0k')).toBeTruthy();
      cleanup();
    }
  });

  it('draws one red line when the radio transmits', () => {
    const { painted } = setup('USB');
    act(() => { vi.advanceTimersByTime(300); });
    expect(painted).not.toContain(TX_MARK_PIXEL);
    setTransmitting(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(painted.filter(p => p === TX_MARK_PIXEL)).toHaveLength(2);
  });
});
