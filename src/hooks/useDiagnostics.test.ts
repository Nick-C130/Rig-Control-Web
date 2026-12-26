import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDiagnostics } from './useDiagnostics';
import { FakeSocket } from '../../tests/helpers/fakeSocket';

afterEach(() => {
  vi.useRealTimers();
});

describe('useDiagnostics', () => {
  it('starts with no logs and every debug flag false', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    expect(result.current.logs).toEqual([]);
    expect(result.current.flags).toEqual({
      rig: false,
      audio: false,
      video: false,
      cw: false,
      infra: false,
      spectrum: false,
      spots: false,
      dxcluster: false,
      wsjtx: false,
      ft8: false,
    });
  });

  it('appends lines from diagnostics-log', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() => socket.serverEmit('diagnostics-log', ['line one']));
    act(() => socket.serverEmit('diagnostics-log', ['line two']));

    expect(result.current.logs).toEqual(['line one', 'line two']);
  });

  it('replaces (not appends) logs on diagnostics-log-snapshot', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() => socket.serverEmit('diagnostics-log', ['stale line']));
    act(() => socket.serverEmit('diagnostics-log-snapshot', ['snap one', 'snap two']));

    expect(result.current.logs).toEqual(['snap one', 'snap two']);
  });

  it('caps logs at 5000 lines, dropping the oldest', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    const lines = Array.from({ length: 5001 }, (_, i) => `line ${i}`);
    act(() => socket.serverEmit('diagnostics-log', lines));

    expect(result.current.logs).toHaveLength(5000);
    expect(result.current.logs[0]).toBe('line 1');
    expect(result.current.logs.at(-1)).toBe('line 5000');
  });

  it('sets flags exactly from debug-flags', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    const flags = {
      rig: true, audio: false, video: true, cw: false,
      infra: false, spectrum: true, spots: false, wsjtx: false,
    };
    act(() => socket.serverEmit('debug-flags', flags));

    expect(result.current.flags).toEqual(flags);
  });

  it('requestSnapshot() emits get-diagnostics-log', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() => result.current.requestSnapshot());

    expect(socket.sent()).toContainEqual(['get-diagnostics-log', undefined]);
  });

  it('toggleFlag() emits set-debug-flag with the negated current value', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() => result.current.toggleFlag('rig'));

    expect(socket.sent()).toContainEqual(['set-debug-flag', { key: 'rig', value: true }]);
  });

  it('enableAll() emits set-debug-flag(true) only for currently-false flags', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() =>
      socket.serverEmit('debug-flags', {
        rig: true, audio: false, video: false, cw: false,
        infra: false, spectrum: false, spots: false, wsjtx: false,
      }),
    );
    // Simulating the inbound debug-flags push above also recorded it in
    socket.emit.mockClear();

    act(() => result.current.enableAll());

    const setFlagCalls = socket.sent().filter(([event]) => event === 'set-debug-flag');
    expect(setFlagCalls).toHaveLength(7); // every flag except the already-true "rig"
    expect(setFlagCalls.some(([, arg]) => arg.key === 'rig')).toBe(false);
    expect(setFlagCalls.every(([, arg]) => arg.value === true)).toBe(true);
  });

  it('clearView() resets logs to empty', () => {
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() => socket.serverEmit('diagnostics-log', ['a line']));
    expect(result.current.logs).toEqual(['a line']);

    act(() => result.current.clearView());

    expect(result.current.logs).toEqual([]);
  });

  it('prunes log lines older than the 10-minute window via its periodic interval', () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const { result } = renderHook(() => useDiagnostics(socket.asSocket()));

    act(() => socket.serverEmit('diagnostics-log', ['old line']));
    expect(result.current.logs).toEqual(['old line']);

    act(() => {
      vi.advanceTimersByTime(11 * 60 * 1000);
    });

    expect(result.current.logs).toEqual([]);
  });
});
