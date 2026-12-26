// @vitest-environment node
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// public/audio-processor.js is a static AudioWorklet file, so load it with stubbed globals.
function loadCapture() {
  const registered: Record<string, any> = {};
  const posted: Float32Array[] = [];
  class Stub {
    port = { postMessage: (m: { pcm: Float32Array }) => posted.push(m.pcm), onmessage: null };
  }
  const src = readFileSync(path.resolve(process.cwd(), 'public/audio-processor.js'), 'utf8');
  new Function('AudioWorkletProcessor', 'registerProcessor', src)(Stub, (n: string, c: any) => { registered[n] = c; });
  return { node: new registered['capture-processor'](), posted };
}

describe('CaptureProcessor', () => {
  it('posts one 960-sample frame per 20 ms, in order and without gaps', () => {
    const { node, posted } = loadCapture();
    let next = 0;
    for (let quantum = 0; quantum < 30; quantum++) {
      node.process([[Float32Array.from({ length: 128 }, () => next++)]], [], {});
    }
    expect(posted.map((f) => f.length)).toEqual([960, 960, 960, 960]);
    const all = posted.flatMap((f) => Array.from(f));
    expect(all).toEqual(Array.from({ length: 3840 }, (_, i) => i));
  });
});
