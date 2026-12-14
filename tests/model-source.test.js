// Tests for engine/model-source.mjs (000105): bundled offline Kokoro weights
// and voice URL rewriting for macOS Safari, plus clean fallback to Hugging Face
// downloads when models/ is absent (Chrome, Firefox, Edge).
const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../engine/model-source.mjs");

test("engine/model-source bundled offline model support (000105)", async (t) => {
  const {
    MODEL,
    applyBundledModelEnv,
    createBundledFetch,
    hasBundledModel,
    rewriteBundledUrl,
  } = await load();

  const MODELS_URL = "safari-web-extension://A1B2C3D4/models/";

  await t.test("hasBundledModel detects a valid bundled config.json", async () => {
    const seen = [];
    const okFetch = async (url) => {
      seen.push(url);
      return { ok: true, json: async () => ({ model_type: "kokoro" }) };
    };
    assert.equal(await hasBundledModel(MODELS_URL, MODEL, okFetch), true);
    assert.deepEqual(seen, [`${MODELS_URL}${MODEL}/config.json`]);
  });

  await t.test("hasBundledModel returns false when missing, rejecting, or non-JSON", async () => {
    assert.equal(await hasBundledModel(null, MODEL, async () => ({ ok: true })), false);
    assert.equal(
      await hasBundledModel(MODELS_URL, MODEL, async () => ({ ok: false, status: 404 })),
      false
    );
    assert.equal(
      await hasBundledModel(MODELS_URL, MODEL, async () => {
        throw new TypeError("Failed to fetch");
      }),
      false
    );
    assert.equal(
      await hasBundledModel(MODELS_URL, MODEL, async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      })),
      false
    );
  });

  await t.test("rewriteBundledUrl maps Hugging Face voice and model URLs to extension models/", () => {
    const voiceUrl = `https://huggingface.co/${MODEL}/resolve/main/voices/af_heart.bin`;
    assert.equal(
      rewriteBundledUrl(voiceUrl, MODELS_URL),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
    // Normalizes modelsBaseUrl without trailing slash
    assert.equal(
      rewriteBundledUrl(new URL(voiceUrl), "safari-web-extension://A1B2C3D4/models"),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
    // Accepts Request-like objects
    assert.equal(
      rewriteBundledUrl({ url: voiceUrl }, MODELS_URL),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
    // Leaves local server, extension URLs, and unrelated repos untouched
    assert.equal(rewriteBundledUrl("http://localhost:7860/api/tts", MODELS_URL), null);
    assert.equal(
      rewriteBundledUrl(`${MODELS_URL}${MODEL}/onnx/model.onnx`, MODELS_URL),
      null
    );
    assert.equal(
      rewriteBundledUrl("https://huggingface.co/other/repo/resolve/main/file.bin", MODELS_URL),
      null
    );
  });

  await t.test("createBundledFetch rewrites Kokoro voice fetches and forwards others", async () => {
    const calls = [];
    const baseFetch = async (input, init) => {
      calls.push({ url: typeof input === "string" ? input : input.url, init });
      return { ok: true };
    };
    const wrapped = createBundledFetch(baseFetch, MODELS_URL);

    await wrapped(`https://huggingface.co/${MODEL}/resolve/main/voices/bf_emma.bin`);
    await wrapped("http://localhost:7860/api/health", { method: "GET" });

    assert.deepEqual(calls, [
      { url: `${MODELS_URL}${MODEL}/voices/bf_emma.bin`, init: undefined },
      { url: "http://localhost:7860/api/health", init: { method: "GET" } },
    ]);
  });

  await t.test("applyBundledModelEnv switches transformers env offline and wraps fetch idempotently", async () => {
    const env = {
      allowLocalModels: false,
      allowRemoteModels: true,
      localModelPath: "/models/",
      useBrowserCache: true,
      remoteHost: "https://huggingface.co/",
    };
    const rawCalls = [];
    const fakeGlobal = {
      fetch: async (input) => {
        rawCalls.push(input);
        return { ok: true };
      },
    };

    assert.equal(applyBundledModelEnv(env, MODELS_URL, MODEL, fakeGlobal), true);
    assert.equal(env.allowLocalModels, true);
    assert.equal(env.allowRemoteModels, false);
    assert.equal(env.localModelPath, MODELS_URL);
    assert.equal(env.useBrowserCache, false);

    // Calling a second time with a different base URL replaces the wrapper rather
    // than nesting a second layer around it.
    const nextUrl = "safari-web-extension://SECOND/models/";
    assert.equal(applyBundledModelEnv(env, nextUrl, MODEL, fakeGlobal), true);
    await fakeGlobal.fetch(`https://huggingface.co/${MODEL}/resolve/main/voices/af_heart.bin`);

    assert.deepEqual(rawCalls, [`${nextUrl}${MODEL}/voices/af_heart.bin`]);
  });
});
