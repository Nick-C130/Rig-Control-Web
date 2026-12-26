// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { registerVideoHandlers } from './video.ts';
import { createServerSocket, createTestContext } from '../tests/helpers/serverContext.ts';

function setup(id = 'source') {
  const { ctx, emitted } = createTestContext();
  const client = createServerSocket(id);
  registerVideoHandlers(client.socket, ctx);
  return { ctx, emitted, client };
}

const START = { device: 'cam', videoWidth: 640, videoHeight: 480, framerate: '30' };
const frame = (type: string) => ({ data: Buffer.from([1, 2, 3]), type, timestamp: 0 });

describe('video relay', () => {
  it('announces streaming and remembers the source socket', () => {
    const { ctx, emitted, client } = setup();
    client.receive('video-source-start', START);

    expect(ctx.videoSourceSocketId).toBe('source');
    expect(ctx.videoStatus).toBe('streaming');
    expect(emitted).toContainEqual({
      event: 'video-source-status',
      args: [{ status: 'streaming', videoWidth: 640, videoHeight: 480, framerate: '30' }],
    });
  });

  it('relays frames from the source and buffers only keyframes', () => {
    const { ctx, client } = setup();
    client.receive('video-source-start', START);
    client.receive('video-frame', frame('key'));
    client.receive('video-frame', frame('delta'));

    expect(client.broadcasted.map((e) => e.args[0].type)).toEqual(['key', 'delta']);
    expect(ctx.lastKeyframe).toMatchObject({ type: 'key' });
  });

  it('ignores frames and stop requests from a socket that is not the source', () => {
    const { ctx, client } = setup('viewer');
    ctx.videoSourceSocketId = 'someone-else';
    ctx.videoStatus = 'streaming';

    client.receive('video-frame', frame('key'));
    client.receive('video-source-stop');

    expect(client.broadcasted).toEqual([]);
    expect(ctx.videoSourceSocketId).toBe('someone-else');
    expect(ctx.videoStatus).toBe('streaming');
  });
});
