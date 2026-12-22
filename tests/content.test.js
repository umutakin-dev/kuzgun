// Covers extension/content.js by running the real file in a jsdom page under a
// stubbed chrome API, as background.test.js does for its file. The files run as
// scripts in the page's context, so textkit's top-level ReadAloudText is
// visible to content.js just as it is in the browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const EXT = path.join(__dirname, "..", "extension");
const read = (f) => fs.readFileSync(path.join(EXT, f), "utf8");
const TEXTKIT = read("lib/textkit.js");
const RECORD = read("lib/record.js");
const CONTENT = read("content.js");

const tick = () => new Promise((r) => setTimeout(r, 0));

// Loads content.js into a page. `engine` is what the background's health check
// reports. TTS requests are left unanswered unless `tts` answers them, as they
// are while the browser engine is still downloading its model. `logs` collects
// the debug log lines the tab sends (000052). `health`, when given, answers
// each HEALTH_CHECK instead, so a test can change it between polls. Browser
// speech is recorded in `utterances`, `poll()` runs the toolbar's 15s health
// poll on demand, and `fastPoll()` its 2s one for while Kokoro is down (000070).
function loadPage({ engine = "server", tts, body = "<p>Some page text.</p>", settings = {}, health, url, playAudio, audioCtor, withoutSpeechSynthesis = false, withHighlights = false } = {}) {
  const dom = new JSDOM(`<!doctype html><body>${body}</body>`, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    ...(url ? { url } : {}),
  });
  const { window } = dom;
  const listeners = [];
  const sent = [];
  const logs = [];
  const messages = [];

  const store = { ...settings };
  window.chrome = {
    runtime: {
      id: "stub",
      lastError: undefined,
      onMessage: {
        addListener: (fn) => listeners.push(fn),
        removeListener: (fn) => listeners.splice(listeners.indexOf(fn), 1),
      },
      sendMessage: (msg, cb) => {
        sent.push(msg.type);
        messages.push(msg);
        if (msg.type === "LOG") logs.push(msg);
        if (msg.type === "HEALTH_CHECK") cb(health ? health() : { ok: true, engine, setting: "auto" });
        else if (msg.type === "TTS_REQUEST") {
          // A promise answers when it settles, so a test decides when each
          // sentence is ready.
          const answer = tts && tts(msg);
          if (answer && typeof answer.then === "function") answer.then(cb);
          else if (tts) cb(answer);
        }
        // The player answers a resume with whether it had anything to resume.
        else if (msg.type === "PLAY_AUDIO" && playAudio) cb(playAudio(msg));
        else if (msg.type === "RESUME_AUDIO") cb({ resumed: true });
        else cb({ ok: true });
      },
    },
    storage: {
      local: {
        get: async () => ({ ...store }),
        set: async (vals) => Object.assign(store, vals),
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
  };
  const utterances = [];
  if (!withoutSpeechSynthesis) {
    window.speechSynthesis = { cancel() {}, pause() {}, resume() {}, speak: (u) => utterances.push(u) };
    window.SpeechSynthesisUtterance =
      window.SpeechSynthesisUtterance ||
      function SpeechSynthesisUtterance(text) {
        this.text = text;
      };
  } else {
    delete window.speechSynthesis;
    delete window.SpeechSynthesisUtterance;
  }
  window.CSS = window.CSS || {};
  if (withHighlights) {
    window.Highlight = class FakeHighlight extends Set {};
    window.CSS.highlights = new Map();
  }
  if (audioCtor) {
    window.Audio = audioCtor;
    let blobSeq = 0;
    window.URL.createObjectURL = () => `blob:page-audio-${++blobSeq}`;
    window.URL.revokeObjectURL = () => {};
  }

  const polls = [];
  const fastPolls = [];
  const setIntervalReal = window.setInterval.bind(window);
  window.setInterval = (fn, ms, ...rest) => {
    if (ms === 15000) polls.push(fn);
    if (ms === 2000) fastPolls.push(fn);
    return setIntervalReal(fn, ms, ...rest);
  };

  // The toolbar's shadow root is closed; keep a handle to it.
  let shadow = null;
  const attach = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (init) {
    shadow = attach.call(this, init);
    return shadow;
  };

  const context = dom.getInternalVMContext();
  new vm.Script(TEXTKIT).runInContext(context);
  new vm.Script(RECORD).runInContext(context);
  new vm.Script(CONTENT).runInContext(context);

  return {
    window,
    sent,
    logs,
    messages,
    utterances,
    storage: store,
    poll: () => Promise.all(polls.map((fn) => fn())),
    fastPoll: () => Promise.all(fastPolls.map((fn) => fn())),
    click: (id) => shadow.getElementById(id).click(),
    toolbarEl: (id) => shadow?.getElementById(id),
    focused: () => shadow?.activeElement?.id,
    announced: () => shadow?.getElementById("announcer")?.textContent,
    dispatch: (msg, cb = () => {}) => listeners.slice().forEach((fn) => fn(msg, {}, cb)),
    engineLabel: () => shadow?.getElementById("engine")?.textContent,
    status: () => shadow?.getElementById("status")?.textContent,
    close: () => {
      window.__readAloudTeardown?.();
      window.close();
    },
  };
}

async function startReading(page) {
  page.dispatch({
    type: "TOGGLE_READ_ALOUD",
    selectedText: "A paragraph long enough to be read aloud by the extension.",
  });
  for (let i = 0; i < 5; i++) await tick();
}

test("the toolbar's engine label (000051)", async (t) => {
  await t.test("follows the browser engine once its model starts downloading", async () => {
    // The health check last saw the server; the popup has since switched to
    // this browser, so the next chunk goes to the browser engine.
    const page = loadPage({ engine: "server" });
    try {
      await startReading(page);
      assert.equal(page.engineLabel(), "Kokoro · server");
      assert.ok(page.sent.includes("TTS_REQUEST"), page.sent.join(" "));

      page.dispatch({ type: "ENGINE_PROGRESS", phase: "download", percent: 30 });

      assert.equal(page.engineLabel(), "Kokoro · browser");
      assert.equal(page.status(), "Downloading the voice model, one time only: 30%");
    } finally {
      page.close();
    }
  });

  await t.test("follows it while a cached model loads, too", async () => {
    const page = loadPage({ engine: "server" });
    try {
      await startReading(page);
      page.dispatch({ type: "ENGINE_PROGRESS", phase: "load" });
      assert.equal(page.engineLabel(), "Kokoro · browser");
    } finally {
      page.close();
    }
  });

  await t.test("progress before reading starts changes nothing", async () => {
    const page = loadPage({ engine: "server" });
    try {
      page.dispatch({ type: "ENGINE_PROGRESS", phase: "download", percent: 10 });
      assert.equal(page.engineLabel(), undefined);
    } finally {
      page.close();
    }
  });
});

test("the tab's debug log lines (000052)", async (t) => {
  const LONG =
    "A paragraph long enough to be read aloud by the extension, and long enough " +
    "that only a preview of it should ever reach the log.";
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: LONG });
    for (let i = 0; i < 5; i++) await tick();
  };
  const find = (page, ev) => page.logs.find((l) => l.ev === ev);

  await t.test("starting to read logs the session, by host only", async () => {
    const page = loadPage();
    try {
      await start(page);
      const started = find(page, "read.start");
      assert.ok(started, JSON.stringify(page.logs));
      assert.equal(started.src, "tab");
      assert.equal(started.chunks, 1);
      assert.equal(started.engine, "server");
      assert.equal(typeof started.host, "string");
      assert.ok(!("url" in started) && !("path" in started));
    } finally {
      page.close();
    }
  });

  await t.test("a chunk request carries its index and only a short preview", async () => {
    const page = loadPage();
    try {
      await start(page);
      const request = find(page, "chunk.request");
      assert.equal(request.chunk, 0);
      assert.equal(request.chars, LONG.length);
      assert.ok(request.text.length <= 41, request.text);
      assert.ok(LONG.startsWith(request.text.replace(/…$/, "")));
      assert.ok(!page.logs.some((l) => JSON.stringify(l).includes("only a preview of it")));
    } finally {
      page.close();
    }
  });

  await t.test("a failed synthesis logs the error and the retry", async () => {
    const page = loadPage({ tts: () => ({ ok: false, error: "engine exploded" }) });
    try {
      await start(page);
      for (let i = 0; i < 5; i++) await tick();
      assert.equal(find(page, "chunk.fail")?.error, "engine exploded");
      assert.equal(find(page, "chunk.error")?.chunk, 0);
      assert.ok(find(page, "chunk.retry"), JSON.stringify(page.logs.map((l) => l.ev)));
    } finally {
      page.close();
    }
  });

  await t.test("a ready chunk logs which engine made it and how long it took", async () => {
    const page = loadPage({
      tts: () => ({ ok: true, engine: "browser", data: { audio_base64: "AA", timestamps: [] } }),
    });
    try {
      await start(page);
      const ready = find(page, "chunk.ready");
      assert.equal(ready.engine, "browser");
      assert.equal(typeof ready.ms, "number");
      assert.deepEqual(
        [find(page, "engine.switch")?.from, find(page, "engine.switch")?.to],
        ["server", "browser"]
      );
    } finally {
      page.close();
    }
  });
});

