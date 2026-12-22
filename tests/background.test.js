// Covers extension/background.js by loading it under a stubbed chrome API and
// driving its listeners. Loading the real file rather than extracting pieces
// from it means these break when the file changes, which is the point.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "extension", "background.js"),
  "utf8"
);

const NOT_FOUND = "Could not establish connection. Receiving end does not exist.";

// `calls` records what crossed the extension boundary, in order.
function load({
  tabMessage,
  inject,
  offscreenExists = false,
  offscreenReply,
  settings = {},
  serverUp = false,
  hasContextMenus = true,
  hasCommands = true,
  activeTabs = [],
  tabInfo = {},
  captureResult = null,
  fetchHandler = null,
} = {}) {
  const calls = [];
  const offscreenCreated = [];
  const createdTabs = [];
  const tabCalls = []; // [tabId, type], for what went to which tab
  const listeners = {};

  const chrome = {
    runtime: {
      onInstalled: { addListener: (fn) => (listeners.installed = fn) },
      onStartup: { addListener: (fn) => (listeners.startup = fn) },
      onMessage: { addListener: (fn) => (listeners.message = fn) },
      getURL: (p) => `chrome-extension://stub/${p}`,
      getContexts: async () => (offscreenExists ? [{ contextType: "OFFSCREEN_DOCUMENT" }] : []),
      sendMessage: (msg, cb) => {
        calls.push(`offscreen:${msg.type}`);
        const reply = offscreenReply ? offscreenReply(msg) : { ok: true };
        if (cb) cb(reply);
        return Promise.resolve(reply);
      },
      lastError: undefined,
    },
    ...(hasContextMenus
      ? {
          contextMenus: {
            create() {},
            onClicked: { addListener: (fn) => (listeners.contextMenu = fn) },
          },
        }
      : {}),
    ...(hasCommands
      ? { commands: { onCommand: { addListener: (fn) => (listeners.command = fn) } } }
      : {}),
    tabs: {
      onRemoved: { addListener: (fn) => (listeners.tabRemoved = fn) },
      query: async () => activeTabs,
      get: async (tabId) => tabInfo[tabId] || null,
      create: async (opts) => {
        createdTabs.push(opts);
        calls.push(`tabs.create:${opts.url}`);
        return { id: 500 + createdTabs.length, ...opts };
      },
      sendMessage: async (tabId, msg) => {
        calls.push(`tab:${msg.type}`);
        tabCalls.push([tabId, msg.type]);
        if (tabMessage) return tabMessage(msg);
        throw new Error(NOT_FOUND);
      },
    },
    scripting: {
      insertCSS: async ({ files }) => {
        calls.push(`insertCSS:${files.join(",")}`);
        if (inject) return inject();
      },
      executeScript: async ({ files, func }) => {
        if (func) {
          calls.push("executeScript:func");
          if (typeof captureResult === "function") return captureResult();
          return captureResult ? [{ result: captureResult }] : [];
        }
        calls.push(`executeScript:${files.join(",")}`);
        if (inject) return inject();
      },
    },
    action: {
      setBadgeText: async ({ text }) => {
        if (text) calls.push("badge");
      },
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
    storage: {
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      local: {
        get: async (keys) => {
          const wanted = typeof keys === "string" ? [keys] : keys ?? Object.keys(settings);
          return Object.fromEntries(wanted.filter((k) => k in settings).map((k) => [k, settings[k]]));
        },
        set: async (values) => Object.assign(settings, values),
        remove: async (key) => delete settings[key],
      },
    },
    offscreen: {
      createDocument: async (opts) => {
        offscreenCreated.push(opts);
      },
      closeDocument: async () => {},
    },
  };

  // The local server: up answers health and synthesis, down refuses.
  let online = serverUp;
  const fetch = async (url, init) => {
    const pathname = new URL(url).pathname;
    calls.push(`fetch:${pathname}`);
    if (fetchHandler) return fetchHandler(pathname, init);
    if (!online) throw new Error("connection refused");
    return {
      ok: true,
      json: async () =>
        url.endsWith("/api/health")
          ? { status: "ok", engine: "kokoro" }
          : { audio_base64: "SERVER", timestamps: [] },
    };
  };

  const sandbox = { chrome, console, setTimeout, clearTimeout, fetch, AbortController, URL, URLSearchParams };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "background.js" });
  return { calls, tabCalls, listeners, offscreenCreated, createdTabs, sandbox, setServerUp: (up) => (online = up) };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

