// @vitest-environment node
import { EventEmitter } from 'events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startSpectrumListener, stopSpectrumListener } from './spectrum.ts';
import { createTestContext } from '../tests/helpers/serverContext.ts';

// Hermetic: no real UDP socket is opened.
const sock = vi.hoisted(() => ({ current: null as any }));
vi.mock('dgram', () => ({
  default: {
    createSocket: () => {
      const s = new EventEmitter() as any;
      s.bind = vi.fn();
      s.close = vi.fn();
      sock.current = s;
      return s;
    },
  },
}));

const RINFO = { address: '192.0.2.1', port: 4531 };
const send = (body: unknown) =>
  sock.current.emit('message', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), RINFO);

describe('Hamlib UDP spectrum listener', () => {
  let emitted: ReturnType<typeof createTestContext>['emitted'];
  let ctx: ReturnType<typeof createTestContext>['ctx'];

  beforeEach(() => {
    ({ ctx, emitted } = createTestContext());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    startSpectrumListener(ctx);
  });
  afterEach(() => {
    stopSpectrumListener(ctx);
    vi.restoreAllMocks();
  });

  it('decodes the first spectrum in a packet into spectrum-data', () => {
    send({ seq: 1, spectra: [{ name: 'Main', data: '00ff10', minStrength: -120, maxStrength: -20, centerFreq: 14074000, span: 25000 }] });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].event).toBe('spectrum-data');
    expect(emitted[0].args[0]).toMatchObject({
      name: 'Main', amplitudes: [0, 255, 16], length: 3, minLevel: -120, maxLevel: -20, centerFreq: 14074000, span: 25000,
    });
  });

  it.each([
    ['not JSON', 'garbage'],
    ['a status-only packet', { seq: 2 }],
    ['odd-length hex', { spectra: [{ data: 'abc' }] }],
    ['non-hex data', { spectra: [{ data: 'zz' }] }],
  ])('drops %s without emitting', (_label, body) => {
    send(body);
    expect(emitted).toEqual([]);
  });

  it('closes the socket when stopped', () => {
    const socket = sock.current;
    stopSpectrumListener(ctx);
    expect(socket.close).toHaveBeenCalled();
    expect(ctx.spectrumSocket).toBeNull();
  });
});
