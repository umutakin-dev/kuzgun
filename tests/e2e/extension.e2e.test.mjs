// Real-Chrome end-to-end tests (000076): loads the unmodified built dist/chrome/
// extension in headless Chromium against a local mock TTS + fixture server on
// http://localhost:7860, exercising real MV3 injection, offscreen WAV audio
// playback, CSS Custom Highlight API, Shadow DOM toolbar controls, popup UI,
// hidden-tab advancement, and saved page fixtures.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMockServer } from "./mock-server.mjs";
import { getBrowserId, getBrowserLabel, launchExtension, waitFor } from "./harness.mjs";

const PDF_FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "pdfs");

const BROWSER_ID = getBrowserId();
const BROWSER_LABEL = getBrowserLabel();

test(`Kuzgun real-${BROWSER_LABEL} E2E suite`, async (t) => {
  const mock = await startMockServer({ port: 7860 });
  t.after(() => mock.close());
  const ext = await launchExtension();
  t.after(() => ext.close());

  // Reset storage, offscreen state, and mock server between every test so
  // each scenario starts from a clean slate.
  async function freshPage(pathname = "/page/article", settings = {}) {
    mock.reset();
    await ext.clearState();
    await ext.setSettings({ engine: "server", ...settings });
    const page = await ext.context.newPage();
    await page.goto(`${mock.url}${pathname}`, { waitUntil: "domcontentloaded" });
    return page;
  }

  await t.test("injects on demand, skips citations, highlights with CSS Highlight API, and toggles off", async () => {
    const page = await freshPage("/page/article");
    try {
      assert.equal(await ext.toolbarVisible(page), false, "content script must not auto-inject");

      await ext.toggleOnPage(page);
      await waitFor(() => ext.toolbarVisible(page), { label: "toolbar rendered" });

      // Real Chrome offscreen document is created and starts playing WAV audio.
      await waitFor(() => ext.hasOffscreen(), { label: "offscreen document created" });
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(page);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { label: "sentence and word CSS highlights" }
      );

      assert.equal(await ext.toolbarText(page, "engine"), "Kokoro · server");

      // Citation marker [1] must be stripped before reaching TTS (000047).
      await waitFor(() => mock.state.requests.length >= 2, { label: "synthesized first sentences" });
      const joined = mock.state.requests.map((r) => r.text).join(" ");
      assert.ok(!joined.includes("[1]"), `citation [1] leaked into TTS: ${joined}`);
      assert.ok(!joined.includes("Site footer"), `footer leaked into TTS: ${joined}`);

      // Wait for real audio to advance automatically to sentence 2.
      await waitFor(
        async () => {
          const log = await ext.getLog();
          return /audio\.play.*advanced=true/.test(log.text);
        },
        { timeout: 10000, label: "real audio self-advance" }
      );

      // Second toggle stops reading and removes the toolbar.
      await ext.toggleOnPage(page);
      await waitFor(async () => !(await ext.toolbarVisible(page)), { label: "toolbar removed" });
    } finally {
      await page.close();
    }
  });

  await t.test("continues advancing gaplessly while the reading tab is hidden (000059)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 0.5;
    const other = await ext.context.newPage();
    try {
      await other.goto(`${mock.url}/page/blank`, { waitUntil: "domcontentloaded" });
      await page.bringToFront();
      await ext.toggleOnPage(page);

      // Wait until playback has started and several chunks are preloaded ahead.
      await waitFor(() => mock.state.requests.length >= 4, { label: "chunks preloaded" });
      await waitFor(
        async () => (await ext.getLog()).entries.some((e) => e.ev === "audio.play"),
        { label: "first chunk playing" }
      );

      // Switch to the other tab via chrome.tabs.update so the reading tab is backgrounded.
      await ext.activateTab(other);
      await waitFor(async () => !(await ext.isTabActive(page)), {
        label: "reading tab backgrounded",
      });

      // Let the player self-advance through at least 2 boundaries while hidden.
      const log = await waitFor(
        async () => {
          const l = await ext.getLog();
          const advances = l.entries.filter((e) => e.ev === "audio.play" && e.advanced === true);
          return advances.length >= 2 ? l : null;
        },
        { timeout: 10000, label: "2+ self-advances while tab hidden" }
      );

      const advances = log.entries.filter((e) => e.ev === "audio.play" && e.advanced === true);
      for (const a of advances) {
        // Accounts for SENTENCE_GAP_MS (150ms breath, 000099) plus CI scheduling
        // jitter while still catching hidden-tab throttling stalls (1s+).
        assert.ok(a.gapMs >= 100 && a.gapMs <= 450, `expected ~150ms breath gapMs while hidden, got ${a.gapMs}`);
      }

      // Return to the reading tab and verify highlighting is active.
      await ext.activateTab(page);
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(page);
          return hl.sentence.length > 0;
        },
        { label: "highlighting caught up after showing tab" }
      );
    } finally {
      await other.close();
      await page.close();
    }
  });

  await t.test("toolbar controls: pause, resume, next/prev paragraph, and speed slider", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 1.5;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(page);
          return hl.sentence.length > 0;
        },
        { label: "first sentence highlighted" }
      );

      // Pause playback via toolbar button.
      await ext.clickToolbar(page, "btn-play");
      await waitFor(
        async () => !(await ext.toolbarHasClass(page, "btn-play", "active")),
        { label: "play button inactive (paused)" }
      );
      const pausedLog = await ext.getLog();
      assert.match(pausedLog.text, /\bpause\b/);

      // Resume playback.
      await ext.clickToolbar(page, "btn-play");
      await waitFor(
        async () => await ext.toolbarHasClass(page, "btn-play", "active"),
        { label: "play button active (resumed)" }
      );

      // Next paragraph jumps from heading to paragraph 1.
      const before = (await ext.getHighlights(page)).sentence.join(" ");
      await ext.clickToolbar(page, "btn-next");
      await waitFor(
        async () => {
          const now = (await ext.getHighlights(page)).sentence.join(" ");
          return now && now !== before;
        },
        { label: "next paragraph highlighted" }
      );

      // Speed slider updates live without re-synthesizing already-made sentences.
      await waitFor(() => mock.state.requests.length >= 6, { label: "all article sentences made" });
      const countBefore = mock.state.requests.length;
      await ext.setSpeedSlider(page, 2.0);
      assert.equal(await ext.toolbarText(page, "speed-label"), "2.0x");
      assert.equal(mock.state.requests.length, countBefore, "speed change must not re-synthesize");
    } finally {
      await page.close();
    }
  });

  await t.test("selecting text jumps playback to that sentence (000039)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 2.0;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "reading started" }
      );

      // Select text in the third paragraph directly on the real page.
      await page.evaluate(() => {
        const p = [...document.querySelectorAll("article p")].find((el) =>
          el.textContent.includes("The third paragraph")
        );
        const range = document.createRange();
        range.setStart(p.firstChild, 0);
        range.setEnd(p.firstChild, 19);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });

      await waitFor(
        async () => {
          const hl = await ext.getHighlights(page);
          return hl.sentence.join(" ").includes("third paragraph");
        },
        { timeout: 6000, label: "jumped to selected third paragraph" }
      );

      const log = await ext.getLog();
      assert.match(log.text, /jump\.selection/);
    } finally {
      await page.close();
    }
  });

  await t.test("page reload stops playback and closing the tab closes the offscreen document (000056)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 2.0;
    try {
      await ext.toggleOnPage(page);
      await waitFor(() => ext.hasOffscreen(), { label: "offscreen active" });
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "playing before reload" }
      );

      await page.reload({ waitUntil: "domcontentloaded" });
      await waitFor(
        async () => {
          const log = await ext.getLog();
          return log.text.includes("page.leave") && log.text.includes("read.stop");
        },
        { label: "pagehide logged stop" }
      );

      // Start reading again, then close the tab: offscreen document must tear down.
      await ext.toggleOnPage(page);
      await waitFor(() => ext.hasOffscreen(), { label: "offscreen active again" });
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "playing before close" }
      );
      await page.close();

      await waitFor(async () => !(await ext.hasOffscreen()), {
        label: "offscreen document closed after tab removed",
      });
    } finally {
      if (!page.isClosed()) await page.close();
    }
  });

  await t.test("popup shows server status & voices, syncs settings live, and downloads debug log (000022, 000052)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 2.0;
    const popup = await ext.openPopup();
    try {
      await page.bringToFront();
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "reading active" }
      );

      await popup.reload({ waitUntil: "domcontentloaded" });
      await waitFor(
        async () => (await popup.locator("#status-text").textContent())?.includes("Connected: Kokoro server"),
        { label: "popup shows connected server status" }
      );
      await waitFor(
        async () => (await popup.locator("#btn-read").textContent()) === "Stop reading",
        { label: "popup shows Stop reading while active tab is reading (000089)" }
      );

      // Collapsed popup must fit within Firefox's 600px height cap so Save
      // Settings is always visible without scrolling (000098).
      const popupHeight = await popup.evaluate(() => document.querySelector(".popup").getBoundingClientRect().height);
      assert.ok(popupHeight <= 590, `collapsed popup height ${popupHeight}px exceeds Firefox's 600px cap`);

      const voices = await popup.locator("#voice-select option").allTextContents();
      assert.ok(voices.some((v) => v.includes("Bella")), `expected Bella in voices: ${voices}`);
      assert.ok(voices.some((v) => v.includes("George")), `expected George in voices: ${voices}`);

      // Edge reserves Ctrl+Shift+U for built-in Read Aloud, leaving toggle-kuzgun
      // unbound; Chrome and Brave bind the suggested shortcut (000083).
      const shortcutHint = (await popup.locator("#shortcut-hint").textContent()) || "";
      if (BROWSER_ID === "edge") {
        assert.match(shortcutHint, /No keyboard shortcut is set/i, `unexpected Edge shortcut hint: ${shortcutHint}`);
      } else {
        assert.match(shortcutHint, /Ctrl\+Shift\+U|⇧⌘U/, `expected bound shortcut hint on ${BROWSER_LABEL}, got: ${shortcutHint}`);
      }

      // Change speed in popup and save -> live toolbar must update immediately.
      await popup.locator("#speed-input").fill("1.8");
      await popup.locator("#speed-input").dispatchEvent("input");
      await popup.locator("#btn-save").click();

      await waitFor(
        async () => (await ext.toolbarText(page, "speed-label")) === "1.8x",
        { label: "live toolbar speed updated from popup" }
      );

      // Voice preview button synthesizes once for the selected voice and caches it (000041).
      // Filter by voice rather than checking requests.at(-1) because the reading tab
      // may still be synthesizing article sentences with af_heart concurrently.
      const georgeRequests = () => mock.state.requests.filter((r) => r.voice === "bm_george").length;
      await popup.locator("#voice-select").selectOption("bm_george");
      await popup.locator("#btn-preview").click();
      await waitFor(
        () => georgeRequests() >= 1,
        { label: "preview synthesized sample for bm_george" }
      );
      assert.equal(georgeRequests(), 1);
      // Stop preview and replay from cache: must not issue another bm_george TTS request.
      await popup.locator("#btn-preview").click();
      await popup.locator("#btn-preview").click();
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(georgeRequests(), 1, "second preview should play from cache");
      await popup.locator("#btn-preview").click();

      // Download debug log from popup and verify real log content.
      // Unpacked dev builds declare optional_permissions: ["downloads"] (000114),
      // whose native permission prompt cannot be dismissed in headless Chromium;
      // stubbing permissions.request to decline exercises the prompt request and
      // the flat anchor download fallback cleanly.
      await popup.evaluate(() => {
        window.__requestedPermissions = [];
        if (chrome.permissions?.request) {
          chrome.permissions.request = async (req) => {
            window.__requestedPermissions.push(req);
            return false;
          };
        }
      });
      const [download] = await Promise.all([
        popup.waitForEvent("download"),
        popup.locator("#btn-download-log").click(),
      ]);
      const requestedPerms = await popup.evaluate(() => window.__requestedPermissions);
      assert.deepEqual(requestedPerms, [{ permissions: ["downloads"] }]);
      const filePath = await download.path();
      const content = await fs.readFile(filePath, "utf8");
      assert.match(content, /^Kuzgun .* debug log/);
      assert.match(content, /read\.start/);
      assert.match(content, /audio\.play/);

      // Clicking Stop reading from the popup stops reading on the active tab (000089).
      await page.bringToFront();
      await popup.evaluate(() => document.getElementById("btn-read").click());
      await waitFor(
        async () => !(await ext.toolbarVisible(page)),
        { label: "popup Stop reading button stopped reading on active tab" }
      );
    } finally {
      if (!popup.isClosed()) await popup.close();
      await page.close();
    }
  });

  await t.test("waits when server is down and resumes when server comes back (000018)", async () => {
    const page = await freshPage("/page/article", {
      engine: "server",
      allowBrowserFallback: false,
    });
    mock.state.down = true;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.toolbarText(page, "status"))?.includes("Waiting for the Kokoro server"),
        { label: "waiting for server status" }
      );
      assert.equal(await ext.toolbarText(page, "engine"), "Server down");

      // Bring server back and press Play to retry immediately.
      mock.state.down = false;
      await ext.clickToolbar(page, "btn-play");
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "resumed reading after server came back" }
      );
      assert.equal(await ext.toolbarText(page, "engine"), "Kokoro · server");
    } finally {
      await page.close();
    }
  });

  await t.test("server started while waiting is picked up automatically by the 2s poll (000070)", async () => {
    const page = await freshPage("/page/article", {
      engine: "server",
      allowBrowserFallback: false,
    });
    mock.state.down = true;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.toolbarText(page, "status"))?.includes("Waiting for the Kokoro server"),
        { label: "waiting for server status" }
      );
      assert.equal(await ext.toolbarText(page, "engine"), "Server down");
      const title = await ext.toolbarAttr(page, "engine", "title");
      assert.match(title || "", /kuzgun-server install-service/);

      // Start the server without pressing Play: the 2s poll picks it up automatically.
      mock.state.down = false;
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { timeout: 6000, label: "auto-resumed reading within 2s poll" }
      );
      assert.equal(await ext.toolbarText(page, "engine"), "Kokoro · server");
    } finally {
      await page.close();
    }
  });

  await t.test("starting in a second tab mid-sentence takes over openly and notifies the first (000033)", async () => {
    const tab1 = await freshPage("/page/article?tab=1");
    mock.state.durationSec = 2.0;
    const tab2 = await ext.context.newPage();
    try {
      await tab2.goto(`${mock.url}/page/article?tab=2`, { waitUntil: "domcontentloaded" });
      await ext.activateTab(tab1);
      await ext.toggleOnPage(tab1);
      await waitFor(
        async () => (await ext.getHighlights(tab1)).sentence.length > 0,
        { label: "tab 1 reading" }
      );

      // Start reading in tab 2 while tab 1 is mid-sentence.
      await ext.activateTab(tab2);
      await ext.toggleOnPage(tab2);

      // Tab 2 starts reading and highlighting.
      await waitFor(
        async () => (await ext.getHighlights(tab2)).sentence.length > 0,
        { label: "tab 2 reading" }
      );

      // Tab 1 stops highlighting and tells the user reading moved.
      await waitFor(
        async () => (await ext.toolbarText(tab1, "status"))?.includes("Reading moved to another tab"),
        { label: "tab 1 shows moved notice" }
      );
      assert.deepEqual((await ext.getHighlights(tab1)).sentence, []);

      const log = await ext.getLog();
      assert.match(log.text, /read\.takeover/);

      // Closing the old tab leaves tab 2's player alive; closing tab 2 tears it down.
      await tab1.close();
      assert.equal(await ext.hasOffscreen(), true, "closing old tab must not stop tab 2");
      await tab2.close();
      await waitFor(async () => !(await ext.hasOffscreen()), {
        label: "closing active tab 2 closes offscreen document",
      });
    } finally {
      if (!tab1.isClosed()) await tab1.close();
      if (!tab2.isClosed()) await tab2.close();
    }
  });

  await t.test("keyboard controls, ARIA labels, live announcements, and Escape focus restore (000038)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 2.0;
    try {
      // Focus a link on the page before invoking Read Aloud so Escape can return focus there.
      await page.locator("nav a").first().focus();
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "reading started" }
      );

      // ARIA names and pressed state on the real toolbar controls.
      assert.equal(await ext.toolbarAttr(page, "btn-prev", "aria-label"), "Previous paragraph");
      assert.equal(await ext.toolbarAttr(page, "btn-play", "aria-pressed"), "true");
      assert.equal(await ext.toolbarAttr(page, "btn-next", "aria-label"), "Next paragraph");
      assert.equal(await ext.toolbarAttr(page, "btn-close", "aria-label"), "Close Kuzgun");

      // Move to paragraph 2 with ArrowRight while toolbar has focus.
      const firstSentence = (await ext.getHighlights(page)).sentence.join(" ");
      await page.keyboard.press("ArrowRight");
      const secondSentence = await waitFor(
        async () => {
          const now = (await ext.getHighlights(page)).sentence.join(" ");
          return now && now !== firstSentence ? now : null;
        },
        { label: "ArrowRight moved to next paragraph" }
      );

      // Focusing Previous and pressing Space pauses instead of jumping back!
      await ext.focusToolbar(page, "btn-prev");
      await page.keyboard.press("Space");
      await waitFor(
        async () => (await ext.toolbarAttr(page, "btn-play", "aria-pressed")) === "false",
        { label: "Space on Previous paused playback" }
      );
      await waitFor(
        async () => (await ext.toolbarText(page, "announcer")) === "Paused",
        { label: "live region announced Paused" }
      );
      assert.equal(
        (await ext.getHighlights(page)).sentence.join(" "),
        secondSentence,
        "Space on Previous must not also activate Previous"
      );

      // Space resumes and announces Playing.
      await page.keyboard.press("Space");
      await waitFor(
        async () => (await ext.toolbarAttr(page, "btn-play", "aria-pressed")) === "true",
        { label: "Space resumed playback" }
      );
      await waitFor(
        async () => (await ext.toolbarText(page, "announcer")) === "Playing",
        { label: "live region announced Playing" }
      );

      // '+' steps speed by 0.1x and announces it.
      await page.keyboard.press("+");
      await waitFor(
        async () => (await ext.toolbarText(page, "speed-label")) === "1.1x",
        { label: "+ stepped speed to 1.1x" }
      );
      await waitFor(
        async () => (await ext.toolbarText(page, "announcer")) === "Speed 1.1x",
        { label: "live region announced Speed 1.1x" }
      );

      // Escape closes toolbar and returns focus to the page link.
      await page.keyboard.press("Escape");
      await waitFor(async () => !(await ext.toolbarVisible(page)), { label: "Escape closed toolbar" });
      const activeText = await page.evaluate(() => document.activeElement?.textContent);
      assert.equal(activeText, "Home", "Escape should restore focus to previous page element");
    } finally {
      await page.close();
    }
  });

  await t.test("SPA route change stops reading while #fragment jumps and mid-read DOM mutations keep working (000034)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 2.0;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "initial sentence highlighted" }
      );

      // 1. Mid-read DOM replacement (same text in brand-new Text nodes, like a
      // React re-render) plus collapsing a later paragraph via display:none:
      // playback stays alive and highlighting re-anchors to the connected node.
      await page.evaluate(() => {
        const h1 = document.querySelector("article h1");
        const clone = h1.cloneNode(true);
        h1.replaceWith(clone);
        const p4 = document.querySelectorAll("article p")[3];
        if (p4) p4.style.display = "none";
      });
      await waitFor(
        async () => {
          const log = await ext.getLog();
          return log.text.includes("reason=mutation");
        },
        { label: "index rebuilt lazily after material DOM mutation" }
      );
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "highlight re-attached to replaced DOM node" }
      );
      assert.equal(await ext.toolbarVisible(page), true, "DOM mutation must not stop playback");

      // 2. Hash-only SPA navigation (#ref1) keeps reading.
      await page.evaluate(() => history.pushState({}, "", "/page/article#ref1"));
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(await ext.toolbarVisible(page), true, "#fragment jump must keep reading");

      // 3. Client-side SPA route change stops reading immediately and closes toolbar.
      await page.evaluate(() => history.pushState({}, "", "/page/another-article"));
      await waitFor(async () => !(await ext.toolbarVisible(page)), {
        label: "SPA navigation closed toolbar",
      });
      const log = await ext.getLog();
      assert.match(log.text, /page\.navigate/);
      assert.match(log.text, /read\.stop/);
    } finally {
      await page.close();
    }
  });

  await t.test("remembers reading position across a reload and offers Resume without forcing it (000035)", async () => {
    const page = await freshPage("/page/article");
    mock.state.durationSec = 2.0;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.length > 0,
        { label: "reading started at top" }
      );

      // Jump forward to paragraph 3 (heading -> p1 -> p2 -> p3).
      await ext.clickToolbar(page, "btn-next");
      await ext.clickToolbar(page, "btn-next");
      await ext.clickToolbar(page, "btn-next");
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.join(" ").includes("third paragraph"),
        { label: "jumped to third paragraph" }
      );

      // Reload the page and start Read Aloud again.
      await page.reload({ waitUntil: "domcontentloaded" });
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.join(" ").includes("Testing Read Aloud"),
        { label: "restarted from top without forcing jump" }
      );

      // Resume button is offered with percentage; clicking it jumps back to paragraph 3.
      await waitFor(
        async () => (await ext.toolbarAttr(page, "btn-resume", "hidden")) === null,
        { label: "Resume button shown" }
      );
      assert.match((await ext.toolbarText(page, "btn-resume")) || "", /^Resume \d+%$/);

      await ext.clickToolbar(page, "btn-resume");
      await waitFor(
        async () => (await ext.getHighlights(page)).sentence.join(" ").includes("third paragraph"),
        { label: "Resume jumped back to third paragraph" }
      );
      assert.equal(await ext.toolbarAttr(page, "btn-resume", "hidden"), "", "Resume button hides after click");
      const log = await ext.getLog();
      assert.match(log.text, /position\.resume/);
    } finally {
      await page.close();
    }
  });

  await t.test("auto-selects French voice from <html lang=fr> and groups popup voices by language (000043)", async () => {
    const page = await freshPage("/page/french", { voice: "af_heart", language: "auto" });
    const popup = await ext.openPopup();
    try {
      await waitFor(
        async () => (await popup.locator("#voice-select optgroup").count()) >= 4,
        { label: "popup grouped voices into language optgroups" }
      );
      const labels = await popup.locator("#voice-select optgroup").evaluateAll((els) => els.map((e) => e.label));
      assert.deepEqual(labels, ["American English", "British English", "Spanish", "French"]);

      await page.bringToFront();
      await ext.toggleOnPage(page);
      await waitFor(() => mock.state.requests.length >= 2, { label: "French chunks synthesized" });
      assert.equal(mock.state.requests[0].voice, "ff_siwis");
      // English measurement rule must not turn "60 cm" into "60 centimeters" on a French page.
      assert.match(mock.state.requests[1].text, /60 cm/);
    } finally {
      await popup.close();
      await page.close();
    }
  });

  await t.test("extracts, highlights, and reads real saved Wikipedia, Hacker News, and MDN fixtures", async () => {
    for (const fixture of ["wikipedia.html", "hackernews.html", "mdn-guide.html"]) {
      const page = await freshPage(`/page/fixture/${fixture}`);
      const pageErrors = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      try {
        await ext.toggleOnPage(page);
        const hl = await waitFor(
          async () => {
            const cur = await ext.getHighlights(page);
            return cur.sentence.length > 0 ? cur : null;
          },
          { timeout: 10000, label: `${fixture} highlighted` }
        );
        assert.ok(mock.state.requests.length >= 1, `${fixture} should synthesize at least 1 chunk`);
        if (fixture === "mdn-guide.html") {
          const spoken = mock.state.requests.map((r) => r.text).join(" ");
          assert.match(hl.sentence.join(" "), /Using the Web Speech API|The Web Speech API provides/);
          assert.ok(spoken.includes("Using the Web Speech API"), `expected MDN title in TTS: ${spoken}`);
          assert.ok(!spoken.includes("Skip to main content"), `skip link leaked into TTS: ${spoken}`);
          assert.ok(!spoken.includes("const SpeechRecognition"), `code block leaked into TTS: ${spoken}`);
        }
        assert.deepEqual(pageErrors, [], `unexpected page errors on ${fixture}`);
      } finally {
        await page.close();
      }
    }
  });

  await t.test("reads web and local PDFs via bundled PDF.js with column order, highlighting, jump, and resume (000108)", async () => {
    mock.reset();
    await ext.clearState();
    await ext.setSettings({ engine: "server" });

    // 1. Open web PDF in the bundled PDF.js reader view (mirrors background.js handoff).
    const readerUrl = `chrome-extension://${ext.extensionId}/pdf-reader.html?url=${encodeURIComponent(`${mock.url}/pdf/paper.pdf`)}&autoplay=1`;
    const reader = await ext.context.newPage();
    const pageErrors = [];
    reader.on("pageerror", (e) => pageErrors.push(e.message));
    try {
      await reader.goto(readerUrl, { waitUntil: "domcontentloaded" });
      await waitFor(
        async () =>
          (await reader.evaluate(() => document.documentElement.dataset.kuzgunPdfReady)) === "true",
        { timeout: 10000, label: "PDF extracted and rendered" }
      );

      // Bundled PDF.js renders actual canvas pages with an aligned text overlay
      // that sorts 2-column order, strips running headers/footers, and de-hyphenates (000108, 000113).
      await waitFor(
        async () =>
          reader.evaluate(() => {
            const c = document.querySelector("#pdf-article canvas.pdf-page-canvas");
            return Boolean(c && c.width > 0 && c.height > 0);
          }),
        { timeout: 10000, label: "PDF page canvas rendered" }
      );
      const articleText = await reader.evaluate(
        () => document.getElementById("pdf-article")?.textContent || ""
      );
      assert.ok(!articleText.includes("Journal of Neural Audio"), `running header leaked: ${articleText}`);
      assert.ok(articleText.includes("efficient algorithms on WebGPU"), `expected de-hyphenation: ${articleText}`);
      assert.ok(
        articleText.indexOf("Left column finishes cleanly") < articleText.indexOf("2. Architecture"),
        "left column must precede right column"
      );

      // Autoplay starts reading and highlights sentences & words via CSS Highlight API.
      await waitFor(
        async () => {
          const hl = await ext.getHighlights(reader);
          return hl.sentence.length > 0 && hl.word.length > 0 ? hl : null;
        },
        { timeout: 10000, label: "PDF sentence and word highlighted" }
      );
      await waitFor(() => mock.state.requests.length >= 2, { label: "PDF chunks synthesized" });
      const spoken = mock.state.requests.map((r) => r.text).join(" ");
      assert.ok(!spoken.includes("Journal of Neural Audio"), `header leaked into TTS: ${spoken}`);
      assert.ok(!spoken.includes("Open PDF"), `reader UI chrome leaked into TTS: ${spoken}`);

      // Selection jump works inside the PDF reader view.
      await reader.evaluate(() => {
        const walker = document.createTreeWalker(document.getElementById("pdf-article"), NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const idx = node.textContent.indexOf("Right column describes");
          if (idx !== -1) {
            const range = document.createRange();
            range.setStart(node, idx);
            range.setEnd(node, idx + 12);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            break;
          }
        }
      });
      await waitFor(
        async () => (await ext.getHighlights(reader)).sentence.join(" ").includes("Right column describes"),
        { label: "selection jump inside PDF reader" }
      );

      // Reloading the same PDF remembers the reading position under pdf:url:... and offers Resume.
      await ext.toggleOnPage(reader);
      await waitFor(async () => !(await ext.toolbarVisible(reader)), { label: "PDF toolbar closed" });
      await reader.reload({ waitUntil: "domcontentloaded" });
      await waitFor(
        async () =>
          (await reader.evaluate(() => document.documentElement.dataset.kuzgunPdfReady)) === "true",
        { timeout: 10000, label: "PDF re-extracted after reload" }
      );
      await waitFor(
        async () => {
          const hidden = await ext.toolbarAttr(reader, "btn-resume", "hidden");
          const label = await ext.toolbarText(reader, "btn-resume");
          return hidden === null && label && label.includes("Resume") ? label : null;
        },
        { timeout: 10000, label: "PDF Resume button offered after reload" }
      );

      // 2. Loading a local PDF file via the file picker replaces the document and reads cleanly.
      mock.reset();
      await reader.setInputFiles("#file-input", path.join(PDF_FIXTURES, "single-column-guide.pdf"));
      await waitFor(
        async () => {
          const txt = await reader.evaluate(() => document.getElementById("pdf-article")?.textContent || "");
          return txt.includes("fully interoperable") ? txt : null;
        },
        { timeout: 10000, label: "local PDF file loaded via file picker" }
      );
      await reader.click("#btn-read-pdf");
      await waitFor(
        async () => mock.state.requests.some((r) => /Field Guide|24 kilohertz/i.test(r.text)),
        { timeout: 10000, label: "local PDF synthesized with spoken forms" }
      );

      // 3. Toggling to Text view switches cleanly from canvas pages to reflowed text cards (000113).
      await reader.click("#btn-view-mode");
      await waitFor(
        async () =>
          reader.evaluate(
            () =>
              !document.documentElement.classList.contains("pdf-canvas-mode") &&
              !document.querySelector("#pdf-article canvas.pdf-page-canvas") &&
              (document.getElementById("pdf-article")?.innerText || "").includes("fully interoperable")
          ),
        { timeout: 10000, label: "PDF reader switched to Text view" }
      );
      assert.deepEqual(pageErrors, [], `unexpected page errors in PDF reader: ${pageErrors.join("; ")}`);
    } finally {
      await reader.close();
    }
  });
});