test("invoking Read Aloud on a tab", async (t) => {
  await t.test("messages a live content script without injecting again", async () => {
    // A second press is a toggle-off, not a reason to inject a duplicate.
    const { calls, listeners } = load({ tabMessage: async () => ({ ok: true }) });
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    assert.deepEqual(calls, ["tab:TOGGLE_READ_ALOUD"]);
  });

  await t.test("injects and retries when nothing is listening", async () => {
    // A tab open since before the extension loaded has no content script.
    let attempt = 0;
    const { calls, listeners } = load({
      tabMessage: async () => {
        if (++attempt === 1) throw new Error(NOT_FOUND);
        return { ok: true };
      },
    });
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    assert.deepEqual(calls, [
      "tab:TOGGLE_READ_ALOUD",
      "insertCSS:content.css",
      "executeScript:lib/textkit.js,lib/record.js,content.js",
      "tab:TOGGLE_READ_ALOUD",
    ]);
  });

  await t.test("injects when tabs.sendMessage resolves undefined (Safari quirk, 000091)", async () => {
    let attempt = 0;
    const { calls, listeners } = load({
      tabMessage: async () => (++attempt === 1 ? undefined : { ok: true }),
    });
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    assert.deepEqual(calls, [
      "tab:TOGGLE_READ_ALOUD",
      "insertCSS:content.css",
      "executeScript:lib/textkit.js,lib/record.js,content.js",
      "tab:TOGGLE_READ_ALOUD",
    ]);
  });

  await t.test("injects textkit and the record before content.js", async () => {
    let attempt = 0;
    const { calls, listeners } = load({
      tabMessage: async () => {
        if (++attempt === 1) throw new Error(NOT_FOUND);
        return { ok: true };
      },
    });
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    const executed = calls.find((c) => c.startsWith("executeScript:")).split(":")[1].split(",");
    assert.ok(
      executed.indexOf("lib/textkit.js") < executed.indexOf("content.js"),
      `content.js reads ReadAloudText at load: ${executed.join(", ")}`
    );
    assert.ok(
      executed.indexOf("lib/record.js") < executed.indexOf("content.js"),
      `content.js reads ReadAloudRecord at load: ${executed.join(", ")}`
    );
  });

  await t.test("badges a page that cannot be scripted", async () => {
    // chrome:// URLs, the PDF viewer, the Web Store.
    const { calls, listeners } = load({
      inject: () => {
        throw new Error("Cannot access contents of the page");
      },
    });
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    assert.ok(calls.includes("badge"));
  });

  await t.test("badges rather than looping when injection does not take", async () => {
    const { calls, listeners } = load();
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    assert.equal(calls.at(-1), "badge");
    assert.equal(calls.filter((c) => c.startsWith("executeScript")).length, 1);
  });

  await t.test("falls back to tabs.query when commands.onCommand omits the tab (Safari, 000091)", async () => {
    const { calls, listeners, sandbox } = load({ tabMessage: async () => ({ ok: true }) });
    sandbox.chrome.tabs.query = async () => [{ id: 42 }];
    await listeners.command("toggle-kuzgun", undefined);
    await settle();
    assert.deepEqual(calls, ["tab:TOGGLE_READ_ALOUD"]);
  });

  await t.test("does nothing without a tab", async () => {
    const { calls, listeners } = load();
    await listeners.command("toggle-kuzgun", undefined);
    await settle();
    assert.deepEqual(calls, []);
  });

  await t.test("the context menu takes the same path", async () => {
    const { calls, listeners } = load({ tabMessage: async () => ({ ok: true }) });
    await listeners.contextMenu({ menuItemId: "kuzgun" }, { id: 7 });
    await settle();
    assert.deepEqual(calls, ["tab:TOGGLE_READ_ALOUD"]);
  });
});

