import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRxRecording, pushRxAudio, recordingFileName, startRxRecording, stopRxRecording, MAX_RX_SECONDS, RX_SAMPLE_RATE } from './rxRecorder';

describe('receive audio recorder', () => {
  // Far enough ahead that audio left over from the test before counts as old.
  let now = 0;
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now += 10_000); });
  afterEach(() => { stopRxRecording(); vi.restoreAllMocks(); });

  function captureDownload() {
    const saved: { blob?: Blob; name?: string } = {};
    URL.createObjectURL = vi.fn((b: Blob) => { saved.blob = b; return 'blob:x'; }) as any;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.name = this.download; });
    return saved;
  }

  it('downloads what was pushed as a 16-bit mono WAV', async () => {
    const saved = captureDownload();
    startRxRecording();
    pushRxAudio(new Float32Array([0, 1, -1, 2]));
    stopRxRecording();

    expect(saved.name).toMatch(/^rx-.*\.wav$/);
    const view = new DataView(await saved.blob!.arrayBuffer());
    expect(view.getUint32(24, true)).toBe(RX_SAMPLE_RATE);
    expect(view.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map(i => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32767, 32767]);
    expect(getRxRecording().recording).toBe(false);
  });

  it('saves nothing when no audio arrived', () => {
    const saved = captureDownload();
    startRxRecording();
    stopRxRecording();
    expect(saved.name).toBeUndefined();
  });

  it('counts seconds and saves itself at the limit', () => {
    const saved = captureDownload();
    startRxRecording();
    const second = new Float32Array(RX_SAMPLE_RATE);
    pushRxAudio(second);
    expect(getRxRecording().seconds).toBe(1);
    for (let i = 1; i < MAX_RX_SECONDS; i++) pushRxAudio(second.subarray(0));
    expect(getRxRecording().recording).toBe(false);
    expect(saved.name).toBeDefined();
  }, 60_000);

  it('names the file by UTC time', () => {
    expect(recordingFileName(new Date('2026-12-27T08:49:02.123Z'))).toBe('rx-2026-12-27_08-49-02Z.wav');
  });

  it('includes the 2 seconds before Rec was pressed', () => {
    const saved = captureDownload();
    for (let i = 0; i < 50; i++) pushRxAudio(new Float32Array(RX_SAMPLE_RATE / 10));
    startRxRecording();
    expect(getRxRecording().seconds).toBe(2);
    pushRxAudio(new Float32Array(RX_SAMPLE_RATE));
    stopRxRecording();
    expect(saved.blob!.size).toBe(44 + 3 * RX_SAMPLE_RATE * 2);
  });

  it('leaves out old audio when none has arrived lately', () => {
    pushRxAudio(new Float32Array(RX_SAMPLE_RATE));
    vi.mocked(Date.now).mockReturnValue(now + 5000);
    startRxRecording();
    expect(getRxRecording().seconds).toBe(0);
  });

});
