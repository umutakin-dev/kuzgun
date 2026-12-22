// Tests for engine/model-source.mjs (000105, 000106):
// - Bundled offline Kokoro weights + voice URL rewriting for macOS Safari.
// - Self-hosted Cloudflare R2 mirror (models.umutakin.com) for Chrome,
//   Firefox, Edge, and Brave so zero requests hit huggingface.co.
const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../engine/model-source.mjs");

test("engine/model-source bundled and R2 model loading (000105, 000106)", async (t) => {
  const {
    HF_REMOTE_HOST,
    LEGACY_MODEL,
    MODEL,
    REMOTE_MODEL_HOST,
    applyBundledModelEnv,
    applyRemoteModelEnv,
    createBundledFetch,
    createRemoteFetch,
    hasBundledModel,
    rewriteBundledUrl,
    rewriteRemoteUrl,
  } = await load();

  const MODELS_URL = "safari-web-extension://A1B2C3D4/models/";

  await t.test("defaults to timestamped model on models.umutakin.com", () => {
    assert.equal(MODEL, "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped");
    assert.equal(LEGACY_MODEL, "onnx-community/Kokoro-82M-v1.0-ONNX");
    assert.equal(REMOTE_MODEL_HOST, "https://models.umutakin.com/");
    assert.equal(HF_REMOTE_HOST, "https://huggingface.co/");
  });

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

  await t.test("rewriteBundledUrl maps Hugging Face voice and model URLs (including kokoro-js legacy prefix) to extension models/", () => {
    const voiceUrl = `https://huggingface.co/${MODEL}/resolve/main/voices/af_heart.bin`;
    const legacyVoiceUrl = `https://huggingface.co/${LEGACY_MODEL}/resolve/main/voices/af_heart.bin`;
    assert.equal(
      rewriteBundledUrl(voiceUrl, MODELS_URL),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
    assert.equal(
      rewriteBundledUrl(legacyVoiceUrl, MODELS_URL),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
    assert.equal(
      rewriteBundledUrl(new URL(voiceUrl), "safari-web-extension://A1B2C3D4/models"),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
    assert.equal(
      rewriteBundledUrl({ url: voiceUrl }, MODELS_URL),
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`
    );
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

  await t.test("rewriteRemoteUrl maps hardcoded Hugging Face voice URLs (including kokoro-js legacy prefix) to models.umutakin.com", () => {
    const voiceUrl = `https://huggingface.co/${MODEL}/resolve/main/voices/af_heart.bin`;
    const legacyVoiceUrl = `https://huggingface.co/${LEGACY_MODEL}/resolve/main/voices/af_heart.bin`;
    assert.equal(
      rewriteRemoteUrl(voiceUrl, REMOTE_MODEL_HOST),
      `https://models.umutakin.com/${MODEL}/resolve/main/voices/af_heart.bin`
    );
    assert.equal(
      rewriteRemoteUrl(legacyVoiceUrl, REMOTE_MODEL_HOST),
      `https://models.umutakin.com/${MODEL}/resolve/main/voices/af_heart.bin`
    );
    assert.equal(
      rewriteRemoteUrl(new URL(voiceUrl), "https://models.umutakin.com"),
      `https://models.umutakin.com/${MODEL}/resolve/main/voices/af_heart.bin`
    );
    assert.equal(
      rewriteRemoteUrl(`https://models.umutakin.com/${MODEL}/resolve/main/onnx/model.onnx`),
      null
    );
    assert.equal(rewriteRemoteUrl("http://localhost:7860/api/tts"), null);
    assert.equal(
      rewriteRemoteUrl("https://huggingface.co/other/repo/resolve/main/file.bin"),
      null
    );
  });

  await t.test("createBundledFetch and createRemoteFetch rewrite matching URLs and forward others", async () => {
    const bundledCalls = [];
    const bundledFetch = createBundledFetch(
      async (input, init) => {
        bundledCalls.push({ url: typeof input === "string" ? input : input.url, init });
        return { ok: true };
      },
      MODELS_URL
    );
    await bundledFetch(`https://huggingface.co/${MODEL}/resolve/main/voices/bf_emma.bin`);
    await bundledFetch("http://localhost:7860/api/health", { method: "GET" });
    assert.deepEqual(bundledCalls, [
      { url: `${MODELS_URL}${MODEL}/voices/bf_emma.bin`, init: undefined },
      { url: "http://localhost:7860/api/health", init: { method: "GET" } },
    ]);

    const remoteCalls = [];
    const remoteFetch = createRemoteFetch(
      async (input, init) => {
        remoteCalls.push({ url: typeof input === "string" ? input : input.url, init });
        return { ok: true };
      },
      REMOTE_MODEL_HOST
    );
    await remoteFetch(`https://huggingface.co/${MODEL}/resolve/main/voices/am_george.bin`);
    await remoteFetch("http://localhost:7860/api/health", { method: "GET" });
    assert.deepEqual(remoteCalls, [
      {
        url: `https://models.umutakin.com/${MODEL}/resolve/main/voices/am_george.bin`,
        init: undefined,
      },
      { url: "http://localhost:7860/api/health", init: { method: "GET" } },
    ]);
  });

  await t.test("applyBundledModelEnv and applyRemoteModelEnv configure env and wrap fetch idempotently", async () => {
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

    // Remote R2 mode (Chrome, Firefox, Edge, Brave): zero huggingface.co traffic.
    assert.equal(applyRemoteModelEnv(env, REMOTE_MODEL_HOST, MODEL, fakeGlobal), true);
    assert.equal(env.allowLocalModels, false);
    assert.equal(env.allowRemoteModels, true);
    assert.equal(env.remoteHost, "https://models.umutakin.com/");
    await fakeGlobal.fetch(`https://huggingface.co/${MODEL}/resolve/main/voices/af_heart.bin`);

    // Switching to bundled mode replaces the wrapper cleanly without nesting.
    assert.equal(applyBundledModelEnv(env, MODELS_URL, MODEL, fakeGlobal), true);
    assert.equal(env.allowLocalModels, true);
    assert.equal(env.allowRemoteModels, false);
    assert.equal(env.localModelPath, MODELS_URL);
    assert.equal(env.useBrowserCache, false);
    await fakeGlobal.fetch(`https://huggingface.co/${MODEL}/resolve/main/voices/af_heart.bin`);

    assert.deepEqual(rawCalls, [
      `https://models.umutakin.com/${MODEL}/resolve/main/voices/af_heart.bin`,
      `${MODELS_URL}${MODEL}/voices/af_heart.bin`,
    ]);
  });
});
