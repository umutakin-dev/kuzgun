// Full-stack integration tests (000076): wires the real textkit.js, record.js,
// content.js, background.js and offscreen.js together in BOTH browser
// architectures — Chrome (service worker + separate offscreen document) and
// Firefox (shared background page with inline player) — without stubbing out
// the protocol between them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const EXT = path.join(__dirname, "..", "extension");
const read = (f) => fs.readFileSync(path.join(EXT, f), "utf8");
const FILES = {
  "lib/textkit.js": read("lib/textkit.js"),
  "lib/record.js": read("lib/record.js"),
  "content.js": read("content.js"),
  "background.js": read("background.js"),
  "offscreen.js": read("offscreen.js"),
};
const MANIFEST = JSON.parse(read("manifest.json"));

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 3000, interval = 10, label = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

// Builds a fake TTS response with realistic word timestamps matching `text`.
function makeTtsResponse(text, { payloadBytes = 32, duration = 1.2 } = {}) {
  const words = [];
  const matches = [...text.matchAll(/\S+/g)];
  const step = matches.length ? duration / matches.length : duration;
  matches.forEach((m, i) => {
    words.push({
      word: m[0],
      start: Number((i * step).toFixed(3)),
      end: Number(((i + 1) * step).toFixed(3)),
      start_char: m.index,
      end_char: m.index + m[0].length,
    });
  });
  return {
    audio_base64: Buffer.alloc(payloadBytes, 65).toString("base64"),
    sample_rate: 24000,
    timestamps: words,
  };
}

