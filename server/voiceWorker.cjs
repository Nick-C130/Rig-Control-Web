// The speech model, run in its own process (server/voiceFill.ts) so that decoding never stalls
// the radio audio and the model's memory is handed back when the process exits.
const fs = require("fs");
const path = require("path");

const dir = process.argv[2];
// Words the decoder is nudged towards. Without them it gets about a fifth of callsigns right.
const HOTWORDS = [
  "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet",
  "Kilo", "Lima", "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango",
  "Uniform", "Victor", "Whiskey", "X-Ray", "Yankee", "Zulu", "Zero", "One", "Two", "Three",
  "Four", "Five", "Six", "Seven", "Eight", "Nine",
];

let recognizer = null;
function load() {
  if (recognizer) return recognizer;
  const sherpa = require("sherpa-onnx-node");
  const file = (name) => path.join(dir, name);
  fs.writeFileSync(file("hotwords.txt"), HOTWORDS.join("\n") + "\n");
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") },
      tokens: file("tokens.txt"),
      modelType: "nemo_transducer",
      modelingUnit: "bpe",
      bpeVocab: file("bpe.vocab"),
      numThreads: 2,
    },
    decodingMethod: "modified_beam_search",
    maxActivePaths: 8,
    hotwordsFile: file("hotwords.txt"),
    hotwordsScore: 2,
  });
  return recognizer;
}

process.on("message", ({ id, pcm }) => {
  try {
    const model = load();
    if (!pcm) return void process.send({ id, text: "" });
    const stream = model.createStream();
    stream.acceptWaveform({ sampleRate: 16000, samples: Float32Array.from(pcm, (s) => s / 32768) });
    model.decode(stream);
    process.send({ id, text: model.getResult(stream).text });
  } catch (e) {
    process.send({ id, error: String((e && e.message) || e) });
  }
});
process.on("disconnect", () => process.exit(0));
