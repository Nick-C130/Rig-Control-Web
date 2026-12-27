import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SpectrumAudioPanel from './SpectrumAudioPanel';
import { setTransmitting, TX_TAIL_MS } from '../utils/txGate';
import { TX_MARK_PIXEL } from '../utils/spectrumCanvas';

describe('SpectrumAudioPanel redraw rate', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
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

  it('takes no audio into the waterfall or auto scale while transmitting', () => {
    const getFloatFrequencyData = vi.fn();
    const analyser = { fftSize: 4096, frequencyBinCount: 2048, context: { sampleRate: 48000 }, getFloatFrequencyData } as unknown as AnalyserNode;
    setTransmitting(true);
    render(<SpectrumAudioPanel analyserNodeRef={{ current: analyser }} audioStatus="playing" isCollapsed={false} setIsCollapsed={() => {}} />);
    vi.advanceTimersByTime(1000);
    expect(getFloatFrequencyData).not.toHaveBeenCalled();

    setTransmitting(false);
    vi.advanceTimersByTime(TX_TAIL_MS + 200);
    expect(getFloatFrequencyData).toHaveBeenCalled();
  });
});

describe('SpectrumAudioPanel scale and transmit line', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
  });
  afterEach(() => {
    cleanup();
    setTransmitting(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup(mode: string) {
    // Past any transmit tail an earlier test left behind.
    vi.setSystemTime(Date.now() + 60_000);
    const painted: number[] = [];
    const ctx: any = new Proxy({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => painted.push(new Uint32Array(img.data.buffer)[0]),
    }, { get: (t: any, k) => t[k] ?? (() => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const analyser = {
      fftSize: 4096, frequencyBinCount: 2048, context: { sampleRate: 48000 },
      getFloatFrequencyData: (a: Float32Array) => a.fill(-90),
    } as unknown as AnalyserNode;
    const view = render(
      <SpectrumAudioPanel analyserNodeRef={{ current: analyser }} audioStatus="playing"
        isCollapsed={false} setIsCollapsed={() => {}} mode={mode} bandwidth={500} />,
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
    vi.advanceTimersByTime(300);
    expect(painted).not.toContain(TX_MARK_PIXEL);
    setTransmitting(true);
    vi.advanceTimersByTime(500);
    expect(painted.filter(p => p === TX_MARK_PIXEL)).toHaveLength(2);
  });
});
