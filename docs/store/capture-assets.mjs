// Captures Chrome Web Store & Firefox AMO graphic assets from the real built
// dist/chrome/ extension (todo/000027).
//
// Usage (with the local server running on :7860, or auto-falling back):
//   npm run build
//   node docs/store/capture-assets.mjs
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchExtension, waitFor } from "../../tests/e2e/harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const ASSETS_DIR = path.join(HERE, "assets");

function articleHtml({ dark = false } = {}) {
  const bg = dark ? "#161822" : "#fbfbfd";
  const fg = dark ? "#e2e6f3" : "#1d2230";
  const muted = dark ? "#8e96b0" : "#646c84";
  const card = dark ? "#1f2333" : "#f1f3f9";
  const border = dark ? "#2e3348" : "#e2e6f0";
  const accent = dark ? "#89b4fa" : "#2563eb";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>The Craft of Calm Software — Field Notes</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: ${bg};
      color: ${fg};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Georgia, serif;
      -webkit-font-smoothing: antialiased;
    }
    header {
      border-bottom: 1px solid ${border};
      padding: 16px 48px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 14px;
      color: ${muted};
    }
    header strong { color: ${fg}; letter-spacing: -0.01em; font-size: 16px; }
    nav span { margin-left: 24px; }
    article {
      max-width: 720px;
      margin: 28px auto 40px;
      padding: 0 24px;
    }
    .kicker {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: ${accent};
      margin-bottom: 8px;
    }
    h1 {
      font-size: 36px;
      line-height: 1.18;
      margin: 0 0 12px;
      letter-spacing: -0.02em;
    }
    .byline {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 14px;
      color: ${muted};
      margin-bottom: 24px;
    }
    p {
      font-size: 19px;
      line-height: 1.66;
      margin: 0 0 18px;
    }
    blockquote {
      margin: 20px 0;
      padding: 14px 20px;
      background: ${card};
      border-left: 4px solid ${accent};
      border-radius: 6px;
      font-size: 17.5px;
      line-height: 1.56;
      color: ${fg};
    }
  </style>
</head>
<body>
  <header>
    <strong>Field Notes</strong>
    <nav><span>Essays</span><span>Engineering</span><span>Archive</span></nav>
  </header>
  <article>
    <div class="kicker">Essays on Local-First Tools</div>
    <h1>Listening to the Web Without Leaving Your Machine</h1>
    <div class="byline">December 6, 2026 &middot; 4 min read</div>
    <p>Good reading tools disappear until you ask for them. When a long essay arrives at the end of a busy afternoon, pressing a single shortcut and letting natural speech carry you through the paragraphs turns screen fatigue into a quiet walk.</p>
    <p>Modern neural voices now fit comfortably inside a laptop or browser GPU. Instead of sending every article you open to a distant cloud endpoint, synthesis can happen right beside the page with live word highlighting that never mutates the underlying document.</p>
    <blockquote>Privacy is simplest when the network cable is optional: your text stays on your own desk, and playback starts in a fraction of a second.</blockquote>
    <p>Whether you prefer listening at normal speed or skimming technical documentation at 1.5x, synchronized highlighting keeps your eyes anchored so you can pause, jump back a sentence, or inspect a diagram without losing your place.</p>
  </article>
