import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { registerRxClipHandlers, listRxClips } from './rxClips.ts';
import { socketClipSink } from '../src/utils/rxClipSink.ts';
import { createTestContext } from '../tests/helpers/serverContext.ts';

let dir: string;
let server: Server;
let client: Socket;
let signedIn: boolean;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rx-clips-'));
  const http = createServer();
  server = new Server(http);
  const { ctx } = createTestContext();
  signedIn = true;
  ctx.authenticatedSockets = { has: () => signedIn } as unknown as typeof ctx.authenticatedSockets;
  server.on('connection', s => registerRxClipHandlers(s, ctx, dir));
  await new Promise<void>(resolve => http.listen(0, resolve));
  client = connect(`http://localhost:${(http.address() as { port: number }).port}`, { transports: ['websocket'] });
  await new Promise<void>(resolve => client.on('connect', () => resolve()));
});

afterEach(async () => {
  client.close();
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const folder = () => path.join(dir, 'recordings');
const ask = <T>(event: string, ...args: unknown[]) => new Promise<T>(resolve => client.emit(event, ...args, resolve));

describe('auto-recorded clips', () => {
  it('writes what the browser streams as a WAV file and hands it back', async () => {
    const writer = socketClipSink(client as never)();
    writer.write(new Int16Array(48000).fill(1000));
    writer.write(new Int16Array(100).fill(-5));
    expect(await writer.done()).toBeNull();

    const [clip] = listRxClips(folder());
    const file = fs.readFileSync(path.join(folder(), clip.name));
    expect(file.toString('ascii', 0, 4)).toBe('RIFF');
    expect(file.readUInt32LE(40)).toBe(48100 * 2);
    expect(file.length).toBe(44 + 48100 * 2);
    expect(file.readInt16LE(44)).toBe(1000);
    expect(file.readInt16LE(file.length - 2)).toBe(-5);

    const got = await ask<{ data: Buffer }>('rx-clip:get', clip.name);
    expect(got.data.length).toBe(file.length);
  });

  it('never overwrites a clip started in the same second', async () => {
    for (let i = 0; i < 3; i++) {
      const writer = socketClipSink(client as never)();
      writer.write(new Int16Array(10));
      await writer.done();
    }
    expect(listRxClips(folder())).toHaveLength(3);
  });

  it('keeps a playable file when the browser goes away mid clip', async () => {
    const writer = socketClipSink(client as never)();
    writer.write(new Int16Array(48000));
    await vi.waitFor(() => expect(listRxClips(folder())[0]?.bytes).toBe(44 + 96000));
    client.close();
    expect(await writer.done()).toMatch(/connection/i);
    const [clip] = listRxClips(folder());
    expect(fs.readFileSync(path.join(folder(), clip.name)).readUInt32LE(40)).toBe(96000);
  });

  it('says so when the file cannot be written', async () => {
    fs.writeFileSync(folder(), 'a file where the folder should be');
    const writer = socketClipSink(client as never)();
    writer.write(new Int16Array(10));
    expect(await writer.done()).toMatch(/Could not write/);
  });

  it('serves only its own files, and only when signed in', async () => {
    fs.writeFileSync(path.join(dir, 'users.json'), '{}');
    expect(await ask('rx-clip:get', '../users.json')).toEqual({ error: 'No such clip.' });
    signedIn = false;
    expect(await ask('rx-clip:start', 'x')).toEqual({ error: 'Bad request.' });
  });
});
