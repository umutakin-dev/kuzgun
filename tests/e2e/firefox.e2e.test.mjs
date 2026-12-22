// Real-Firefox E2E suite against the built dist/firefox/ MV3 add-on and local
// mock :7860 server (000081). Verifies Firefox's single-page background +
// direct-call ReadAloudPlayer architecture, CSS Custom Highlight API, toolbar
// controls, popup language grouping & status, 2s server pickup, reload resume,
// and no-WebGPU automatic system-voice fallback.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMockServer } from "./mock-server.mjs";
import { launchFirefoxExtension, waitFor } from "./firefox-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(path.join(ROOT, "package.json"));
const { By } = require("selenium-webdriver");

test("Read Aloud real-Firefox E2E suite (000081)", async (t) => {
  let mock;
  let ext;

  t.before(async () => {
    mock = await startMockServer({ port: 0 });
    ext = await launchFirefoxExtension({ origin: `${mock.url}/*` });
  });

  t.after(async () => {
    await ext?.close();
    await mock?.close();
  });

  async function freshPage(pathname = "/page/article", settings = {}) {
    mock.reset();
    await ext.clearState();
    await ext.setSettings({
      serverUrl: mock.url,
      engine: "server",
      voice: "af_heart",
      speed: 1.0,
      skipCitations: true,
      allowBrowserFallback: false,
      ...settings,
    });
    return ext.openPage(`${mock.url}${pathname}`);
  }

  await t.test("loads offscreen.js + background.js together, injects on demand, highlights via CSS Highlight API, and toggles off", async () => {
    const bgInfo = await ext.getBackgroundInfo();
    assert.deepEqual(bgInfo, { hasToggle: true, hasPlayer: true });

    const page = await freshPage("/page/article");
    try {
      assert.equal(await ext.toolbarVisible(page), false, "content script must not auto-inject");
      await ext.toggleOnPage(page);

      await waitFor(() => ext.toolbarVisible(page), { label: "toolbar injected in Firefox" });
      await waitFor(
        async () => (await ext.toolbarText(page, "engine")) === "Kokoro · server",
        { label: "engine badge reports Kokoro · server" }
      );

      const hl = await waitFor(
        async () => {
          const cur = await ext.getHighlights(page);
          return cur.sentence.length > 0 && cur.word.length > 0 ? cur : null;
        },
        { label: "sentence and word CSS highlights painted in Firefox" }
      );
      assert.match(hl.sentence.join(" "), /Testing Read Aloud End to End/);
      await waitFor(
        () => mock.state.requests.some((r) => /first sentence/i.test(r.text)),
        { label: "first paragraph synthesized" }
      );
      const firstPara = mock.state.requests.find((r) => /first sentence/i.test(r.text));
      assert.doesNotMatch(firstPara.text, /\[7\]/, "citation markers skipped");

      await ext.toggleOnPage(page);
      await waitFor(async () => !(await ext.toolbarVisible(page)), { label: "toolbar closed on toggle off" });
    } finally {
      await page.close();
    }
  });

  await t.test("toolbar controls: pause, resume, next/prev paragraph, and speed slider", async () => {
    const page = await freshPage("/page/article");
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "initial sentence highlighted" }
      );

      await ext.clickToolbar(page, "btn-play");
      await waitFor(
        async () => (await ext.toolbarAttr(page, "btn-play", "aria-pressed")) === "false",
        { label: "paused via toolbar button" }
      );

      // Pause may land on either the <h1> title or paragraph 1 depending on WAV timing;
      // check relative paragraph navigation so the test is independent of host speed.
      const before = (await ext.getHighlights(page)).sentence.join(" ");
      await ext.clickToolbar(page, "btn-next");
      const afterNext = await waitFor(
        async () => {
          const cur = (await ext.getHighlights(page)).sentence.join(" ");
          return cur && cur !== before ? cur : null;
        },
        { label: "next button jumped to the following paragraph" }
      );
      assert.notEqual(afterNext, before);

      await ext.clickToolbar(page, "btn-prev");
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.join(" ") === before,
        { label: "prev button jumped back to the previous paragraph" }
      );

      await ext.setSpeedSlider(page, 1.8);
      await waitFor(
        async () => (await ext.toolbarText(page, "speed-label")) === "1.8x",
        { label: "speed slider updated label" }
      );
      for (const req of mock.state.requests) {
        assert.equal(req.speed, 1.0, "audio is always synthesized at 1.0x");
      }
    } finally {
      await page.close();
    }
  });

  await t.test("popup shows server status, groups voices by language, and auto-selects French voice (000043)", async () => {
    const page = await freshPage("/page/french", { voice: "af_heart", language: "auto" });
    const popup = await ext.openPopup();
    try {
      await waitFor(
        async () => {
          await ext.driver.switchTo().window(popup.handle);
          const text = await ext.driver.executeScript("return document.getElementById('status-text')?.textContent || ''");
          return text.includes("Connected: Kokoro server");
        },
        { label: "Firefox popup connected to mock server" }
      );

      const labels = await waitFor(
        async () => {
          await ext.driver.switchTo().window(popup.handle);
          const list = await ext.driver.executeScript(
            "return [...document.querySelectorAll('#voice-select optgroup')].map((g) => g.label)"
          );
          return list.length >= 4 ? list : null;
        },
        { label: "Firefox popup grouped voices by language" }
      );
      assert.deepEqual(labels, ["American English", "British English", "Spanish", "French"]);

      await ext.toggleOnPage(page);
      await waitFor(() => mock.state.requests.length >= 2, { label: "French chunks synthesized in Firefox" });
      assert.equal(mock.state.requests[0].voice, "ff_siwis");
      assert.match(mock.state.requests[1].text, /60 cm/);
    } finally {
      await popup.close();
      await page.close();
    }
  });

  await t.test("picks up a server started while waiting (2s poll) and offers Resume after reload (000070, 000035)", async () => {
    const page = await freshPage("/page/article");
    mock.state.down = true;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.toolbarText(page, "engine")) === "Server down",
        { label: "Firefox toolbar shows Server down while waiting" }
      );

      mock.state.down = false;
      await waitFor(
        async () => (await ext.toolbarText(page, "engine")) === "Kokoro · server" && mock.state.requests.length >= 1,
        { timeout: 6000, label: "2s poll picked up server automatically in Firefox" }
      );

      // Pause and step forward to paragraph 3 so a saved reading position is
      // stored deterministically regardless of runner speed, then reload.
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "initial sentence highlighted after pickup" }
      );
      await ext.clickToolbar(page, "btn-play");
      await waitFor(
        async () => (await ext.toolbarAttr(page, "btn-play", "aria-pressed")) === "false",
        { label: "paused before stepping to third paragraph" }
      );
      for (let i = 0; i < 4; i++) {
        if ((await ext.getHighlights(page)).sentence.join(" ").includes("third paragraph")) break;
        const prevText = (await ext.getHighlights(page)).sentence.join(" ");
        await ext.clickToolbar(page, "btn-next");
        await waitFor(
          async () => {
            const cur = (await ext.getHighlights(page)).sentence.join(" ");
            return cur && cur !== prevText;
          },
          { label: "stepped forward one paragraph" }
        );
      }
      assert.match((await ext.getHighlights(page)).sentence.join(" "), /third paragraph/);

      await page.reload();
      await ext.toggleOnPage(page);
      await waitFor(() => ext.toolbarVisible(page), { label: "toolbar reinjected after reload" });
      await waitFor(
        async () => (await ext.toolbarVisible(page)) && (await ext.toolbarAttr(page, "btn-resume", "hidden")) === null,
        { label: "Resume pill appeared after reload in Firefox" }
      );
      await ext.clickToolbar(page, "btn-resume");
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.join(" ").includes("third paragraph"),
        { label: "Resume jumped back to third paragraph in Firefox" }
      );
    } finally {
      await page.close();
    }
  });

  await t.test("reads a 2-column web PDF via bundled PDF.js in Firefox (000108)", async () => {
    mock.reset();
    await ext.clearState();
    await ext.setSettings({
      serverUrl: mock.url,
      engine: "server",
      voice: "af_heart",
      speed: 1.0,
    });
    const readerUrl = `moz-extension://${ext.uuid}/pdf-reader.html?url=${encodeURIComponent(`${mock.url}/pdf/paper.pdf`)}&autoplay=1`;
    const reader = await ext.openPage(readerUrl);
    try {
      await waitFor(
        async () => {
          await ext.driver.switchTo().window(reader.handle);
          return ext.driver.executeScript("return document.documentElement.dataset.kuzgunPdfReady === 'true'");
        },
        { timeout: 12000, label: "PDF extracted in Firefox" }
      );
      await waitFor(
        async () =>
          ext.driver.executeScript(
            "const c = document.querySelector('#pdf-article canvas.pdf-page-canvas'); return Boolean(c && c.width > 0 && c.height > 0);"
          ),
        { timeout: 12000, label: "PDF page canvas rendered in Firefox" }
      );
      const articleText = await ext.driver.executeScript(
        "return document.getElementById('pdf-article')?.textContent || ''"
      );
      assert.ok(!articleText.includes("Journal of Neural Audio"), "Firefox PDF skipped running header");
      assert.ok(articleText.includes("efficient algorithms on WebGPU"), "Firefox PDF de-hyphenated text");
      assert.ok(
        articleText.indexOf("Left column finishes cleanly") < articleText.indexOf("2. Architecture"),
        "Firefox PDF kept 2-column reading order"
      );

      await waitFor(
        async () => {
          const hl = await ext.getHighlights(reader);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { timeout: 10000, label: "Firefox PDF sentence and word highlighted" }
      );
      await waitFor(() => mock.state.requests.length >= 2, { label: "Firefox PDF chunks synthesized" });
    } finally {
      await reader.close();
    }
  });
});

