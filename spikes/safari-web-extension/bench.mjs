// Reproducible Safari WebGPU, memory, and autoplay benchmark for spike 000084.
//
// Usage (on macOS, after `npm run build`):
//   node spikes/safari-web-extension/bench.mjs
//
// Serves Kuzgun's bundled extension/engine/ over http://127.0.0.1:8484 and
// opens it in Safari. Fixed port lets a second run measure warm Cache Storage
// + Metal shader cache performance. Not part of the test suite or CI.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENGINE_DIR = path.join(ROOT, "extension", "engine");
const PORT = Number(process.env.KUZGUN_SAFARI_BENCH_PORT || 8484);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
};

function snapshotSafariMemory() {
  try {
    const out = execFileSync("ps", ["-axo", "pid,rss,comm"], { encoding: "utf8" });
    const rows = [];
    for (const line of out.split("\n")) {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (!m) continue;
      const [, pid, rssKb, comm] = m;
      if (comm.includes("WebKit") || comm.includes("Safari")) {
        rows.push({
          pid: Number(pid),
          rssMiB: Number((Number(rssKb) / 1024).toFixed(1)),
          comm: path.basename(comm),
        });
      }
    }
    const webContent = rows.filter((r) => r.comm.includes("WebContent"));
    const gpu = rows.filter((r) => r.comm.includes("GPU"));
    return {
      maxWebContentMiB: webContent.reduce((a, b) => Math.max(a, b.rssMiB), 0),
      totalWebContentMiB: Number(webContent.reduce((a, b) => a + b.rssMiB, 0).toFixed(1)),
      totalGpuMiB: Number(gpu.reduce((a, b) => a + b.rssMiB, 0).toFixed(1)),
      webContentCount: webContent.length,
      gpuCount: gpu.length,
    };
  } catch (e) {
    return { error: e.message };
  }
}