test("choosing an engine", async (t) => {
  const ask = (listeners, message) =>
    new Promise((resolve) => listeners.message(message, { tab: { id: 7 } }, resolve));

  // The browser engine lives with the player; it answers ENGINE_* messages.
  const player = (msg) => {
    if (msg.type === "ENGINE_SYNTHESIZE") return { ok: true, data: { audio_base64: "BROWSER" } };
    if (msg.type === "ENGINE_SUPPORTED") return { ok: true, supported: true };
    return { ok: true };
  };

  await t.test("auto uses the server when it answers", async () => {
    const { listeners } = load({ serverUp: true, offscreenReply: player });
    const response = await ask(listeners, { type: "TTS_REQUEST", text: "Hi." });
    assert.equal(response.engine, "server");
    assert.equal(response.data.audio_base64, "SERVER");
  });

  await t.test("auto falls back to the browser engine when the server is down", async () => {
    const { listeners, calls } = load({ serverUp: false, offscreenReply: player });
    const response = await ask(listeners, { type: "TTS_REQUEST", text: "Hi." });
    assert.equal(response.engine, "browser");
    assert.equal(response.data.audio_base64, "BROWSER");
    assert.ok(calls.includes("offscreen:ENGINE_SYNTHESIZE"), calls.join(" "));
  });

  await t.test("browser never asks the server", async () => {
    const { listeners, calls } = load({
      settings: { engine: "browser" },
      serverUp: true,
      offscreenReply: player,
    });
    const response = await ask(listeners, { type: "TTS_REQUEST", text: "Hi." });
    assert.equal(response.engine, "browser");
    assert.ok(!calls.some((c) => c.startsWith("fetch:")), calls.join(" "));
  });

  await t.test("server never falls back to the browser engine", async () => {
    const { listeners, calls } = load({
      settings: { engine: "server" },
      serverUp: false,
      offscreenReply: player,
    });
    const response = await ask(listeners, { type: "TTS_REQUEST", text: "Hi." });
    assert.equal(response.ok, false);
    assert.ok(!calls.includes("offscreen:ENGINE_SYNTHESIZE"), calls.join(" "));
  });

  await t.test("health in auto mode is ok on the browser engine alone", async () => {
    const { listeners } = load({ serverUp: false, offscreenReply: player });
    const health = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.deepEqual([health.ok, health.engine], [true, "browser"]);
  });

  await t.test("an explicit health check sees a server that just started (bypasses 10s cache)", async () => {
    const { listeners, setServerUp } = load({ serverUp: false, settings: { engine: "server" } });
    const down = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.equal(down.ok, false);
    setServerUp(true);
    const up = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.deepEqual([up.ok, up.engine], [true, "server"]);
  });

  await t.test("health says why when nothing can speak", async () => {
    // No server, and a browser without WebGPU: no Kokoro will ever speak
    // here, which the tab answers with the system voice (000069).
    const { listeners } = load({
      serverUp: false,
      offscreenReply: (msg) =>
        msg.type === "ENGINE_SUPPORTED"
          ? { ok: true, supported: false, reason: "WebGPU is not available in this browser" }
          : { ok: true },
    });
    const health = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.equal(health.ok, false);
    assert.match(health.reason, /WebGPU/);
    assert.equal(health.noKokoro, true);
  });

  await t.test("a failure that may be fixed is not reported as no Kokoro", async () => {
    const { listeners } = load({
      serverUp: false,
      offscreenReply: (msg) =>
        msg.type === "ENGINE_SUPPORTED" ? { ok: true, supported: false, reason: "engine not built" } : { ok: true },
    });
    const health = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.equal(health.ok, false);
    assert.equal(health.noKokoro, false);
  });

  await t.test("server only and down is not no Kokoro: it waits for the server", async () => {
    const { listeners } = load({ serverUp: false, settings: { engine: "server" } });
    const health = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.equal(health.ok, false);
    assert.ok(!health.noKokoro);
  });

  await t.test("voices come from the browser engine without asking the server", async () => {
    const { listeners, calls } = load({
      settings: { engine: "browser" },
      offscreenReply: (msg) =>
        msg.type === "ENGINE_VOICES" ? { ok: true, voices: [{ id: "af_heart" }] } : { ok: true },
    });
    const response = await ask(listeners, { type: "GET_VOICES" });
    assert.deepEqual(response.voices, [{ id: "af_heart" }]);
    assert.ok(!calls.some((c) => c.startsWith("fetch:")), calls.join(" "));
  });

  await t.test("engine progress is relayed to the reading tab", async () => {
    const { listeners, calls } = load({ serverUp: false, offscreenReply: player });
    await ask(listeners, { type: "TTS_REQUEST", text: "Hi." });
    listeners.message({ type: "ENGINE_PROGRESS", phase: "download", percent: 40 }, {}, () => {});
    await settle();
    assert.ok(calls.includes("tab:ENGINE_PROGRESS"), calls.join(" "));
  });

  await t.test("a health timeout during cold-start server synthesis does not trigger browser fallback (000110)", async () => {
    let releaseSynth;
    const synthStarted = new Promise((r) => (releaseSynth = r));
    let finishSynth;
    let healthCount = 0;

    const { listeners, calls } = load({
      offscreenReply: player,
      fetchHandler: async (pathname) => {
        if (pathname === "/api/health") {
          healthCount++;
          if (healthCount === 1) return { ok: true, json: async () => ({ status: "ok" }) };
          // Simulate a 5s health-check timeout while the server is cold-starting Kokoro.
          throw new Error("The operation was aborted.");
        }
        if (pathname === "/api/tts-with-timestamps") {
          if (!finishSynth) {
            releaseSynth();
            await new Promise((r) => (finishSynth = r));
          }
          return { ok: true, json: async () => ({ audio_base64: "SERVER", timestamps: [] }) };
        }
        throw new Error(`unexpected ${pathname}`);
      },
    });

    // Chunk 0 starts synthesizing on the local server (cold start).
    const chunk0Promise = ask(listeners, { type: "TTS_REQUEST", text: "Chunk zero." });
    await synthStarted;

    // Toolbar's 15s health poll fires mid-cold-start and times out.
    const health = await ask(listeners, { type: "HEALTH_CHECK" });
    assert.deepEqual([health.ok, health.engine], [true, "server"]);

    // Chunk 0 finishes on the server; chunk 1 must stay on the server rather
    // than reading a stale ok:false cache and downloading the browser model.
    finishSynth();
    const chunk0 = await chunk0Promise;
    assert.equal(chunk0.engine, "server");

    const chunk1 = await ask(listeners, { type: "TTS_REQUEST", text: "Chunk one." });
    assert.equal(chunk1.engine, "server");
    assert.ok(!calls.includes("offscreen:ENGINE_SYNTHESIZE"), `unexpected browser fallback: ${calls.join(" ")}`);
  });

  await t.test("a stale health check resolving after server synthesis succeeds does not poison the cache (000110)", async () => {
    let releaseStaleHealth;
    let finishSynth;
    let synthStartedResolve;
    const synthStarted = new Promise((r) => (synthStartedResolve = r));
    let healthCount = 0;

    const { listeners, calls } = load({
      offscreenReply: player,
      fetchHandler: async (pathname) => {
        if (pathname === "/api/health") {
          healthCount++;
          if (healthCount === 1) return { ok: true, json: async () => ({ status: "ok" }) };
          await new Promise((r) => (releaseStaleHealth = r));
          throw new Error("The operation was aborted.");
        }
        if (pathname === "/api/tts-with-timestamps") {
          if (!finishSynth) {
            synthStartedResolve();
            await new Promise((r) => (finishSynth = r));
          }
          return { ok: true, json: async () => ({ audio_base64: "SERVER", timestamps: [] }) };
        }
        throw new Error(`unexpected ${pathname}`);
      },
    });

    const chunk0Promise = ask(listeners, { type: "TTS_REQUEST", text: "Chunk zero." });
    await synthStarted;
    const staleHealthPromise = ask(listeners, { type: "HEALTH_CHECK" });
    await settle();

    // Chunk 0 succeeds BEFORE the stale health check rejects.
    finishSynth();
    const chunk0 = await chunk0Promise;
    assert.equal(chunk0.engine, "server");

    // Advance wall clock by 1ms before resolving stale check? Even same ms:
    // wait a tiny tick so serverSeen.at > checkStartedAt is guaranteed.
    await new Promise((r) => setTimeout(r, 5));
    releaseStaleHealth();
    const staleHealth = await staleHealthPromise;
    assert.equal(staleHealth.engine, "server");

    const chunk1 = await ask(listeners, { type: "TTS_REQUEST", text: "Chunk one." });
    assert.equal(chunk1.engine, "server");
    assert.ok(!calls.includes("offscreen:ENGINE_SYNTHESIZE"), calls.join(" "));
  });
});