test("Read Aloud real-Firefox E2E without WebGPU (000069, 000070)", async (t) => {
  let mock;
  let ext;

  t.before(async () => {
    mock = await startMockServer({ port: 0 });
    ext = await launchFirefoxExtension({ disableWebGPU: true, origin: `${mock.url}/*` });
  });

  t.after(async () => {
    await ext?.close();
    await mock?.close();
  });

  await t.test("falls back to browser speech automatically and points to install-service in popup and toolbar", async () => {
    mock.reset();
    mock.state.down = true;
    await ext.clearState();
    await ext.setSettings({
      serverUrl: mock.url,
      engine: "auto",
      voice: "af_heart",
      speed: 1.0,
      allowBrowserFallback: false,
    });
    const page = await ext.openPage(`${mock.url}/page/article`);
    const popup = await ext.openPopup();
    try {
      await waitFor(
        async () => {
          await ext.driver.switchTo().window(popup.handle);
          const text = await ext.driver.executeScript("return document.getElementById('status-text')?.textContent || ''");
          return text.includes("kuzgun-server install-service");
        },
        { label: "Firefox popup showed no-WebGPU install-service hint" }
      );
      const popupText = await ext.driver.executeScript("return document.getElementById('status-text')?.textContent || ''");
      assert.match(popupText, /using browser speech/i);
      assert.doesNotMatch(popupText, /will wait/i);

      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.toolbarText(page, "engine")) === "Browser TTS",
        { label: "Firefox toolbar switched to Browser TTS without WebGPU" }
      );
      const title = await ext.toolbarAttr(page, "engine", "title");
      assert.match(title || "", /WebGPU/i);
      assert.match(title || "", /kuzgun-server install-service/);
    } finally {
      await popup.close();
      await page.close();
    }
  });
});
