// Benchmark & fidelity harness for spike 000079:
//   1. Cold server startup to /api/health
//   2. Model load + cold/warm realtime factor across fp32, fp16, q8 on CPU & CoreML
//   3. Waveform sanity (NaN count, peak, RMS)
//   4. Exact per-word timestamp fidelity vs live PyTorch Kokoro on :7860
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KokoroOnnxEngine, SAMPLE_RATE } from "./kokoro-onnx.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = path.join(HERE, ".models");
const PYTORCH_URL = process.env.PYTORCH_URL || "http://127.0.0.1:7860";

const SENTENCES = [
  "The quick brown fox jumps over the lazy dog.",
  "Kokoro is running completely offline without Python or uv installed.",
  "Although the weather was cold, we walked three miles along the quiet river before sunset.",
  "In 1990, the project shipped on time and cost less than five hundred dollars.",
  "She didn't know whether they'd arrived yet, so she waited by the front door.",
  "FastAPI, ONNX Runtime, and WebGPU each solve a different part of the pipeline.",
];

function waveformStats(samples) {
  let nans = 0;
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      nans++;
      continue;
    }
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length - nans));
  return { nans, peak, rms, durationSec: samples.length / SAMPLE_RATE };
}

async function measureServerColdStart(port = 7869) {
  const t0 = performance.now();
  const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], {
    env: { ...process.env, PORT: String(port) },
    stdio: "ignore",
  });
  try {
    while (performance.now() - t0 < 5000) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) {
          return performance.now() - t0;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error("Timed out waiting for spike server /api/health");
  } finally {
    child.kill("SIGTERM");
  }
}

async function benchmarkVariant(label, modelFile, executionProviders) {
  const modelPath = path.join(MODELS_DIR, modelFile);
  if (!fs.existsSync(modelPath)) {
    return { label, skipped: true, reason: "file missing" };
  }
  const sizeMiB = fs.statSync(modelPath).size / (1024 * 1024);
  try {
    const tLoad0 = performance.now();
    const engine = await KokoroOnnxEngine.create({
      modelPath,
      tokenizerPath: path.join(MODELS_DIR, "tokenizer.json"),
      voicesDir: path.join(MODELS_DIR, "voices"),
      executionProviders,
    });
    const loadMs = performance.now() - tLoad0;

    // Cold synthesis
    const tCold0 = performance.now();
    const cold = await engine.synthesizeWithTimestamps(SENTENCES[0], { voice: "af_heart", speed: 1.0 });
    const coldMs = performance.now() - tCold0;
    const coldStats = waveformStats(cold.waveform);

    // Warm synthesis over remaining sentences
    let totalAudioSec = 0;
    let totalWallSec = 0;
    let totalNans = coldStats.nans;
    const allResults = [{ text: SENTENCES[0], ...cold, stats: coldStats }];

    for (const s of SENTENCES.slice(1)) {
      const t0 = performance.now();
      const res = await engine.synthesizeWithTimestamps(s, { voice: "af_heart", speed: 1.0 });
      const wallSec = (performance.now() - t0) / 1000;
      const stats = waveformStats(res.waveform);
      totalAudioSec += stats.durationSec;
      totalWallSec += wallSec;
      totalNans += stats.nans;
      allResults.push({ text: s, ...res, stats });
    }

    const warmRtf = totalAudioSec / totalWallSec;
    return {
      label,
      modelFile,
      sizeMiB: Number(sizeMiB.toFixed(1)),
      ep: executionProviders.join("+"),
      inputs: engine.session.inputNames,
      outputs: engine.session.outputNames,
      loadMs: Math.round(loadMs),
      coldMs: Math.round(coldMs),
      warmAudioSec: Number(totalAudioSec.toFixed(2)),
      warmWallSec: Number(totalWallSec.toFixed(2)),
      warmRtf: Number(warmRtf.toFixed(2)),
      nans: totalNans,
      peak: Number(coldStats.peak.toFixed(3)),
      rms: Number(coldStats.rms.toFixed(3)),
      allResults,
    };
  } catch (err) {
    return {
      label,
      modelFile,
      sizeMiB: Number(sizeMiB.toFixed(1)),
      ep: executionProviders.join("+"),
      error: err.message.split("\n")[0],
    };
  }
}

