// Local mock TTS + fixture page server on http://localhost:7860 for real-browser
// E2E tests (000076). Reusing localhost:7860 means the unmodified dist/chrome/
// extension already holds host_permissions for both the mock API and the test
// pages, with zero test-only manifest changes.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURES = path.join(ROOT, "tests", "fixtures", "pages");
const PDF_FIXTURES = path.join(ROOT, "tests", "fixtures", "pdfs");

const VOICES = [
  { id: "af_heart", name: "Heart", language: "en-us", gender: "Female" },
  { id: "af_bella", name: "Bella", language: "en-us", gender: "Female" },
  { id: "bm_george", name: "George", language: "en-gb", gender: "Male" },
  { id: "ef_dora", name: "Dora", language: "es", gender: "Female" },
  { id: "ff_siwis", name: "Siwis", language: "fr", gender: "Female" },
];

// Builds a real, valid 16-bit mono PCM WAV buffer so Chrome's <audio> element
// decodes and plays it in real time and fires genuine timeupdate/ended events.
export function makeWavBase64(durationSec = 0.35, sampleRate = 24000) {
  const numSamples = Math.max(240, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  // Subtle sine wave (muted by Chromium --mute-audio, still genuinely audible PCM).
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 1200);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf.toString("base64");
}

function wordTimestamps(text, durationSec) {
  const matches = [...text.matchAll(/\S+/g)];
  const step = matches.length ? durationSec / matches.length : durationSec;
  return matches.map((m, i) => ({
    word: m[0],
    start: Number((i * step).toFixed(3)),
    end: Number(((i + 1) * step).toFixed(3)),
    start_char: m.index,
    end_char: m.index + m[0].length,
  }));
}

const ARTICLE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Read Aloud E2E Article</title></head>
<body>
  <nav><a href="/home">Home</a> <a href="/about">About</a></nav>
  <main>
    <article>
      <h1>Testing Read Aloud End to End</h1>
      <p>The first sentence plays inside Chrome's real offscreen document.<sup><a href="#ref1">[1]</a></sup> The second sentence follows automatically without a gap.</p>
      <p>Here is the second paragraph with enough words to test navigation. Another sentence completes this second paragraph cleanly.</p>
      <p>The third paragraph lets us verify jumping by selecting text directly on the page. Everything stays highlighted in place.</p>
      <p>Finally, the fourth paragraph wraps up the sample article for scrubbing and completion tests.</p>
    </article>
  </main>
  <footer>Site footer that should never be read.</footer>
</body>
</html>`;

const BLANK_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Other Tab</title></head><body><p>Other tab.</p></body></html>`;

const FRENCH_HTML = `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><title>Article français</title></head>
<body>
  <main><article>
    <h1>Lecture multilingue</h1>
    <p>Une voix claire rend l'écoute des longs articles agréable et naturelle, même sur 60 cm de texte.</p>
  </article></main>
</body>
</html>`;

export async function startMockServer({ port = 7860 } = {}) {
  const state = {
    down: false,
    healthDown: false,
    delayMs: 0,
    durationSec: 0.45,
    requests: [],
    healthChecks: 0,
    inFlightSynthesis: 0,
  };

  let synthGate = null;
  let releaseSynthGate = null;

  const releaseSynthesis = () => {
    if (releaseSynthGate) {
      const fn = releaseSynthGate;
      releaseSynthGate = null;
      synthGate = null;
      fn();
    }
  };

  const holdSynthesis = () => {
    if (!synthGate) {
      synthGate = new Promise((resolve) => {
        releaseSynthGate = resolve;
      });
    }
    return releaseSynthesis;
  };

  const reset = () => {
    releaseSynthesis();
    state.down = false;
    state.healthDown = false;
    state.delayMs = 0;
    state.durationSec = 0.45;
    state.requests.length = 0;
    state.healthChecks = 0;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);

    // CORS headers matching the real server for extension origins.
    const origin = req.headers.origin;
    if (origin && /^(chrome|moz)-extension:\/\//.test(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/api/health") {
      state.healthChecks++;
      if (state.down || state.healthDown) {
        req.socket.destroy();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", engine: "kokoro" }));
      return;
    }

    if (url.pathname === "/api/voices") {
      if (state.down) {
        req.socket.destroy();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(VOICES));
      return;
    }

    if (url.pathname === "/api/tts-with-timestamps" && req.method === "POST") {
      if (state.down) {
        req.socket.destroy();
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      state.requests.push(body);
      state.inFlightSynthesis++;
      try {
        if (synthGate) {
          await synthGate;
        }
        if (state.delayMs > 0) {
          await new Promise((r) => setTimeout(r, state.delayMs));
        }
        const durationSec = state.durationSec;
        const payload = {
          audio_base64: makeWavBase64(durationSec),
          sample_rate: 24000,
          timestamps: wordTimestamps(body.text, durationSec),
        };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      } finally {
        state.inFlightSynthesis--;
      }
      return;
    }

    if (url.pathname === "/page/article") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(ARTICLE_HTML);
      return;
    }

    if (url.pathname === "/page/blank") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(BLANK_HTML);
      return;
    }

    if (url.pathname === "/page/french") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(FRENCH_HTML);
      return;
    }

    if (url.pathname === "/pdf/paper.pdf" || url.pathname === "/pdf/extensionless") {
      try {
        const pdf = await fs.readFile(path.join(PDF_FIXTURES, "two-column-paper.pdf"));
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": "inline; filename=\"two-column-paper.pdf\"",
        });
        res.end(pdf);
      } catch {
        res.writeHead(404);
        res.end("PDF fixture not found");
      }
      return;
    }

    if (url.pathname.startsWith("/page/fixture/")) {
      const name = path.basename(url.pathname.slice("/page/fixture/".length));
      if (!/^[a-z0-9_-]+\.html$/i.test(name)) {
        res.writeHead(400);
        res.end("Bad fixture name");
        return;
      }
      try {
        const html = await fs.readFile(path.join(FIXTURES, name), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch {
        res.writeHead(404);
        res.end("Fixture not found");
      }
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
            `Port ${port} is already in use (stop any local TTS server running on ${port} before running E2E tests)`
          )
        );
      } else {
        reject(err);
      }
    });
    server.listen(port, "127.0.0.1", resolve);
  });

  const actualPort = server.address().port;
  return {
    port: actualPort,
    url: `http://localhost:${actualPort}`,
    state,
    holdSynthesis,
    releaseSynthesis,
    reset,
    close: () => {
      releaseSynthesis();
      return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
