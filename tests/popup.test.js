// Covers extension/popup.js by loading the real popup.html and popup.js into
// jsdom under a stubbed chrome API, the same way background.test.js loads its
// file: these break when either file changes, which is the point.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const EXT = path.join(__dirname, "..", "extension");
const HTML = fs.readFileSync(path.join(EXT, "popup.html"), "utf8");
const SCRIPT = fs.readFileSync(path.join(EXT, "popup.js"), "utf8");

// Resolves once the popup has finished its startup work: settings, shortcut,
// and the first server check.
async function openPopup(options) {
  const window = await loadPopup(options);
  return window.document.getElementById("shortcut-hint");
}

// `reply` answers runtime messages; by default every one fails, which is what
// the popup sees with no background to talk to.
async function loadPopup({
  platform = "MacIntel",
  shortcut = "Ctrl+Shift+U",
  commands = true,
  reply = () => ({ ok: false }),
  settings = {},
  session = {},
  permissions = { contains: async () => true, request: async () => true },
} = {}) {
  const dom = new JSDOM(HTML, { runScripts: "outside-only" });
  const { window } = dom;
  Object.defineProperty(window.navigator, "platform", { value: platform });
  const localStore = { ...settings };
  const sessionStore = { ...session };
  window.chrome = {
    storage: {
      local: {
        get: async () => ({ ...localStore }),
        set: async (vals) => Object.assign(localStore, vals),
      },
      session: {
        get: async () => ({ ...sessionStore }),
        set: async (vals) => Object.assign(sessionStore, vals),
      },
    },
    runtime: {
      sendMessage: (msg, cb) => cb(reply(msg)),
      getManifest: () => ({ version: "9.9.9" }),
    },
    permissions,
  };
  window.__localStore = localStore;
  window.__sessionStore = sessionStore;
  window.CSS = window.CSS || { escape: (s) => String(s).replace(/["\\]/g, "\\$&") };
  if (commands) {
    window.chrome.commands = {
      getAll: async () => [
        { name: "_execute_action", shortcut: "" },
        { name: "toggle-kuzgun", shortcut },
      ],
    };
  }
  window.eval(SCRIPT);
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  return window;
}

test("the popup's shortcut hint (000050)", async (t) => {
  await t.test("shows Firefox's Ctrl as Command, in Chrome's symbols, on a Mac", async () => {
    const hint = await openPopup({ platform: "MacIntel", shortcut: "Ctrl+Shift+U" });
    assert.equal(hint.querySelector("kbd").textContent, "⇧⌘U");
  });

  await t.test("shows Firefox's MacCtrl as Control, in macOS order", async () => {
    const hint = await openPopup({ platform: "MacIntel", shortcut: "Shift+MacCtrl+U" });
    assert.equal(hint.querySelector("kbd").textContent, "⌃⇧U");
  });

  await t.test("shows Alt as Option on a Mac", async () => {
    const hint = await openPopup({ platform: "MacIntel", shortcut: "Alt+Ctrl+R" });
    assert.equal(hint.querySelector("kbd").textContent, "⌥⌘R");
  });

  await t.test("shows Chrome's Mac symbols as they come", async () => {
    const hint = await openPopup({ platform: "MacIntel", shortcut: "⇧⌘U" });
    assert.equal(hint.querySelector("kbd").textContent, "⇧⌘U");
  });

  await t.test("keeps Ctrl off a Mac", async () => {
    const hint = await openPopup({ platform: "Win32", shortcut: "Ctrl+Shift+U" });
    assert.equal(hint.querySelector("kbd").textContent, "Ctrl+Shift+U");
  });

  await t.test("shows a rebound shortcut, not the manifest's", async () => {
    const hint = await openPopup({ platform: "Linux x86_64", shortcut: "Alt+R" });
    assert.equal(hint.querySelector("kbd").textContent, "Alt+R");
  });

  await t.test("says how to set one when nothing is bound", async () => {
    const hint = await openPopup({ shortcut: "" });
    assert.equal(hint.querySelector("kbd"), null);
    assert.match(hint.textContent, /No keyboard shortcut is set/);
  });

  await t.test("stays empty without a commands API rather than guessing", async () => {
    const hint = await openPopup({ commands: false });
    assert.equal(hint.textContent.trim(), "");
  });
});

test("the popup's debug log buttons (000052)", async (t) => {
  // jsdom has no object URLs or downloads: capture the blob and the click.
  function captureDownload(window) {
    const saved = {};
    window.URL.createObjectURL = (blob) => {
      saved.blob = blob;
      return "blob:log";
    };
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function () {
      saved.name = this.download;
      saved.href = this.href;
    };
    return saved;
  }

  await t.test("Download saves the background's log as a text file", async () => {
    const asked = [];
    const window = await loadPopup({
      reply: (msg) => {
        asked.push(msg.type);
        return msg.type === "GET_LOG"
          ? { ok: true, count: 2, text: "line one\nline two" }
          : { ok: false };
      },
    });
    const saved = captureDownload(window);
    window.document.getElementById("btn-download-log").click();
    await new Promise((r) => setTimeout(r, 0));

    assert.ok(asked.includes("GET_LOG"), asked.join(" "));
    assert.match(saved.name, /^kuzgun-log-\d{8}-\d{4}\.txt$/);
    const prefix = "data:text/plain;charset=utf-8,";
    assert.ok(saved.href.startsWith(prefix), `expected data URL, got: ${saved.href}`);
    const text = decodeURIComponent(saved.href.slice(prefix.length));
    assert.match(text, /^Kuzgun 9\.9\.9 debug log, 2 events\n/);
    assert.match(text, /line one\nline two\n$/);
    window.close();
  });

  await t.test("Download saves per-URL session logs into a date folder when downloads permission is available (000114)", async () => {
    const asked = [];
    const downloadsCalls = [];
    const window = await loadPopup({
      reply: (msg) => {
        asked.push(msg);
        if (msg.type === "GET_TAB_STATE") {
          return { ok: true, reading: true, tabId: 71, source: "https://arxiv.org/pdf/2612.29450" };
        }
        if (msg.type === "GET_LOG") {
          return { ok: true, count: 2, text: "session line one\nsession line two" };
        }
        return { ok: false };
      },
    });
    const saved = captureDownload(window);
    let capturedPayload = "";
    const OrigBlob = window.Blob;
    window.Blob = function (parts, opts) {
      capturedPayload = (parts || []).join("");
      return new OrigBlob(parts, opts);
    };
    window.chrome.downloads = {
      download: async (opts) => {
        downloadsCalls.push(opts);
        return 1;
      },
    };
    try {
      window.document.getElementById("btn-download-log").click();
      await new Promise((r) => setTimeout(r, 10));

      const getLogCall = asked.find((m) => m.type === "GET_LOG");
      assert.equal(getLogCall?.scope, "session");
      assert.equal(getLogCall?.tabId, 71);
      assert.equal(downloadsCalls.length, 1);
      assert.match(
        downloadsCalls[0].filename,
        /^kuzgun-logs\/\d{4}-\d{2}-\d{2}\/arxiv\.org_pdf_2612\.29450-\d{4}\.txt$/
      );
      assert.equal(downloadsCalls[0].url, "blob:log");
      assert.match(capturedPayload, /Source: https:\/\/arxiv\.org\/pdf\/2612\.29450\n/);
      assert.match(capturedPayload, /session line one\nsession line two\n$/);
    } finally {
      window.close();
    }
  });

  await t.test("Download skips permissions.request in store builds without optional downloads permission and uses flat per-URL anchor download", async () => {
    const requested = [];
    const window = await loadPopup({
      permissions: {
        contains: async () => false,
        request: async (req) => {
          requested.push(req);
          return true;
        },
      },
      reply: (msg) => {
        if (msg.type === "GET_TAB_STATE") {
          return { ok: true, reading: true, tabId: 72, source: "https://example.com/paper.pdf" };
        }
        if (msg.type === "GET_LOG") {
          return { ok: true, count: 1, text: "store log line" };
        }
        return { ok: false };
      },
    });
    const saved = captureDownload(window);
    try {
      window.document.getElementById("btn-download-log").click();
      await new Promise((r) => setTimeout(r, 10));

      assert.deepEqual(requested, []);
      assert.match(saved.name, /^kuzgun-log-\d{8}-\d{4}-example\.com_paper\.pdf\.txt$/);
      const prefix = "data:text/plain;charset=utf-8,";
      assert.ok(saved.href.startsWith(prefix));
      const text = decodeURIComponent(saved.href.slice(prefix.length));
      assert.match(text, /Source: https:\/\/example\.com\/paper\.pdf\n/);
      assert.match(text, /store log line\n$/);
    } finally {
      window.close();
    }
  });

  await t.test("Download says so when the log cannot be read", async () => {
    const window = await loadPopup();
    const saved = captureDownload(window);
    const button = window.document.getElementById("btn-download-log");
    button.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(saved.href, undefined);
    assert.equal(button.textContent, "Couldn't read the log");
  });

  await t.test("Clear asks the background to clear it", async () => {
    const asked = [];
    const window = await loadPopup({
      reply: (msg) => (asked.push(msg.type), { ok: msg.type === "CLEAR_LOG" }),
    });
    window.document.getElementById("btn-clear-log").click();
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(asked.includes("CLEAR_LOG"), asked.join(" "));
    assert.equal(window.document.getElementById("btn-clear-log").textContent, "Cleared");
    window.close();
  });
});

test("the read-from-selection setting (000039)", async (t) => {
  await t.test("is on when never set", async () => {
    const window = await loadPopup();
    assert.equal(window.document.getElementById("read-from-selection").checked, true);
  });
});

test("the read-image-captions setting (000107)", async (t) => {
  await t.test("is off by default, loads saved true, and persists on Save Settings", async () => {
    const fresh = await loadPopup();
    const box = fresh.document.getElementById("read-captions");
    assert.equal(box.checked, false);

    box.checked = true;
    fresh.document.getElementById("btn-save").click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(fresh.__localStore.readCaptions, true);
    fresh.close();

    const reopened = await loadPopup({ settings: { readCaptions: true } });
    assert.equal(reopened.document.getElementById("read-captions").checked, true);
    reopened.close();
  });
});

test("voice preview in the popup (000041)", async (t) => {
  const VOICES = [
    { id: "af_heart", name: "Heart", language: "en-us", gender: "female" },
    { id: "bm_george", name: "George", language: "en-gb", gender: "male" },
  ];
  const WAV_B64 = Buffer.from("RIFFxxxxWAVEfmt ").toString("base64");

  function stubAudio(window) {
    const played = [];
    window.URL.createObjectURL = () => "blob:preview";
    window.URL.revokeObjectURL = () => {};
    window.Audio = class FakeAudio {
      constructor(src) {
        this.src = src;
        this.playbackRate = 1.0;
        this.paused = true;
        played.push(this);
      }
      async play() {
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    };
    return played;
  }

  await t.test("synthesizes a sample sentence at the selected speed, caches it, and updates speed live", async () => {
    const ttsCalls = [];
    const window = await loadPopup({
      settings: { speed: 1.5, voice: "bm_george" },
      reply: (msg) => {
        if (msg.type === "HEALTH_CHECK") return { ok: true, engine: "server" };
        if (msg.type === "GET_VOICES") return { ok: true, voices: VOICES };
        if (msg.type === "TTS_REQUEST") {
          ttsCalls.push(msg);
          return { ok: true, data: { audio_base64: WAV_B64 } };
        }
        return { ok: false };
      },
    });
    const played = stubAudio(window);
    const btn = window.document.getElementById("btn-preview");
    const speed = window.document.getElementById("speed-input");
    assert.equal(btn.disabled, false);

    btn.click();
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(ttsCalls.length, 1);
    assert.equal(ttsCalls[0].voice, "bm_george");
    assert.ok(ttsCalls[0].text.length >= 40, "sample should be long enough to judge a voice");
    assert.equal(played.length, 1);
    assert.equal(played[0].playbackRate, 1.5);
    assert.equal(btn.getAttribute("aria-label"), "Stop preview");

    // Changing speed while playing updates playbackRate live.
    speed.value = "2.1";
    speed.dispatchEvent(new window.Event("input"));
    assert.equal(played[0].playbackRate, 2.1);

    // Clicking again stops the preview.
    btn.click();
    assert.equal(played[0].paused, true);
    assert.equal(btn.getAttribute("aria-label"), "Preview voice");

    // Playing the same voice again hits the cache without another TTS_REQUEST.
    btn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ttsCalls.length, 1, "cached sample should not re-synthesize");
    assert.equal(played.length, 2);
    assert.equal(played[1].playbackRate, 2.1);
    assert.equal(window.__sessionStore.voicePreviewCache.bm_george, WAV_B64);
    window.close();
  });

  await t.test("degrades sensibly when no engine is available", async () => {
    const window = await loadPopup({ reply: () => ({ ok: false, engine: "server" }) });
    const btn = window.document.getElementById("btn-preview");
    assert.equal(btn.disabled, true);
    assert.match(btn.title, /No Kokoro engine available/);
    window.close();
  });

  await t.test("reuses session-cached samples across popup reopens even offline", async () => {
    const ttsCalls = [];
    const window = await loadPopup({
      settings: { voice: "af_heart" },
      session: { voicePreviewCache: { af_heart: WAV_B64 } },
      reply: (msg) => {
        if (msg.type === "TTS_REQUEST") ttsCalls.push(msg);
        return { ok: false, engine: "server" };
      },
    });
    const played = stubAudio(window);
    const btn = window.document.getElementById("btn-preview");
    assert.equal(btn.disabled, false, "cached voice remains previewable");
    btn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ttsCalls.length, 0);
    assert.equal(played.length, 1);
    window.close();
  });
});

test("multi-language voice grouping, language override, and localized preview (000043)", async (t) => {
  const VOICES = [
    { id: "af_heart", name: "Heart", language: "en-us", gender: "female" },
    { id: "bm_george", name: "George", language: "en-gb", gender: "male" },
    { id: "ff_siwis", name: "Siwis", language: "fr", gender: "female" },
    { id: "jf_alpha", name: "Alpha", language: "ja", gender: "female" },
  ];
  const WAV_B64 = Buffer.from("RIFFxxxxWAVEfmt ").toString("base64");

  await t.test("groups voices into <optgroup>s by language and previews in the voice's language", async () => {
    const ttsCalls = [];
    const window = await loadPopup({
      settings: { language: "fr", voice: "ff_siwis" },
      reply: (msg) => {
        if (msg.type === "HEALTH_CHECK") return { ok: true, engine: "server" };
        if (msg.type === "GET_VOICES") return { ok: true, voices: VOICES };
        if (msg.type === "TTS_REQUEST") {
          ttsCalls.push(msg);
          return { ok: true, data: { audio_base64: WAV_B64 } };
        }
        return { ok: false };
      },
    });
    window.URL.createObjectURL = () => "blob:preview";
    window.URL.revokeObjectURL = () => {};
    window.Audio = class { async play() {} pause() {} };

    const groups = [...window.document.querySelectorAll("#voice-select optgroup")].map((g) => g.label);
    assert.deepEqual(groups, ["American English", "British English", "French", "Japanese"]);
    assert.equal(window.document.getElementById("language-select").value, "fr");

    window.document.getElementById("btn-preview").click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ttsCalls.length, 1);
    assert.equal(ttsCalls[0].voice, "ff_siwis");
    assert.match(ttsCalls[0].text, /Une voix claire/);
    window.close();
  });
});

test("popup status when WebGPU or server is unavailable (000069, 000070)", async (t) => {
  await t.test("explains automatic browser speech and points to install-service when noKokoro is true", async () => {
    const window = await loadPopup({
      settings: { allowBrowserFallback: false },
      reply: (msg) =>
        msg.type === "HEALTH_CHECK"
          ? { ok: false, engine: "browser", reason: "No WebGPU adapter", noKokoro: true }
          : { ok: false },
    });
    const text = window.document.getElementById("status-text").textContent;
    assert.match(text, /using browser speech/i);
    assert.match(text, /kuzgun-server install-service/);
    assert.doesNotMatch(text, /will wait/i);
    window.close();
  });

  await t.test("mentions install-service when waiting for the server", async () => {
    const window = await loadPopup({
      settings: { allowBrowserFallback: false, engine: "server" },
      reply: (msg) =>
        msg.type === "HEALTH_CHECK"
          ? { ok: false, engine: "server" }
          : { ok: false },
    });
    const text = window.document.getElementById("status-text").textContent;
    assert.match(text, /Kuzgun will wait/);
    assert.match(text, /kuzgun-server install-service/);
    window.close();
  });
});

test("popup primary Read this page / Stop reading button (000089)", async (t) => {
  await t.test("starts reading on click and closes the popup", async () => {
    const sent = [];
    let closed = false;
    const window = await loadPopup({
      reply: (msg) => {
        sent.push(msg.type);
        if (msg.type === "GET_TAB_STATE") return { ok: true, reading: false };
        if (msg.type === "TOGGLE_ACTIVE_TAB") return { ok: true };
        return { ok: false };
      },
    });
    window.close = () => {
      closed = true;
    };
    const btn = window.document.getElementById("btn-read");
    assert.equal(btn.textContent, "Read this page");
    assert.equal(btn.classList.contains("reading"), false);

    btn.click();
    await new Promise((r) => setTimeout(r, 0));

    assert.ok(sent.includes("TOGGLE_ACTIVE_TAB"));
    assert.equal(btn.textContent, "Stop reading");
    assert.equal(btn.classList.contains("reading"), true);
    assert.equal(closed, true);
  });

  await t.test("shows Stop reading when the active tab is already reading", async () => {
    let closed = false;
    const window = await loadPopup({
      reply: (msg) => {
        if (msg.type === "GET_TAB_STATE") return { ok: true, reading: true };
        if (msg.type === "TOGGLE_ACTIVE_TAB") return { ok: true };
        return { ok: false };
      },
    });
    window.close = () => {
      closed = true;
    };
    const btn = window.document.getElementById("btn-read");
    assert.equal(btn.textContent, "Stop reading");
    assert.equal(btn.classList.contains("reading"), true);

    btn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(btn.textContent, "Read this page");
    assert.equal(btn.classList.contains("reading"), false);
    assert.equal(closed, true);
  });

  await t.test("shows an inline error and stays open when the page cannot be read", async () => {
    let closed = false;
    const window = await loadPopup({
      reply: (msg) => {
        if (msg.type === "GET_TAB_STATE") return { ok: true, reading: false };
        if (msg.type === "TOGGLE_ACTIVE_TAB") {
          return { ok: false, error: "Kuzgun can't read this page." };
        }
        return { ok: false };
      },
    });
    window.close = () => {
      closed = true;
    };
    const btn = window.document.getElementById("btn-read");
    btn.click();
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(closed, false);
    assert.equal(btn.disabled, false);
    assert.equal(btn.textContent, "Read this page");
    assert.equal(
      window.document.getElementById("read-error").textContent,
      "Kuzgun can't read this page."
    );
  });
});

test("popup Save Settings host permission handling (000105)", async (t) => {
  await t.test("saves voice and speed without requesting permissions when serverUrl is default", async () => {
    const requested = [];
    const window = await loadPopup({
      permissions: {
        contains: async () => false,
        request: async (req) => {
          requested.push(req);
          throw new Error("Safari rejects port patterns");
        },
      },
      reply: (msg) => {
        if (msg.type === "HEALTH_CHECK") return { ok: true, engine: "browser" };
        if (msg.type === "GET_VOICES") {
          return {
            ok: true,
            voices: [
              { id: "af_heart", name: "Heart", language: "en-us", gender: "female" },
              { id: "af_nicole", name: "Nicole", language: "en-us", gender: "female" },
            ],
          };
        }
        return { ok: false };
      },
    });
    window.document.getElementById("voice-select").value = "af_nicole";
    window.document.getElementById("btn-save").click();
    await new Promise((r) => setTimeout(r, 0));

    assert.deepEqual(requested, []);
    assert.equal(window.__localStore.voice, "af_nicole");
    assert.equal(window.document.getElementById("btn-save").textContent, "Saved!");
    window.close();
  });

  await t.test("strips port from custom localhost server URL when requesting permission", async () => {
    const requested = [];
    const window = await loadPopup({
      permissions: {
        contains: async () => false,
        request: async (req) => {
          requested.push(req);
          return true;
        },
      },
    });
    window.document.getElementById("server-url").value = "http://localhost:9000/";
    window.document.getElementById("btn-save").click();
    await new Promise((r) => setTimeout(r, 0));

    assert.deepEqual(
      requested.map((r) => [...r.origins]),
      [["http://localhost/*"]]
    );
    assert.equal(window.__localStore.serverUrl, "http://localhost:9000");
    window.close();
  });

  await t.test("Open PDF button opens the Kuzgun PDF reader tab (000108)", async () => {
    const sent = [];
    const window = await loadPopup({
      reply: (msg) => {
        sent.push(msg.type);
        if (msg.type === "OPEN_PDF_READER") return { ok: true, pdf: true };
        if (msg.type === "HEALTH_CHECK") return { ok: true, engine: "browser" };
        if (msg.type === "GET_VOICES") return { ok: true, voices: [] };
        return { ok: true };
      },
    });
    window.document.getElementById("btn-open-pdf").click();
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(sent.includes("OPEN_PDF_READER"));
    window.close();
  });
});