</body>
</html>`;
}

async function captureReadingShot(ext, { dark, targetFile, advanceToParagraph = 0 }) {
  const page = await ext.context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("http://localhost:7860/api/health");
  await page.setContent(articleHtml({ dark }));

  await ext.toggleOnPage(page);
  await waitFor(() => ext.toolbarVisible(page), { timeout: 10000, label: "toolbar visible" });
  await waitFor(async () => {
    const hl = await ext.getHighlights(page);
    return hl.sentence.length > 0 && hl.word.length > 0;
  }, { timeout: 25000, label: "initial sentence and word highlight" });

  // Advance to a mid-article sentence so the progress bar and highlights look rich.
  for (let i = 0; i < advanceToParagraph; i++) {
    await ext.clickToolbar(page, "btn-next");
    await page.waitForTimeout(350);
  }

  await waitFor(async () => {
    const hl = await ext.getHighlights(page);
    return hl.sentence.length > 0 && hl.word.length > 0;
  }, { timeout: 15000, label: "active highlight after advancing" });

  // Brief settle so a multi-letter word is highlighted mid-sentence
  await page.waitForTimeout(450);

  const outPath = path.join(ASSETS_DIR, targetFile);
  await page.screenshot({ path: outPath, type: "png" });
  const hl = await ext.getHighlights(page);
  console.log(`Captured ${targetFile} (sentence=${JSON.stringify(hl.sentence[0]?.slice(0, 48))}, word=${JSON.stringify(hl.word[0])})`);

  // Stop playback cleanly before closing page
  await ext.clickToolbar(page, "btn-close").catch(() => {});
  await page.close();
}

async function capturePopupShot(ext) {
  // 1. Capture the real extension popup at exact intrinsic size
  const popupPage = await ext.context.newPage();
  await popupPage.setViewportSize({ width: 320, height: 620 });
  await popupPage.goto(`chrome-extension://${ext.extensionId}/popup.html`);
  await waitFor(
    () => popupPage.evaluate(() => {
      const sel = document.getElementById("voice-select");
      const status = document.getElementById("status-text");
      return sel && sel.options.length > 5 && status && !status.textContent.includes("Checking");
    }),
    { timeout: 10000, label: "popup voices and server status loaded" }
  );
  await popupPage.waitForTimeout(200);
  const popupHeight = await popupPage.evaluate(() => document.querySelector(".popup").getBoundingClientRect().height);
  await popupPage.setViewportSize({ width: 320, height: Math.ceil(popupHeight) });
  const popupBuf = await popupPage.screenshot({ type: "png" });
  await popupPage.close();

  // 2. Capture a clean background reading shot, then composite the real popup in top-right
  const bgBuf = await fs.readFile(path.join(ASSETS_DIR, "screenshot-1-reading.png"));
  const compPage = await ext.context.newPage();
  await compPage.setViewportSize({ width: 1280, height: 800 });
  await compPage.setContent(`<!DOCTYPE html>
<html>
<head>
  <style>
    body { margin: 0; width: 1280px; height: 800px; position: relative; overflow: hidden; }
    .bg { width: 1280px; height: 800px; display: block; filter: brightness(0.92); }
    .popup-wrap {
      position: absolute;
      top: 56px;
      right: 24px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid rgba(137, 180, 250, 0.35);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45), 0 4px 14px rgba(0, 0, 0, 0.28);
    }
    .popup-wrap img { display: block; width: 320px; height: auto; }
  </style>
</head>
<body>
  <img class="bg" src="data:image/png;base64,${bgBuf.toString("base64")}" />
  <div class="popup-wrap">
    <img src="data:image/png;base64,${popupBuf.toString("base64")}" />
  </div>
</body>
</html>`);
  await compPage.waitForTimeout(100);
  const outPath = path.join(ASSETS_DIR, "screenshot-3-popup.png");
  await compPage.screenshot({ path: outPath, type: "png" });
  await compPage.close();
  console.log("Captured screenshot-3-popup.png");
}

async function capturePromoTile(ext) {
  const iconB64 = (await fs.readFile(path.join(ROOT, "extension/icons/icon128.png"))).toString("base64");
  const page = await ext.context.newPage();
  await page.setViewportSize({ width: 440, height: 280 });
  await page.setContent(`<!DOCTYPE html>
<html>
<head>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 440px;
      height: 280px;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background:
        radial-gradient(circle at 86% 18%, rgba(137, 180, 250, 0.22), transparent 52%),
        radial-gradient(circle at 12% 88%, rgba(166, 227, 161, 0.14), transparent 50%),
        linear-gradient(145deg, #181825 0%, #1e1e2e 55%, #24263a 100%);
      color: #cdd6f4;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 28px 30px;
      -webkit-font-smoothing: antialiased;
    }
    .top {
      display: flex;
      align-items: center;
      gap: 16px;
    }
    .icon {
      width: 58px;
      height: 58px;
      border-radius: 14px;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
      flex-shrink: 0;
    }
    .title {
      font-size: 30px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #ffffff;
      line-height: 1.1;
    }
    .sub {
      margin-top: 5px;
      font-size: 13.5px;
      color: #a6adc8;
      font-weight: 500;
    }
    .preview {
      background: rgba(49, 50, 68, 0.78);
      border: 1px solid rgba(137, 180, 250, 0.22);
      border-radius: 10px;
      padding: 13px 15px;
      font-family: Georgia, serif;
      font-size: 14.5px;
      line-height: 1.55;
      color: #bac2de;
    }
    .sent {
      background: rgba(137, 180, 250, 0.20);
      border-radius: 4px;
      padding: 1px 3px;
      color: #cdd6f4;
    }
    .word {
      background: #f9d84a;
      color: #11111b;
      border-radius: 3px;
      padding: 1px 4px;
      font-weight: 600;
    }
    .footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: #a6adc8;
    }
    .pills { display: flex; gap: 8px; }
    .pill {
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(49, 50, 68, 0.9);
      border: 1px solid #45475a;
      color: #cdd6f4;
      font-weight: 500;
    }
    .pill.ok {
      border-color: rgba(166, 227, 161, 0.45);
      color: #a6e3a1;
    }
  </style>
</head>
<body>
  <div class="top">
    <img class="icon" src="data:image/png;base64,${iconB64}" />
    <div>
      <div class="title">Kuzgun</div>
      <div class="sub">Local Neural Read Aloud &middot; Kokoro TTS</div>
    </div>
  </div>
  <div class="preview">
    <span class="sent">Natural speech with live <span class="word">word</span> highlighting, running privately on your device.</span>
  </div>
  <div class="footer">
    <div class="pills">
      <span class="pill ok">100% Local</span>
      <span class="pill">WebGPU</span>
      <span class="pill">Open Source</span>
    </div>
  </div>
</body>
</html>`);
  await page.waitForTimeout(100);
  const outPath = path.join(ASSETS_DIR, "promo-tile-small.png");
  await page.screenshot({ path: outPath, type: "png" });
  await page.close();
  console.log("Captured promo-tile-small.png");
}

