// Unit tests for engine/engine.mjs (000119): exercises the real browser-engine
// orchestration (WebGPU capability checks, R2 vs bundled offline loading,
// warmup failure disposal, ONNX exact-duration capture, synthetic heading
// periods, WebGPU context-lost recovery, and serialized synthesis queue).
//
// Bundles engine/engine.mjs (+ real speechkit.mjs and model-source.mjs) in
// memory with esbuild while replacing `kokoro-js` and `@huggingface/transformers`
// with controllable test doubles. That avoids loading native `onnxruntime-node`
// (which collides on libonnxruntime.so.1 across nested Linux node_modules) and
// `sharp`/`libvips`, keeping tests fast and OS-independent.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

const ROOT = path.join(__dirname, "..");

let buildSeq = 0;
let cachedBundleBase64 = null;

async function getEngineBundleBase64() {
  if (cachedBundleBase64) return cachedBundleBase64;
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, "engine", "engine.mjs")],
    bundle: true,
    format: "esm",
    write: false,
    platform: "neutral",
    mainFields: ["module", "main"],
    plugins: [
      {
        name: "stub-kokoro-and-transformers",
        setup(build) {
          build.onResolve({ filter: /^(kokoro-js|@huggingface\/transformers)$/ }, (args) => ({
            path: args.path,
            namespace: "kuzgun-test-stub",
          }));
          build.onLoad({ filter: /^kokoro-js$/, namespace: "kuzgun-test-stub" }, () => ({
            loader: "js",
            contents: `
              const stub = () => globalThis.__kuzgunEngineStub;
              export class TextSplitterStream {
                constructor() { this._parts = []; }
                push(t) { this._parts.push(t); }
                close() {}
                async *[Symbol.asyncIterator]() {
                  for (const p of this._parts) yield p;
                }
              }
              export class KokoroTTS {
                static from_pretrained(...args) {
                  return stub().fromPretrained(...args);
                }
                get voices() {
                  return stub().voicesTable;
                }
              }
            `,
          }));
          build.onLoad({ filter: /^@huggingface\/transformers$/, namespace: "kuzgun-test-stub" }, () => ({
            loader: "js",
            contents: `
              export const env = new Proxy({}, {
                get(_t, prop) { return globalThis.__kuzgunEngineStub.env[prop]; },
                set(_t, prop, val) { globalThis.__kuzgunEngineStub.env[prop] = val; return true; },
              });
            `,
          }));
        },
      },
    ],
  });
  cachedBundleBase64 = Buffer.from(result.outputFiles[0].text, "utf8").toString("base64");
  return cachedBundleBase64;
}

const DEFAULT_VOICES_TABLE = {
  af_heart: { name: "Heart", language: "en-us", gender: "Female" },
  af_bella: { name: "Bella", language: "en-us", gender: "Female" },
  bm_george: { name: "George", language: "en-gb", gender: "Male" },
  bf_emma: { name: "Emma", language: "en-gb", gender: "Female" },
};

async function loadFreshEngine(stubOverrides = {}) {
  const env = {
    useWasmCache: true,
    useBrowserCache: true,
    cacheKey: "transformers-cache",
    allowLocalModels: false,
    allowRemoteModels: true,
    localModelPath: "",
    remoteHost: "https://huggingface.co/",
    backends: {
      onnx: {
        wasm: { wasmPaths: null },
        webgpu: { device: { mock: true } },
      },
    },
  };
  const stub = {
    env,
    voicesTable: DEFAULT_VOICES_TABLE,
    fromPretrained: async () => makeFakeTts(),
    ...stubOverrides,
  };
  globalThis.__kuzgunEngineStub = stub;
  const b64 = await getEngineBundleBase64();
  const engine = await import(`data:text/javascript;base64,${b64}#case=${++buildSeq}`);
  return { engine, stub, env };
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
  const { engine } = await loadFreshEngine();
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
  let loadCalls = 0;
  const { engine } = await loadFreshEngine({
    fromPretrained: async () => {
      loadCalls++;
      throw new Error("must not load model to list voices");
    },
  });
  const list = engine.voices();
  assert.equal(loadCalls, 0);
  assert.ok(list.some((v) => v.id === "af_heart" && v.language === "en-us"));
  assert.ok(list.some((v) => v.id === "bm_george" && v.language === "en-gb"));
});

