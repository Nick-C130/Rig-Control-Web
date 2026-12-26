import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BandPickerDialog from './BandPickerDialog';

afterEach(cleanup);

function fakeSocket(replies: Record<string, unknown>) {
  const sent: [string, any][] = [];
  const emit = (event: string, data: unknown, ack: (err: unknown, reply: unknown) => void) => {
    sent.push([event, data]);
    ack(null, replies[event] ?? { ok: true });
  };
  return { sent, socket: { on: vi.fn(), off: vi.fn(), timeout: () => ({ emit }) } as any };
}

const state = {
  recording: null,
  station: { call: 'VK2ABC', grid: 'QF56' },
  lastSetup: { antenna: 'dipole', hang: '', powerW: 20 },
  sessions: [],
  notice: '',
};

describe('BandPickerDialog', () => {
  it('starts with the last antenna and the radio power', async () => {
    const { sent, socket } = fakeSocket({ 'bandpicker:get': { ok: true, state } });
    render(<BandPickerDialog socket={socket} onClose={() => {}} onPick={() => {}} currentPowerWatts={5} />);
    fireEvent.click(await screen.findByText('Start recording'));
    expect(sent).toContainEqual(['bandpicker:start', { antenna: 'dipole', hang: '', powerW: 5 }]);
  });

  it('says one antenna is fine', async () => {
    const summary = {
      radiusKm: 1000,
      gate: [{ radiusKm: 500, bands: [] }],
      setups: [{ antenna: 'dipole', hang: '', powerW: 20, grid: 'QF56', sessions: 8, transmissions: 40, bands: [] }],
    };
    const { socket } = fakeSocket({
      'bandpicker:get': { ok: true, state },
      'bandpicker:summary': { ok: true, summary },
    });
    render(<BandPickerDialog socket={socket} onClose={() => {}} onPick={() => {}} currentPowerWatts={null} />);
    fireEvent.click(await screen.findByText('Show results'));
    expect(await screen.findByText(/Only your Dipole has been recorded/)).toBeTruthy();
  });
});
