import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSolarData } from './useSolarData';
import { FakeSocket } from '../../tests/helpers/fakeSocket';
import type { SolarData } from '../types/solar';

const data = (fetchedAt: number) => ({ fetchedAt }) as SolarData;

describe('useSolarData', () => {
  it('requests data when enabled and stores what the server sends', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useSolarData(socket.asSocket(), true));
    expect(socket.sent()).toEqual([['request-solar-data', undefined]]);

    const fresh = data(Date.now());
    act(() => socket.serverEmit('solar-data', fresh));

    expect(result.current.solarData).toBe(fresh);
    expect(socket.emit).toHaveBeenCalledTimes(1); // fresh data is not re-requested
  });

  it('re-requests when the data received is over an hour old', () => {
    const socket = new FakeSocket();
    renderHook(() => useSolarData(socket.asSocket(), true));
    act(() => socket.serverEmit('solar-data', data(Date.now() - 2 * 3_600_000)));
    expect(socket.emit).toHaveBeenCalledTimes(2);
  });

  it('requests nothing while disabled and unsubscribes on unmount', () => {
    const socket = new FakeSocket();
    const { unmount } = renderHook(() => useSolarData(socket.asSocket(), false));
    expect(socket.emit).not.toHaveBeenCalled();

    unmount();
    expect(socket.listenerCount('solar-data')).toBe(0);
  });
});
