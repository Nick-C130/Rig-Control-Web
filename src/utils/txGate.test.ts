import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { scopesFrozen, setTransmitting, txCount, TX_TAIL_MS } from './txGate';
import { paintWaterfallRow, TX_MARK, TX_MARK_PIXEL } from './spectrumCanvas';
import { useSpectrum } from '../hooks/useSpectrum';
import { FakeSocket } from '../../tests/helpers/fakeSocket';

const frame = (amplitudes: number[]) => ({ amplitudes, timestamp: Date.now() });

describe('scope hold while transmitting', () => {
  afterEach(() => { setTransmitting(false); vi.advanceTimersByTime(TX_TAIL_MS); vi.useRealTimers(); });

  it('drops spectrum frames during transmit and its short tail', () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const { result } = renderHook(() => useSpectrum(socket.asSocket()));
    const rows = () => result.current.waterfallHistoryRef.current.length;

    act(() => socket.serverEmit('spectrum-data', frame([1])));
    setTransmitting(true);
    act(() => socket.serverEmit('spectrum-data', frame([200])));
    setTransmitting(false);
    act(() => socket.serverEmit('spectrum-data', frame([200])));
    expect(rows()).toBe(1);
    expect(scopesFrozen()).toBe(true);

    vi.advanceTimersByTime(TX_TAIL_MS);
    act(() => socket.serverEmit('spectrum-data', frame([2])));
    expect(rows()).toBe(2);
  });

  it('still takes the empty frame that clears the scope', () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const { result } = renderHook(() => useSpectrum(socket.asSocket()));
    setTransmitting(true);
    act(() => socket.serverEmit('spectrum-data', frame([])));
    expect(result.current.latestSpectrumRef.current?.amplitudes).toEqual([]);
  });
});

describe('transmission count and waterfall mark', () => {
  it('counts each key-down once', () => {
    const before = txCount();
    setTransmitting(true);
    setTransmitting(true);
    setTransmitting(false);
    setTransmitting(true);
    setTransmitting(false);
    expect(txCount()).toBe(before + 2);
  });

  it('paints the mark row solid', () => {
    const row = new Uint32Array(3);
    paintWaterfallRow(row, TX_MARK, 100, 3, db => db, -100, 0, new Uint32Array(256));
    expect(Array.from(row)).toEqual([TX_MARK_PIXEL, TX_MARK_PIXEL, TX_MARK_PIXEL]);
  });
});
