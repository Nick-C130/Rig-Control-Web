import { SpeechGate } from "./speechGate";
import { RAW_MIC, toInt16 } from "./voiceRecord";

/** Holds the mic open and hands over each spoken phrase. Returns a function that closes it. */
export async function listenForSpeech(
  deviceId: string | null,
  { sampleRate, onStart, onPhrase }: { sampleRate: number; onStart: () => void; onPhrase: (pcm: Int16Array) => void },
): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: deviceId && deviceId !== "default" ? { ...RAW_MIC, deviceId: { exact: deviceId } } : RAW_MIC,
  });
  let context: AudioContext | null = null;
  const close = () => {
    stream.getTracks().forEach((t) => t.stop());
    void context?.close();
    context = null;
  };
  try {
    context = new AudioContext({ sampleRate, latencyHint: "playback" });
    await context.audioWorklet.addModule("/audio-processor.js");
    const node = new AudioWorkletNode(context, "capture-processor");
    const gate = new SpeechGate(sampleRate, onStart);
    node.port.onmessage = (e: MessageEvent<{ pcm: Float32Array }>) => {
      const phrase = gate.push(e.data.pcm);
      if (phrase) onPhrase(toInt16(phrase));
    };
    context.createMediaStreamSource(stream).connect(node);
    node.connect(context.destination); // it outputs silence; without this it is never run
    void context.resume();
  } catch (e) {
    close();
    throw e;
  }
  return close;
}