test(`Kuzgun real-${BROWSER_LABEL} E2E without WebGPU (000069)`, async (t) => {
  let mock;
  let ext;

  t.before(async () => {
    mock = await startMockServer();
    // --disable-gpu makes navigator.gpu.requestAdapter() return null across
    // desktop and CI machines, matching a browser without usable WebGPU.
    ext = await launchExtension({ extraArgs: ["--disable-gpu"] });
  });

  t.after(async () => {
    await ext?.close();
    await mock?.close();
  });

  async function freshNoGpuPage(settings = {}) {
    mock.reset();
    await ext.clearState();
    await ext.setSettings({
      serverUrl: mock.url,
      engine: "auto",
      voice: "af_heart",
      speed: 1.0,
      skipCitations: true,
      allowBrowserFallback: false,
      ...settings,
    });
    const page = await ext.context.newPage();
    await page.goto(`${mock.url}/page/article`, { waitUntil: "domcontentloaded" });
    return page;
  }

  await t.test("falls back to system voice automatically when WebGPU and server are absent, then hands over to Kokoro", async () => {
    const page = await freshNoGpuPage({ engine: "auto", allowBrowserFallback: false });
    mock.state.down = true;
    try {
      // Confirm WebGPU has no usable adapter in this Chrome instance.
      const hasAdapter = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
      assert.equal(hasAdapter, false, "expected navigator.gpu.requestAdapter() to return null");

      const hasSpeech = await page.evaluate(
        () => typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined"
      );

      await ext.toggleOnPage(page);

      if (hasSpeech) {
        // Even with allowBrowserFallback: false, it reads with the system voice
        // instead of waiting forever, and explains why in the toolbar.
        await waitFor(
          async () => (await ext.toolbarText(page, "engine")) === "Browser TTS",
          { label: "toolbar switched to Browser TTS" }
        );
        const title = await ext.toolbarAttr(page, "engine", "title");
        assert.match(title || "", /can't run Kokoro/i);
        assert.match(title || "", /WebGPU/i);
        assert.match(title || "", /kuzgun-server install-service/);
        assert.equal(await ext.toolbarAttr(page, "btn-play", "aria-pressed"), "true");
        assert.doesNotMatch((await ext.toolbarText(page, "status")) || "", /Waiting/);
      } else {
        // Builds without Web Speech API (e.g. Opera on Linux) wait cleanly for
        // the local Kokoro server instead of crashing on missing speechSynthesis.
        await waitFor(
          async () => (await ext.toolbarText(page, "engine")) === "No engine",
          { label: "toolbar reported No engine without Web Speech" }
        );
        const title = await ext.toolbarAttr(page, "engine", "title");
        assert.match(title || "", /WebGPU/i);
        assert.match(title || "", /kuzgun-server install-service/);
      }
      assert.equal(mock.state.requests.length, 0, "no Kokoro TTS requests while server is down");

      // Start the local server: the 2s poll notices it and switches the engine
      // back to Kokoro · server, handing subsequent sentences over to Kokoro.
      mock.state.down = false;
      await waitFor(
        async () => (await ext.toolbarText(page, "engine")) === "Kokoro · server",
        { timeout: 6000, label: "2s poll detected server and updated engine badge" }
      );

      // On desktop OSes with a system voice, utterance.onend hands over to
      // Kokoro automatically; on headless Linux CI without speech-dispatcher,
      // advancing to the next paragraph triggers the handover immediately.
      if (hasSpeech && mock.state.requests.length === 0) {
        await ext.clickToolbar(page, "btn-next");
      }
      await waitFor(
        async () => mock.state.requests.length >= 1,
        { label: "reading handed over to Kokoro server" }
      );
      const hl = await waitFor(
        async () => {
          const cur = await ext.getHighlights(page);
          return cur.sentence.length > 0 ? cur : null;
        },
        { label: "Kokoro server sentence highlighted on page" }
      );
      assert.match(
        mock.state.requests[0].text,
        hasSpeech ? /first sentence/i : /Testing Read Aloud End to End/i
      );
      assert.ok(hl.sentence.join(" ").length > 0);
      const log = await ext.getLog();
      assert.match(log.text, /health\.change .*engine=server.*ok=true/);
    } finally {
      await page.close();
    }
  });

  await t.test("server-only setting still waits instead of falling back when WebGPU is absent", async () => {
    const page = await freshNoGpuPage({ engine: "server", allowBrowserFallback: false });
    mock.state.down = true;
    try {
      await ext.toggleOnPage(page);
      await waitFor(
        async () => (await ext.toolbarText(page, "status"))?.includes("Waiting for the Kokoro server"),
        { label: "server-only mode still waits" }
      );
      assert.equal(await ext.toolbarText(page, "engine"), "Server down");
      assert.equal(await ext.toolbarAttr(page, "btn-play", "aria-pressed"), "false");
    } finally {
      await page.close();
    }
  });

  await t.test("popup explains browser speech and points to install-service when WebGPU and server are absent (000070)", async () => {
    const page = await freshNoGpuPage({ engine: "auto", allowBrowserFallback: false });
    mock.state.down = true;
    const popup = await ext.openPopup();
    try {
      await waitFor(
        async () => (await popup.locator("#status-text").textContent())?.includes("kuzgun-server install-service"),
        { label: "popup showed no-WebGPU install-service hint" }
      );
      const downText = await popup.locator("#status-text").textContent();
      assert.match(downText || "", /using browser speech/i);
      assert.doesNotMatch(downText || "", /will wait/i);
    } finally {
      await popup.close();
      await page.close();
    }
  });
});