test("reading a page sentence by sentence (000053)", async (t) => {
  // Three paragraphs, six sentences: indices 0-1, 2-3, 4-5.
  const TEXT = [
    "The first sentence is here. The second sentence follows it.",
    "The third sentence opens this one. The fourth sentence closes it.",
    "The fifth sentence begins the end. The sixth sentence is the last.",
  ].join("\n\n");

  const settle = async () => {
    for (let i = 0; i < 10; i++) await tick();
  };

  // TTS requests wait until the test answers them, one by one, in order.
  function deferredPage() {
    const pending = [];
    const page = loadPage({
      tts: (msg) =>
        new Promise((resolve) => {
          pending.push({
            text: msg.text,
            answer: () =>
              resolve({ ok: true, engine: "server", data: { audio_base64: `audio:${msg.text}`, timestamps: [] } }),
          });
        }),
    });
    const requested = () => page.messages.filter((m) => m.type === "TTS_REQUEST").map((m) => m.text);
    const plays = () => page.messages.filter((m) => m.type === "PLAY_AUDIO");
    const answerNext = async () => {
      pending.shift().answer();
      await settle();
    };
    const start = async () => {
      page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
      await settle();
    };
    return { page, pending, requested, plays, answerNext, start };
  }

  await t.test("asks for one sentence at a time, not a whole paragraph", async () => {
    const r = deferredPage();
    try {
      await r.start();
      assert.deepEqual(r.requested(), ["The first sentence is here."]);
    } finally {
      r.page.close();
    }
  });

  await t.test("starts playing as soon as the first sentence is ready", async () => {
    const r = deferredPage();
    try {
      await r.start();
      assert.equal(r.plays().length, 0);
      await r.answerNext();
      assert.equal(r.plays().length, 1);
      assert.equal(r.plays()[0].key, 0);
      // The next sentence is already on its way, and only that one.
      assert.equal(r.pending.length, 1);
      assert.match(r.pending[0].text, /second/);
    } finally {
      r.page.close();
    }
  });

  await t.test("synthesizes the whole page in the background, in order, one at a time", async () => {
    const r = deferredPage();
    try {
      await r.start();
      for (let i = 0; i < 6; i++) {
        assert.ok(r.pending.length <= 1, `${r.pending.length} requests in flight`);
        await r.answerNext();
      }
      assert.equal(r.pending.length, 0);
      assert.deepEqual(
        r.requested().map((text) => text.split(" ")[1]),
        ["first", "second", "third", "fourth", "fifth", "sixth"]
      );
      // Still on the first sentence: nothing has ended yet.
      assert.equal(r.plays().length, 1);
    } finally {
      r.page.close();
    }
  });

  await t.test("going back to a made sentence plays it with no synthesis", async () => {
    const r = deferredPage();
    try {
      await r.start();
      for (let i = 0; i < 6; i++) await r.answerNext();
      const before = r.requested().length;

      r.page.click("btn-next"); // paragraph 2, sentence 2
      await settle();
      r.page.click("btn-prev"); // at a paragraph start, so back to paragraph 1
      await settle();

      assert.equal(r.requested().length, before);
      const keys = r.plays().map((p) => p.key);
      assert.deepEqual(keys, [0, 2, 0]);
      // Not preloaded, so the audio travels with the play request.
      assert.equal(r.plays().at(-1).audio_base64, "audio:The first sentence is here.");
    } finally {
      r.page.close();
    }
  });

  await t.test("after a jump, makes the target first, then on to the end, then the gap", async () => {
    const r = deferredPage();
    try {
      await r.start();
      await r.answerNext(); // sentence 0 made and playing; 1 requested
      r.page.click("btn-next"); // to paragraph 2 (sentence 2) while 1 is in flight
      r.page.click("btn-next"); // and on to paragraph 3 (sentence 4)
      await settle();
      // The jump waits behind the one request already in flight, never more.
      assert.equal(r.pending.length, 1);
      assert.match(r.pending[0].text, /second/);
      for (let i = 0; i < 5; i++) await r.answerNext();
      assert.deepEqual(
        r.requested().map((text) => text.split(" ")[1]),
        ["first", "second", "fifth", "sixth", "third", "fourth"]
      );
      assert.equal(r.plays().at(-1).key, 4);
    } finally {
      r.page.close();
    }
  });

  await t.test("a jump while waiting does not let the old sentence play late", async () => {
    const r = deferredPage();
    try {
      await r.start(); // waiting on sentence 0
      r.page.click("btn-next"); // to sentence 2 before 0 is made
      await settle();
      for (let i = 0; i < 3; i++) await r.answerNext();
      assert.deepEqual(
        r.plays().map((p) => p.key),
        [2]
      );
    } finally {
      r.page.close();
    }
  });

  await t.test("plays on into the next sentence when one ends", async () => {
    const r = deferredPage();
    try {
      await r.start();
      await r.answerNext();
      await r.answerNext();
      r.page.dispatch({ type: "AUDIO_ENDED" });
      await settle();
      assert.deepEqual(
        r.plays().map((p) => p.key),
        [0, 1]
      );
      // Sentence 1 was preloaded while 0 played, so it goes without its audio.
      // The preload has to follow PLAY 0: the player drops any preload that is
      // not the sentence it is starting, and sent first, it was thrown away.
      const at = (type, key) => r.page.messages.findIndex((m) => m.type === type && m.key === key);
      assert.ok(at("PRELOAD_AUDIO", 1) > at("PLAY_AUDIO", 0), "preload sent before PLAY 0");
      assert.equal(r.plays()[1].audio_base64, undefined);
    } finally {
      r.page.close();
    }
  });

  await t.test("a failed sentence is not asked for again until playback tries it", async () => {
    let calls = 0;
    const page = loadPage({
      tts: () => {
        calls++;
        return { ok: false, error: "engine exploded" };
      },
    });
    try {
      page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
      await settle();
      // One failure, then the retry path after its 500ms delay; not a loop.
      assert.equal(calls, 1);
    } finally {
      page.close();
    }
  });
});

test("a jump survives the sentence in flight failing (000053)", async () => {
  const TEXT = [
    "The first sentence is here. The second sentence follows it.",
    "The third sentence opens this one. The fourth sentence closes it.",
  ].join("\n\n");
  const pending = [];
  const page = loadPage({
    tts: (msg) =>
      new Promise((resolve) => {
        pending.push({ text: msg.text, resolve });
      }),
  });
  const settle = async () => {
    for (let i = 0; i < 10; i++) await tick();
  };
  try {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    await settle();
    // Sentence 0 is in flight; jump to paragraph 2 (sentence 2) meanwhile.
    page.click("btn-next");
    await settle();
    pending.shift().resolve({ ok: false, error: "engine exploded" });
    await settle();
    // The target is still asked for, not left waiting behind a stalled loop.
    assert.equal(pending.length, 1);
    assert.match(pending[0].text, /third/);
  } finally {
    page.close();
  }
});

test("the next sentence is preloaded after the player starts this one (000053)", async () => {
  const TEXT = [
    "The first sentence is here. The second sentence follows it.",
    "The third sentence opens this one. The fourth sentence closes it.",
  ].join("\n\n");
  const page = loadPage({
    tts: (msg) => ({ ok: true, engine: "server", data: { audio_base64: `audio:${msg.text}`, timestamps: [] } }),
  });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  try {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    await settle();
    // Everything is made by now, as it is while reading well behind synthesis.
    page.click("btn-next"); // sentence 2, with 3 already made
    await settle();
    // The jump stopped the player, which dropped every preload; sentence 3
    // has to be sent again, and after PLAY 2, or starting 2 would drop it.
    const play2 = page.messages.findIndex((m) => m.type === "PLAY_AUDIO" && m.key === 2);
    const after = page.messages.slice(play2 + 1);
    assert.ok(play2 !== -1, "sentence 2 never played");
    assert.ok(after.some((m) => m.type === "PRELOAD_AUDIO" && m.key === 3), "3 not preloaded after PLAY 2");
  } finally {
    page.close();
  }
});

