// Live real-server E2E smoke suite (000121): verifies Kuzgun end-to-end against
// the actual Python FastAPI + Kokoro TTS server (MPS on macOS, CUDA on Windows,
// CPU fallback) and the built dist/chrome/ extension.
//
// Starts the real Kokoro uvicorn server on an ephemeral port (or reuses
// KUZGUN_LIVE_SERVER_URL if set) and serves test HTML/PDF fixtures alongside a
// transparent /api/* pass-through on http://localhost:7860 so unmodified
// dist/chrome/ holds host_permissions for both pages and API calls.
//
// Usage:
//   npm run test:e2e:live
//   KUZGUN_LIVE_SERVER_URL=http://127.0.0.1:17860 npm run test:e2e:live
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchExtension, waitFor } from "./harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVER_DIR = path.join(ROOT, "server");
const SPEECH_CASES = path.join(ROOT, "tests", "manual", "speech-cases.html");
const PDF_FIXTURE = path.join(ROOT, "tests", "fixtures", "pdfs", "two-column-paper.pdf");

const ARTICLE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Live Kokoro Server Smoke</title></head>
<body>
  <main><article>
    <h1>Live Kokoro Server Verification</h1>
    <p>Kuzgun reads real web pages aloud with exact word highlighting.</p>
    <p>This second sentence confirms real Kokoro audio advances cleanly without a stall.</p>
  </article></main>
</body>
</html>`;

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function probeKokoroServer(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.status === "ok" && data?.engine === "kokoro";
  } catch {
    return false;
  }
}

async function ensureLiveServer() {
  if (process.env.KUZGUN_LIVE_SERVER_URL) {
    const baseUrl = process.env.KUZGUN_LIVE_SERVER_URL.replace(/\/$/, "");
    const ok = await probeKokoroServer(baseUrl);
    if (!ok) throw new Error(`Configured KUZGUN_LIVE_SERVER_URL is unreachable: ${baseUrl}`);
    return { url: baseUrl, spawned: false, close: async () => {} };
  }

  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logs = [];
  const venvUvicorn = path.join(
    SERVER_DIR,
    ".venv",
    process.platform === "win32" ? "Scripts" : "bin",
    process.platform === "win32" ? "uvicorn.exe" : "uvicorn"
  );
  let hasVenvUvicorn = false;
  try {
    await fs.stat(venvUvicorn);
    hasVenvUvicorn = true;
  } catch {
    hasVenvUvicorn = false;
  }
  const child = hasVenvUvicorn
    ? spawn(
        venvUvicorn,
        ["tts_server.main:app", "--host", "127.0.0.1", "--port", String(port)],
        { cwd: SERVER_DIR, stdio: ["ignore", "pipe", "pipe"] }
      )
    : spawn(
        "uv",
        ["run", "--no-sync", "--directory", SERVER_DIR, "uvicorn", "tts_server.main:app", "--host", "127.0.0.1", "--port", String(port)],
        { stdio: ["ignore", "pipe", "pipe"] }
      );
  child.stderr.on("data", (d) => logs.push(d.toString("utf8")));
  child.stdout.on("data", (d) => logs.push(d.toString("utf8")));

  const close = async () => {
    if (child.exitCode !== null || child.killed) return;
    child.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => child.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
    if (child.exitCode === null) child.kill("SIGKILL");
  };

  try {
    const ready = await waitFor(
      async () => {
        if (child.exitCode !== null) return "exited";
        return (await probeKokoroServer(baseUrl)) ? "ready" : null;
      },
      { timeout: 30000, interval: 250, label: `live Kokoro server at ${baseUrl}` }
    );
    if (ready === "exited") {
      throw new Error(`Kokoro server exited early (code ${child.exitCode}):\n${logs.join("").slice(-1500)}`);
    }
  } catch (err) {
    await close();
    throw err;
  }

  return { url: baseUrl, spawned: true, close };
}

async function startFixtureGateway(backendUrl, port = 7860) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);

    if (url.pathname.startsWith("/api/")) {
      try {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const headers = {};
        if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
        if (req.headers.origin) headers.origin = req.headers.origin;
        const upstream = await fetch(`${backendUrl}${url.pathname}${url.search}`, {
          method: req.method,
          headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
        });
        const buf = Buffer.from(await upstream.arrayBuffer());
        const outHeaders = { "Content-Type": upstream.headers.get("content-type") || "application/json" };
        const acao = upstream.headers.get("access-control-allow-origin");
        if (acao) outHeaders["Access-Control-Allow-Origin"] = acao;
        res.writeHead(upstream.status, outHeaders);
        res.end(buf);
      } catch (err) {
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end(err.message);
      }
      return;
    }

    if (url.pathname === "/page/article") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(ARTICLE_HTML);
      return;
    }
    if (url.pathname === "/page/speech-cases.html") {
      const html = await fs.readFile(SPEECH_CASES, "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (url.pathname === "/pdf/paper.pdf") {
      const pdf = await fs.readFile(PDF_FIXTURE);
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="two-column-paper.pdf"',
      });
      res.end(pdf);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise((resolve, reject) => {
    server.once("error", (err) => {
      if (err.code === "EADDRINUSE") {
        reject(
          new Error(
            `Port ${port} is already in use (stop any local TTS server on ${port} before running test:live:server)`
          )
        );
      } else {
        reject(err);
      }
    });
    server.listen(port, "127.0.0.1", resolve);
  });

  return {
    url: `http://localhost:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function wavRms(wavBuf) {
  assert.equal(wavBuf.subarray(0, 4).toString("ascii"), "RIFF", "expected RIFF WAV header");
  assert.equal(wavBuf.subarray(8, 12).toString("ascii"), "WAVE", "expected WAVE format");
  const sampleRate = wavBuf.readUInt32LE(24);
  let offset = 12;
  let dataStart = -1;
  let dataSize = 0;
  while (offset + 8 <= wavBuf.length) {
    const id = wavBuf.subarray(offset, offset + 4).toString("ascii");
    const size = wavBuf.readUInt32LE(offset + 4);
    if (id === "data") {
      dataStart = offset + 8;
      dataSize = Math.min(size, wavBuf.length - dataStart);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  assert.ok(dataStart > 0 && dataSize > 0, "expected non-empty WAV data chunk");
  const samples = Math.floor(dataSize / 2);
  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const s = wavBuf.readInt16LE(dataStart + i * 2) / 32768;
    sumSq += s * s;
  }
  return { sampleRate, durationSec: samples / sampleRate, rms: Math.sqrt(sumSq / samples) };
}

