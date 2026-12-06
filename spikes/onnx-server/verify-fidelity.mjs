// Verifies two critical questions for spike 000079:
//   A) Self-consistency: does sum(ONNX durations) * 600 == waveform.length?
//   B) Exact equivalence: given the SAME phoneme input_ids from misaki, how close
//      are ONNX fp32 & q8 `durations` to PyTorch Kokoro's `pred_dur`?
//   C) Warm-only PyTorch MPS RTF vs ONNX CPU RTF.
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ort from "onnxruntime-node";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = path.join(HERE, ".models");
const UV_PYTHON = "/Users/umutakin/.local/share/uv/tools/tts-server/bin/python";

const SENTENCES = [
  "The quick brown fox jumps over the lazy dog.",
  "Kokoro is running completely offline without Python or uv installed.",
  "Although the weather was cold, we walked three miles along the quiet river before sunset.",
  "In 1990, the project shipped on time and cost less than five hundred dollars.",
  "She didn't know whether they'd arrived yet, so she waited by the front door.",
  "FastAPI, ONNX Runtime, and WebGPU each solve a different part of the pipeline.",
];

// 1. Ask PyTorch Kokoro for exact input_ids, pred_dur, and waveform length on each sentence
const pyCode = `
import json, time, torch
from kokoro import KPipeline
pipe = KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M')
pack = pipe.load_voice('af_heart')
sentences = ${JSON.stringify(SENTENCES)}
# Warm up once
list(pipe("Warm up.", voice='af_heart'))
out = []
for s in sentences:
    t0 = time.perf_counter()
    results = list(pipe(s, voice='af_heart', speed=1.0))
    wall = time.perf_counter() - t0
    r = results[0]
    ps = r.phonemes
    ids = [0] + [pipe.model.vocab[p] for p in ps if p in pipe.model.vocab] + [0]
    # Run model directly to capture exact pred_dur for these ids
    with torch.no_grad():
        ref_s = pack[len(ps) - 1]
        audio, pred_dur = pipe.model.forward_with_tokens(
            torch.LongTensor([ids]).to(pipe.model.device),
            ref_s.to(pipe.model.device),
            1.0,
        )
    out.append({
        "text": s,
        "phonemes": ps,
        "ids": ids,
        "pt_pred_dur": [int(x) for x in pred_dur.cpu().tolist()],
        "pt_samples": int(audio.numel()),
        "wall_sec": wall,
    })
print(json.dumps(out))
`;

const ptData = JSON.parse(execFileSync(UV_PYTHON, ["-c", pyCode], { maxBuffer: 20 * 1024 * 1024 }).toString("utf8"));

const totalPtAudio = ptData.reduce((a, x) => a + x.pt_samples / 24000, 0);
const totalPtWall = ptData.reduce((a, x) => a + x.wall_sec, 0);
console.log(`Warm PyTorch MPS: ${(totalPtAudio / totalPtWall).toFixed(2)}x RT (${totalPtAudio.toFixed(2)}s in ${totalPtWall.toFixed(2)}s)\n`);

const voiceBuf = await fs.readFile(path.join(MODELS_DIR, "voices", "af_heart.bin"));
const voiceData = new Float32Array(voiceBuf.buffer, voiceBuf.byteOffset, voiceBuf.byteLength / 4);

for (const [label, file] of [["fp32", "model.onnx"], ["q8", "model_quantized.onnx"]]) {
  const session = await ort.InferenceSession.create(path.join(MODELS_DIR, file), {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
  });

  let totalTokens = 0;
  let exactMatches = 0;
  let maxFrameDiff = 0;
  let maxCumMs = 0;
  let maxSelfSampleErr = 0;

  for (const row of ptData) {
    const ids = BigInt64Array.from(row.ids.map((n) => BigInt(n)));
    const styleOffset = 256 * Math.min(Math.max(ids.length - 2, 0), 509);
    const styleVec = voiceData.slice(styleOffset, styleOffset + 256);
    const outputs = await session.run({
      input_ids: new ort.Tensor("int64", ids, [1, ids.length]),
      style: new ort.Tensor("float32", styleVec, [1, 256]),
      speed: new ort.Tensor("float32", Float32Array.from([1.0]), [1]),
    });

    const wave = outputs.waveform.data;
    const dur = Array.from(outputs.durations.data, (v) => Math.max(1, Math.round(Number(v))));
    const sumFrames = dur.reduce((a, b) => a + b, 0);
    maxSelfSampleErr = Math.max(maxSelfSampleErr, Math.abs(sumFrames * 600 - wave.length));

    let cumPt = 0;
    let cumOnnx = 0;
    for (let i = 0; i < Math.min(dur.length, row.pt_pred_dur.length); i++) {
      totalTokens++;
      const diff = Math.abs(dur[i] - row.pt_pred_dur[i]);
      if (diff === 0) exactMatches++;
      if (diff > maxFrameDiff) maxFrameDiff = diff;
      cumPt += row.pt_pred_dur[i];
      cumOnnx += dur[i];
      maxCumMs = Math.max(maxCumMs, (Math.abs(cumPt - cumOnnx) / 40) * 1000);
    }
  }

  console.log(
    `ONNX ${label} (identical misaki phonemes): ` +
    `exact token duration match=${exactMatches}/${totalTokens} (${((exactMatches / totalTokens) * 100).toFixed(1)}%), ` +
    `max token diff=${maxFrameDiff} frame(s) (${maxFrameDiff * 25}ms), ` +
    `max cumulative drift=${maxCumMs.toFixed(1)}ms, ` +
    `self-consistency |sum(dur)*600 - samples|=${maxSelfSampleErr} samples`
  );
}
