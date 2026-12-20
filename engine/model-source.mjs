// Pure helpers for selecting where Kokoro model weights and voice embeddings
// come from (000105, 000106):
//
// 1. Bundled inside the extension under models/ (macOS Safari Kuzgun.app,
//    000105): loads completely offline with zero network requests and zero
//    CacheStorage duplication.
// 2. Self-hosted Cloudflare R2 mirror at https://models.umutakin.com/ (Chrome,
//    Firefox, Edge, Brave, 000106): removes the runtime dependency on
//    huggingface.co while keeping browser store packages lightweight (~7.6MB).
//
// No imports and no required browser globals, so tests/model-source.test.js
// runs it directly in Node without pulling in kokoro-js or sharp.

export const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped";
export const LEGACY_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const HF_REMOTE_HOST = "https://huggingface.co/";
export const REMOTE_MODEL_HOST = "https://models.umutakin.com/";
const RAW_FETCH = Symbol.for("kuzgun.rawFetch");

export function normalizeBaseUrl(baseUrl) {
  if (!baseUrl || typeof baseUrl !== "string") return null;
  return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
}

export function remoteModelPrefix(remoteHost = HF_REMOTE_HOST, model = MODEL) {
  const host = (remoteHost || HF_REMOTE_HOST).replace(/\/$/, "");
  return `${host}/${model}/resolve/main/`;
}

function extractUrl(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (typeof input?.url === "string") return input.url;
  return null;
}

// Rewrites a Kokoro Hugging Face URL to an extension-local bundled models/ URL,
// or returns null if the request targets anything else. kokoro-js hardcodes
// Hugging Face URLs for voices/<id>.bin and ignores transformers.js's
// env.localModelPath, so intercepting only this prefix keeps voice loading
// completely offline without affecting any other fetch.
function matchSourcePrefix(url, sourceHost, model) {
  for (const m of model === LEGACY_MODEL ? [model] : [model, LEGACY_MODEL]) {
    const prefix = remoteModelPrefix(sourceHost, m);
    if (url.startsWith(prefix)) return url.slice(prefix.length);
  }
  return null;
}

export function rewriteBundledUrl(
  input,
  modelsBaseUrl,
  model = MODEL,
  sourceHost = HF_REMOTE_HOST
) {
  const base = normalizeBaseUrl(modelsBaseUrl);
  if (!base) return null;

  const url = extractUrl(input);
  if (!url) return null;

  const rel = matchSourcePrefix(url, sourceHost, model);
  if (rel == null) return null;

  return `${base}${model}/${rel}`;
}

// Rewrites kokoro-js's hardcoded Hugging Face model/voice URL to our R2 mirror
// (https://models.umutakin.com/...), preserving the resolve/main/<rel> layout
// that transformers.js uses with env.remoteHost. Matches both the active
// timestamped model and kokoro-js's hardcoded non-timestamped voice prefix.
export function rewriteRemoteUrl(
  input,
  remoteHost = REMOTE_MODEL_HOST,
  model = MODEL,
  sourceHost = HF_REMOTE_HOST
) {
  const targetPrefix = remoteModelPrefix(remoteHost, model);
  const url = extractUrl(input);
  if (!url || url.startsWith(targetPrefix)) return null;

  const rel = matchSourcePrefix(url, sourceHost, model);
  if (rel == null) return null;

  return `${targetPrefix}${rel}`;
}

function wrapFetchWithRewriter(baseFetch, rewrite) {
  return function rewrittenFetch(input, init) {
    const rewritten = rewrite(input);
    if (!rewritten) return baseFetch(input, init);
    if (typeof Request === "function" && input instanceof Request) {
      return baseFetch(new Request(rewritten, input), init);
    }
    return baseFetch(rewritten, init);
  };
}

export function createBundledFetch(
  baseFetch,
  modelsBaseUrl,
  model = MODEL,
  sourceHost = HF_REMOTE_HOST
) {
  return wrapFetchWithRewriter(baseFetch, (input) =>
    rewriteBundledUrl(input, modelsBaseUrl, model, sourceHost)
  );
}

export function createRemoteFetch(
  baseFetch,
  remoteHost = REMOTE_MODEL_HOST,
  model = MODEL,
  sourceHost = HF_REMOTE_HOST
) {
  return wrapFetchWithRewriter(baseFetch, (input) =>
    rewriteRemoteUrl(input, remoteHost, model, sourceHost)
  );
}

function installFetchWrapper(globalObj, createWrapper) {
  if (typeof globalObj?.fetch !== "function") return;
  const rawFetch = globalObj.fetch[RAW_FETCH] || globalObj.fetch.bind(globalObj);
  const wrapped = createWrapper(rawFetch);
  wrapped[RAW_FETCH] = rawFetch;
  globalObj.fetch = wrapped;
}

// Probes whether the extension package ships bundled Kokoro weights. Reads
// config.json (~44 bytes) and validates JSON so a missing file (Chrome,
// Firefox, Edge) fails fast in <1ms and an HTML error page cannot masquerade
// as a bundled model.
export async function hasBundledModel(modelsBaseUrl, model = MODEL, fetchFn = globalThis.fetch) {
  const base = normalizeBaseUrl(modelsBaseUrl);
  if (!base || typeof fetchFn !== "function") return false;
  try {
    const res = await fetchFn(`${base}${model}/config.json`);
    if (!res?.ok) return false;
    await res.json();
    return true;
  } catch {
    return false;
  }
}

// Switches transformers.js to read exclusively from the bundled extension
// files (no CacheStorage duplication, no remote network requests) and wraps
// global fetch so kokoro-js's hardcoded Hugging Face voice URLs resolve locally.
export function applyBundledModelEnv(
  env,
  modelsBaseUrl,
  model = MODEL,
  globalObj = globalThis
) {
  const base = normalizeBaseUrl(modelsBaseUrl);
  if (!base) return false;

  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = base;
  env.useBrowserCache = false;

  installFetchWrapper(globalObj, (rawFetch) =>
    createBundledFetch(rawFetch, base, model, HF_REMOTE_HOST)
  );
  return true;
}

// Points transformers.js and kokoro-js's hardcoded Hugging Face voice URLs at
// our self-hosted Cloudflare R2 mirror (https://models.umutakin.com/, 000106)
// so Chrome, Firefox, Edge, and Brave make zero requests to huggingface.co.
export function applyRemoteModelEnv(
  env,
  remoteHost = REMOTE_MODEL_HOST,
  model = MODEL,
  globalObj = globalThis
) {
  const host = normalizeBaseUrl(remoteHost);
  if (!host) return false;

  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.remoteHost = host;

  installFetchWrapper(globalObj, (rawFetch) =>
    createRemoteFetch(rawFetch, host, model, HF_REMOTE_HOST)
  );
  return true;
}