// Spins up the full extension wired end-to-end in either Chrome or Firefox mode.
function createRig({
  mode = "chrome",
  html = "<article><h1>Test Article</h1><p>First sentence here. Second sentence follows.</p><p>Third sentence opens the next paragraph.</p></article>",
  settings = {},
  serverUp = true,
  payloadBytes = 32,
} = {}) {
  const localStore = { ...settings };
  const sessionStore = {};
  const storageListeners = [];
  const bgRuntimeListeners = [];
  const offscreenListeners = [];
  const tabListeners = new Map(); // tabId -> [fn]
  const tabRemovedListeners = [];
  let commandListener = null;
  let offscreenCreated = null; // null when closed (Chrome)
  let offscreenCreates = 0;
  let offscreenCloses = 0;
  let serverOnline = serverUp;
  let synthCount = 0;
  const synthHistory = [];
  const audios = [];
  const activeIntervals = [];
  const activeTimeouts = [];
  let clockOffset = 0;

  // Controllable Date for background.js so pollHealth() advances past the 10s
  // SERVER_MEMORY_MS cache just like a real 15s health poll does.
  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [Date.now() + clockOffset]));
    }
    static now() {
      return Date.now() + clockOffset;
    }
  }

  // Optional gate to simulate Firefox/Chrome throttling messages into a hidden tab.
  let holdTabMessages = false;
  const heldTabMessages = [];

  const trackedSetInterval = (fn, ms, ...args) => {
    const id = setInterval(fn, ms, ...args);
    id.unref?.();
    activeIntervals.push(id);
    return id;
  };
  const trackedSetTimeout = (fn, ms, ...args) => {
    const id = setTimeout(fn, ms, ...args);
    id.unref?.();
    activeTimeouts.push(id);
    return id;
  };

  class FakeAudio {
    constructor(url) {
      this.src = url;
      this.paused = true;
      this.currentTime = 0;
      this.duration = 1.2;
      this.playbackRate = 1;
      this.readyState = 4;
      this.preload = "";
      this.onended = null;
      this.onerror = null;
      this._listeners = new Map();
      audios.push(this);
    }
    load() {}
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, []);
      this._listeners.get(ev).push(fn);
    }
    finish() {
      this.currentTime = this.duration;
      this.paused = true;
      this.onended?.();
    }
  }

  const dispatchTo = (listeners, msg, sender) =>
    new Promise((resolve) => {
      let settled = false;
      let asyncReply = false;
      const sendResponse = (reply) => {
        if (settled) return;
        settled = true;
        resolve(reply);
      };
      for (const fn of [...listeners]) {
        if (fn(msg, sender, sendResponse) === true) asyncReply = true;
      }
      if (!asyncReply && !settled) {
        settled = true;
        resolve(undefined);
      }
    });

  let nextBlobId = 0;
  function createOffscreenContext() {
    offscreenListeners.length = 0;
    const offscreenChrome = {
      runtime: {
        getURL: (p) => `chrome-extension://stub/${p}`,
        onMessage: { addListener: (fn) => offscreenListeners.push(fn) },
        sendMessage: (msg) => dispatchTo(bgRuntimeListeners, msg, {}),
        lastError: undefined,
      },
    };
    const ctx = {
      chrome: offscreenChrome,
      console,
      setTimeout: trackedSetTimeout,
      clearTimeout,
      setInterval: trackedSetInterval,
      clearInterval,
      atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
      Uint8Array,
      Blob: class {
        constructor(parts, opts) {
          this.parts = parts;
          this.type = opts?.type;
        }
      },
      URL: { createObjectURL: () => `blob:test-${++nextBlobId}`, revokeObjectURL: () => {} },
      Audio: FakeAudio,
    };
    vm.createContext(ctx);
    vm.runInContext(FILES["offscreen.js"], ctx, { filename: "offscreen.js" });
    return ctx;
  }

  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, {
    url: "http://localhost:7860/article",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const tabId = 42;
  let shadow = null;
  const attachShadow = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (init) {
    shadow = attachShadow.call(this, init);
    return shadow;
  };

  class FakeHighlight extends Set {
    constructor(...ranges) {
      super(ranges);
    }
  }
  window.Highlight = FakeHighlight;
  window.CSS = { highlights: new Map() };
  window.speechSynthesis = { cancel() {}, pause() {}, resume() {}, speak() {} };
  window.SpeechSynthesisUtterance = function SpeechSynthesisUtterance(text) {
    this.text = text;
  };
  window.Element.prototype.scrollIntoView = () => {};
  window.Range.prototype.getBoundingClientRect = () => ({ top: 100, bottom: 120, height: 20 });

  const tabPolls = [];
  window.setInterval = (fn, ms, ...args) => {
    if (ms === 15000) tabPolls.push(fn);
    return trackedSetInterval(fn, ms, ...args);
  };
  window.setTimeout = trackedSetTimeout;

  window.chrome = {
    runtime: {
      id: "stub",
      lastError: undefined,
      onMessage: {
        addListener: (fn) => {
          if (!tabListeners.has(tabId)) tabListeners.set(tabId, []);
          tabListeners.get(tabId).push(fn);
        },
        removeListener: (fn) => {
          const list = tabListeners.get(tabId);
          if (list) list.splice(list.indexOf(fn), 1);
        },
      },
      sendMessage: (msg, cb) => {
        const p = dispatchTo(bgRuntimeListeners, msg, { tab: { id: tabId } });
        if (cb) p.then(cb);
        return p;
      },
    },
    storage: {
      local: {
        get: async (keys) => {
          const wanted =
            typeof keys === "string"
              ? [keys]
              : Array.isArray(keys)
              ? keys
              : Object.keys(localStore);
          return Object.fromEntries(wanted.filter((k) => k in localStore).map((k) => [k, localStore[k]]));
        },
      },
      onChanged: {
        addListener: (fn) => storageListeners.push(fn),
        removeListener: (fn) => storageListeners.splice(storageListeners.indexOf(fn), 1),
      },
    },
  };

  const deliverToTab = async (id, msg) => {
    const list = tabListeners.get(id);
    if (!list || !list.length) {
      throw new Error("Could not establish connection. Receiving end does not exist.");
    }
    if (holdTabMessages && (msg.type === "AUDIO_ENDED" || msg.type === "AUDIO_TIME")) {
      heldTabMessages.push({ id, msg });
      return undefined;
    }
    return dispatchTo(list, msg, {});
  };

  const bgChrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener: (fn) => bgRuntimeListeners.push(fn) },
      getURL: (p) => `${mode === "firefox" ? "moz" : "chrome"}-extension://stub/${p}`,
      sendMessage: (msg, cb) => {
        if (mode === "firefox") {
          // Real Firefox: runtime.sendMessage never reaches the same background page.
          return Promise.reject(new Error("Could not establish connection."));
        }
        const p = offscreenCreated
          ? dispatchTo(offscreenListeners, msg, {})
          : Promise.resolve(undefined);
        if (cb) p.then(cb);
        return p;
      },
      lastError: undefined,
    },
    contextMenus: { create() {}, onClicked: { addListener() {} } },
    commands: { onCommand: { addListener: (fn) => (commandListener = fn) } },
    tabs: {
      onRemoved: { addListener: (fn) => tabRemovedListeners.push(fn) },
      sendMessage: (id, msg) => deliverToTab(id, msg),
    },
    scripting: {
      insertCSS: async () => {},
      executeScript: async ({ files }) => {
        const ctx = dom.getInternalVMContext();
        for (const f of files) {
          new vm.Script(FILES[f], { filename: f }).runInContext(ctx);
        }
      },
    },
    action: {
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
    storage: {
      session: {
        get: async (key) => (key in sessionStore ? { [key]: sessionStore[key] } : {}),
        set: async (vals) => Object.assign(sessionStore, vals),
        remove: async (key) => delete sessionStore[key],
      },
      local: {
        get: async (keys) => {
          const wanted =
            typeof keys === "string"
              ? [keys]
              : Array.isArray(keys)
              ? keys
              : Object.keys(localStore);
          return Object.fromEntries(wanted.filter((k) => k in localStore).map((k) => [k, localStore[k]]));
        },
        set: async (vals) => {
          const changes = {};
          for (const [k, v] of Object.entries(vals)) {
            changes[k] = { oldValue: localStore[k], newValue: v };
            localStore[k] = v;
          }
          for (const fn of [...storageListeners]) fn(changes, "local");
        },
        remove: async (key) => delete localStore[key],
      },
    },
  };

  if (mode === "chrome") {
    bgChrome.runtime.getContexts = async () =>
      offscreenCreated ? [{ contextType: "OFFSCREEN_DOCUMENT" }] : [];
    bgChrome.offscreen = {
      createDocument: async (opts) => {
        offscreenCreates++;
        offscreenCreated = { opts, ctx: createOffscreenContext() };
      },
      closeDocument: async () => {
        offscreenCloses++;
        offscreenCreated = null;
        offscreenListeners.length = 0;
      },
    };
  }

  const fakeFetch = async (url, init = {}) => {
    if (!serverOnline) throw new Error("connection refused");
    const pathname = new URL(url).pathname;
    if (pathname === "/api/health") {
      return { ok: true, json: async () => ({ status: "ok", engine: "kokoro" }) };
    }
    if (pathname === "/api/voices") {
      return {
        ok: true,
        json: async () => [{ id: "af_heart", name: "Heart", language: "en-us", gender: "Female" }],
      };
    }
    if (pathname === "/api/tts-with-timestamps") {
      const body = JSON.parse(init.body);
      synthCount++;
      synthHistory.push(body.text);
      return { ok: true, json: async () => makeTtsResponse(body.text, { payloadBytes }) };
    }
    throw new Error(`Unexpected fetch ${url}`);
  };

  const bgSandbox = {
    chrome: bgChrome,
    console,
    Date: FakeDate,
    setTimeout: trackedSetTimeout,
    clearTimeout,
    setInterval: trackedSetInterval,
    clearInterval,
    fetch: fakeFetch,
    AbortController,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    Uint8Array,
    Blob: class {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = opts?.type;
      }
    },
    URL: { createObjectURL: () => `blob:ff-${++nextBlobId}`, revokeObjectURL: () => {} },
    Audio: FakeAudio,
  };
  vm.createContext(bgSandbox);
  if (mode === "firefox") {
    for (const file of MANIFEST.background.scripts) {
      vm.runInContext(FILES[file], bgSandbox, { filename: file });
    }
  } else {
    vm.runInContext(FILES["background.js"], bgSandbox, { filename: "background.js" });
  }

  const currentAudio = () => audios.findLast((a) => !a.paused) || audios.at(-1);

  return {
    window,
    audios,
    currentAudio,
    get synthCount() {
      return synthCount;
    },
    synthHistory,
    get offscreenExists() {
      return Boolean(offscreenCreated);
    },
    get offscreenCreates() {
      return offscreenCreates;
    },
    get offscreenCloses() {
      return offscreenCloses;
    },
    toolbarEl: (id) => (shadow?.host?.isConnected ? shadow.getElementById(id) : null),
    status: () => shadow?.getElementById("status")?.textContent || "",
    engineLabel: () => shadow?.getElementById("engine")?.textContent || "",
    click: (id) => shadow.getElementById(id).click(),
    toggle: () => commandListener("toggle-kuzgun", { id: tabId }),
    setServerUp: (up) => {
      serverOnline = up;
    },
    pollHealth: () => {
      clockOffset += 15000;
      return Promise.all(tabPolls.map((fn) => fn()));
    },
    updateSettings: (vals) => bgChrome.storage.local.set(vals),
    discardOffscreen: () => {
      if (mode === "chrome") {
        offscreenCreated = null;
        offscreenListeners.length = 0;
      }
    },
    setHoldTabMessages: (hold) => {
      holdTabMessages = hold;
    },
    flushTabMessages: async () => {
      holdTabMessages = false;
      while (heldTabMessages.length) {
        const { id, msg } = heldTabMessages.shift();
        await deliverToTab(id, msg);
      }
    },
    closeTab: () => Promise.all(tabRemovedListeners.map((fn) => fn(tabId))),
    getLog: () => dispatchTo(bgRuntimeListeners, { type: "GET_LOG" }, {}),
    highlights: () => window.CSS.highlights,
    destroy: () => {
      window.__readAloudTeardown?.();
      window.close();
      for (const id of activeIntervals) clearInterval(id);
      for (const id of activeTimeouts) clearTimeout(id);
    },
  };
}

