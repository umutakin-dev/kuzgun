// Covers extension/offscreen.js — the audio player. Loads the real file under
// stubbed browser audio and drives its message handler.
//
// What matters here is the preload handshake: a chunk boundary used to spend
// two 1.8MB structured clones and a fresh decode, all of which could have
// happened while the previous chunk was still playing.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "extension", "offscreen.js"),
  "utf8"
);

function load({
  realInterval = false,
  playError = null,
  withWakeBuffer = false,
  asyncSuspend = false,
  stuckSuspended = false,
} = {}) {
  const events = [];
  const logs = [];
  const audios = [];
  const emitted = [];
  const wakeTriggers = [];
  let listener = null;
  let liveUrls = 0;
  let audioCtxCalls = [];
  let audioCtxInstance = null;

  class FakeAudioContext {
    constructor() {
      this.state = stuckSuspended ? "suspended" : "running";
      this.sampleRate = 48000;
      this.destination = { kind: "destination" };
      audioCtxInstance = this;
      audioCtxCalls.push("new");
      if (withWakeBuffer) {
        this.createBuffer = (channels, frames, rate) => ({ channels, frames, rate });
        this.createBufferSource = () => {
          const src = {
            buffer: null,
            onended: null,
            connect() {
              audioCtxCalls.push("wake:connect");
            },
            start() {
              audioCtxCalls.push("wake:start");
              wakeTriggers.push(() => src.onended && src.onended());
            },
          };
          return src;
        };
      }
    }
    createMediaElementSource(el) {
      audioCtxCalls.push("source");
      return {
        element: el,
        connect(dest) {
          audioCtxCalls.push(`connect:${dest.kind}`);
        },
      };
    }
    resume() {
      audioCtxCalls.push("resume");
      if (stuckSuspended) {
        return Promise.resolve();
      }
      this.state = "running";
      return Promise.resolve();
    }
    suspend() {
      audioCtxCalls.push("suspend");
      if (asyncSuspend) {
        return new Promise((resolve) => {
          setTimeout(() => {
            this.state = "suspended";
            audioCtxCalls.push("suspend:done");
            resolve();
          }, 15);
        });
      }
      this.state = "suspended";
      return Promise.resolve();
    }
  }

  class FakeAudio {
    constructor(url) {
      this.src = url || "";
      this.paused = true;
      this.currentTime = 0;
      this.duration = 30;
      this.readyState = 0;
      audios.push(this);
      events.push(`construct:${this.src}`);
    }
    load() {
      this.readyState = 1;
      events.push(`load:${this.src}`);
    }
    play() {
      if (playError) {
        events.push(`play-fail:${this.src}`);
        return Promise.reject(playError);
      }
      this.paused = false;
      events.push(`play:${this.src}`);
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    addEventListener(type, fn) {
      if (type === "loadedmetadata") fn();
    }
    removeEventListener() {}
  }

  const sandbox = {
    console,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    Uint8Array,
    Blob: class {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = opts?.type;
      }
    },
    URL: {
      createObjectURL: (blob) => `blob:${++liveUrls}-${blob.parts[0].length}`,
      revokeObjectURL: () => {
        liveUrls--;
      },
    },
    Audio: FakeAudio,
    AudioContext: FakeAudioContext,
    setInterval: realInterval ? setInterval : () => 1,
    clearInterval: realInterval ? clearInterval : () => {},
    setTimeout,
    clearTimeout,
    chrome: {
      runtime: {
        sendMessage: (m) => {
          if (m.type === "LOG") logs.push(m);
          else emitted.push(m);
          return events.push(`emit:${m.type}`);
        },
        onMessage: { addListener: (fn) => (listener = fn) },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "offscreen.js" });

  const send = (msg) =>
    new Promise((resolve) => {
      const returned = listener({ target: "offscreen", ...msg }, null, resolve);
      if (returned !== true) resolve(undefined);
    });

  return {
    send,
    events,
    logs,
    audios,
    emitted,
    audioCtxCalls,
    wakeTriggers,
    getAudioCtx: () => audioCtxInstance,
    liveUrls: () => liveUrls,
  };
}

const AUDIO_A = Buffer.from("chunk-a-audio-bytes").toString("base64");
const AUDIO_B = Buffer.from("chunk-b-audio-bytes-longer").toString("base64");

test("preloading the next chunk", async (t) => {
  await t.test("decodes into a Blob URL before it is needed without creating extra Audio elements", async () => {
    const { send, audios, liveUrls } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    assert.equal(liveUrls(), 2);
    assert.equal(audios.length, 1);
  });

  await t.test("reuses one shared Audio element wired through AudioContext across sentences (000099)", async () => {
    const { send, events, audios, audioCtxCalls } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });

    const before = events.length;
    const response = await send({ type: "PLAY", key: 1, speed: 1 });

    assert.equal(response.ok, true);
    assert.equal(response.usedPreload, true);
    assert.equal(audios.length, 1);
    assert.equal(audios[0].preservesPitch, true);
    assert.deepEqual(audioCtxCalls, ["new", "source", "connect:destination"]);
    assert.ok(
      !events.slice(before).some((e) => e.startsWith("construct:")),
      events.slice(before).join(" ")
    );

    await send({ type: "PAUSE" });
    await send({ type: "RESUME" });
    await send({ type: "STOP" });
    assert.deepEqual(audioCtxCalls.slice(-3), ["suspend", "resume", "suspend"]);
  });

  await t.test("asks for the audio when nothing is preloaded", async () => {
    const { send } = load();
    const response = await send({ type: "PLAY", key: 7, speed: 1 });
    assert.equal(response.needAudio, true);
  });

  await t.test("plays normally once the audio is resent", async () => {
    const { send } = load();
    await send({ type: "PLAY", key: 7, speed: 1 });
    const retry = await send({ type: "PLAY", key: 7, audio_base64: AUDIO_A, speed: 1 });
    assert.equal(retry.ok, true);
    assert.equal(retry.usedPreload, false);
  });

  await t.test("does not play a preload belonging to another chunk", async () => {
    const { send } = load();
    await send({ type: "PRELOAD", key: 5, audio_base64: AUDIO_B });
    const response = await send({ type: "PLAY", key: 9, speed: 1 });
    assert.equal(response.needAudio, true);
  });
});

