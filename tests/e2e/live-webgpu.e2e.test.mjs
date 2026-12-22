// Live real-WebGPU browser-engine E2E smoke suite (000121): runs the actual
// Kokoro-82M-v1.0-ONNX-timestamped fp32 model on GPU WebGPU inside Chrome
// (and optionally Firefox via KUZGUN_LIVE_BROWSER=firefox|both) with NO local
// Python server. Reuses locally cached .cache/kokoro-fp32 weights when present
// so smoke runs stay fast and offline; falls back to https://models.umutakin.com/
// when the cache is absent or KUZGUN_LIVE_WEBGPU_REMOTE=1.
//
// Usage:
//   npm run test:live:webgpu
//   KUZGUN_LIVE_BROWSER=both npm run test:live:webgpu
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchExtension, waitFor } from "./harness.mjs";
import { launchFirefoxExtension } from "./firefox-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped";
const CACHE_DIR = path.resolve(
  process.env.KUZGUN_MODEL_CACHE_DIR || path.join(ROOT, ".cache", "kokoro-fp32", MODEL)
);
const VOICES_SRC = path.join(ROOT, "node_modules", "kokoro-js", "voices");
const MODEL_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model.onnx"];

const ARTICLE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Live WebGPU Smoke</title></head>
<body>
  <main><article>
    <h1>WebGPU Engine Verification</h1>
    <p>Kokoro synthesizes speech directly on the GPU with exact token durations.</p>
    <p>This second sentence confirms gapless audio advance without any local server.</p>
  </article></main>
</body>
</html>`;

async function startFixtureServer(port = 7860) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/page/article") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(ARTICLE_HTML);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const actualPort = server.address().port;
  return {
    url: `http://localhost:${actualPort}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

async function hasCachedModel() {
  if (process.env.KUZGUN_LIVE_WEBGPU_REMOTE === "1") return false;
  try {
    for (const rel of MODEL_FILES) {
      await fs.stat(path.join(CACHE_DIR, rel));
    }
    await fs.stat(path.join(VOICES_SRC, "af_heart.bin"));
    return true;
  } catch {
    return false;
  }
}

// Stages dist/<browser>/ into a throwaway directory with bundled local weights
// so WebGPU tests exercise real ONNX execution without downloading 310MB from
// R2 on every run and without dirtying dist/.
async function stageExtensionWithCachedWeights(browserDir) {
  const src = path.join(ROOT, "dist", browserDir);
  await fs.stat(path.join(src, "manifest.json"));
  // geckodriver's installAddon() zips and base64-encodes the entire add-on
  // directory into one Marionette JSON message, which OOMs on a 325MB model.
  // Keep Firefox lightweight so it fetches weights like production Firefox.
  if (browserDir === "firefox" || !(await hasCachedModel())) {
    return { extensionPath: src, bundled: false, cleanup: async () => {} };
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `kuzgun-live-webgpu-${browserDir}-`));
  await fs.cp(src, tmpDir, { recursive: true });
  const modelOut = path.join(tmpDir, "models", MODEL);
  for (const rel of MODEL_FILES) {
    const dest = path.join(modelOut, rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(CACHE_DIR, rel), dest, constants.COPYFILE_FICLONE).catch(() =>
      fs.copyFile(path.join(CACHE_DIR, rel), dest)
    );
  }
  const voicesOut = path.join(modelOut, "voices");
  await fs.mkdir(voicesOut, { recursive: true });
  await fs.copyFile(path.join(VOICES_SRC, "af_heart.bin"), path.join(voicesOut, "af_heart.bin"));
  return {
    extensionPath: tmpDir,
    bundled: true,
    cleanup: () => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {}),
  };
}

function selectedBrowsers() {
  const mode = (process.env.KUZGUN_LIVE_BROWSER || "chrome").toLowerCase();
  if (mode === "both" || mode === "all") return ["chrome", "firefox"];
  if (mode === "firefox") return ["firefox"];
  return ["chrome"];
}

for (const browser of selectedBrowsers()) {
  test(`Kuzgun live real-WebGPU E2E smoke (${browser}, 000121)`, async (t) => {
    const fixtures = await startFixtureServer(browser === "firefox" ? 0 : 7860);
    t.after(() => fixtures.close());

    const staged = await stageExtensionWithCachedWeights(browser === "firefox" ? "firefox" : "chrome");
    t.after(() => staged.cleanup());

    const ext =
      browser === "firefox"
        ? await launchFirefoxExtension({ extensionPath: staged.extensionPath })
        : await launchExtension({
            extensionPath: staged.extensionPath,
            headless: process.env.KUZGUN_LIVE_HEADLESS !== "0",
            extraArgs: ["--enable-unsafe-webgpu"],
          });
    t.after(() => ext.close());

    await ext.clearState();
    await ext.setSettings({
      serverUrl: "http://127.0.0.1:1",
      engine: "browser",
      voice: "af_heart",
      speed: 2.0,
      skipCitations: true,
      allowBrowserFallback: false,
    });

    const page = await ext.openPage(`${fixtures.url}/page/article`);
    try {
      const gpuInfo = await page.eval(async () => {
        if (!navigator.gpu) return { ok: false, reason: "navigator.gpu missing" };
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) return { ok: false, reason: "requestAdapter returned null" };
        const info = adapter.info || (await adapter.requestAdapterInfo?.()) || {};
        return {
          ok: true,
          vendor: info.vendor || "",
          architecture: info.architecture || "",
          description: info.description || "",
        };
      });
      assert.equal(
        gpuInfo.ok,
        true,
        `WebGPU adapter unavailable in ${browser} (${gpuInfo.reason}). Try KUZGUN_LIVE_HEADLESS=0 if headless GPU is disabled.`
      );

      const started = Date.now();
      await ext.toggleOnPage(page);
      await waitFor(() => ext.toolbarVisible(page), { label: "toolbar rendered" });

      await waitFor(
        async () => {
          const hl = await ext.getHighlights(page);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { timeout: 90000, label: "real WebGPU Kokoro synthesis and highlight" }
      );
      const firstHighlightMs = Date.now() - started;

      assert.equal(await ext.toolbarText(page, "engine"), "Kokoro · browser");

      await waitFor(
        async () => /audio\.play.*advanced=true/.test((await ext.getLog()).text),
        { timeout: 30000, label: "real WebGPU Kokoro audio self-advanced" }
      );

      const log = await ext.getLog();
      assert.match(log.text, /engine\.synth/, "expected browser engine synthesis log entry");
      assert.match(log.text, /timing=exact/, `expected exact ONNX token timestamps in log:\n${log.text}`);
      assert.doesNotMatch(log.text, /engine\.fail/, `unexpected engine.fail in log:\n${log.text}`);
      assert.deepEqual(await page.getPageErrors(), []);

      const synthLines = log.entries.filter((e) => e.ev === "engine.synth");
      console.log(
        `  [live-webgpu:${browser}] source=${staged.bundled ? "cached-local" : "r2-remote"} gpu=${gpuInfo.vendor || gpuInfo.description || "ok"} firstHighlight=${firstHighlightMs}ms chunks=${synthLines.length} synthMs=[${synthLines.map((e) => e.ms).join(",")}]`
      );
    } finally {
      await page.close();
    }
  });
}
