// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  AUTO_LEVELS, getAutoRecord, noteLocalTx, pushAutoRxAudio, resetAutoRecordForTests, setAutoRecord,
  setAutoRecordConditions, setClipSink, finishAutoClip,
} from './rxAutoRecorder';

const RATE = 48000;
const S5 = -24;

let clips: { samples: number; first: number; ended: boolean }[];
let reply: string | null;

function feed(seconds: number, value = 0.1): void {
  for (let i = 0; i < Math.round(seconds * 10); i++) pushAutoRxAudio(new Float32Array(RATE / 10).fill(value));
}
const meter = (smeter: number, tx = false, connected = true) => setAutoRecordConditions({ smeter, tx, connected });
const lengths = () => clips.map(c => c.samples / RATE);

beforeEach(() => {
  localStorage.clear();
  resetAutoRecordForTests();
  clips = [];
  reply = null;
  setClipSink(() => {
    const clip = { samples: 0, first: 0, ended: false };
    clips.push(clip);
    return {
      write: pcm => { if (!clip.samples) clip.first = pcm[0]; clip.samples += pcm.length; },
      done: async () => { clip.ended = true; return reply; },
    };
  });
  setAutoRecord({ enabled: true, level: S5 });
  meter(-54);
});

describe('auto-record', () => {
  it('is off by default and records nothing while off', () => {
    localStorage.clear();
    resetAutoRecordForTests();
    expect(getAutoRecord().settings).toEqual({ enabled: false, level: S5 });
    meter(0);
    feed(5);
    expect(getAutoRecord().seconds).toBeNull();
  });

  it('labels levels on the S meter scale', () => {
    expect(AUTO_LEVELS.find(l => l.label === 'S9')!.db).toBe(0);
    expect(AUTO_LEVELS.find(l => l.label === 'S1')!.db).toBe(-48);
    expect(AUTO_LEVELS.find(l => l.label === 'S9+20')!.db).toBe(20);
  });

  it('keeps 2 s before the signal and 5 s after it', () => {
    feed(10, 0.25);
    meter(S5);
    feed(4);
    meter(S5 - 6);
    feed(10);
    expect(clips).toHaveLength(1);
    expect(clips[0].ended).toBe(true);
    expect(clips[0].first).toBe(Math.round(0.25 * 32767));
    expect(lengths()[0]).toBeCloseTo(2 + 4 + 5, 0);
  });

  it('stays in one clip when the signal comes back within the hang time', () => {
    meter(0); feed(2);
    meter(-54); feed(4);
    meter(0); feed(2);
    meter(-54); feed(6);
    expect(clips).toHaveLength(1);
  });

  it('does not start below the level or without a radio', () => {
    meter(S5 - 1); feed(3);
    meter(20, false, false); feed(3);
    expect(clips).toHaveLength(0);
  });

  it('never starts or grows while transmitting, or just after', () => {
    meter(20, true); feed(5);
    expect(clips).toHaveLength(0);
    meter(20); feed(0.9);
    expect(clips).toHaveLength(0);
    meter(0); feed(1);
    expect(clips).toHaveLength(1);
  });

  it('drops the held audio when keying is noticed late, as with the radio mic', () => {
    meter(0); feed(10, 0.1);
    meter(0, true);
    feed(20);
    meter(-54);
    feed(10);
    expect(lengths()[0]).toBeCloseTo(7 + 5, 0); // 10 s less the 3 held, then the hang
  });

  it('keeps nearly all of it when this app does the keying', () => {
    meter(0); feed(10);
    noteLocalTx();
    meter(0, true);
    feed(5);
    finishAutoClip();
    expect(lengths()[0]).toBeCloseTo(9.75, 0);
  });

  it('saves when switched off mid clip', () => {
    meter(0); feed(3);
    setAutoRecord({ enabled: false });
    expect(clips[0].ended).toBe(true);
    expect(lengths()[0]).toBeCloseTo(3, 0);
  });

  it('starts a new clip after 30 minutes', () => {
    meter(0);
    for (let i = 0; i < 31 * 60; i++) pushAutoRxAudio(new Float32Array(RATE));
    expect(clips).toHaveLength(2);
    expect(lengths()[0]).toBe(30 * 60);
  });

  it('keeps a copy of a clip the server did not take', async () => {
    reply = 'Disk full';
    meter(0); feed(5);
    finishAutoClip();
    await vi.waitFor(() => expect(getAutoRecord().unsaved).toHaveLength(1));
    expect(getAutoRecord().error).toBe('Disk full');
    expect(getAutoRecord().unsaved[0].blob.size).toBe(44 + 5 * RATE * 2);
  });

  it('remembers the setting', () => {
    setAutoRecord({ level: 10 });
    resetAutoRecordForTests();
    expect(getAutoRecord().settings).toEqual({ enabled: true, level: 10 });
  });
});