for (const mode of ["chrome", "firefox"]) {
  test(`full-stack integration (${mode})`, async (t) => {
    await t.test("injects on shortcut, plays with CSS highlights, self-advances, and toggles off", async () => {
      const rig = createRig({ mode });
      try {
        await rig.toggle();
        await waitFor(() => rig.audios.length > 0 && !rig.currentAudio().paused, {
          label: "first sentence playing",
        });

        // Sentence highlight is registered on the real DOM text (painted on rAF).
        const sentenceHL = await waitFor(
          () => {
            const hl = rig.highlights().get("read-aloud-sentence");
            return hl && hl.size > 0 ? hl : null;
          },
          { label: "sentence highlight active" }
        );
        assert.ok(sentenceHL.size > 0);

        // Wait for next sentences to preload, then finish sentence 0: player self-advances.
        await waitFor(() => rig.synthCount >= 3, { label: "preloaded sentences" });
        const first = rig.currentAudio();
        const firstSrc = first.src;
        first.finish();

        await waitFor(() => rig.currentAudio().src !== firstSrc && !rig.currentAudio().paused, {
          label: "auto-advanced to second sentence",
        });
        const log = await rig.getLog();
        assert.match(log.text, /audio\.play.*advanced=true/);

        // Second toggle tears down toolbar and stops audio.
        await rig.toggle();
        await waitFor(() => rig.toolbarEl("status") === null, { label: "toolbar removed" });
        await waitFor(() => rig.currentAudio().paused, { label: "audio paused on toggle off" });
      } finally {
        rig.destroy();
      }
    });

    await t.test("keeps advancing through preloaded sentences while tab messages are held (000059)", async () => {
      const rig = createRig({ mode });
      try {
        await rig.toggle();
        await waitFor(() => rig.synthCount >= 4 && !rig.currentAudio().paused, {
          label: "4 chunks synthesized and playing",
        });

        // Simulate a throttled hidden tab: hold AUDIO_TIME/AUDIO_ENDED delivery.
        rig.setHoldTabMessages(true);
        const a0 = rig.currentAudio();
        const src0 = a0.src;
        a0.finish();
        await waitFor(() => rig.currentAudio().src !== src0 && !rig.currentAudio().paused, {
          label: "player self-advanced to chunk 1 while tab held",
        });

        const a1 = rig.currentAudio();
        const src1 = a1.src;
        a1.finish();
        await waitFor(() => rig.currentAudio().src !== src1 && !rig.currentAudio().paused, {
          label: "player self-advanced to chunk 2 while tab held",
        });

        // Unblock the tab and verify the log recorded gapless self-advances.
        await rig.flushTabMessages();
        const log = await rig.getLog();
        const advances = log.text.split("\n").filter((l) => l.includes("advanced=true"));
        assert.ok(advances.length >= 2, log.text);
      } finally {
        rig.destroy();
      }
    });

    await t.test("pauses, resumes, updates speed without re-synthesizing, and stops on pagehide (000056)", async () => {
      const rig = createRig({ mode });
      try {
        await rig.toggle();
        await waitFor(() => rig.synthCount >= 4 && !rig.currentAudio().paused, {
          label: "playing",
        });

        const synthsBefore = rig.synthCount;
        await rig.updateSettings({ speed: 2.0 });
        await waitFor(() => rig.currentAudio().playbackRate === 2.0, {
          label: "playbackRate updated to 2.0",
        });
        assert.equal(rig.synthCount, synthsBefore, "speed change must not re-synthesize");

        // Pause and resume.
        rig.click("btn-play");
        await waitFor(() => rig.currentAudio().paused, { label: "audio paused" });

        // On Chrome, simulate the offscreen document disappearing during pause.
        if (mode === "chrome") rig.discardOffscreen();

        rig.click("btn-play");
        await waitFor(() => !rig.currentAudio().paused, { label: "audio resumed" });

        // Leaving the page stops playback cleanly.
        rig.window.dispatchEvent(new rig.window.Event("pagehide"));
        await waitFor(() => rig.currentAudio().paused, { label: "stopped on pagehide" });
      } finally {
        rig.destroy();
      }
    });

    await t.test("waits when server is down and resumes automatically when it recovers (000018)", async () => {
      const rig = createRig({
        mode,
        serverUp: false,
        settings: { engine: "server", allowBrowserFallback: false },
      });
      try {
        await rig.toggle();
        await waitFor(() => rig.status().includes("Waiting for the Kokoro server"), {
          label: "waiting status",
        });
        assert.equal(rig.audios.length, 0);

        // Bring server back and trigger the 15s health poll.
        rig.setServerUp(true);
        await rig.pollHealth();
        await waitFor(() => rig.audios.length > 0 && !rig.currentAudio().paused, {
          label: "resumed once server recovered",
        });
      } finally {
        rig.destroy();
      }
    });

    await t.test("closing the reading tab stops playback and cleans up the player", async () => {
      const rig = createRig({ mode });
      try {
        await rig.toggle();
        await waitFor(() => rig.audios.length > 0 && !rig.currentAudio().paused, {
          label: "playing",
        });

        await rig.closeTab();
        if (mode === "chrome") {
          assert.equal(rig.offscreenExists, false, "offscreen document should be closed");
        } else {
          assert.equal(rig.currentAudio().paused, true, "Firefox inline audio should be paused");
        }
      } finally {
        rig.destroy();
      }
    });
  });
}