test("object URL lifetime", async (t) => {
  await t.test("does not accumulate across chunks", async () => {
    const { send, liveUrls } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    for (let i = 1; i <= 5; i++) {
      await send({ type: "PRELOAD", key: i, audio_base64: AUDIO_B });
      await send({ type: "PLAY", key: i, speed: 1 });
    }
    assert.ok(liveUrls() <= 2, `${liveUrls()} live`);
  });

  await t.test("preloading a key again releases the copy it replaces", async () => {
    const { send, liveUrls } = load();
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    assert.equal(liveUrls(), 1);
  });

  await t.test("holds a bounded queue, dropping the furthest ahead (000059)", async () => {
    const { send, liveUrls } = load();
    for (let key = 1; key <= 12; key++) await send({ type: "PRELOAD", key, audio_base64: AUDIO_B });
    assert.equal(liveUrls(), 8);
  });

  await t.test("stop releases both the playing and the preloaded audio", async () => {
    const { send, liveUrls } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    await send({ type: "STOP" });
    assert.equal(liveUrls(), 0);
  });
});

test("resume", async (t) => {
  await t.test("reports nothing to resume when there is no audio", async () => {
    const { send } = load();
    const response = await send({ type: "RESUME" });
    assert.equal(response.resumed, false);
  });

  await t.test("resumes audio that is still loaded", async () => {
    const { send } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    const response = await send({ type: "RESUME" });
    assert.equal(response.resumed, true);
  });

  await t.test("replays from a saved position after the document was rebuilt", async () => {
    const { send } = load();
    const response = await send({
      type: "PLAY",
      key: 3,
      audio_base64: AUDIO_A,
      speed: 1.5,
      startAt: 12.5,
    });
    assert.equal(response.ok, true);
  });
});

test("the gap between sentences, in the debug log (000053)", async (t) => {
  const plays = (logs) => logs.filter((l) => l.ev === "audio.play");

  await t.test("the first sentence has no gap to report", async () => {
    const { send, logs } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    assert.equal(plays(logs)[0].gapMs, undefined);
  });

  await t.test("a sentence after one that ended reports the silence between them", async () => {
    const { send, logs, audios } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    audios.at(-1).onended();
    await send({ type: "PLAY", key: 1, audio_base64: AUDIO_B, speed: 1 });
    const gap = plays(logs)[1].gapMs;
    assert.equal(typeof gap, "number");
    assert.ok(gap >= 0 && gap < 1000, `${gap}ms`);
  });

  await t.test("a jump, with nothing just ended, reports none", async () => {
    const { send, logs } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PLAY", key: 5, audio_base64: AUDIO_B, speed: 1 });
    assert.equal(plays(logs)[1].gapMs, undefined);
  });
});

