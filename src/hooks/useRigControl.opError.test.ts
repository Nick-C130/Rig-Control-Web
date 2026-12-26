import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRigControl } from './useRigControl';
import { FakeSocket } from '../../tests/helpers/fakeSocket';

function setup() {
  const socket = new FakeSocket();
  const hook = renderHook(() => useRigControl({
    socket: socket.asSocket(),
    nrCapabilities: { supported: false, range: { min: 0, max: 1, step: 0.1 } },
    preampLevels: [], attenuatorLevels: [], agcLevels: [],
    localAudioReady: false, outboundMuted: true, setOutboundMuted: () => {},
  }));
  return { socket, ...hook };
}

describe('useRigControl operation errors (#140)', () => {
  it('stops the tuning state when TUNE is refused before the radio ever keyed', () => {
    const { socket, result } = setup();
    act(() => { socket.serverEmit('rig-connected', { vfoSupported: false }); });
    act(() => { result.current.handleVfoOp('TUNE'); });
    expect(result.current.isTuning).toBe(true);

    act(() => { socket.serverEmit('rig-op-error', 'Failed to execute VFO operation: TUNE'); });

    expect(result.current.isTuning).toBe(false);
    expect(result.current.pendingVfoOp).toBeNull();
    // The refusal must not read as a lost connection.
    expect(result.current.connected).toBe(true);
    expect(result.current.vfoSupported).toBe(false);
  });

  it('leaves a running tune alone when an unrelated operation fails after PTT was seen', () => {
    const { socket, result } = setup();
    act(() => { socket.serverEmit('rig-connected', {}); });
    act(() => { result.current.handleVfoOp('TUNE'); });
    act(() => { socket.serverEmit('rig-status', { ptt: true, frequency: '14074000', mode: 'USB' }); });
    act(() => { socket.serverEmit('rig-op-error', 'Failed to set NB'); });
    expect(result.current.isTuning).toBe(true);
  });

  it('still treats rig-error as a lost connection', () => {
    const { socket, result } = setup();
    act(() => { socket.serverEmit('rig-connected', {}); });
    act(() => { socket.serverEmit('rig-error', 'Could not connect'); });
    expect(result.current.connected).toBe(false);
  });
});

describe('useRigControl VFO capability flags (#140 follow-up)', () => {
  it('reads vfoSupported, vfoReadable and splitSupported from rig-connected', () => {
    const { socket, result } = setup();
    act(() => { socket.serverEmit('rig-connected', { vfoSupported: true, vfoReadable: false, splitSupported: false }); });
    expect(result.current.vfoSupported).toBe(true);
    expect(result.current.vfoReadable).toBe(false);
    expect(result.current.splitSupported).toBe(false);
  });

  it('treats a missing flag as supported, as before', () => {
    const { socket, result } = setup();
    act(() => { socket.serverEmit('rig-connected', {}); });
    expect([result.current.vfoSupported, result.current.vfoReadable, result.current.splitSupported]).toEqual([true, true, true]);
  });

  it('resets the flags on disconnect', () => {
    const { socket, result } = setup();
    act(() => { socket.serverEmit('rig-connected', { vfoSupported: false, vfoReadable: false, splitSupported: false }); });
    act(() => { socket.serverEmit('rig-disconnected'); });
    expect([result.current.vfoSupported, result.current.vfoReadable, result.current.splitSupported]).toEqual([true, true, true]);
  });
});