const BENCH_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Kuzgun Safari WebGPU Benchmark (000084)</title>
  <style>
    body { font: 14px/1.5 ui-monospace, Menlo, monospace; background: #1e1e2e; color: #cdd6f4; padding: 24px; }
    pre { white-space: pre-wrap; background: #181825; padding: 16px; border-radius: 8px; }
  </style>
</head>
<body>
  <h2>Kuzgun Safari WebGPU + Autoplay Spike (000084)</h2>
  <pre id="out">Starting...\n</pre>
  <script type="module">
    const out = document.getElementById("out");
    function log(msg) {
      out.textContent += msg + "\\n";
      fetch("/log", { method: "POST", body: msg }).catch(() => {});
    }

    function makeSilentWavBlobUrl(durationSec = 0.25, sampleRate = 24000) {
      const n = Math.floor(durationSec * sampleRate);
      const buf = new ArrayBuffer(44 + n * 2);
      const v = new DataView(buf);
      const s = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
      s(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); s(8, "WAVE");
      s(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
      v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
      v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      s(36, "data"); v.setUint32(40, n * 2, true);
      return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    }

    function analyzeWavBase64(b64) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const v = new DataView(bytes.buffer);
      const sampleRate = v.getUint32(24, true);
      const dataBytes = v.getUint32(40, true);
      const numSamples = Math.floor(dataBytes / 2);
      let peak = 0, sumSq = 0, nanCount = 0;
      for (let i = 0; i < numSamples; i++) {
        const sample = v.getInt16(44 + i * 2, true) / 32768;
        if (!Number.isFinite(sample)) { nanCount++; continue; }
        const a = Math.abs(sample);
        if (a > peak) peak = a;
        sumSq += sample * sample;
      }
      const rms = numSamples ? Math.sqrt(sumSq / numSamples) : 0;
      const durationSec = sampleRate ? numSamples / sampleRate : 0;
      return {
        sampleRate, numSamples,
        durationSec: Number(durationSec.toFixed(3)),
        peak: Number(peak.toFixed(4)),
        rms: Number(rms.toFixed(4)),
        nanCount,
        wavKB: Number((bytes.length / 1024).toFixed(1)),
      };
    }

    const result = {
      userAgent: navigator.userAgent,
      crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
      cssHighlightsSupported: typeof CSS !== "undefined" && Boolean(CSS.highlights),
      webgpu: {},
      autoplay: {},
      kokoro: {},
    };

    try {
      log("UA: " + navigator.userAgent);
      log("CSS.highlights=" + result.cssHighlightsSupported + " crossOriginIsolated=" + result.crossOriginIsolated);

      if (navigator.storage?.estimate) {
        result.storageEstimate = await navigator.storage.estimate();
        log("storage.estimate(): " + JSON.stringify(result.storageEstimate));
      }

      if (!navigator.gpu) {
        result.webgpu = { available: false };
      } else {
        const adapter = await navigator.gpu.requestAdapter();
        result.webgpu = adapter ? {
          available: true,
          vendor: adapter.info?.vendor || "",
          architecture: adapter.info?.architecture || "",
          hasShaderF16: adapter.features.has("shader-f16"),
          maxBufferSizeMB: Math.round((adapter.limits.maxBufferSize || 0) / (1024 * 1024)),
        } : { available: true, adapter: null };
      }
      log("WebGPU: " + JSON.stringify(result.webgpu));

      // Autoplay without user gesture
      const wavUrl = makeSilentWavBlobUrl();
      try {
        const a = new Audio(wavUrl);
        await a.play();
        result.autoplay.htmlAudioNoGesture = { ok: true };
        a.pause();
      } catch (e) {
        result.autoplay.htmlAudioNoGesture = { ok: false, name: e.name, message: e.message };
      }
      URL.revokeObjectURL(wavUrl);

      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      const ac = new AC();
      const initialState = ac.state;
      await Promise.race([ac.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
      result.autoplay.audioContextNoGesture = { initialState, afterResume: ac.state };
      await ac.close().catch(() => {});
      log("Autoplay (no gesture): " + JSON.stringify(result.autoplay));

      result.memoryBefore = await fetch("/snapshot").then((r) => r.json());
      log("Mem before: maxWebContent=" + result.memoryBefore.maxWebContentMiB + " MiB, GPU=" + result.memoryBefore.totalGpuMiB + " MiB");

      const engine = await import("/engine/engine.js");
      engine.configure("/engine/ort/");
      result.kokoro.supported = await engine.supported();

      let lastPhase = "";
      const tLoad = performance.now();
      await engine.load((p) => {
        if (p.phase !== lastPhase || p.percent === 100) {
          lastPhase = p.phase;
          log("load [+" + Math.round(performance.now() - tLoad) + "ms]: " + p.phase + " " + p.percent + "%");
        }
      });
      result.kokoro.loadAndWarmupMs = Math.round(performance.now() - tLoad);
      log("load + warmup OK in " + result.kokoro.loadAndWarmupMs + "ms");

      result.memoryLoaded = await fetch("/snapshot").then((r) => r.json());
      log("Mem after load: maxWebContent=" + result.memoryLoaded.maxWebContentMiB + " MiB, GPU=" + result.memoryLoaded.totalGpuMiB + " MiB");

      const sentences = [
        "The raven sat quietly on the cedar branch while morning fog drifted across the valley.",
        "WebGPU maps compute shaders directly onto Apple Metal without passing through OpenGL.",
        "In 2026, local neural speech synthesis runs right inside the browser with no cloud account and no text leaving your machine.",
        "Short check.",
      ];
      result.kokoro.sentences = [];
      let totalWallSec = 0, totalAudioSec = 0;
      for (let i = 0; i < sentences.length; i++) {
        const t0 = performance.now();
        const resp = await engine.synthesize(sentences[i], "af_heart");
        const wallMs = Math.round(performance.now() - t0);
        const stats = analyzeWavBase64(resp.audio_base64);
        const rtf = wallMs > 0 ? Number((stats.durationSec / (wallMs / 1000)).toFixed(2)) : 0;
        totalWallSec += wallMs / 1000;
        totalAudioSec += stats.durationSec;
        result.kokoro.sentences.push({ index: i, chars: sentences[i].length, wallMs, ...stats, realtimeRatio: rtf });
        log("Sentence " + (i + 1) + ": wall=" + wallMs + "ms audio=" + stats.durationSec + "s ratio=" + rtf + "x peak=" + stats.peak + " rms=" + stats.rms + " nan=" + stats.nanCount);
      }
      result.kokoro.overallRealtimeRatio = totalWallSec > 0 ? Number((totalAudioSec / totalWallSec).toFixed(2)) : 0;
      result.memoryAfter = await fetch("/snapshot").then((r) => r.json());
      log("Mem after synth: maxWebContent=" + result.memoryAfter.maxWebContentMiB + " MiB, GPU=" + result.memoryAfter.totalGpuMiB + " MiB");
      log("Overall steady-state: " + result.kokoro.overallRealtimeRatio + "x realtime");
    } catch (err) {
      result.error = { name: err?.name, message: err?.message };
      log("ERROR: " + err?.name + ": " + err?.message);
    }

    await fetch("/result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result, null, 2),
    });
  </script>
</body>
</html>`;

try {
  await fs.stat(path.join(ENGINE_DIR, "engine.js"));
} catch {
  console.error("Built engine not found at extension/engine/engine.js — run `npm run build` first.");
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(BENCH_HTML);
    return;
  }
  if (req.method === "GET" && url.pathname.startsWith("/engine/")) {
    const rel = url.pathname.slice("/engine/".length);
    const full = path.resolve(ENGINE_DIR, rel);
    if (!full.startsWith(ENGINE_DIR)) { res.writeHead(403); res.end(); return; }
    try {
      const data = await fs.readFile(full);
      res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
      res.end(data);
    } catch { res.writeHead(404); res.end("not found"); }
    return;
  }
  if (req.method === "POST" && url.pathname === "/log") {
    let body = "";
    for await (const chunk of req) body += chunk;
    console.log("[safari]", body);
    res.writeHead(200); res.end("ok");
    return;
  }
  if (req.method === "GET" && url.pathname === "/snapshot") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(snapshotSafariMemory()));
    return;
  }
  if (req.method === "POST" && url.pathname === "/result") {
    let body = "";
    for await (const chunk of req) body += chunk;
    console.log("\n=== SUMMARY JSON ===\n" + body);
    res.writeHead(200); res.end("ok");
    setTimeout(() => { server.close(); process.exit(0); }, 300);
    return;
  }
  res.writeHead(404); res.end();
});

server.listen(PORT, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log("Serving Kuzgun Safari benchmark at", url);
  spawn("open", ["-a", "Safari", url], { stdio: "inherit" });
});