test("audio control relay", async (t) => {
  const play = (listeners, message) =>
    new Promise((resolve) => {
      listeners.message(message, { tab: { id: 7 } }, resolve);
    });

  await t.test("plays without creating the document when one answers", async () => {
    // getContexts costs a round trip, and this runs at every chunk boundary.
    const { calls, listeners } = load({ offscreenExists: true });
    const response = await play(listeners, { type: "PLAY_AUDIO", key: 3, audio_base64: "AA" });
    assert.deepEqual(response, { ok: true });
    assert.deepEqual(calls, ["offscreen:PLAY"]);
  });

  await t.test("creates the document and retries when nothing answers", async () => {
    let asked = 0;
    const { calls, listeners } = load({
      offscreenReply: () => (++asked === 1 ? null : { ok: true }),
    });
    const response = await play(listeners, { type: "PLAY_AUDIO", key: 3, audio_base64: "AA" });
    assert.deepEqual(response, { ok: true });
    assert.deepEqual(calls, ["offscreen:PLAY", "offscreen:PLAY"]);
  });

  await t.test("does not resurrect the offscreen document when the reading tab closes mid-PLAY", async () => {
    // Closing the active tab during an in-flight PLAY (e.g. while offscreen.js
    // awaits primeAudioContext) closes the offscreen doc and makes sendMessage
    // resolve null; PLAY_AUDIO must not recreate the offscreen doc afterwards.
    let closedByTabRemove = false;
    const { listeners, offscreenCreated } = load({
      offscreenExists: true,
      offscreenReply: () => {
        if (!closedByTabRemove) {
          closedByTabRemove = true;
          listeners.tabRemoved(7);
        }
        return null;
      },
    });
    const response = await play(listeners, { type: "PLAY_AUDIO", key: 0, audio_base64: "AA" });
    assert.equal(response.ok, false);
    assert.equal(offscreenCreated.length, 0, "must not recreate offscreen document after tab closed");
  });

  await t.test("creates the offscreen document with BLOBS alongside AUDIO_PLAYBACK (000071)", async () => {
    // AUDIO_PLAYBACK alone makes Chrome close the offscreen document after 30s
    // without audio, killing a first-run model download mid-flight in a loop.
    const { listeners, offscreenCreated } = load({ offscreenExists: false });
    await play(listeners, { type: "TTS_REQUEST", text: "Hi." });
    assert.equal(offscreenCreated.length, 1);
    assert.ok(offscreenCreated[0].reasons.includes("AUDIO_PLAYBACK"));
    assert.ok(offscreenCreated[0].reasons.includes("BLOBS"));
  });

  await t.test("reports that resume found nothing when the document is gone", async () => {
    // Chrome discards an AUDIO_PLAYBACK document once it stops playing, so a
    // long pause leaves nothing to resume and the client must replay instead.
    const { listeners } = load({ offscreenExists: false });
    const response = await play(listeners, { type: "RESUME_AUDIO" });
    assert.equal(response.resumed, false);
  });

  await t.test("forwards resume when the document is still there", async () => {
    const { listeners, calls } = load({
      offscreenExists: true,
      offscreenReply: () => ({ resumed: true }),
    });
    const response = await play(listeners, { type: "RESUME_AUDIO" });
    assert.equal(response.resumed, true);
    assert.deepEqual(calls, ["offscreen:RESUME"]);
  });

  await t.test("drops control messages when there is no document", async () => {
    const { calls, listeners } = load({ offscreenExists: false });
    listeners.message({ type: "PAUSE_AUDIO" }, {}, () => {});
    await settle();
    assert.deepEqual(calls, []);
  });
});