test("the tab follows the player when it moves on by itself (000059)", async (t) => {
  const TEXT = [
    "The first sentence is here. The second sentence follows it.",
    "The third sentence opens this one. The fourth sentence closes it.",
  ].join("\n\n");
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  const readyPage = () =>
    loadPage({
      tts: (msg) => ({ ok: true, engine: "server", data: { audio_base64: `audio:${msg.text}`, timestamps: [] } }),
    });
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    await settle();
  };
  const plays = (page) => page.messages.filter((m) => m.type === "PLAY_AUDIO").map((m) => m.key);

  await t.test("hands the player every made sentence just ahead, not only the next", async () => {
    const page = readyPage();
    try {
      await start(page);
      const preloaded = page.messages.filter((m) => m.type === "PRELOAD_AUDIO");
      assert.deepEqual([...new Set(preloaded.map((m) => m.key))].sort(), [1, 2, 3]);
      // Chunks 0 and 1 are in paragraph 0; chunk 2 begins paragraph 1; chunk 3 continues it (000116).
      assert.equal(preloaded.find((m) => m.key === 1)?.paragraphBreak, undefined);
      assert.equal(preloaded.find((m) => m.key === 2)?.paragraphBreak, true);
      assert.equal(preloaded.find((m) => m.key === 3)?.paragraphBreak, undefined);
    } finally {
      page.close();
    }
  });

  await t.test("sends no PLAY for a sentence the player already started", async () => {
    const page = readyPage();
    try {
      await start(page);
      page.dispatch({ type: "AUDIO_ENDED", key: 0, advancedTo: 1 });
      await settle();
      page.dispatch({ type: "AUDIO_ENDED", key: 1, advancedTo: 2 });
      await settle();
      assert.deepEqual(plays(page), [0]);
      const played = page.logs.filter((l) => l.ev === "chunk.played").map((l) => [l.chunk, l.outcome]);
      assert.deepEqual(played, [[0, "advanced"], [1, "advanced"]]);
      assert.match(page.status(), /\d+%/);
      assert.doesNotMatch(page.status(), /Paragraph/);
    } finally {
      page.close();
    }
  });

  await t.test("asks for the next one itself when the player could not advance", async () => {
    const page = readyPage();
    try {
      await start(page);
      page.dispatch({ type: "AUDIO_ENDED", key: 0 });
      await settle();
      assert.deepEqual(plays(page), [0, 1]);
    } finally {
      page.close();
    }
  });

  await t.test("ignores an end reported for a sentence it has moved away from", async () => {
    const page = readyPage();
    try {
      await start(page);
      page.click("btn-next"); // to sentence 2
      await settle();
      page.dispatch({ type: "AUDIO_ENDED", key: 0 }); // the old one, late
      await settle();
      assert.deepEqual(plays(page), [0, 2]);
    } finally {
      page.close();
    }
  });

  await t.test("paused as the player moved on: stays paused on the new sentence", async () => {
    const page = readyPage();
    try {
      await start(page);
      page.click("btn-play"); // pause
      await settle();
      page.dispatch({ type: "AUDIO_ENDED", key: 0, advancedTo: 1 });
      await settle();
      page.click("btn-play"); // resume
      await settle();
      assert.deepEqual(plays(page), [0], "resume must not start a sentence over");
      assert.ok(page.sent.includes("RESUME_AUDIO"), page.sent.join(" "));
    } finally {
      page.close();
    }
  });
});

test("leaving the page stops the audio (000056)", async (t) => {
  const settle = async () => {
    for (let i = 0; i < 10; i++) await tick();
  };
  const readyPage = () =>
    loadPage({ tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }) });

  await t.test("a reload or navigation stops reading and the player", async () => {
    const page = readyPage();
    try {
      await startReading(page);
      const before = page.sent.filter((s) => s === "STOP_AUDIO").length;
      page.window.dispatchEvent(new page.window.Event("pagehide"));
      await settle();
      assert.ok(page.sent.filter((s) => s === "STOP_AUDIO").length > before, page.sent.join(" "));
      assert.ok(page.logs.some((l) => l.ev === "page.leave"));
      assert.equal(page.window.document.getElementById("read-aloud-toolbar-host"), null, "the toolbar should be gone");
    } finally {
      page.close();
    }
  });

  await t.test("a jump to a #fragment on the same page does not", async () => {
    const page = readyPage();
    try {
      await startReading(page);
      const before = page.sent.filter((s) => s === "STOP_AUDIO").length;
      page.window.dispatchEvent(new page.window.HashChangeEvent("hashchange"));
      await settle();
      assert.equal(page.sent.filter((s) => s === "STOP_AUDIO").length, before);
      assert.ok(page.window.document.getElementById("read-aloud-toolbar-host"), "the toolbar should still be there");
    } finally {
      page.close();
    }
  });

  await t.test("leaving a page that is not being read sends nothing", async () => {
    const page = readyPage();
    try {
      page.window.dispatchEvent(new page.window.Event("pagehide"));
      await settle();
      assert.deepEqual(page.sent, []);
    } finally {
      page.close();
    }
  });
});

test("reading from the selected text (000039)", async (t) => {
  const BODY = `
    <nav><p>Home, the archive and the other places on this site.</p></nav>
    <p>The first sentence is here. The second sentence follows it.</p>
    <p>The third sentence opens this one. The fourth sentence closes it.</p>
    <form><textarea>A draft that is being typed, not read aloud at all.</textarea></form>`;
  const settle = async (ms = 0) => {
    for (let i = 0; i < 20; i++) await tick();
    if (ms) await new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 20; i++) await tick();
  };
  const open = (settings) =>
    loadPage({
      body: BODY,
      settings,
      tts: (msg) => ({ ok: true, engine: "server", data: { audio_base64: `audio:${msg.text}`, timestamps: [] } }),
    });
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await settle();
  };
  // Selects `length` characters starting `offset` into the text of the
  // paragraph containing `needle`, the way a reader's drag would.
  const select = async (page, needle, offset = 0, length = 5) => {
    const doc = page.window.document;
    const host = [...doc.querySelectorAll("p, textarea")].find((el) => el.textContent.includes(needle));
    const node = host.firstChild;
    const at = node.textContent.indexOf(needle) + offset;
    doc.getSelection().setBaseAndExtent(node, at, node, at + length);
    doc.dispatchEvent(new page.window.Event("selectionchange"));
    await settle(400);
  };
  const plays = (page) => page.messages.filter((m) => m.type === "PLAY_AUDIO").map((m) => m.key);

  await t.test("while playing, jumps to the sentence where the selection starts without clearing the selection (000116)", async () => {
    const page = open();
    try {
      await start(page);
      await select(page, "fourth", 4); // inside "The fourth sentence closes it."
      assert.deepEqual(plays(page), [0, 3]);
      assert.equal(page.logs.find((l) => l.ev === "jump.selection")?.chunk, 3);
      assert.equal(
        page.window.document.getSelection().isCollapsed,
        false,
        "browser selection must stay intact so users can still copy selected text"
      );
    } finally {
      page.close();
    }
  });

  await t.test("while paused, moves there and stays paused until Play", async () => {
    const page = open();
    try {
      await start(page);
      page.click("btn-play"); // pause
      await settle();
      await select(page, "The third");
      assert.deepEqual(plays(page), [0], "a paused reader must stay paused");
      assert.match(page.status(), /paused/);
      page.click("btn-play"); // play
      await settle();
      assert.deepEqual(plays(page), [0, 2]);
    } finally {
      page.close();
    }
  });

  await t.test("leaves a selection outside the read text alone", async () => {
    const page = open();
    try {
      await start(page);
      await select(page, "the archive");
      await select(page, "A draft");
      assert.deepEqual(plays(page), [0]);
    } finally {
      page.close();
    }
  });

  await t.test("does nothing when the setting is off", async () => {
    const page = open({ readFromSelection: false });
    try {
      await start(page);
      await select(page, "fourth");
      assert.deepEqual(plays(page), [0]);
    } finally {
      page.close();
    }
  });

  await t.test("does not jump again while the same selection is extended", async () => {
    const page = open();
    try {
      await start(page);
      await select(page, "The third", 0, 5);
      await select(page, "The third", 0, 20);
      assert.deepEqual(plays(page), [0, 2]);
    } finally {
      page.close();
    }
  });
});