test("Kuzgun live real-server E2E smoke suite (000121)", async (t) => {
  const server = await ensureLiveServer();
  t.after(() => server.close());
  const gateway = await startFixtureGateway(server.url, 7860);
  t.after(() => gateway.close());
  const ext = await launchExtension();
  t.after(() => ext.close());

  await t.test("real Kokoro server returns voices, non-silent WAV + monotonic timestamps, and non-blocking /api/health", async () => {
    const voicesRes = await fetch(`${server.url}/api/voices`);
    assert.equal(voicesRes.status, 200);
    const voices = await voicesRes.json();
    assert.ok(Array.isArray(voices) && voices.length >= 10, `expected real Kokoro voices, got ${voices.length}`);
    assert.ok(voices.some((v) => v.id === "af_heart"), "expected af_heart in live voice list");

    // Fire synthesis and a concurrent /api/health probe to verify health does not
    // block behind Kokoro model loading or inference (000110).
    const synthStarted = Date.now();
    const synthPromise = fetch(`${server.url}/api/tts-with-timestamps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Kuzgun reads web pages aloud with exact word timestamps.",
        voice: "af_heart",
        speed: 1.0,
      }),
    });
    const healthStarted = Date.now();
    const healthRes = await fetch(`${server.url}/api/health`);
    const healthMs = Date.now() - healthStarted;
    assert.equal(healthRes.status, 200);
    assert.ok(healthMs < 1500, `/api/health blocked for ${healthMs}ms during synthesis`);

    const synthRes = await synthPromise;
    assert.equal(synthRes.status, 200);
    const payload = await synthRes.json();
    const synthMs = Date.now() - synthStarted;

    const wav = Buffer.from(payload.audio_base64, "base64");
    const stats = wavRms(wav);
    assert.equal(stats.sampleRate, 24000);
    assert.ok(stats.durationSec >= 1.0, `unexpectedly short audio: ${stats.durationSec.toFixed(2)}s`);
    assert.ok(stats.rms > 0.005, `audio appears silent (rms=${stats.rms})`);

    assert.ok(Array.isArray(payload.timestamps) && payload.timestamps.length >= 6);
    let prevStart = -1;
    for (const ts of payload.timestamps) {
      assert.ok(ts.end >= ts.start, `timestamp inverted: ${JSON.stringify(ts)}`);
      assert.ok(ts.start >= prevStart - 0.001, `timestamps not monotonic: ${prevStart} -> ${ts.start}`);
      assert.ok(ts.end_char > ts.start_char, `invalid char span: ${JSON.stringify(ts)}`);
      prevStart = ts.start;
    }
    console.log(
      `  [live-server] cold/first synth: ${synthMs}ms (${stats.durationSec.toFixed(2)}s audio, ${payload.timestamps.length} words, rms=${stats.rms.toFixed(3)}, health=${healthMs}ms)`
    );
  });

  await t.test("real Chrome extension reads an article with live Kokoro server, highlights words, and advances audio", async () => {
    await ext.clearState();
    await ext.setSettings({
      serverUrl: gateway.url,
      engine: "server",
      voice: "af_heart",
      speed: 2.0,
      skipCitations: true,
      allowBrowserFallback: false,
    });

    const page = await ext.openPage(`${gateway.url}/page/article`);
    try {
      await ext.toggleOnPage(page);
      await waitFor(() => ext.toolbarVisible(page), { label: "toolbar visible" });
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(page);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { timeout: 25000, label: "live Kokoro sentence and word highlights" }
      );
      assert.equal(await ext.toolbarText(page, "engine"), "Kokoro · server");

      await waitFor(
        async () => /audio\.play.*advanced=true/.test((await ext.getLog()).text),
        { timeout: 20000, label: "real Kokoro audio self-advanced to next sentence" }
      );
      const log = await ext.getLog();
      assert.match(log.text, /synth\.done\b.*engine=server/);
      assert.doesNotMatch(log.text, /engine\.synth/, "must not fall back to browser engine");
      assert.deepEqual(await page.getPageErrors(), []);
    } finally {
      await page.close();
    }
  });

  await t.test("real Chrome extension reads speech-cases.html and a 2-column PDF against the live Kokoro server", async () => {
    await ext.clearState();
    await ext.setSettings({
      serverUrl: gateway.url,
      engine: "server",
      voice: "af_heart",
      speed: 2.0,
      skipCitations: true,
      allowBrowserFallback: false,
    });

    const speechPage = await ext.openPage(`${gateway.url}/page/speech-cases.html`);
    try {
      await ext.toggleOnPage(speechPage);
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(speechPage);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { timeout: 20000, label: "speech-cases.html highlighted with live server" }
      );
      assert.deepEqual(await speechPage.getPageErrors(), []);
      await ext.toggleOnPage(speechPage);
    } finally {
      await speechPage.close();
    }

    const pdfTab = await ext.openPage(`${gateway.url}/pdf/paper.pdf`);
    let reader = null;
    try {
      await ext.toggleOnPage(pdfTab);
      reader = await ext.waitForExtensionTab("pdf-reader.html", { timeout: 10000 });
      await waitFor(
        async () => (await reader.eval(() => document.documentElement.dataset.kuzgunPdfReady)) === "true",
        { timeout: 15000, label: "PDF rendered in reader" }
      );
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(reader);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { timeout: 20000, label: "PDF highlighted with live Kokoro server" }
      );
      assert.equal(await ext.toolbarText(reader, "engine"), "Kokoro · server");
      assert.deepEqual(await reader.getPageErrors(), []);
    } finally {
      if (reader && !reader.isClosed()) await reader.close();
      if (!pdfTab.isClosed()) await pdfTab.close();
    }
  });
});