test("the debug log (000052)", async (t) => {
  const ask = (listeners, message, sender = { tab: { id: 7 } }) =>
    new Promise((resolve) => listeners.message(message, sender, resolve));
  const lines = (response) => response.text.split("\n").filter(Boolean);

  await t.test("records what the tab sends, with the tab it came from", async () => {
    const { listeners } = load();
    listeners.message({ type: "LOG", src: "tab", ev: "chunk.request", chunk: 3, text: "A short preview" }, { tab: { id: 7 } }, () => {});
    const log = await ask(listeners, { type: "GET_LOG" });
    const line = lines(log).find((l) => l.includes("chunk.request"));
    assert.ok(line, log.text);
    assert.match(line, /tab=7/);
    assert.match(line, /chunk=3/);
    assert.match(line, /text="A short preview"/);
  });

  await t.test("notes each start of the background, since memory was lost there", async () => {
    const { listeners } = load();
    const log = await ask(listeners, { type: "GET_LOG" });
    assert.match(log.text, /bg\s+bg\.start player=offscreen/);
  });

  await t.test("keeps what earlier runs of the background saved", async () => {
    const earlier = { t: "2026-11-23T10:00:00.000Z", src: "player", ev: "audio.error", error: "decode" };
    const { listeners } = load({ settings: { debugLog: [earlier] } });
    const log = await ask(listeners, { type: "GET_LOG" });
    assert.match(lines(log)[0], /player audio\.error error=decode/);
    assert.equal(log.count, 2);
  });

  await t.test("is capped, dropping the oldest", async () => {
    const full = Array.from({ length: 2000 }, (_, i) => ({ t: "x", src: "tab", ev: `old.${i}` }));
    const { listeners } = load({ settings: { debugLog: full } });
    const log = await ask(listeners, { type: "GET_LOG" });
    assert.equal(log.count, 2000);
    assert.ok(!log.text.includes("old.0\n"), "the oldest entry should be gone");
    assert.match(lines(log).at(-1), /bg\.start/);
  });

  await t.test("logs each synthesis with its engine, time and size", async () => {
    const { listeners } = load({ serverUp: true });
    await ask(listeners, { type: "TTS_REQUEST", text: "Hello there." });
    const log = await ask(listeners, { type: "GET_LOG" });
    assert.match(log.text, /synth\.done engine=server ms=\d+ chars=12/);
  });

  await t.test("logs a failed synthesis with its error", async () => {
    const { listeners } = load({ settings: { engine: "server" }, serverUp: false });
    await ask(listeners, { type: "TTS_REQUEST", text: "Hello." });
    const log = await ask(listeners, { type: "GET_LOG" });
    assert.match(log.text, /synth\.fail engine=server .*error="connection refused"/);
  });

  await t.test("clears on request", async () => {
    const { listeners } = load();
    listeners.message({ type: "LOG", src: "tab", ev: "something" }, {}, () => {});
    await ask(listeners, { type: "CLEAR_LOG" });
    const log = await ask(listeners, { type: "GET_LOG" });
    assert.equal(log.count, 0);
  });

  await t.test("scope=session returns only the latest reading session for the active tab (000114)", async () => {
    const seeded = [
      { t: "2026-12-18T15:00:00.000Z", src: "bg", ev: "toggle", via: "popup", tab: 66 },
      { t: "2026-12-18T15:00:01.000Z", src: "tab", ev: "read.start", tab: 66, host: "example.com" },
      { t: "2026-12-18T15:00:02.000Z", src: "tab", ev: "chunk.request", tab: 66, chunk: 0 },
      { t: "2026-12-18T15:10:00.000Z", src: "bg", ev: "toggle", via: "popup", tab: 70 },
      { t: "2026-12-18T15:10:00.005Z", src: "bg", ev: "toggle.pdf", tab: 70, captured: false },
      { t: "2026-12-18T15:10:01.000Z", src: "bg", ev: "toggle", via: "popup", tab: 71 },
      { t: "2026-12-18T15:10:01.100Z", src: "tab", ev: "read.start", tab: 71, host: "arxiv.org" },
      { t: "2026-12-18T15:10:01.200Z", src: "tab", ev: "chunk.request", tab: 71, chunk: 0 },
      { t: "2026-12-18T15:10:02.000Z", src: "player", ev: "audio.play", key: 0 },
    ];
    const { listeners } = load({ settings: { debugLog: seeded } });
    const session = await ask(listeners, { type: "GET_LOG", scope: "session", tabId: 71 });
    assert.equal(session.ok, true);
    assert.ok(!session.text.includes("example.com"), `earlier session leaked:\n${session.text}`);
    assert.ok(!session.text.includes("tab=66"), `earlier tab leaked:\n${session.text}`);
    assert.ok(session.text.includes("toggle.pdf tab=70"), `missing PDF handoff:\n${session.text}`);
    assert.ok(session.text.includes("read.start tab=71 host=arxiv.org"), session.text);
    assert.ok(session.text.includes("audio.play key=0"), session.text);
  });
});

