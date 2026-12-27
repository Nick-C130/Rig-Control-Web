// Records the microphone and converts it to the voice keyer's format: 48 kHz mono 16-bit PCM.

export const VOICE_SAMPLE_RATE = 48000;
export const MAX_RECORD_SECONDS = 30;
export const UPLOAD_CHUNK_BYTES = 256 * 1024;

export function toInt16(samples: Float32Array): Int16Array {
  // Normalise to about -1 dBFS so quiet mics still drive the radio; near-silence is left alone.
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0.02 ? 0.89 / peak : 1;
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, samples[i] * gain)) * 32767);
  return out;
}

export interface Recorder {
  stop: () => Promise<Int16Array>;
}

/**
 * The mic without the browser's call processing. With it on, Windows treats the app as being in a
 * call and switches headsets over.
 */
export const RAW_MIC = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export async function startRecording(
  deviceId: string | null,
  onLimit: () => void,
  { sampleRate = VOICE_SAMPLE_RATE, maxSeconds = MAX_RECORD_SECONDS } = {},
): Promise<Recorder> {
  // Processing is on unless refused. With receive audio playing on the same computer, echo
  // cancellation and noise suppression can wipe out most of what was said.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: deviceId && deviceId !== "default" ? { ...RAW_MIC, deviceId: { exact: deviceId } } : RAW_MIC,
  });
  const media = new MediaRecorder(stream);
  const parts: Blob[] = [];
  media.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  const stopped = new Promise<void>(resolve => { media.onstop = () => resolve(); });
  media.start();
  const limit = setTimeout(onLimit, maxSeconds * 1000);

  return {
    stop: async () => {
      clearTimeout(limit);
      if (media.state !== "inactive") media.stop();
      await stopped;
      stream.getTracks().forEach(t => t.stop());
      const context = new AudioContext();
      try {
        const decoded = await context.decodeAudioData(await new Blob(parts).arrayBuffer());
        const frames = Math.min(Math.ceil(decoded.duration * sampleRate), maxSeconds * sampleRate);
        const offline = new OfflineAudioContext(1, Math.max(1, frames), sampleRate);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        return toInt16((await offline.startRendering()).getChannelData(0));
      } finally {
        await context.close();
      }
    },
  };
}

export async function playLocally(pcm: ArrayBuffer): Promise<void> {
  const samples = new Int16Array(pcm);
  if (samples.length === 0) return;
  const context = new AudioContext();
  const buffer = context.createBuffer(1, samples.length, VOICE_SAMPLE_RATE);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.onended = () => void context.close();
  source.start();
}