test("the progress bar (000040)", async (t) => {
  // 27 + 31 + 34 + 30 = 122 characters, in two paragraphs.
  const TEXT = [
    "The first sentence is here. The second sentence follows it.",
    "The third sentence opens this one. The fourth sentence closes it.",
  ].join("\n\n");
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  // Every sentence lasts one second per character, so the page is 122s long.
  const open = (settings) =>
    loadPage({
      settings,
      tts: (msg) => ({
        ok: true,
        engine: "server",
        data: { audio_base64: "a", timestamps: [{ word: "x", start: 0, end: msg.text.length }] },
      }),
    });
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    await settle();
  };
  const plays = (page) => page.messages.filter((m) => m.type === "PLAY_AUDIO").map((m) => m.key);

  await t.test("is a slider over the paragraphs", async () => {
    const page = open();
    try {
      await start(page);
      const bar = page.toolbarEl("progress");
      assert.equal(bar.getAttribute("role"), "slider");
      assert.equal(bar.getAttribute("aria-valuemax"), "2");
      assert.equal(bar.getAttribute("aria-valuenow"), "1");
    } finally {
      page.close();
    }
  });

  await t.test("shades what is synthesized", async () => {
    const page = open();
    try {
      await start(page);
      await new Promise((r) => setTimeout(r, 300)); // the shade repaints on a short delay
      assert.match(page.toolbarEl("progress").style.background, /#585b70|rgb\(88, 91, 112\)/);
    } finally {
      page.close();
    }
  });

  await t.test("estimates the time left from measured durations", async () => {
    const page = open();
    try {
      await start(page);
      // 122 characters at 1 a second, none played yet (000061: no paragraph count).
      assert.equal(page.status(), "2 min left · 0%");
      assert.equal(page.toolbarEl("progress").getAttribute("aria-valuetext"), "2 min left · 0%");
    } finally {
      page.close();
    }
  });

  await t.test("shows the percent alone until some audio is measured", async () => {
    const page = loadPage({
      settings: { speed: 1 },
      tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }),
    });
    try {
      await start(page);
      assert.equal(page.status(), "0%");
    } finally {
      page.close();
    }
  });

  await t.test("dragging previews the time left and percent where it would land", async () => {
    const page = open();
    try {
      await start(page);
      const bar = page.toolbarEl("progress");
      bar.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 4 });
      bar.dispatchEvent(new page.window.MouseEvent("pointerdown", { clientX: 600, bubbles: true }));
      // Paragraph 2 starts at 58 of 122: 64 seconds left, 47% in.
      assert.equal(page.status(), "1 min left · 47%");
    } finally {
      page.close();
    }
  });

  await t.test("divides the estimate by the playback speed", async () => {
    const page = open({ speed: 2 });
    try {
      await start(page);
      assert.equal(page.status(), "1 min left · 0%"); // 122s at 2x
    } finally {
      page.close();
    }
  });

  await t.test("clicking the bar jumps to the nearest paragraph start", async () => {
    const page = open();
    try {
      await start(page);
      const bar = page.toolbarEl("progress");
      bar.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 4 });
      const at = (type, x) => bar.dispatchEvent(new page.window.MouseEvent(type, { clientX: x, bubbles: true }));
      at("pointerdown", 600); // past the middle: paragraph 2 starts at 58/122
      at("pointerup", 600);
      await settle();
      assert.deepEqual(plays(page), [0, 2]);
      assert.equal(page.logs.find((l) => l.ev === "jump.progress")?.paragraph, 1);
    } finally {
      page.close();
    }
  });

  await t.test("arrow keys move a paragraph, End goes to the last", async () => {
    const page = open();
    try {
      await start(page);
      const bar = page.toolbarEl("progress");
      bar.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await settle();
      bar.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      await settle();
      bar.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "End", bubbles: true }));
      await settle();
      assert.deepEqual(plays(page), [0, 2, 0, 2]);
    } finally {
      page.close();
    }
  });

  await t.test("scrubbing while paused moves there and stays paused", async () => {
    const page = open();
    try {
      await start(page);
      page.click("btn-play"); // pause
      await settle();
      page.toolbarEl("progress").dispatchEvent(
        new page.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
      );
      await settle();
      assert.deepEqual(plays(page), [0]);
      assert.equal(page.status(), "1 min left · 47% — paused");
    } finally {
      page.close();
    }
  });
});

// The engine is sent the spoken form, and the spans it returns are mapped
// back onto the page text before the record keeps them (000063).
test("Roman numerals are sent as numbers and highlighted as written", async () => {
  const answered = [];
  const page = loadPage({
    tts: (msg) => {
      const at = msg.text.indexOf("six");
      const data = {
        audio_base64: "audio",
        timestamps: [
          { word: "GTA", start: 0, end: 0.3, start_char: at - 4, end_char: at - 1 },
          { word: "six", start: 0.3, end: 0.6, start_char: at, end_char: at + 3 },
          { word: "soon", start: 0.6, end: 0.9, start_char: at + 4, end_char: at + 8 },
        ],
      };
      answered.push(data);
      return { ok: true, engine: "server", data };
    },
  });
  try {
    const text = "Waiting for GTA VI soon.";
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: text });
    for (let i = 0; i < 5; i++) await tick();
    const request = page.messages.find((m) => m.type === "TTS_REQUEST");
    assert.equal(request.text, "Waiting for GTA six soon.");
    const spans = answered[0].timestamps.map((s) => text.slice(s.start_char, s.end_char));
    assert.deepEqual(spans, ["GTA", "VI", "soon"]);
  } finally {
    page.close();
  }
});

// Without WebGPU and with no server, nothing was ever read: browser speech
// is opt-in (000018). Where Kokoro cannot run at all it reads with the system
// voice instead, and hands back to Kokoro when a server appears (000069).
test("a browser that can't run Kokoro reads with its own voice (000069)", async (t) => {
  const TEXT = "The first sentence is here. The second one follows it.";
  const noWebGPU = {
    ok: false,
    engine: "browser",
    setting: "auto",
    reason: "WebGPU is not available in this browser",
    noKokoro: true,
  };
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    for (let i = 0; i < 5; i++) await tick();
  };

  await t.test("reads with the system voice, and says why", async () => {
    const page = loadPage({ health: () => noWebGPU });
    try {
      await start(page);
      assert.deepEqual(page.utterances.map((u) => u.text), ["The first sentence is here."]);
      assert.ok(!page.sent.includes("TTS_REQUEST"));
      assert.equal(page.engineLabel(), "Browser TTS");
    } finally {
      page.close();
    }
  });

  await t.test("still waits when Kokoro may yet come (the engine not built)", async () => {
    const page = loadPage({ health: () => ({ ...noWebGPU, reason: "engine not built", noKokoro: false }) });
    try {
      await start(page);
      assert.equal(page.utterances.length, 0);
      assert.equal(page.engineLabel(), "No engine");
    } finally {
      page.close();
    }
  });

  await t.test("hands over to Kokoro at the next sentence once a server is up", async () => {
    let health = noWebGPU;
    const page = loadPage({ health: () => health });
    try {
      await start(page);
      assert.equal(page.utterances.length, 1);

      health = { ok: true, engine: "server", setting: "auto" };
      await page.poll();
      await tick();
      page.utterances[0].onend();
      for (let i = 0; i < 5; i++) await tick();

      assert.equal(page.utterances.length, 1, "no second system-voice sentence");
      const requests = page.messages.filter((m) => m.type === "TTS_REQUEST").map((m) => m.text);
      assert.ok(requests.includes("The second one follows it."), requests.join(" | "));
    } finally {
      page.close();
    }
  });
});

test("reading moved to another tab (000033)", async (t) => {
  const TEXT = "The first sentence is here. The second sentence follows it.";
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  const open = () =>
    loadPage({ tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }) });
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    await settle();
  };
  const plays = (page) => page.messages.filter((m) => m.type === "PLAY_AUDIO").map((m) => m.key);
  const host = (page) => page.window.document.getElementById("read-aloud-toolbar-host");

  await t.test("claims the player before its first sentence plays", async () => {
    const page = open();
    try {
      await start(page);
      const started = page.sent.indexOf("READING_STARTED");
      assert.ok(started !== -1 && started < page.sent.indexOf("PLAY_AUDIO"), page.sent.join(" "));
    } finally {
      page.close();
    }
  });

  await t.test("stops, and says why instead of claiming to play", async () => {
    const page = open();
    try {
      await start(page);
      page.dispatch({ type: "READING_MOVED" });
      await settle();
      assert.match(page.status(), /^Reading moved to another tab/);
      assert.ok(host(page), "the toolbar stays to say so");
      // jsdom does not apply the shadow root's styles, so check the class and
      // the rule it switches on: everything but the reason and Close hidden.
      assert.ok(page.toolbarEl("btn-play").closest(".toolbar").classList.contains("moved"));
      const rule = page.toolbarEl("btn-play").getRootNode().querySelector("style").textContent;
      const hidden = rule.match(/([^}]*)\{\s*display:\s*none;\s*\}/)[1];
      for (const part of ["#btn-play", "#btn-prev", "#btn-next", "#btn-stop", ".engine", ".progress", ".speed-group"]) {
        assert.ok(hidden.includes(`.toolbar.moved ${part}`), `${part} is hidden`);
      }
      assert.ok(!hidden.includes("btn-close"));
      assert.ok(page.logs.some((l) => l.ev === "read.moved"));
    } finally {
      page.close();
    }
  });

  await t.test("plays nothing more, even if a late event arrives", async () => {
    const page = open();
    try {
      await start(page);
      page.dispatch({ type: "READING_MOVED" });
      await settle();
      page.dispatch({ type: "AUDIO_ENDED", key: 0 });
      await page.poll();
      await settle();
      assert.deepEqual(plays(page), [0]);
    } finally {
      page.close();
    }
  });

  await t.test("Close removes the notice", async () => {
    const page = open();
    try {
      await start(page);
      page.dispatch({ type: "READING_MOVED" });
      await settle();
      page.click("btn-close");
      assert.equal(host(page), null);
    } finally {
      page.close();
    }
  });

  await t.test("reading here again replaces the notice with a working toolbar", async () => {
    const page = open();
    try {
      await start(page);
      page.dispatch({ type: "READING_MOVED" });
      await settle();
      await start(page);
      assert.equal(page.window.document.querySelectorAll("#read-aloud-toolbar-host").length, 1);
      assert.ok(!page.toolbarEl("btn-play").closest(".toolbar").classList.contains("moved"));
      assert.deepEqual(plays(page), [0, 0]);
    } finally {
      page.close();
    }
  });

  await t.test("a tab that is not reading ignores it", async () => {
    const page = open();
    try {
      page.dispatch({ type: "READING_MOVED" });
      await settle();
      assert.equal(host(page), null);
    } finally {
      page.close();
    }
  });
});

