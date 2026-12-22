// Unit tests for engine/engine.mjs (000119): exercises the real browser-engine
// orchestration (WebGPU capability checks, R2 vs bundled offline loading,
// warmup failure disposal, ONNX exact-duration capture, synthetic heading
// periods, WebGPU context-lost recovery, and serialized synthesis queue) with
// KokoroTTS.from_pretrained stubbed so no 310MB weights or GPU are needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const ENGINE_URL = pathToFileURL(path.join(ROOT, "engine", "engine.mjs")).href;

let moduleCase = 0;
async function loadFreshEngine() {
  return import(`${ENGINE_URL}?case=${++moduleCase}`);
}

function makeFakeTts({
  vocab = { h: 1, "ə": 2, l: 3, o: 4, w: 5, "ɜ": 6, r: 7, d: 8, " ": 9, ".": 10 },
  withDurations = true,
  failWarmup = null,
  streamBehavior = null,
} = {}) {
  const calls = { generate: [], forward: [], stream: [], disposed: 0, released: 0 };
  const tts = {
    calls,
    tokenizer: {
      get_vocab: () => new Map(Object.entries(vocab)),
    },
    model: {
      sessions: {
        main: {
          release: async () => {
            calls.released++;
          },
        },
      },
      forward: async (inputs) => {
        calls.forward.push(inputs);
        if (!withDurations) return {};
        const len = inputs.input_ids.data.length;
        return {
          durations: { data: Float32Array.from({ length: len }, () => 4) },
        };
      },
    },
    dispose: async () => {
      calls.disposed++;
    },
    generate: async (text, opts) => {
      calls.generate.push({ text, opts });
      if (failWarmup) throw failWarmup;
      return { audio: new Float32Array(240), sampling_rate: 24000 };
    },
    stream: async function* (splitter, opts) {
      let full = "";
      for await (const piece of splitter) full += piece;
      calls.stream.push({ text: full, opts });
      if (streamBehavior) {
        yield* streamBehavior(full, opts, tts);
        return;
      }
      // Run instrumented model.forward so capture records inputIds + durations.
      await tts.model.forward({
        input_ids: { data: BigInt64Array.from([0n, 1n, 2n, 3n, 4n, 9n, 5n, 6n, 7n, 8n, 10n, 0n]) },
      });
      yield {
        text: full,
        phonemes: "həlo wɜrd.",
        audio: { audio: new Float32Array(2400), sampling_rate: 24000 },
      };
    },
  };
  return tts;
}

test("engine.mjs: supported() reports WebGPU availability and errors accurately", async () => {
  const engine = await loadFreshEngine();
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const setNavigator = (val) =>
    Object.defineProperty(globalThis, "navigator", { value: val, configurable: true, writable: true });

  try {
    setNavigator({});
    let res = await engine.supported();
    assert.equal(res.ok, false);
    assert.match(res.reason, /WebGPU is not available/);

    setNavigator({ gpu: { requestAdapter: async () => null } });
    res = await engine.supported();
    assert.equal(res.ok, false);
    assert.match(res.reason, /no usable GPU/);

    setNavigator({
      gpu: {
        requestAdapter: async () => {
          throw new Error("adapter blocked");
        },
      },
    });
    res = await engine.supported();
    assert.equal(res.ok, false);
    assert.match(res.reason, /adapter blocked/);

    setNavigator({ gpu: { requestAdapter: async () => ({ name: "mock-gpu" }) } });
    res = await engine.supported();
    assert.deepEqual(res, { ok: true });
  } finally {
    if (origDesc) Object.defineProperty(globalThis, "navigator", origDesc);
    else delete globalThis.navigator;
  }
});

test("engine.mjs: voices() lists Kokoro voices without triggering model load", async () => {
  const { KokoroTTS } = await import("kokoro-js");
  const engine = await loadFreshEngine();
  const origFromPretrained = KokoroTTS.from_pretrained;
  let loadCalls = 0;
  KokoroTTS.from_pretrained = async () => {
    loadCalls++;
    throw new Error("must not load model to list voices");
  };
  try {
    const list = engine.voices();
    assert.equal(loadCalls, 0);
    assert.ok(list.length >= 20, `expected >= 20 voices, got ${list.length}`);
    assert.ok(list.some((v) => v.id === "af_heart" && v.language === "en-us"));
    assert.ok(list.some((v) => v.id === "bm_george" && v.language === "en-gb"));
  } finally {
    KokoroTTS.from_pretrained = origFromPretrained;
  }
});