async function captureMarqueeTile(ext) {
  const iconB64 = (await fs.readFile(path.join(ROOT, "extension/icons/icon128.png"))).toString("base64");
  const page = await ext.context.newPage();
  await page.setViewportSize({ width: 1400, height: 560 });
  await page.setContent(`<!DOCTYPE html>
<html>
<head>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1400px;
      height: 560px;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background:
        radial-gradient(circle at 84% 20%, rgba(137, 180, 250, 0.24), transparent 46%),
        radial-gradient(circle at 14% 86%, rgba(166, 227, 161, 0.14), transparent 44%),
        linear-gradient(135deg, #151621 0%, #1e1e2e 52%, #24273c 100%);
      color: #cdd6f4;
      display: grid;
      grid-template-columns: 1.05fr 0.95fr;
      gap: 56px;
      align-items: center;
      padding: 56px 76px;
      -webkit-font-smoothing: antialiased;
    }
    .left {
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 22px;
    }
    .icon {
      width: 88px;
      height: 88px;
      border-radius: 20px;
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.42);
      flex-shrink: 0;
    }
    .title {
      font-size: 56px;
      font-weight: 700;
      letter-spacing: -0.025em;
      color: #ffffff;
      line-height: 1.04;
    }
    .sub {
      margin-top: 8px;
      font-size: 20px;
      color: #a6adc8;
      font-weight: 500;
    }
    .headline {
      font-size: 26px;
      line-height: 1.42;
      color: #dce0f4;
      font-weight: 400;
      max-width: 580px;
    }
    .pills {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      margin-top: 4px;
    }
    .pill {
      padding: 8px 18px;
      border-radius: 999px;
      background: rgba(49, 50, 68, 0.92);
      border: 1px solid #45475a;
      color: #cdd6f4;
      font-size: 16px;
      font-weight: 500;
    }
    .pill.ok {
      border-color: rgba(166, 227, 161, 0.5);
      color: #a6e3a1;
    }
    .card {
      background: rgba(28, 30, 44, 0.94);
      border: 1px solid rgba(137, 180, 250, 0.25);
      border-radius: 18px;
      box-shadow: 0 28px 64px rgba(0, 0, 0, 0.45);
      overflow: hidden;
    }
    .toolbar {
      position: relative;
      background: #1e1e2e;
      padding: 12px 18px 15px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 13px;
      color: #a6adc8;
    }
    .controls {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .btn {
      width: 28px;
      height: 28px;
      border-radius: 7px;
      background: #313244;
      color: #cdd6f4;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
    }
    .btn.primary {
      background: #89b4fa;
      color: #11111b;
      font-weight: 700;
    }
    .speed {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      margin-left: 6px;
      font-size: 12.5px;
      color: #cdd6f4;
      font-variant-numeric: tabular-nums;
    }
    .slider {
      position: relative;
      width: 64px;
      height: 4px;
      border-radius: 999px;
      background: #45475a;
    }
    .slider-thumb {
      position: absolute;
      left: 34%;
      top: 50%;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #89b4fa;
      transform: translate(-50%, -50%);
    }
    .status {
      font-size: 12.5px;
      color: #a6adc8;
      white-space: nowrap;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12.5px;
      color: #a6e3a1;
      font-weight: 500;
      white-space: nowrap;
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #a6e3a1;
    }
    .progress-track {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: #313244;
    }
    .progress-buffered {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 78%;
      background: #585b70;
    }
    .progress-played {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 35%;
      background: #89b4fa;
    }
    .page-body {
      padding: 30px 32px 34px;
      font-family: Georgia, serif;
      font-size: 21px;
      line-height: 1.65;
      color: #a6adc8;
    }
    .kicker {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 12px;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #89b4fa;
      font-weight: 600;
      margin-bottom: 10px;
    }
    .page-body p + p { margin-top: 16px; }
    .sent {
      background: rgba(137, 180, 250, 0.22);
      border-radius: 5px;
      padding: 2px 4px;
      color: #eff1f5;
    }
    .word {
      background: #f9d84a;
      color: #11111b;
      border-radius: 4px;
      padding: 1px 6px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="left">
    <div class="brand">
      <img class="icon" src="data:image/png;base64,${iconB64}" />
      <div>
        <div class="title">Kuzgun</div>
        <div class="sub">Local Neural Read Aloud &middot; Kokoro TTS</div>
      </div>
    </div>
    <div class="headline">
      Listen to any article with natural voices and synchronized word highlighting - 100% on your own machine.
    </div>
    <div class="pills">
      <span class="pill ok">Private &amp; Local</span>
      <span class="pill">Zero-Setup WebGPU</span>
      <span class="pill">Optional Local Server</span>
      <span class="pill">Open Source</span>
    </div>
  </div>
  <div class="card">
    <div class="toolbar">
      <div class="controls">
        <span class="btn">&#9664;&#9664;</span>
        <span class="btn primary">&#10074;&#10074;</span>
        <span class="btn">&#9654;&#9654;</span>
        <span class="btn">&#9632;</span>
        <span class="speed">1.2x <span class="slider"><span class="slider-thumb"></span></span></span>
      </div>
      <div class="status">2 min left &middot; 35%</div>
      <div class="badge"><span class="dot"></span>Kokoro &middot; browser</div>
      <div class="progress-track">
        <div class="progress-buffered"></div>
        <div class="progress-played"></div>
      </div>
    </div>
    <div class="page-body">
      <div class="kicker">Live Page Highlighting</div>
      <p>
        Good reading tools disappear until you ask for them.
        <span class="sent">Natural speech flows straight from your <span class="word">browser</span> without ever sending page text to the cloud.</span>
      </p>
      <p>
        Pause, adjust speed in real time, or click any paragraph to jump straight there.
      </p>
    </div>
  </div>
</body>
</html>`);
  await page.waitForTimeout(100);
  const outPath = path.join(ASSETS_DIR, "promo-tile-marquee.png");
  await page.screenshot({ path: outPath, type: "png" });
  await page.close();
  console.log("Captured promo-tile-marquee.png");
}