async function fetchPyTorchReference() {
  try {
    const h = await fetch(`${PYTORCH_URL}/api/health`);
    if (!h.ok) return null;
  } catch {
    return null;
  }
  const refs = [];
  let totalAudioSec = 0;
  let totalWallSec = 0;
  for (const s of SENTENCES) {
    const t0 = performance.now();
    const res = await fetch(`${PYTORCH_URL}/api/tts-with-timestamps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: s, voice: "af_heart", speed: 1.0 }),
    });
    const data = await res.json();
    const wallSec = (performance.now() - t0) / 1000;
    const wavBytes = Buffer.from(data.audio_base64, "base64").length - 44;
    const audioSec = wavBytes / (2 * data.sample_rate);
    totalAudioSec += audioSec;
    totalWallSec += wallSec;
    refs.push({ text: s, timestamps: data.timestamps, audioSec, wallSec });
  }
  return { refs, rtf: Number((totalAudioSec / totalWallSec).toFixed(2)), totalAudioSec, totalWallSec };
}

function compareTimestamps(onnxResults, ptRefs) {
  const startDeltasMs = [];
  const endDeltasMs = [];
  const durationDeltasMs = [];
  let matchedWords = 0;
  let ptTotalWords = 0;
  let onnxTotalWords = 0;
  const perSentence = [];

  for (let idx = 0; idx < SENTENCES.length; idx++) {
    const onnxTs = onnxResults[idx].timestamps;
    const ptTs = ptRefs[idx].timestamps.filter((t) => /[A-Za-z0-9]/.test(t.word));
    ptTotalWords += ptTs.length;
    onnxTotalWords += onnxTs.length;
    const durDiffMs = Math.abs(onnxResults[idx].stats.durationSec - ptRefs[idx].audioSec) * 1000;
    durationDeltasMs.push(durDiffMs);

    // Match words in order by case-insensitive normalized word text
    let j = 0;
    let sMatched = 0;
    const sDeltas = [];
    for (const pw of ptTs) {
      const pNorm = pw.word.toLowerCase().replace(/[^a-z0-9']/g, "");
      for (let k = j; k < onnxTs.length; k++) {
        const oNorm = onnxTs[k].word.toLowerCase().replace(/[^a-z0-9']/g, "");
        if (oNorm === pNorm) {
          const ds = Math.abs(onnxTs[k].start - pw.start) * 1000;
          const de = Math.abs(onnxTs[k].end - pw.end) * 1000;
          startDeltasMs.push(ds);
          endDeltasMs.push(de);
          sDeltas.push(ds);
          matchedWords++;
          sMatched++;
          j = k + 1;
          break;
        }
      }
    }
    perSentence.push({
      sentence: idx + 1,
      ptWords: ptTs.length,
      onnxWords: onnxTs.length,
      matched: sMatched,
      ptDurSec: Number(ptRefs[idx].audioSec.toFixed(2)),
      onnxDurSec: Number(onnxResults[idx].stats.durationSec.toFixed(2)),
      medianStartDeltaMs: sDeltas.length ? Math.round(percentile(sDeltas, 50)) : null,
      maxStartDeltaMs: sDeltas.length ? Math.round(Math.max(...sDeltas)) : null,
    });
  }

  return {
    ptTotalWords,
    onnxTotalWords,
    matchedWords,
    medianStartDeltaMs: Math.round(percentile(startDeltasMs, 50)),
    p90StartDeltaMs: Math.round(percentile(startDeltasMs, 90)),
    maxStartDeltaMs: Math.round(Math.max(...startDeltasMs)),
    medianEndDeltaMs: Math.round(percentile(endDeltasMs, 50)),
    medianAudioDurDeltaMs: Math.round(percentile(durationDeltasMs, 50)),
    perSentence,
  };
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  console.log("=== 1. Standalone ONNX Server Cold Startup ===");
  const startupMs = await measureServerColdStart();
  console.log(`Cold startup (spawn -> /api/health 200): ${Math.round(startupMs)} ms\n`);

  console.log("=== 2. ONNX Runtime Benchmarks (CPU & CoreML) ===");
  const variants = [
    ["q8 (CPU)", "model_quantized.onnx", ["cpu"]],
    ["fp16 (CPU)", "model_fp16.onnx", ["cpu"]],
    ["fp32 (CPU)", "model.onnx", ["cpu"]],
    ["fp16 (CoreML+CPU)", "model_fp16.onnx", ["coreml", "cpu"]],
    ["fp32 (CoreML+CPU)", "model.onnx", ["coreml", "cpu"]],
  ];

  const results = [];
  for (const [label, file, eps] of variants) {
    const r = await benchmarkVariant(label, file, eps);
    results.push(r);
    if (r.error) {
      console.log(`  ${label.padEnd(20)} ERROR: ${r.error}`);
    } else if (r.skipped) {
      console.log(`  ${label.padEnd(20)} SKIPPED: ${r.reason}`);
    } else {
      console.log(
        `  ${label.padEnd(20)} ${String(r.sizeMiB).padStart(5)} MiB | load=${String(r.loadMs).padStart(4)}ms | cold=${String(r.coldMs).padStart(4)}ms | warm=${r.warmRtf}x RT (${r.warmAudioSec}s in ${r.warmWallSec}s) | NaN=${r.nans} peak=${r.peak} rms=${r.rms}`
      );
    }
  }

  const firstOk = results.find((r) => !r.error && !r.skipped);
  if (firstOk) {
    console.log("\nONNX graph I/O:");
    console.log("  inputs :", firstOk.inputs);
    console.log("  outputs:", firstOk.outputs);
  }

  console.log("\n=== 3. PyTorch Reference (Live :7860) & Timestamp Fidelity ===");
  const pt = await fetchPyTorchReference();
  if (!pt) {
    console.log("  PyTorch server not reachable on", PYTORCH_URL);
    return;
  }
  console.log(
    `  PyTorch (MPS live)   warm=${pt.rtf}x RT (${pt.totalAudioSec.toFixed(2)}s in ${pt.totalWallSec.toFixed(2)}s)`
  );

  for (const label of ["fp32 (CPU)", "q8 (CPU)"]) {
    const r = results.find((x) => x.label === label && !x.error && !x.skipped);
    if (!r) continue;
    const cmp = compareTimestamps(r.allResults, pt.refs);
    console.log(`\nTimestamp comparison: ONNX ${label} vs PyTorch MPS:`);
    console.log(
      `  Matched words: ${cmp.matchedWords}/${cmp.ptTotalWords} (ONNX emitted ${cmp.onnxTotalWords})`
    );
    console.log(
      `  Start delta: median=${cmp.medianStartDeltaMs}ms, p90=${cmp.p90StartDeltaMs}ms, max=${cmp.maxStartDeltaMs}ms`
    );
    console.log(
      `  End delta: median=${cmp.medianEndDeltaMs}ms | Audio length delta: median=${cmp.medianAudioDurDeltaMs}ms`
    );
    console.table(cmp.perSentence);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