test("the toolbar without a mouse and with a screen reader (000038)", async (t) => {
  const TEXT = [
    "The first sentence is here. The second sentence follows it.",
    "The third sentence opens this one. The fourth sentence closes it.",
  ].join("\n\n");
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  // Announcements land a moment after they are made (see announce()).
  const heard = () => new Promise((r) => setTimeout(r, 80));
  const open = (opts = {}) =>
    loadPage({
      body: '<p>Some page text.</p><input id="field">',
      tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }),
      ...opts,
    });
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD", selectedText: TEXT });
    await settle();
  };
  const plays = (page) => page.messages.filter((m) => m.type === "PLAY_AUDIO").map((m) => m.key);
  const press = (page, el, key, type = "keydown") => {
    const event = new page.window.KeyboardEvent(type, { key, bubbles: true, cancelable: true, composed: true });
    el.dispatchEvent(event);
    return event;
  };

  await t.test("is a labelled region whose buttons are named in words", async () => {
    const page = open();
    try {
      await start(page);
      const region = page.toolbarEl("btn-play").closest("[role=region]");
      assert.equal(region?.getAttribute("aria-label"), "Kuzgun");
      const names = ["btn-prev", "btn-play", "btn-next", "btn-stop", "btn-close", "speed-slider"].map((id) =>
        page.toolbarEl(id).getAttribute("aria-label")
      );
      assert.deepEqual(names, ["Previous paragraph", "Play", "Next paragraph", "Stop", "Close Kuzgun", "Speed"]);
    } finally {
      page.close();
    }
  });

  await t.test("takes focus when it opens and gives it back when it closes", async () => {
    const page = open();
    try {
      const field = page.window.document.getElementById("field");
      field.focus();
      await start(page);
      assert.equal(page.focused(), "btn-play");
      press(page, page.toolbarEl("btn-play"), "Escape");
      assert.equal(page.window.document.activeElement, field);
      assert.equal(page.window.document.getElementById("read-aloud-toolbar-host"), null, "the toolbar closed");
    } finally {
      page.close();
    }
  });

  await t.test("leaves focus alone on close once the reader has moved into the page", async () => {
    const page = open();
    try {
      await start(page);
      const field = page.window.document.getElementById("field");
      field.focus();
      page.dispatch({ type: "TOGGLE_READ_ALOUD" }); // the shortcut, to stop
      await settle();
      assert.equal(page.window.document.activeElement, field);
    } finally {
      page.close();
    }
  });

  await t.test("play/pause says its state through aria-pressed", async () => {
    const page = open();
    try {
      await start(page);
      const play = page.toolbarEl("btn-play");
      assert.equal(play.getAttribute("aria-pressed"), "true");
      play.click();
      await settle();
      assert.equal(play.getAttribute("aria-pressed"), "false");
    } finally {
      page.close();
    }
  });

  await t.test("Space pauses and resumes from anywhere in the toolbar, and is announced", async () => {
    const page = open();
    try {
      await start(page);
      const prev = page.toolbarEl("btn-prev");
      const down = press(page, prev, " ");
      // Its keyup would press the focused button; that must not happen.
      const up = press(page, prev, " ", "keyup");
      await settle();
      assert.ok(down.defaultPrevented && up.defaultPrevented);
      assert.ok(page.sent.includes("PAUSE_AUDIO"), page.sent.join(" "));
      await heard();
      assert.equal(page.announced(), "Paused");

      press(page, prev, " ");
      await settle();
      assert.ok(page.sent.includes("RESUME_AUDIO"), page.sent.join(" "));
      await heard();
      assert.equal(page.announced(), "Playing");
      assert.deepEqual(plays(page), [0], "Space never pressed Previous");
    } finally {
      page.close();
    }
  });

  await t.test("the arrows move by paragraph", async () => {
    const page = open();
    try {
      await start(page);
      press(page, page.toolbarEl("btn-play"), "ArrowRight");
      await settle();
      press(page, page.toolbarEl("btn-play"), "ArrowRight"); // already on the last
      await settle();
      press(page, page.toolbarEl("btn-play"), "ArrowLeft"); // at its start: back one, as Prev does
      await settle();
      assert.deepEqual(plays(page), [0, 2, 0]);
    } finally {
      page.close();
    }
  });

  await t.test("+ and - step the speed and say it", async () => {
    const page = open({ settings: { speed: 1 } });
    try {
      await start(page);
      press(page, page.toolbarEl("btn-play"), "+");
      press(page, page.toolbarEl("btn-play"), "+");
      press(page, page.toolbarEl("btn-play"), "-");
      const speeds = page.messages.filter((m) => m.type === "SET_AUDIO_SPEED").map((m) => m.speed);
      assert.deepEqual(speeds, [1.1, 1.2, 1.1]);
      assert.equal(page.toolbarEl("speed-slider").getAttribute("aria-valuetext"), "1.1x");
      await heard();
      assert.equal(page.announced(), "Speed 1.1x");
    } finally {
      page.close();
    }
  });

  await t.test("the sliders keep their own arrows", async () => {
    const page = open({ settings: { speed: 1 } });
    try {
      await start(page);
      const event = press(page, page.toolbarEl("speed-slider"), "ArrowRight");
      await settle();
      assert.equal(event.defaultPrevented, false, "left to the slider");
      assert.deepEqual(plays(page), [0], "not a paragraph jump");
    } finally {
      page.close();
    }
  });

  await t.test("a key it uses is not seen by the page; one it does not use is", async () => {
    const page = open();
    try {
      await start(page);
      const seen = [];
      page.window.document.addEventListener("keydown", (e) => seen.push(e.key));
      press(page, page.toolbarEl("btn-play"), "ArrowRight");
      press(page, page.toolbarEl("btn-play"), "j");
      assert.deepEqual(seen, ["j"]);
    } finally {
      page.close();
    }
  });

  await t.test("keys typed into the page's own fields do nothing", async () => {
    const page = open();
    try {
      await start(page);
      const field = page.window.document.getElementById("field");
      field.focus();
      const event = press(page, field, " ");
      press(page, field, "ArrowRight");
      await settle();
      assert.equal(event.defaultPrevented, false);
      assert.ok(!page.sent.includes("PAUSE_AUDIO"));
      assert.deepEqual(plays(page), [0]);
    } finally {
      page.close();
    }
  });

  await t.test("the server going away is announced with what to do", async () => {
    const page = open({ health: () => ({ ok: false, engine: "server", setting: "server" }) });
    try {
      await start(page);
      await heard();
      assert.match(page.announced(), /^Waiting for the Kokoro server at /);
    } finally {
      page.close();
    }
  });

  await t.test("a working engine at the start is not announced over the reading", async () => {
    const page = open();
    try {
      await start(page);
      await heard();
      assert.equal(page.announced(), "");
    } finally {
      page.close();
    }
  });

  await t.test("the time left is never announced", async () => {
    const page = open();
    try {
      await start(page);
      page.dispatch({ type: "AUDIO_ENDED", key: 0 });
      await settle();
      await heard();
      assert.doesNotMatch(page.announced(), /left|%/);
    } finally {
      page.close();
    }
  });
});