test("engine.mjs: configure() disables wasm cache and routes bundled offline vs R2 remote models", async () => {
  const { KokoroTTS } = await import("kokoro-js");
  const { env } = await import("@huggingface/transformers");
  const origFromPretrained = KokoroTTS.from_pretrained;
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const origBrowserCache = env.useBrowserCache;

  try {
    // 1. Bundled offline model (macOS Safari, 000105): GET config.json succeeds -> phase "load" + "warmup", no remote.
    const engineBundled = await loadFreshEngine();
    const bundledTts = makeFakeTts();
    let seenProgressCb = "unset";
    KokoroTTS.from_pretrained = async (_model, opts) => {
      seenProgressCb = opts.progress_callback;
      return bundledTts;
    };
    globalThis.fetch = async (url) => {
      if (String(url).includes("models/") && String(url).endsWith("/config.json")) {
        return { ok: true, json: async () => ({ model_type: "kokoro" }) };
      }
      return { ok: false };
    };

    engineBundled.configure("safari-web-extension://id/engine/ort/", "safari-web-extension://id/models/");
    assert.equal(env.useWasmCache, false);
    assert.match(env.backends.onnx.wasm.wasmPaths.wasm, /ort-wasm-simd-threaded\.asyncify\.wasm$/);

    const phases = [];
    await engineBundled.load((p) => phases.push(p));
    assert.equal(seenProgressCb, null, "bundled load must omit progress_callback for fast arrayBuffer path");
    assert.equal(env.allowRemoteModels, false);
    assert.equal(env.allowLocalModels, true);
    assert.deepEqual(phases, [
      { phase: "load", percent: 0 },
      { phase: "warmup", percent: 100 },
    ]);
    assert.equal(bundledTts.calls.generate.length, 1);
    assert.equal(bundledTts.calls.generate[0].text, "Ready.");

    // 2. Remote R2 model uncached: reports download percentages, then warmup, and drops legacy caches.
    env.useBrowserCache = true;
    const engineRemote = await loadFreshEngine();
    const remoteTts = makeFakeTts();
    const deletedCacheUrls = [];
    globalThis.fetch = async () => ({ ok: false });
    globalThis.caches = {
      open: async () => ({
        match: async () => undefined,
        delete: async (u) => {
          deletedCacheUrls.push(u);
          return true;
        },
      }),
    };
    KokoroTTS.from_pretrained = async (_model, opts) => {
      opts.progress_callback?.({ status: "progress", file: "onnx/model.onnx", loaded: 50, total: 100 });
      opts.progress_callback?.({ status: "progress", file: "onnx/model.onnx", loaded: 100, total: 100 });
      return remoteTts;
    };

    engineRemote.configure("chrome-extension://id/engine/ort/", null);
    const remotePhases = [];
    await engineRemote.load((p) => remotePhases.push(p));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(env.allowRemoteModels, true);
    assert.equal(env.remoteHost, "https://models.umutakin.com/");
    assert.deepEqual(remotePhases, [
      { phase: "download", percent: 50 },
      { phase: "download", percent: 100 },
      { phase: "warmup", percent: 100 },
    ]);
    assert.ok(deletedCacheUrls.some((u) => u.includes("huggingface.co")));
    assert.ok(deletedCacheUrls.some((u) => u.includes("Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model.onnx")));
  } finally {
    env.useBrowserCache = origBrowserCache;
    KokoroTTS.from_pretrained = origFromPretrained;
    globalThis.fetch = origFetch;
    if (origCaches === undefined) delete globalThis.caches;
    else globalThis.caches = origCaches;
  }
});

