// Pure helpers for loading a Kokoro model bundled inside the extension package
// (000105). Used by macOS Safari (Kuzgun.app), where Safari rotates the
// safari-web-extension:// origin on every restart and orphans CacheStorage.
// Chrome, Firefox, and Edge ship without models/ and fall back to on-demand
// Hugging Face downloads cached in CacheStorage.
//
// No imports and no required browser globals, so tests/model-source.test.js runs
// it directly in Node without pulling in kokoro-js or sharp.

export const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const DEFAULT_REMOTE_HOST = "https://huggingface.co/";
const RAW_FETCH = Symbol.for("kuzgun.rawFetch");

export function normalizeBaseUrl(baseUrl) {
  if (!baseUrl || typeof baseUrl !== "string") return null;
  return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
}

export function remoteModelPrefix(remoteHost = DEFAULT_REMOTE_HOST, model = MODEL) {
  const host = (remoteHost || DEFAULT_REMOTE_HOST).replace(/\/$/, "");
  return `${host}/${model}/resolve/main/`;
}

// Rewrites a Hugging Face model/voice URL to the bundled extension URL, or
// returns null if the request targets anything else. kokoro-js hardcodes
// Hugging Face URLs for voices/<id>.bin and ignores transformers.js's
// env.localModelPath, so intercepting only this prefix keeps voice loading
// completely offline without affecting any other fetch.
export function rewriteBundledUrl(
  input,
  modelsBaseUrl,
  model = MODEL,
  remoteHost = DEFAULT_REMOTE_HOST
) {
  const base = normalizeBaseUrl(modelsBaseUrl);
  if (!base) return null;

  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : typeof input?.url === "string"
          ? input.url
          : null;
  if (!url) return null;

  const prefix = remoteModelPrefix(remoteHost, model);
  if (!url.startsWith(prefix)) return null;

  return `${base}${model}/${url.slice(prefix.length)}`;
}

export function createBundledFetch(
  baseFetch,
  modelsBaseUrl,
  model = MODEL,
  remoteHost = DEFAULT_REMOTE_HOST
) {
  return function bundledFetch(input, init) {
    const rewritten = rewriteBundledUrl(input, modelsBaseUrl, model, remoteHost);
    if (!rewritten) return baseFetch(input, init);
    if (typeof Request === "function" && input instanceof Request) {
      return baseFetch(new Request(rewritten, input), init);
    }
    return baseFetch(rewritten, init);
  };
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
// global fetch so kokoro-js's hardcoded voice URLs resolve locally too.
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

  if (typeof globalObj?.fetch === "function") {
    const rawFetch = globalObj.fetch[RAW_FETCH] || globalObj.fetch.bind(globalObj);
    const wrapped = createBundledFetch(rawFetch, base, model, env.remoteHost);
    wrapped[RAW_FETCH] = rawFetch;
    globalObj.fetch = wrapped;
  }
  return true;
}