// WCAG 2.2 1.4.3: text in the highlighted word against its background, which
// content.css now sets both of rather than leaving the page's text colour on
// a see-through yellow (000038).
test("the highlighted word's text contrasts with its background on any page", () => {
  const css = read("content.css");
  const rule = css.match(/::highlight\(read-aloud-word\)\s*{([^}]*)}/)[1];
  const hex = (name) => rule.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
  const bg = hex("background-color");
  const fg = hex("(?<!-)color");
  assert.ok(bg && fg, "both colours are solid, not inherited or translucent");
  const luminance = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(bg), luminance(fg)].sort((a, b) => b - a);
  assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${fg} on ${bg}`);
  assert.match(css, /forced-colors:\s*active/);
});

test("a server started while the toolbar waits is noticed within 2s (000070)", async (t) => {
  const down = { ok: false, engine: "server", setting: "server" };
  const up = { ok: true, engine: "server", setting: "server" };
  const healthChecks = (page) => page.sent.filter((type) => type === "HEALTH_CHECK").length;

  await t.test("the 2s poll resumes reading once the server answers", async () => {
    let health = down;
    const page = loadPage({ health: () => health });
    try {
      await startReading(page);
      assert.match(page.status(), /Waiting for the Kokoro server/);
      assert.ok(!page.sent.includes("TTS_REQUEST"));

      health = up;
      await page.fastPoll();
      for (let i = 0; i < 5; i++) await tick();

      assert.ok(page.sent.includes("TTS_REQUEST"), page.sent.join(" "));
    } finally {
      page.close();
    }
  });

  await t.test("the 2s poll stays quiet while the server is up", async () => {
    const page = loadPage({ health: () => up });
    try {
      await startReading(page);
      const before = healthChecks(page);
      await page.fastPoll();
      await page.fastPoll();
      assert.equal(healthChecks(page), before);
    } finally {
      page.close();
    }
  });

  await t.test("the 15s poll still runs while the server is up", async () => {
    const page = loadPage({ health: () => up });
    try {
      await startReading(page);
      const before = healthChecks(page);
      await page.poll();
      assert.equal(healthChecks(page), before + 1);
    } finally {
      page.close();
    }
  });
});

test("SPA navigation and mid-read DOM mutations (000034)", async (t) => {
  const BODY = [
    '<nav><p id="nav-note">Site navigation link bar.</p></nav>',
    '<article>',
    '<p id="p1">The first paragraph is long enough to read aloud here.</p>',
    '<p id="p2">The second paragraph is also long enough to read aloud.</p>',
    '</article>',
  ].join("");
  const settle = async () => {
    for (let i = 0; i < 15; i++) await tick();
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const readyPage = () =>
    loadPage({
      url: "https://example.com/article",
      body: BODY,
      tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }),
    });
  const start = async (page) => {
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await settle();
  };
  const indexBuilds = (page) => page.logs.filter((l) => l.ev === "index.build");

  await t.test("client-side SPA route change stops reading, while #fragment jumps do not", async () => {
    const page = readyPage();
    try {
      await start(page);
      assert.ok(page.window.document.getElementById("read-aloud-toolbar-host"));

      // Hash-only change on the same route keeps reading.
      page.window.history.pushState({}, "", "/article#section-2");
      page.window.dispatchEvent(new page.window.PopStateEvent("popstate"));
      await settle();
      assert.ok(page.window.document.getElementById("read-aloud-toolbar-host"), "hash jump keeps toolbar open");
      assert.ok(!page.logs.some((l) => l.ev === "page.navigate"));

      // Path change stops the session and the player.
      const stopsBefore = page.sent.filter((s) => s === "STOP_AUDIO").length;
      page.window.history.pushState({}, "", "/another-article");
      page.window.dispatchEvent(new page.window.PopStateEvent("popstate"));
      await settle();
      assert.equal(page.window.document.getElementById("read-aloud-toolbar-host"), null, "SPA nav closes toolbar");
      assert.ok(page.sent.filter((s) => s === "STOP_AUDIO").length > stopsBefore);
      assert.ok(page.logs.some((l) => l.ev === "page.navigate"));
    } finally {
      page.close();
    }
  });

  await t.test("material DOM replacement invalidates the index and rebuilds lazily without stopping", async () => {
    const page = readyPage();
    try {
      await start(page);
      assert.equal(indexBuilds(page).length, 1);
      assert.equal(indexBuilds(page)[0].reason, "first");

      // Replace p2 with a fresh node holding the exact same text (e.g. framework re-render).
      const doc = page.window.document;
      const oldP2 = doc.getElementById("p2");
      const freshP2 = doc.createElement("p");
      freshP2.id = "p2";
      freshP2.textContent = oldP2.textContent;
      oldP2.replaceWith(freshP2);

      // Wait past the 200ms debounce; reading continues uninterrupted.
      await wait(260);
      assert.ok(doc.getElementById("read-aloud-toolbar-host"), "toolbar stayed active");

      // Advancing to chunk 1 triggers a lazy rebuild with reason=mutation.
      page.dispatch({ type: "AUDIO_ENDED", key: 0 });
      await settle();
      const builds = indexBuilds(page);
      assert.equal(builds.length, 2, JSON.stringify(builds));
      assert.equal(builds[1].reason, "mutation");
    } finally {
      page.close();
    }
  });

  await t.test("trivial mutations (hover class, empty node, nav text) do not invalidate the index", async () => {
    const page = readyPage();
    try {
      await start(page);
      assert.equal(indexBuilds(page).length, 1);

      const doc = page.window.document;
      // Hover class on visible paragraph, empty image slot, and nav text change.
      doc.getElementById("p1").classList.add("hovered");
      const ad = doc.createElement("div");
      ad.appendChild(doc.createElement("img"));
      doc.querySelector("article").appendChild(ad);
      doc.getElementById("nav-note").textContent = "Updated nav text.";

      await wait(260);
      page.dispatch({ type: "AUDIO_ENDED", key: 0 });
      await settle();

      assert.equal(indexBuilds(page).length, 1, "no unnecessary index rebuild on trivial mutations");
    } finally {
      page.close();
    }
  });

  await t.test("disconnects observer and route listeners on stop", async () => {
    const page = readyPage();
    try {
      await start(page);
      page.click("btn-stop");
      await settle();
      const logsAfterStop = page.logs.length;

      page.window.document.getElementById("p1").textContent = "Mutated after stop.";
      page.window.history.pushState({}, "", "/post-stop");
      page.window.dispatchEvent(new page.window.PopStateEvent("popstate"));
      await wait(260);

      assert.equal(page.logs.length, logsAfterStop, "no logs after stop");
    } finally {
      page.close();
    }
  });
});

test("remember reading position across a reload (000035)", async (t) => {
  const URL = "https://example.com/long-article";
  const BODY = [
    "<article>",
    "<p>The first paragraph opens the article cleanly here.</p>",
    "<p>The second paragraph develops the main idea further.</p>",
    "<p>The third paragraph holds the memorable middle point.</p>",
    "<p>The fourth paragraph brings the whole article to a close.</p>",
    "</article>",
  ].join("");
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  const open = (opts = {}) =>
    loadPage({
      url: URL,
      body: BODY,
      tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }),
      ...opts,
    });
  const plays = (page) => page.messages.filter((m) => m.type === "PLAY_AUDIO").map((m) => m.key);

  await t.test("saves position on progress, offers Resume on reopen without forcing it, and jumps on click", async () => {
    let savedPositions;
    const first = open();
    try {
      first.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      // Jump to paragraph 3 (chunk 2) and stop (simulating reload/close).
      first.click("btn-next");
      await settle();
      first.click("btn-next");
      await settle();
      assert.ok(first.storage.readingPositions?.[URL], "position saved for URL");
      assert.equal(first.storage.readingPositions[URL].chunk, 2);
      savedPositions = first.storage.readingPositions;
    } finally {
      first.close();
    }

    // Reopen the same URL with the saved storage: starts at chunk 0, offers Resume.
    const second = open({ settings: { readingPositions: savedPositions } });
    try {
      second.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      assert.deepEqual(plays(second), [0], "resume is offered, not forced");
      const btn = second.toolbarEl("btn-resume");
      assert.equal(btn.hidden, false, "Resume button should be visible");
      assert.match(btn.textContent, /^Resume \d+%$/);

      // Clicking Resume jumps straight to chunk 2 and hides the button.
      btn.click();
      await settle();
      assert.deepEqual(plays(second), [0, 2]);
      assert.equal(btn.hidden, true, "Resume button hides once accepted");
    } finally {
      second.close();
    }
  });

  await t.test("matches by fingerprint if blocks were inserted above, and discards stale positions", async () => {
    const shifted = open({
      body: BODY.replace("<article>", "<article><p>An editor's note was added at the very top of the page.</p>"),
      settings: {
        readingPositions: {
          [URL]: {
            chunk: 2,
            paragraph: 2,
            fingerprint: "The third paragraph holds the memorable middle point.",
            percent: 50,
            savedAt: Date.now(),
          },
        },
      },
    });
    try {
      shifted.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      const btn = shifted.toolbarEl("btn-resume");
      assert.equal(btn.hidden, false, "found moved paragraph by fingerprint");
      btn.click();
      await settle();
      assert.deepEqual(plays(shifted), [0, 3], "jumped to shifted chunk 3");
    } finally {
      shifted.close();
    }

    const stale = open({
      settings: {
        readingPositions: {
          [URL]: {
            chunk: 2,
            paragraph: 2,
            fingerprint: "A completely different paragraph that no longer exists.",
            percent: 50,
            savedAt: Date.now(),
          },
        },
      },
    });
    try {
      stale.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      assert.equal(stale.toolbarEl("btn-resume").hidden, true, "stale position not offered");
      assert.equal(stale.storage.readingPositions?.[URL], undefined, "stale position discarded");
    } finally {
      stale.close();
    }
  });

  await t.test("expires old entries (>30 days) and clears position when finishing a document", async () => {
    const expired = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const page = open({
      settings: {
        readingPositions: {
          "https://example.com/ancient": {
            chunk: 3,
            paragraph: 3,
            fingerprint: "Ancient article text.",
            percent: 40,
            savedAt: expired,
          },
        },
      },
    });
    try {
      page.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      // Advance through chunks 0 -> 1 -> 2 -> 3 -> finish.
      page.dispatch({ type: "AUDIO_ENDED", key: 0 });
      await settle();
      assert.equal(page.storage.readingPositions?.["https://example.com/ancient"], undefined, "expired entry pruned");
      assert.equal(page.storage.readingPositions?.[URL]?.chunk, 1);

      page.dispatch({ type: "AUDIO_ENDED", key: 1 });
      await settle();
      page.dispatch({ type: "AUDIO_ENDED", key: 2 });
      await settle();
      page.dispatch({ type: "AUDIO_ENDED", key: 3 });
      await settle();

      assert.equal(page.storage.readingPositions?.[URL], undefined, "finishing clears saved position");
    } finally {
      page.close();
    }
  });
});

test("multi-language page detection and manual override (000043)", async (t) => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };

  await t.test("auto mode picks a matching voice from <html lang> and keeps non-Latin text intact", async () => {
    const page = loadPage({
      body: "<article><p>東京は日本の首都です。大阪も大きな都市です。</p></article>",
      tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }),
    });
    try {
      page.window.document.documentElement.setAttribute("lang", "ja");
      page.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      const req = page.messages.find((m) => m.type === "TTS_REQUEST");
      assert.ok(req, "sent TTS_REQUEST for Japanese page");
      assert.equal(req.voice, "jf_alpha");
      assert.equal(req.text, "東京は日本の首都です。");
    } finally {
      page.close();
    }
  });

  await t.test("manual language override wins over <html lang>", async () => {
    const page = loadPage({
      body: "<article><p>Une longue phrase en français pour tester le remplacement manuel.</p></article>",
      settings: { language: "es", voice: "af_heart" },
      tts: () => ({ ok: true, engine: "server", data: { audio_base64: "a", timestamps: [] } }),
    });
    try {
      page.window.document.documentElement.setAttribute("lang", "fr");
      page.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      const req = page.messages.find((m) => m.type === "TTS_REQUEST");
      assert.equal(req.voice, "ef_dora");
    } finally {
      page.close();
    }
  });
});

test("Safari page-side HTMLAudioElement player with pitch preservation (000091)", async (t) => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };

  function makeFakeAudio({ requireGesture = true } = {}) {
    const instances = [];
    const plays = [];
    let gestureGranted = !requireGesture;
    class FakeAudio {
      constructor() {
        this.src = "";
        this.paused = true;
        this.muted = false;
        this.currentTime = 0;
        this.readyState = 1;
        this.playbackRate = 1;
        this.preservesPitch = false;
        this.webkitPreservesPitch = false;
        this.onended = null;
        this.onerror = null;
        instances.push(this);
      }
      addEventListener(type, fn) {
        if (type === "loadedmetadata") fn();
      }
      play() {
        if (!gestureGranted) {
          const err = new Error("user gesture required");
          err.name = "NotAllowedError";
          return Promise.reject(err);
        }
        this.paused = false;
        plays.push({ src: this.src, rate: this.playbackRate, preservesPitch: this.preservesPitch, muted: this.muted });
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    }
    return { FakeAudio, instances, plays, grantGesture: () => { gestureGranted = true; } };
  }

  await t.test("holds cleanly on NotAllowedError, then reuses one pitch-preserved Audio element across play, pause, resume, speed, and advance", async () => {
    const fake = makeFakeAudio({ requireGesture: true });
    const wavB64 = Buffer.from("fake-wav-bytes").toString("base64");
    let playAudioCalls = 0;
    const page = loadPage({
      body: "<article><p>First sentence for Safari playback. Second sentence follows cleanly.</p></article>",
      tts: () => ({ ok: true, engine: "browser", data: { audio_base64: wavB64, timestamps: [] } }),
      playAudio: () => {
        playAudioCalls++;
        return { ok: false, error: "NotAllowedError", autoplayBlocked: true };
      },
      audioCtor: fake.FakeAudio,
    });
    try {
      page.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();

      assert.equal(playAudioCalls, 1, "tried background player once");
      assert.match(page.status(), /Click Play or press Space/i);
      assert.equal(fake.plays.length, 0, "did not play before gesture");

      // User clicks Play -> unlocks the single Audio element and plays sentence 0.
      fake.grantGesture();
      page.click("btn-play");
      await settle();

      assert.equal(fake.instances.length, 1, "reuses a single HTMLAudioElement");
      const el = fake.instances[0];
      assert.equal(el.preservesPitch, true, "preserves pitch at higher playbackRate");
      assert.equal(el.webkitPreservesPitch, true);
      assert.equal(el.paused, false);
      assert.equal(playAudioCalls, 1, "stayed on page player without calling background PLAY_AUDIO");

      // Speed slider changes playbackRate while keeping preservesPitch enabled.
      const slider = page.toolbarEl("speed-slider");
      slider.value = "2.0";
      slider.dispatchEvent(new page.window.Event("input"));
      assert.equal(el.playbackRate, 2.0);
      assert.equal(el.preservesPitch, true);

      // Pause and resume on the same element.
      page.click("btn-play");
      await settle();
      assert.equal(el.paused, true);

      page.click("btn-play");
      await settle();
      assert.equal(el.paused, false);
      assert.equal(fake.instances.length, 1, "still the exact same element");

      // Sentence 0 ends -> advances to sentence 1 on the same element.
      const prevSrc = el.src;
      el.onended();
      await settle();
      assert.notEqual(el.src, prevSrc, "loaded sentence 1 into the same element");
      assert.equal(el.paused, false);
      assert.equal(el.playbackRate, 2.0);
      assert.equal(playAudioCalls, 1, "never called background PLAY_AUDIO again");
    } finally {
      page.close();
    }
  });

  await t.test("clicking Resume offer while held for gesture resumes playback immediately", async () => {
    const fake = makeFakeAudio({ requireGesture: true });
    const wavB64 = Buffer.from("fake-wav-bytes").toString("base64");
    const pageUrl = "https://example.com/article";
    const page = loadPage({
      url: pageUrl,
      body: "<article><p>First sentence here. Second sentence is saved position.</p></article>",
      settings: {
        readingPositions: {
          [pageUrl]: {
            chunk: 1,
            paragraph: 0,
            fingerprint: "Second sentence is saved position.",
            percent: 50,
            savedAt: Date.now(),
          },
        },
      },
      tts: () => ({ ok: true, engine: "browser", data: { audio_base64: wavB64, timestamps: [] } }),
      playAudio: () => ({ ok: false, error: "NotAllowedError", autoplayBlocked: true }),
      audioCtor: fake.FakeAudio,
    });
    try {
      page.dispatch({ type: "TOGGLE_READ_ALOUD" });
      await settle();
      assert.match(page.status(), /Click Play or press Space/i);
      assert.equal(page.toolbarEl("btn-resume").hidden, false, "Resume offer button is visible");

      fake.grantGesture();
      page.click("btn-resume");
      await settle();

      assert.equal(fake.instances.length, 1);
      assert.equal(fake.instances[0].paused, false, "Resume button started playback immediately");
    } finally {
      page.close();
    }
  });
});

test("content script reports reading state on GET_READING_STATE (000089)", async () => {
  const page = loadPage({
    body: "<article><p>A sample paragraph long enough to read aloud.</p></article>",
    tts: () => ({ ok: true, engine: "server", data: { audio_base64: "QQ==", timestamps: [] } }),
    playAudio: () => ({ ok: true }),
  });
  const wait = async () => {
    for (let i = 0; i < 5; i++) await tick();
  };
  try {
    let reply = null;
    page.dispatch({ type: "GET_READING_STATE" }, (r) => (reply = r));
    assert.deepEqual({ ...reply }, { ok: true, active: false });

    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    reply = null;
    page.dispatch({ type: "GET_READING_STATE" }, (r) => (reply = r));
    assert.deepEqual({ ...reply }, { ok: true, active: true });

    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    reply = null;
    page.dispatch({ type: "GET_READING_STATE" }, (r) => (reply = r));
    assert.deepEqual({ ...reply }, { ok: true, active: false });
  } finally {
    page.close();
  }
});

test("content script works cleanly when Web Speech API is omitted (e.g. Opera on Linux, 000109)", async () => {
  const ttsCalls = [];
  const page = loadPage({
    body: "<article><p>First sentence for Kokoro.</p></article>",
    withoutSpeechSynthesis: true,
    tts: (msg) => {
      ttsCalls.push(msg.text);
      return { ok: true, engine: "server", data: { audio_base64: "QQ==", timestamps: [] } };
    },
    playAudio: () => ({ ok: true }),
  });
  const wait = async () => {
    for (let i = 0; i < 6; i++) await tick();
  };
  try {
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    assert.equal(ttsCalls.length, 1, "Kokoro synthesis runs even when speechSynthesis is undefined");
    assert.equal(page.engineLabel(), "Kokoro · server");
    assert.ok(page.sent.includes("PLAY_AUDIO"), "audio playback started");

    // Teardown also must not throw when speechSynthesis is absent.
    assert.doesNotThrow(() => page.window.__readAloudTeardown());
  } finally {
    page.close();
  }
});

test("content script waits cleanly with No engine when WebGPU, server, and speechSynthesis are all absent (000109)", async () => {
  const page = loadPage({
    body: "<article><p>Needs a server when nothing else is available.</p></article>",
    withoutSpeechSynthesis: true,
    health: () => ({ ok: false, engine: "browser", setting: "auto", reason: "no WebGPU", noKokoro: true }),
  });
  const wait = async () => {
    for (let i = 0; i < 6; i++) await tick();
  };
  try {
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    assert.equal(page.engineLabel(), "No engine");
    assert.match(page.status(), /no WebGPU/i);
  } finally {
    page.close();
  }
});

test("content script keys saved reading position by dataset.kuzgunDocKey when present (000108)", async () => {
  const page = loadPage({
    url: "https://example.com/pdf-reader.html?token=ephemeral-1",
    body: "<article><p>First sentence on page one. Second sentence on page two.</p></article>",
    tts: () => ({ ok: true, engine: "server", data: { audio_base64: "QQ==", timestamps: [] } }),
    playAudio: () => ({ ok: true }),
  });
  const wait = async () => {
    for (let i = 0; i < 6; i++) await tick();
  };
  try {
    page.window.document.documentElement.dataset.kuzgunDocKey = "pdf:file:paper.pdf:12345";
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    // Advance to chunk 1 so reading position is persisted under the custom PDF key.
    page.dispatch({ type: "AUDIO_ENDED", key: 0, advancedTo: 1 });
    await wait();
    assert.ok(
      page.storage.readingPositions?.["pdf:file:paper.pdf:12345"],
      "expected saved position under pdf:file:paper.pdf:12345"
    );
    assert.equal(page.storage.readingPositions["pdf:file:paper.pdf:12345"].chunk, 1);
  } finally {
    page.close();
  }
});

test("auto-scroll keeps highlights inside a central comfort band and notifies host readers", async () => {
  const page = loadPage({
    withHighlights: true,
    body: "<article><p>First sentence stays comfortably in the middle of the screen.</p><p>Second sentence drops near the bottom margin of the viewport.</p></article>",
    tts: (msg) => ({
      ok: true,
      engine: "server",
      data: {
        audio_base64: "QQ==",
        timestamps: msg.text.split(/\s+/).map((word, i) => ({
          word,
          start: i * 0.2,
          end: (i + 1) * 0.2,
        })),
      },
    }),
    playAudio: () => ({ ok: true }),
  });
  const wait = async () => {
    for (let i = 0; i < 6; i++) await tick();
  };
  try {
    const scrolls = [];
    const focusEvents = [];
    Object.defineProperty(page.window, "innerHeight", { value: 900, configurable: true });
    Object.defineProperty(page.window, "scrollY", { value: 200, configurable: true });
    page.window.scrollTo = (opts) => scrolls.push(opts);
    page.window.document.addEventListener("kuzgun:focus-range", (e) => focusEvents.push(e.detail.element));

    let mockTop = 400; // comfortably inside [144, 702]
    page.window.Range.prototype.getBoundingClientRect = () => ({
      top: mockTop,
      bottom: mockTop + 20,
      left: 50,
      right: 150,
      width: 100,
      height: 20,
    });

    const waitFrame = () => new Promise((r) => setTimeout(r, 25));
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    page.dispatch({ type: "AUDIO_TIME", key: 0, currentTime: 0.05 });
    await waitFrame();
    assert.ok(focusEvents.length > 0, "expected kuzgun:focus-range event on highlight");
    assert.equal(scrolls.length, 0, "must not scroll while highlight is in the middle comfort band");

    // Highlight nears the bottom edge (820 > 702): triggers one gentle scroll to ~36% height.
    mockTop = 820;
    page.dispatch({ type: "AUDIO_TIME", key: 0, currentTime: 0.25 });
    await waitFrame();
    assert.equal(scrolls.length, 1, "expected smooth scroll before highlight hits bottom");
    assert.equal(scrolls[0].behavior, "smooth");
    assert.ok(scrolls[0].top > 200, "expected downward scroll target");

    // Immediate next word inside cooldown does not spam scrollTo.
    page.dispatch({ type: "AUDIO_TIME", key: 0, currentTime: 0.45 });
    await waitFrame();
    assert.equal(scrolls.length, 1, "cooldown should prevent re-triggering during smooth scroll");
  } finally {
    page.close();
  }
});

test("sentence highlighting splits into per-page Ranges across a PDF page break", async () => {
  const page = loadPage({
    withHighlights: true,
    body:
      `<article>` +
        `<section class="pdf-page" data-page="1">` +
          `<div class="pdf-page-label" aria-hidden="true">Page 1</div>` +
          `<p data-kuzgun-continues="true"><span>The team uses GenAI as an </span></p>` +
          `<p class="pdf-block--nonprose" aria-hidden="true"><span>Footnote text that must never be highlighted.</span></p>` +
        `</section>` +
        `<section class="pdf-page" data-page="2">` +
          `<div class="pdf-page-label" aria-hidden="true">Page 2</div>` +
          `<p data-kuzgun-continued="true"><span>assistant for coding and testing.</span></p>` +
        `</section>` +
      `</article>`,
    tts: (msg) => ({
      ok: true,
      engine: "server",
      data: {
        audio_base64: "QQ==",
        timestamps: msg.text.split(/\s+/).map((word, i) => ({
          word,
          start: i * 0.2,
          end: (i + 1) * 0.2,
        })),
      },
    }),
    playAudio: () => ({ ok: true }),
  });
  const wait = async () => {
    for (let i = 0; i < 6; i++) await tick();
  };
  try {
    page.window.Range.prototype.getBoundingClientRect = () => ({
      top: 300,
      bottom: 320,
      left: 50,
      right: 150,
      width: 100,
      height: 20,
    });
    const waitFrame = () => new Promise((r) => setTimeout(r, 25));
    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();
    page.dispatch({ type: "AUDIO_TIME", key: 0, currentTime: 0.05 });
    await waitFrame();

    const sentRanges = [...page.window.CSS.highlights.get("read-aloud-sentence")];
    assert.equal(sentRanges.length, 2, "expected one sentence Range per PDF page");
    assert.equal(sentRanges[0].toString(), "The team uses GenAI as an");
    assert.equal(sentRanges[1].toString(), "assistant for coding and testing.");
  } finally {
    page.close();
  }
});

test("jumping over unvisited chunks to a duplicate sentence highlights the second occurrence", async () => {
  const repeated = "We then discuss the open questions that this vision raises.";
  const page = loadPage({
    withHighlights: true,
    body:
      `<article>` +
        `<p>Opening title sentence for the document.</p>` +
        `<p id="first-copy">Abstract context here. ${repeated}</p>` +
        `<p>Middle body paragraph between the two copies.</p>` +
        `<p id="second-copy">Section summary here. ${repeated}</p>` +
      `</article>`,
    tts: (msg) => ({
      ok: true,
      engine: "server",
      data: {
        audio_base64: "QQ==",
        timestamps: msg.text.split(/\s+/).map((word, i) => ({
          word,
          start: i * 0.2,
          end: (i + 1) * 0.2,
        })),
      },
    }),
    playAudio: () => ({ ok: true }),
  });
  const wait = async (ms = 0) => {
    for (let i = 0; i < 8; i++) await tick();
    if (ms) await new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 8; i++) await tick();
  };
  try {
    page.window.Range.prototype.getBoundingClientRect = () => ({
      top: 300,
      bottom: 320,
      left: 50,
      right: 150,
      width: 100,
      height: 20,
    });
    const waitFrame = () => new Promise((r) => setTimeout(r, 25));

    page.dispatch({ type: "TOGGLE_READ_ALOUD" });
    await wait();

    // Jump directly from chunk 0 to "We" inside the SECOND copy (#second-copy).
    const doc = page.window.document;
    const secondP = doc.getElementById("second-copy");
    const node = secondP.firstChild;
    const at = node.textContent.indexOf("We");
    doc.getSelection().setBaseAndExtent(node, at, node, at + 2);
    doc.dispatchEvent(new page.window.Event("selectionchange"));
    await wait(400);

    const jumpedChunk = page.logs.find((l) => l.ev === "jump.selection")?.chunk;
    assert.equal(jumpedChunk, 5, "expected jump to second occurrence (chunk 5)");

    page.dispatch({ type: "AUDIO_TIME", key: 5, currentTime: 0.05 });
    await waitFrame();

    const wordRanges = [...page.window.CSS.highlights.get("read-aloud-word")];
    assert.equal(wordRanges.length, 1);
    assert.equal(
      wordRanges[0].startContainer.parentElement.id,
      "second-copy",
      "highlight must land on #second-copy, not #first-copy"
    );
  } finally {
    page.close();
  }
});