async function captureEdgeLogo(ext) {
  const iconB64 = (await fs.readFile(path.join(ROOT, "extension/icons/icon128.png"))).toString("base64");
  const page = await ext.context.newPage();
  await page.setViewportSize({ width: 300, height: 300 });
  await page.setContent(`<!DOCTYPE html>
<html>
<head>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 300px;
      height: 300px;
      overflow: hidden;
      background:
        radial-gradient(circle at 80% 20%, rgba(137, 180, 250, 0.24), transparent 56%),
        radial-gradient(circle at 18% 84%, rgba(166, 227, 161, 0.14), transparent 52%),
        linear-gradient(145deg, #161825 0%, #1e1e2e 55%, #25283d 100%);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .badge {
      width: 224px;
      height: 224px;
      border-radius: 52px;
      background: #ffffff;
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(137, 180, 250, 0.22);
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .badge img {
      width: 224px;
      height: 224px;
      display: block;
    }
  </style>
</head>
<body>
  <div class="badge">
    <img src="data:image/png;base64,${iconB64}" />
  </div>
</body>
</html>`);
  await page.waitForTimeout(100);
  const outPath = path.join(ASSETS_DIR, "edge-logo-300.png");
  await page.screenshot({ path: outPath, type: "png" });
  await page.close();
  console.log("Captured edge-logo-300.png");
}

const marqueeOnly = process.argv.includes("--marquee-only");
const edgeAssetsOnly = process.argv.includes("--edge-assets-only");
const popupOnly = process.argv.includes("--popup-only");
await fs.mkdir(ASSETS_DIR, { recursive: true });
const ext = await launchExtension();
try {
  if (popupOnly) {
    await capturePopupShot(ext);
  } else if (edgeAssetsOnly) {
    await capturePromoTile(ext);
    await captureEdgeLogo(ext);
  } else {
    if (!marqueeOnly) {
      await captureReadingShot(ext, {
        dark: false,
        targetFile: "screenshot-1-reading.png",
        advanceToParagraph: 4,
      });
      await captureReadingShot(ext, {
        dark: true,
        targetFile: "screenshot-2-dark-mode.png",
        advanceToParagraph: 3,
      });
      await capturePopupShot(ext);
      await capturePromoTile(ext);
      await captureEdgeLogo(ext);
    }
    await captureMarqueeTile(ext);
  }
} finally {
  await ext.close();
}