test("the toggle path in the debug log", async (t) => {
  const ask = (listeners, message) =>
    new Promise((resolve) => listeners.message(message, { tab: { id: 7 } }, resolve));

  await t.test("says the shortcut arrived, and why reading could not start", async () => {
    const { listeners } = load({
      inject: () => {
        throw new Error("Cannot access contents of the page");
      },
    });
    await listeners.command("toggle-kuzgun", { id: 7 });
    await settle();
    const { text } = await ask(listeners, { type: "GET_LOG" });
    assert.match(text, /toggle via=shortcut tab=7/);
    assert.match(text, /toggle\.fail tab=7 error="?Cannot access contents of the page/);
  });

  await t.test("names the menu when reading starts from it", async () => {
    const { listeners } = load();
    await listeners.contextMenu({ menuItemId: "kuzgun", selectionText: "" }, { id: 7 });
    await settle();
    const { text } = await ask(listeners, { type: "GET_LOG" });
    assert.match(text, /toggle via=menu tab=7/);
  });
});

test("a second tab starting to read takes the player over (000033)", async (t) => {
  const send = (listeners, message, tab) =>
    new Promise((resolve) => listeners.message(message, tab === undefined ? {} : { tab: { id: tab } }, resolve));
  const open = () => load({ offscreenExists: true, tabMessage: async () => undefined });

  await t.test("stops the player and tells the tab that was reading", async () => {
    const { calls, tabCalls, listeners } = open();
    await send(listeners, { type: "READING_STARTED" }, 7);
    calls.length = 0;
    await send(listeners, { type: "READING_STARTED" }, 9);
    await settle();
    assert.deepEqual(calls, ["offscreen:STOP", "tab:READING_MOVED"]);
    assert.deepEqual(tabCalls.at(-1), [7, "READING_MOVED"]);
  });

  await t.test("the first tab to read, or the same tab again, takes nothing over", async () => {
    const { calls, listeners } = open();
    await send(listeners, { type: "READING_STARTED" }, 7);
    await send(listeners, { type: "READING_STARTED" }, 7); // a reload, or a second read
    await settle();
    assert.deepEqual(calls, []);
  });

  await t.test("the tab that lost the player can no longer steer it", async () => {
    const { calls, listeners } = open();
    await send(listeners, { type: "READING_STARTED" }, 7);
    await send(listeners, { type: "READING_STARTED" }, 9);
    calls.length = 0;
    // Its own Stop on the way out would otherwise cut off the new tab.
    await send(listeners, { type: "STOP_AUDIO" }, 7);
    const play = await send(listeners, { type: "PLAY_AUDIO", key: 3, audio_base64: "a" }, 7);
    const resume = await send(listeners, { type: "RESUME_AUDIO" }, 7);
    await settle();
    assert.deepEqual(calls, []);
    assert.equal(play.moved, true);
    assert.equal(resume.resumed, false);
  });

  await t.test("the reading tab and the popup still can", async () => {
    const { calls, listeners } = open();
    await send(listeners, { type: "READING_STARTED" }, 7);
    await send(listeners, { type: "READING_STARTED" }, 9);
    calls.length = 0;
    await send(listeners, { type: "PLAY_AUDIO", key: 0, audio_base64: "a" }, 9);
    await send(listeners, { type: "PAUSE_AUDIO" }, 9);
    listeners.message({ type: "SET_AUDIO_SPEED", speed: 1.5 }, {}, () => {}); // the popup
    await settle();
    assert.deepEqual(calls, ["offscreen:PLAY", "offscreen:PAUSE", "offscreen:SET_SPEED"]);
  });

  await t.test("only closing the tab now reading tears the player down", async () => {
    let closed = 0;
    const { listeners, sandbox } = open();
    sandbox.chrome.offscreen.closeDocument = async () => closed++;
    await send(listeners, { type: "READING_STARTED" }, 7);
    await send(listeners, { type: "READING_STARTED" }, 9);
    await listeners.tabRemoved(7);
    assert.equal(closed, 0);
    await listeners.tabRemoved(9);
    assert.equal(closed, 1);
  });
});

test("popup Read button messages and optional browser API guards (000089)", async (t) => {
  const send = (listeners, message) =>
    new Promise((resolve) => listeners.message(message, {}, resolve));

  await t.test("loads cleanly without contextMenus or commands APIs (Firefox for Android)", async () => {
    const { listeners } = load({
      hasContextMenus: false,
      hasCommands: false,
      activeTabs: [{ id: 12 }],
    });
    assert.doesNotThrow(() => listeners.installed());
    assert.doesNotThrow(() => listeners.startup());
    const state = await send(listeners, { type: "GET_TAB_STATE" });
    assert.deepEqual({ ...state }, { ok: true, reading: false, tabId: 12 });
  });

  await t.test("GET_TAB_STATE reports active reading state from the active tab", async () => {
    const { listeners } = load({
      activeTabs: [{ id: 42 }],
      tabMessage: async (msg) =>
        msg.type === "GET_READING_STATE" ? { ok: true, active: true } : { ok: true },
    });
    const state = await send(listeners, { type: "GET_TAB_STATE" });
    assert.deepEqual({ ...state }, { ok: true, reading: true, tabId: 42 });
  });

  await t.test("TOGGLE_ACTIVE_TAB injects and starts reading on the active tab", async () => {
    let injected = false;
    const { calls, listeners } = load({
      activeTabs: [{ id: 15 }],
      inject: () => {
        injected = true;
      },
      tabMessage: async () => {
        if (!injected) throw new Error(NOT_FOUND);
        return { ok: true };
      },
    });
    const res = await send(listeners, { type: "TOGGLE_ACTIVE_TAB" });
    assert.deepEqual({ ...res }, { ok: true });
    assert.ok(calls.includes("executeScript:lib/textkit.js,lib/record.js,content.js"));
    const log = await send(listeners, { type: "GET_LOG" });
    assert.match(log.text, /toggle\b.*via=popup/);
  });

  await t.test("TOGGLE_ACTIVE_TAB returns a friendly error when the tab cannot be scripted", async () => {
    const { calls, listeners } = load({
      activeTabs: [{ id: 99 }],
      inject: () => {
        throw new Error("Cannot access a chrome:// URL");
      },
    });
    const res = await send(listeners, { type: "TOGGLE_ACTIVE_TAB" });
    assert.equal(res.ok, false);
    assert.equal(res.error, "Kuzgun can't read this page.");
    assert.ok(calls.includes("badge"));
  });
});

test("PDF tab detection and reader handoff (000108)", async (t) => {
  const send = (listeners, message) =>
    new Promise((resolve) => listeners.message(message, {}, resolve));

  await t.test("captures same-origin PDF bytes and opens pdf-reader.html with a one-time token", async () => {
    const { calls, createdTabs, listeners } = load({
      activeTabs: [{ id: 70 }],
      tabInfo: { 70: { id: 70, index: 2, url: "https://example.com/papers/demo.pdf", title: "Demo Paper" } },
      captureResult: { base64: "JVBERi0xLjQK", title: "Demo Paper" },
    });

    const res = await send(listeners, { type: "TOGGLE_ACTIVE_TAB" });
    assert.equal(res.ok, true);
    assert.equal(res.pdf, true);
    assert.ok(calls.includes("executeScript:func"));
    assert.equal(createdTabs.length, 1);
    assert.equal(createdTabs[0].index, 3);

    const opened = new URL(createdTabs[0].url);
    assert.equal(opened.pathname, "/pdf-reader.html");
    assert.equal(opened.searchParams.get("url"), "https://example.com/papers/demo.pdf");
    assert.equal(opened.searchParams.get("autoplay"), "1");
    const token = opened.searchParams.get("token");
    assert.ok(token);

    // One-time retrieval hands bytes to the reader tab and clears the stash.
    const first = await send(listeners, { type: "GET_PENDING_PDF", token });
    assert.equal(first.ok, true);
    assert.equal(first.base64, "JVBERi0xLjQK");
    const second = await send(listeners, { type: "GET_PENDING_PDF", token });
    assert.equal(second.ok, false);
  });

  await t.test("opens URL-only pdf-reader.html when PDF tab cannot be scripted (Firefox/Safari)", async () => {
    const { createdTabs, listeners } = load({
      activeTabs: [{ id: 71 }],
      tabInfo: { 71: { id: 71, index: 0, url: "https://arxiv.org/pdf/2401.12345", title: "arXiv" } },
      captureResult: () => {
        throw new Error("Missing host permission for PDF viewer");
      },
    });

    const res = await send(listeners, { type: "TOGGLE_ACTIVE_TAB" });
    assert.equal(res.ok, true);
    assert.equal(res.pdf, true);
    assert.equal(createdTabs.length, 1);
    const opened = new URL(createdTabs[0].url);
    assert.equal(opened.searchParams.get("token"), null);
    assert.equal(opened.searchParams.get("url"), "https://arxiv.org/pdf/2401.12345");
    assert.equal(opened.searchParams.get("autoplay"), "1");
  });

  await t.test("OPEN_PDF_READER opens the reader landing tab from the popup", async () => {
    const { createdTabs, listeners } = load();
    const res = await send(listeners, { type: "OPEN_PDF_READER" });
    assert.equal(res.ok, true);
    assert.equal(createdTabs.length, 1);
    assert.equal(createdTabs[0].url, "chrome-extension://stub/pdf-reader.html");
  });
});