test("engine.mjs: releases GPU session on warmup failure and retries cleanly on next call", async () => {
  const { KokoroTTS } = await import("kokoro-js");
  const origFromPretrained = KokoroTTS.from_pretrained;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false });
    const engine = await loadFreshEngine();
    engine.configure("chrome-extension://id/engine/ort/", null);

    const brokenTts = makeFakeTts({ failWarmup: new Error("WebGPU shader compile failed") });
    const healthyTts = makeFakeTts();
    let attempt = 0;
    KokoroTTS.from_pretrained = async () => (++attempt === 1 ? brokenTts : healthyTts);

    await assert.rejects(() => engine.load(), /WebGPU shader compile failed/);
    assert.equal(brokenTts.calls.disposed, 1, "failed warmup must dispose model");
    assert.equal(brokenTts.calls.released, 1, "failed warmup must release ONNX sessions");

    const loaded = await engine.load();
    assert.equal(loaded, healthyTts);
    assert.equal(attempt, 2);
  } finally {
    KokoroTTS.from_pretrained = origFromPretrained;
    globalThis.fetch = origFetch;
  }
});

test("engine.mjs: captures exact ONNX durations, handles heading punctuation, and recovers from WebGPU Context lost (000112)", async () => {
  const { KokoroTTS } = await import("kokoro-js");
  const origFromPretrained = KokoroTTS.from_pretrained;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false });

    // 1. Exact durations + synthetic heading period stripped from returned spans.
    const engine = await loadFreshEngine();
    engine.configure("chrome-extension://id/engine/ort/", null);
    const ttsExact = makeFakeTts({ withDurations: true });
    KokoroTTS.from_pretrained = async () => ttsExact;

    const headingRes = await engine.synthesize("Hello world", "af_heart");
    assert.equal(ttsExact.calls.stream[0].text, "Hello world.", "heading without terminal punctuation gets synthetic period");
    assert.equal(engine.timingMode(), "exact");
    assert.equal(headingRes.sample_rate, 24000);
    assert.ok(headingRes.audio_base64.length > 0);
    assert.deepEqual(
      headingRes.timestamps.map((t) => [t.word, t.start_char, t.end_char]),
      [
        ["Hello", 0, 5],
        ["world", 6, 11],
      ]
    );

    // 2. Fallback to estimated timing when model.forward omits durations.
    const engineEst = await loadFreshEngine();
    engineEst.configure("chrome-extension://id/engine/ort/", null);
    KokoroTTS.from_pretrained = async () => makeFakeTts({ withDurations: false });
    await engineEst.synthesize("Hello world.", "af_heart");
    assert.equal(engineEst.timingMode(), "est");

    // 3. WebGPU Context lost disposes poisoned session, reloads, and succeeds on retry.
    const engineRec = await loadFreshEngine();
    engineRec.configure("chrome-extension://id/engine/ort/", null);
    let loads = 0;
    const lostTts = makeFakeTts({
      streamBehavior: async function* () {
        throw new Error("WebGPU Context lost during inference");
      },
    });
    const freshTts = makeFakeTts({ withDurations: true });
    KokoroTTS.from_pretrained = async () => (++loads === 1 ? lostTts : freshTts);

    const recovered = await engineRec.synthesize("Hello world.", "af_heart");
    assert.equal(loads, 2, "must reload a fresh KokoroTTS after WebGPU context loss");
    assert.equal(lostTts.calls.disposed, 1, "poisoned session must be disposed");
    assert.equal(recovered.timestamps.length, 2);

    // 4. Non-WebGPU error does not dispose or retry.
    const engineErr = await loadFreshEngine();
    engineErr.configure("chrome-extension://id/engine/ort/", null);
    let errLoads = 0;
    const badVoiceTts = makeFakeTts({
      streamBehavior: async function* () {
        throw new Error("Unknown voice id");
      },
    });
    KokoroTTS.from_pretrained = async () => {
      errLoads++;
      return badVoiceTts;
    };
    await assert.rejects(() => engineErr.synthesize("Hello.", "zz_bad"), /Unknown voice id/);
    assert.equal(errLoads, 1);
    assert.equal(badVoiceTts.calls.disposed, 0);
  } finally {
    KokoroTTS.from_pretrained = origFromPretrained;
    globalThis.fetch = origFetch;
  }
});