test("engine.mjs: configure() disables wasm cache and routes bundled offline vs R2 remote models", async () => {
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;

  try {
    // 1. Bundled offline model (macOS Safari, 000105): GET config.json succeeds -> phase "load" + "warmup", no remote.
    const bundledTts = makeFakeTts();
    let seenProgressCb = "unset";
    const { engine: engineBundled, env: envBundled } = await loadFreshEngine({
      fromPretrained: async (_model, opts) => {
        seenProgressCb = opts.progress_callback;
        return bundledTts;
      },
    });
    globalThis.fetch = async (url) => {
      if (String(url).includes("models/") && String(url).endsWith("/config.json")) {
        return { ok: true, json: async () => ({ model_type: "kokoro" }) };
      }
      return { ok: false };
    };

    engineBundled.configure("safari-web-extension://id/engine/ort/", "safari-web-extension://id/models/");
    assert.equal(envBundled.useWasmCache, false);
    assert.match(envBundled.backends.onnx.wasm.wasmPaths.wasm, /ort-wasm-simd-threaded\.asyncify\.wasm$/);

    const phases = [];
    await engineBundled.load((p) => phases.push(p));
    assert.equal(seenProgressCb, null, "bundled load must omit progress_callback for fast arrayBuffer path");
    assert.equal(envBundled.allowRemoteModels, false);
    assert.equal(envBundled.allowLocalModels, true);
    assert.deepEqual(phases, [
      { phase: "load", percent: 0 },
      { phase: "warmup", percent: 100 },
    ]);
    assert.equal(bundledTts.calls.generate.length, 1);
    assert.equal(bundledTts.calls.generate[0].text, "Ready.");

    // 2. Remote R2 model uncached: reports download percentages, then warmup, and drops legacy caches.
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
    const { engine: engineRemote, env: envRemote } = await loadFreshEngine({
      fromPretrained: async (_model, opts) => {
        opts.progress_callback?.({ status: "progress", file: "onnx/model.onnx", loaded: 50, total: 100 });
        opts.progress_callback?.({ status: "progress", file: "onnx/model.onnx", loaded: 100, total: 100 });
        return remoteTts;
      },
    });

    engineRemote.configure("chrome-extension://id/engine/ort/", null);
    const remotePhases = [];
    await engineRemote.load((p) => remotePhases.push(p));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(envRemote.allowRemoteModels, true);
    assert.equal(envRemote.remoteHost, "https://models.umutakin.com/");
    assert.deepEqual(remotePhases, [
      { phase: "download", percent: 50 },
      { phase: "download", percent: 100 },
      { phase: "warmup", percent: 100 },
    ]);
    assert.ok(deletedCacheUrls.some((u) => u.includes("huggingface.co")));
    assert.ok(deletedCacheUrls.some((u) => u.includes("Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model.onnx")));
  } finally {
    globalThis.fetch = origFetch;
    if (origCaches === undefined) delete globalThis.caches;
    else globalThis.caches = origCaches;
  }
});

test("engine.mjs: releases GPU session on warmup failure and retries cleanly on next call", async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false });
    const brokenTts = makeFakeTts({ failWarmup: new Error("WebGPU shader compile failed") });
    const healthyTts = makeFakeTts();
    let attempt = 0;
    const { engine, env } = await loadFreshEngine({
      fromPretrained: async () => (++attempt === 1 ? brokenTts : healthyTts),
    });
    engine.configure("chrome-extension://id/engine/ort/", null);

    await assert.rejects(() => engine.load(), /WebGPU shader compile failed/);
    assert.equal(brokenTts.calls.disposed, 1, "failed warmup must dispose model");
    assert.equal(brokenTts.calls.released, 1, "failed warmup must release ONNX sessions");
    assert.equal(env.backends.onnx.webgpu.device, undefined, "poisoned WebGPU device cleared");

    const loaded = await engine.load();
    assert.equal(loaded, healthyTts);
    assert.equal(attempt, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("engine.mjs: captures exact ONNX durations, handles heading punctuation, and recovers from WebGPU Context lost (000112)", async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false });

    // 1. Exact durations + synthetic heading period stripped from returned spans.
    const ttsExact = makeFakeTts({ withDurations: true });
    const { engine } = await loadFreshEngine({ fromPretrained: async () => ttsExact });
    engine.configure("chrome-extension://id/engine/ort/", null);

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
    const { engine: engineEst } = await loadFreshEngine({
      fromPretrained: async () => makeFakeTts({ withDurations: false }),
    });
    engineEst.configure("chrome-extension://id/engine/ort/", null);
    await engineEst.synthesize("Hello world.", "af_heart");
    assert.equal(engineEst.timingMode(), "est");

    // 3. WebGPU Context lost disposes poisoned session, reloads, and succeeds on retry.
    let loads = 0;
    const lostTts = makeFakeTts({
      streamBehavior: async function* () {
        throw new Error("WebGPU Context lost during inference");
      },
    });
    const freshTts = makeFakeTts({ withDurations: true });
    const { engine: engineRec } = await loadFreshEngine({
      fromPretrained: async () => (++loads === 1 ? lostTts : freshTts),
    });
    engineRec.configure("chrome-extension://id/engine/ort/", null);

    const recovered = await engineRec.synthesize("Hello world.", "af_heart");
    assert.equal(loads, 2, "must reload a fresh KokoroTTS after WebGPU context loss");
    assert.equal(lostTts.calls.disposed, 1, "poisoned session must be disposed");
    assert.equal(recovered.timestamps.length, 2);

    // 4. Non-WebGPU error does not dispose or retry.
    let errLoads = 0;
    const badVoiceTts = makeFakeTts({
      streamBehavior: async function* () {
        throw new Error("Unknown voice id");
      },
    });
    const { engine: engineErr } = await loadFreshEngine({
      fromPretrained: async () => {
        errLoads++;
        return badVoiceTts;
      },
    });
    engineErr.configure("chrome-extension://id/engine/ort/", null);
    await assert.rejects(() => engineErr.synthesize("Hello.", "zz_bad"), /Unknown voice id/);
    assert.equal(errLoads, 1);
    assert.equal(badVoiceTts.calls.disposed, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
