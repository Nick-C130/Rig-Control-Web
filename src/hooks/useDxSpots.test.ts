import { describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDxSpots } from './useDxSpots';
import type { RigStatus, DxSpot } from '../types';
import { FakeSocket } from '../../tests/helpers/fakeSocket';

function makeSpot(overrides: Partial<DxSpot> = {}): DxSpot {
  return {
    id: 'W3LPL-JA1ABC-14025.0-1234',
    spotTime: Date.now(),
    spotter: 'W3LPL',
    dxCall: 'JA1ABC',
    frequency: 14025.0,
    comment: '',
    ...overrides,
  };
}

function renderDxSpots(socket: FakeSocket) {
  return renderHook(() =>
    useDxSpots({
      socket: socket.asSocket(),
      connected: false,
      status: {} as RigStatus,
      inputVfoA: '0',
      inputVfoB: '0',
      availableModes: [],
      skipPollsCount: { current: 0 },
      setStatus: () => {},
      settingsLoaded: false,
    }),
  );
}

describe('useDxSpots', () => {
  it('ages a spot out of filteredDxSpots on its own via the periodic tick, with no new socket events', () => {
    // Regression test for issue #59: filteredDxSpots is a useMemo keyed on
    // data/settings changes — without a periodic tick forcing it to
    // recompute, a spot that should have aged out (e.g. because the telnet
    // connection dropped and no new dx-spot events are arriving) would stay
    // displayed indefinitely.
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const { result } = renderDxSpots(socket);

    act(() => socket.serverEmit('dx-spot', makeSpot()));
    expect(result.current.filteredDxSpots).toHaveLength(1);

    // Default dxMaxAge is 30 minutes — advance well past it purely via the
    // timer clock (no new dx-spot event, simulating a dead connection).
    act(() => {
      vi.advanceTimersByTime(31 * 60 * 1000);
    });

    expect(result.current.filteredDxSpots).toHaveLength(0);
  });

  it('keeps a fresh spot displayed when the tick fires before it ages out', () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const { result } = renderDxSpots(socket);

    act(() => socket.serverEmit('dx-spot', makeSpot()));

    act(() => {
      vi.advanceTimersByTime(31_000); // one age tick, well under the 30 min maxAge
    });

    expect(result.current.filteredDxSpots).toHaveLength(1);
  });
});
