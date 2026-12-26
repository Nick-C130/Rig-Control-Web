// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createFrameGate } from './spectrumThrottle.ts';

describe('createFrameGate', () => {
  it('passes the first frame, then at most one per interval', () => {
    const gate = createFrameGate(100);
    const passed = Array.from({ length: 100 }, (_, i) => i * 10).filter((t) => gate(t));
    expect(passed).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
  });

  it('keeps passing frames after the clock steps backwards', () => {
    const gate = createFrameGate(100);
    expect(gate(10_000)).toBe(true);
    expect(gate(5_000)).toBe(true);
  });
});