test("the player moves on by itself (000059)", async (t) => {
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  const waitGap = () => tick(180);
  const ended = (emitted) => emitted.filter((m) => m.type === "AUDIO_ENDED");

  await t.test("starts the preloaded next sentence after a brief breath when this one ends, then says so", async () => {
    const { send, audios, emitted, logs } = load();
    await send({ type: "PLAY", key: 4, audio_base64: AUDIO_A, speed: 1.5 });
    const firstSrc = audios[0].src;
    await send({ type: "PRELOAD", key: 5, audio_base64: AUDIO_B });
    audios[0].onended();
    assert.equal(audios.length, 1, "reuses the single shared audio element");
    assert.notEqual(audios[0].src, firstSrc, "switched to sentence 5 blob URL");
    assert.equal(audios[0].paused, true, "waits through the inter-sentence breath before playing");
    assert.deepEqual(ended(emitted).map((m) => [m.key, m.advancedTo]), [[4, 5]]);
    await waitGap();
    assert.equal(audios[0].paused, false, "sentence 5 did not start after breath");
    assert.equal(audios[0].playbackRate, 1.5, "the speed carries over");
    assert.equal(audios[0].defaultPlaybackRate, 1.5, "defaultPlaybackRate carries over");
    const play = logs.filter((l) => l.ev === "audio.play").at(-1);
    assert.equal(play.key, 5);
    assert.equal(play.advanced, true);
    assert.ok(typeof play.gapMs === "number" && play.gapMs >= 130, `expected >=130ms breath, got ${play.gapMs}`);
  });

  await t.test("pausing during the inter-sentence breath cancels playback and resume starts the queued sentence", async () => {
    const { send, audios } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    audios[0].onended();
    await send({ type: "PAUSE" });
    await waitGap();
    assert.equal(audios[0].paused, true, "paused breath must not start playing");
    const resumed = await send({ type: "RESUME" });
    assert.equal(resumed.resumed, true);
    assert.equal(audios[0].paused, false, "resume starts sentence 1");
  });

  await t.test("keeps going through a queue of several", async () => {
    const { send, audios, emitted } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    for (const key of [1, 2, 3]) await send({ type: "PRELOAD", key, audio_base64: AUDIO_B });
    for (let i = 0; i < 3; i++) {
      audios[0].onended();
      await waitGap();
    }
    assert.deepEqual(ended(emitted).map((m) => m.advancedTo), [1, 2, 3]);
  });

  await t.test("reports a plain end when the next sentence is not loaded", async () => {
    const { send, audios, emitted } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    const firstSrc = audios[0].src;
    await send({ type: "PRELOAD", key: 2, audio_base64: AUDIO_B }); // not the next one
    audios[0].onended();
    await tick();
    assert.deepEqual(ended(emitted).map((m) => [m.key, m.advancedTo]), [[0, undefined]]);
    assert.equal(audios[0].src, firstSrc, "sentence 2 must not start in place of 1");
  });

  await t.test("advances into nothing after a stop", async () => {
    const { send, audios, emitted } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    const first = audios[0];
    await send({ type: "STOP" });
    first.onended?.();
    await tick();
    assert.equal(ended(emitted).length, 0);
    assert.equal(audios[0].paused, true);
  });

  await t.test("uses a longer breath on paragraph breaks than within a paragraph (000116)", async () => {
    const { send, audios, logs } = load();
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B, paragraphBreak: true });
    audios[0].onended();
    await waitGap();
    assert.equal(audios[0].paused, true, "must still be pausing at 180ms on a paragraph break");
    await tick(240);
    assert.equal(audios[0].paused, false, "paragraph break should finish and start sentence 1");
    const play = logs.filter((l) => l.ev === "audio.play").at(-1);
    assert.equal(play.key, 1);
    assert.ok(play.gapMs >= 340, `expected >=340ms paragraph breath, got ${play.gapMs}`);
  });

  await t.test("tags each time report with its sentence and emits immediately on play (000116)", async () => {
    const { send, emitted } = load({ realInterval: true });
    await send({ type: "PLAY", key: 7, audio_base64: AUDIO_A, speed: 1 });
    const time = emitted.find((m) => m.type === "AUDIO_TIME");
    assert.ok(time, "expected immediate AUDIO_TIME on play start");
    assert.equal(time.key, 7);
    assert.equal(typeof time.sentAt, "number");
    await send({ type: "STOP" });
  });

  await t.test("marks NotAllowedError as autoplayBlocked so Safari can fall back to page AudioContext (000091)", async () => {
    const blockedErr = Object.assign(new Error("user gesture required"), { name: "NotAllowedError" });
    const { send } = load({ playError: blockedErr });
    const res = await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    assert.equal(res.ok, false);
    assert.equal(res.autoplayBlocked, true);

    const otherErr = Object.assign(new Error("decode failed"), { name: "NotSupportedError" });
    const { send: sendOther } = load({ playError: otherErr });
    const otherRes = await sendOther({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    assert.equal(otherRes.ok, false);
    assert.equal(otherRes.autoplayBlocked, false);
  });

  await t.test("primes a cold or resumed AudioContext before starting playback so opening words are not clipped", async () => {
    const { send, audios, audioCtxCalls, wakeTriggers } = load({ withWakeBuffer: true });
    const firstPlay = send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await tick();
    assert.equal(wakeTriggers.length, 1, "expected one silent wake buffer on cold start");
    assert.equal(audios[0].paused, true, "audio.play() must wait for wake buffer to finish");

    wakeTriggers.shift()();
    const res0 = await firstPlay;
    assert.equal(res0.ok, true);
    assert.equal(audios[0].paused, false);

    // Subsequent sentence while running does not re-prime.
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    const res1 = await send({ type: "PLAY", key: 1, speed: 1 });
    assert.equal(res1.ok, true);
    assert.equal(wakeTriggers.length, 0, "warm AudioContext must not add wake delay between sentences");

    // Pause suspends the AudioContext, so Resume primes again before audio.play().
    await send({ type: "PAUSE" });
    const resumePromise = send({ type: "RESUME" });
    await tick();
    assert.equal(wakeTriggers.length, 1, "expected wake buffer after suspended resume");
    assert.equal(audios[0].paused, true);
    wakeTriggers.shift()();
    const resumed = await resumePromise;
    assert.equal(resumed.resumed, true);
    assert.equal(audios[0].paused, false);
    assert.ok(audioCtxCalls.includes("wake:start"));
  });

  await t.test("awaits an in-flight async suspend() before resuming on immediate STOP -> PLAY jump", async () => {
    const { send, audios, audioCtxCalls, wakeTriggers, getAudioCtx } = load({
      withWakeBuffer: true,
      asyncSuspend: true,
    });
    const p0 = send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await tick();
    wakeTriggers.shift()();
    await p0;
    assert.equal(getAudioCtx().state, "running");

    // Simulate jump.selection: STOP triggers async suspend() and PLAY arrives
    // immediately on the same tick while AudioContext.state is still "running".
    await send({ type: "STOP" });
    assert.equal(getAudioCtx().state, "running", "suspend() has not settled yet");
    const p1 = send({ type: "PLAY", key: 1, audio_base64: AUDIO_B, speed: 1 });

    // Wait for async suspend() to settle; primeAudioContext must wait for it,
    // then call resume(), then run the wake buffer, leaving state === "running".
    await tick(30);
    assert.equal(getAudioCtx().state, "running", "AudioContext must be resumed after suspend settled");
    assert.equal(wakeTriggers.length, 1, "expected wake buffer after suspend+resume");
    wakeTriggers.shift()();
    const res1 = await p1;
    assert.equal(res1.ok, true);
    assert.equal(audios[0].paused, false);
    assert.equal(getAudioCtx().state, "running");
    assert.ok(
      audioCtxCalls.indexOf("suspend:done") < audioCtxCalls.indexOf("resume"),
      `resume must happen after suspend completes: ${audioCtxCalls.join(", ")}`
    );
  });

  await t.test("does not retry suspended AudioContext.resume() on every self-advance when resume fails", async () => {
    const { send, audios, audioCtxCalls, logs } = load({ stuckSuspended: true });
    await send({ type: "PLAY", key: 0, audio_base64: AUDIO_A, speed: 1 });
    await send({ type: "PRELOAD", key: 1, audio_base64: AUDIO_B });
    await send({ type: "PRELOAD", key: 2, audio_base64: AUDIO_A });
    const resumesAfterFirst = audioCtxCalls.filter((c) => c === "resume").length;
    assert.equal(resumesAfterFirst, 1, "expected only one resume attempt on cold start (no double defensive retry)");

    audios[0].onended();
    await waitGap();
    assert.equal(audios[0].paused, false);
    assert.equal(
      audioCtxCalls.filter((c) => c === "resume").length,
      1,
      "self-advance must not re-attempt a failing AudioContext.resume()"
    );
    const play1 = logs.filter((l) => l.ev === "audio.play").at(-1);
    assert.ok(play1.gapMs < 400, `expected normal breath gap without resume stall, got ${play1.gapMs}ms`);
  });
});
