// Verifies the built macOS Safari extension container app (dist/safari-app/Kuzgun.app),
// its bundled offline Kokoro weights + 28 English voices (000105), code signature,
// PlugInKit registration, weight-free browser store directories, and optional
// safaridriver smoke check (000121).
//
// Usage:
//   node scripts/verify-safari.mjs
//   node scripts/verify-safari.mjs --build
//   node scripts/verify-safari.mjs --smoke [--require-smoke]
//   node scripts/verify-safari.mjs --json
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_APP = path.join(ROOT, "dist", "safari-app", "Kuzgun.app");
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped";
const ENGLISH_VOICE_RE = /^(af|am|bf|bm)_.*\.bin$/;

export const EXPECTED_MODEL_FILES = [
  { rel: "config.json", size: 44 },
  { rel: "tokenizer.json", size: 3497 },
  { rel: "tokenizer_config.json", size: 113 },
  {
    rel: "onnx/model.onnx",
    size: 325532171,
    sha256: "651ea8291843a92276a4a003581a215cb07d15e47dde6fcfb1b768f9a1682054",
  },
];

export const EXPECTED_ENGLISH_VOICE_COUNT = 28;

export async function sha256File(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    createReadStream(filePath)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", resolve)
      .on("error", reject);
  });
  return hash.digest("hex");
}

async function pathExists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

export function parsePlugInKitOutput(stdout) {
  const entries = [];
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\(\d+ plug-ins?\)$/i.test(line)) continue;
    const match = line.match(/^([+-?!]?)\s*([^\s(]+)\(([^)]+)\)\s+([0-9A-F-]+)\s+\S+\s+\S+\s+\S+\s+(.+)$/i);
    if (match) {
      entries.push({
        flag: match[1] || "",
        id: match[2],
        version: match[3],
        uuid: match[4],
        path: match[5].trim(),
      });
    }
  }
  return entries;
}

export async function verifySafariBundle({
  appPath = DEFAULT_APP,
  distDir = path.join(ROOT, "dist"),
  skipHash = false,
  modelFiles = EXPECTED_MODEL_FILES,
  expectedVoiceCount = EXPECTED_ENGLISH_VOICE_COUNT,
} = {}) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  const appexPath = path.join(appPath, "Contents", "PlugIns", "Kuzgun Extension.appex");
  const resourcesDir = path.join(appexPath, "Contents", "Resources");

  const appExists = await pathExists(path.join(appPath, "Contents", "Info.plist"));
  const appexExists = await pathExists(path.join(appexPath, "Contents", "Info.plist"));
  add(
    "app-structure",
    appExists && appexExists,
    appExists && appexExists
      ? `Found ${path.basename(appPath)} + Kuzgun Extension.appex`
      : `Missing Safari app/appex at ${appPath} — run "npm run build:safari"`
  );

  if (!appExists || !appexExists) {
    return { ok: false, checks, appPath, appexPath };
  }

  // Manifest sanity for Safari MV3 (000091)
  const manifestPath = path.join(resourcesDir, "manifest.json");
  let manifestOk = false;
  let manifestDetail = "manifest.json missing";
  if (await pathExists(manifestPath)) {
    try {
      const m = JSON.parse(await fs.readFile(manifestPath, "utf8"));
      const scripts = m.background?.scripts || [];
      const hasOffscreenBeforeBg =
        scripts.indexOf("offscreen.js") !== -1 &&
        scripts.indexOf("background.js") !== -1 &&
        scripts.indexOf("offscreen.js") < scripts.indexOf("background.js");
      const noServiceWorker = !m.background?.service_worker;
      const noOffscreenPerm = !(m.permissions || []).includes("offscreen");
      manifestOk = m.manifest_version === 3 && hasOffscreenBeforeBg && noServiceWorker && noOffscreenPerm;
      manifestDetail = manifestOk
        ? `MV3 v${m.version}, scripts=[${scripts.join(", ")}]`
        : `Invalid Safari manifest (mv=${m.manifest_version}, scripts=${JSON.stringify(scripts)}, sw=${Boolean(m.background?.service_worker)})`;
    } catch (e) {
      manifestDetail = `Failed to parse manifest.json: ${e.message}`;
    }
  }
  add("manifest", manifestOk, manifestDetail);

  // Core extension, engine, and PDF.js runtime files
  const requiredFiles = [
    "background.js",
    "offscreen.js",
    "content.js",
    "popup.html",
    "popup.js",
    "pdf-reader.html",
    "pdf-reader.js",
    "engine/engine.js",
    "pdf/pdf.min.mjs",
    "pdf/pdf.worker.min.mjs",
  ];
  const missingCore = [];
  for (const rel of requiredFiles) {
    if (!(await pathExists(path.join(resourcesDir, rel)))) missingCore.push(rel);
  }
  const ortDir = path.join(resourcesDir, "engine", "ort");
  let wasmFiles = [];
  if (await pathExists(ortDir)) {
    wasmFiles = (await fs.readdir(ortDir)).filter((f) => f.endsWith(".wasm"));
  }
  const coreOk = missingCore.length === 0 && wasmFiles.length > 0;
  add(
    "runtime-assets",
    coreOk,
    coreOk
      ? `${requiredFiles.length} core files + ${wasmFiles.length} ORT wasm file(s)`
      : `Missing: ${[...missingCore, ...(wasmFiles.length ? [] : ["engine/ort/*.wasm"])].join(", ")}`
  );

  // Bundled offline Kokoro fp32 weights (000105)
  const modelDir = path.join(resourcesDir, "models", MODEL);
  const weightErrors = [];
  for (const spec of modelFiles) {
    const filePath = path.join(modelDir, spec.rel);
    if (!(await pathExists(filePath))) {
      weightErrors.push(`missing ${spec.rel}`);
      continue;
    }
    const info = await fs.stat(filePath);
    if (spec.size !== undefined && info.size !== spec.size) {
      weightErrors.push(`${spec.rel} size ${info.size} != ${spec.size}`);
      continue;
    }
    if (!skipHash && spec.sha256) {
      const digest = await sha256File(filePath);
      if (digest !== spec.sha256) {
        weightErrors.push(`${spec.rel} sha256 mismatch (${digest.slice(0, 12)}...)`);
      }
    }
  }
  add(
    "bundled-weights",
    weightErrors.length === 0,
    weightErrors.length === 0
      ? `${modelFiles.length} model files verified${skipHash ? " (size only)" : " (size + sha256)"}`
      : weightErrors.join("; ")
  );

  // Bundled English voice embeddings (28 voices)
  const voicesDir = path.join(modelDir, "voices");
  let voiceFiles = [];
  if (await pathExists(voicesDir)) {
    voiceFiles = (await fs.readdir(voicesDir)).filter((f) => ENGLISH_VOICE_RE.test(f)).sort();
  }
  const voicesOk = voiceFiles.length >= expectedVoiceCount;
  add(
    "bundled-voices",
    voicesOk,
    `${voiceFiles.length}/${expectedVoiceCount} English voice .bin files`
  );

  // Ensure store packages in dist/{chrome,firefox,safari} remain weight-free (000105)
  const leaked = [];
  for (const pkg of ["chrome", "firefox", "safari"]) {
    const pkgModels = path.join(distDir, pkg, "models");
    if (await pathExists(pkgModels)) leaked.push(`dist/${pkg}/models`);
  }
  add(
    "dist-weight-free",
    leaked.length === 0,
    leaked.length === 0
      ? "dist/{chrome,firefox,safari}/ contain no bundled model weights"
      : `Unexpected model weights in store dirs: ${leaked.join(", ")}`
  );

  return {
    ok: checks.every((c) => c.ok),
    checks,
    appPath,
    appexPath,
  };
}

export function verifyMacSigningAndPlugInKit({
  appPath = DEFAULT_APP,
  bundleId = process.env.KUZGUN_SAFARI_BUNDLE_ID || "com.umutakin.Kuzgun",
  spawn = spawnSync,
} = {}) {
  const checks = [];
  const appexPath = path.join(appPath, "Contents", "PlugIns", "Kuzgun Extension.appex");

  const appSign = spawn("codesign", ["--verify", "--deep", "--strict", appPath], { encoding: "utf8" });
  const appSignOk = !appSign.error && appSign.status === 0;
  checks.push({
    name: "codesign-app",
    ok: appSignOk,
    detail: appSignOk
      ? "Kuzgun.app passes codesign --verify --deep --strict"
      : (appSign.stderr || appSign.error?.message || `exit ${appSign.status}`).trim(),
  });

  const appexSign = spawn("codesign", ["--verify", "--strict", appexPath], { encoding: "utf8" });
  const appexSignOk = !appexSign.error && appexSign.status === 0;
  checks.push({
    name: "codesign-appex",
    ok: appexSignOk,
    detail: appexSignOk
      ? "Kuzgun Extension.appex passes codesign --verify --strict"
      : (appexSign.stderr || appexSign.error?.message || `exit ${appexSign.status}`).trim(),
  });

  const extId = `${bundleId}.Extension`;
  const pk = spawn("pluginkit", ["-m", "-v", "-i", extId], { encoding: "utf8" });
  const entries = parsePlugInKitOutput(pk.stdout || "");
  const normalizedExpected = path.resolve(appexPath);
  const matching = entries.filter((e) => path.resolve(e.path) === normalizedExpected);
  const pkOk = !pk.error && pk.status === 0 && entries.length === 1 && matching.length === 1;
  checks.push({
    name: "pluginkit-registration",
    ok: pkOk,
    detail: pkOk
      ? `1 registered plug-in -> ${entries[0].path}`
      : entries.length === 0
        ? `No PlugInKit registration for ${extId} (run "npm run build:safari")`
        : `Found ${entries.length} registration(s): ${entries.map((e) => e.path).join(", ")}`,
  });

  return { ok: checks.every((c) => c.ok), checks };
}

export async function runSafariWebDriverSmoke() {
  const require = createRequire(path.join(ROOT, "package.json"));
  const { Builder } = require("selenium-webdriver");
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Safari Smoke</title></head>` +
        `<body><main><article><h1>Safari Smoke</h1><p>Testing Safari runtime capabilities.</p></article></main></body></html>`
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  let driver = null;
  try {
    driver = await new Builder().forBrowser("safari").build();
    await driver.get(`http://127.0.0.1:${port}/page/article`);
    const caps = await driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      (async () => {
        const hasHighlight = typeof Highlight === "function" && Boolean(CSS?.highlights);
        const hasAudio = typeof Audio === "function";
        let hasWebGPU = false;
        try { hasWebGPU = Boolean(await navigator.gpu?.requestAdapter()); } catch {}
        done({ title: document.title, hasHighlight, hasAudio, hasWebGPU });
      })();
    `);
    const ok = Boolean(caps?.title === "Safari Smoke" && caps?.hasHighlight && caps?.hasAudio);
    return {
      ok,
      skipped: false,
      detail: `Safari loaded fixture (Highlight=${caps?.hasHighlight}, Audio=${caps?.hasAudio}, WebGPU=${caps?.hasWebGPU})`,
    };
  } catch (err) {
    const msg = String(err?.message || err);
    const needsEnable = /Allow Remote Automation|safaridriver|Could not create a session/i.test(msg);
    return {
      ok: false,
      skipped: needsEnable,
      detail: needsEnable
        ? `safaridriver not enabled (${msg.split("\n")[0]}). Enable via "safaridriver --enable" or Safari -> Develop -> Allow Remote Automation.`
        : msg,
    };
  } finally {
    await driver?.quit().catch(() => {});
    await new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }
}

export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    appPath: DEFAULT_APP,
    build: false,
    smoke: false,
    requireSmoke: false,
    skipHash: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--build") opts.build = true;
    else if (a === "--smoke") opts.smoke = true;
    else if (a === "--require-smoke") {
      opts.smoke = true;
      opts.requireSmoke = true;
    } else if (a === "--skip-hash") opts.skipHash = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--app" && argv[i + 1]) opts.appPath = path.resolve(argv[++i]);
  }
  return opts;
}

async function main() {
  const opts = parseArgs();
  if (process.platform !== "darwin" && opts.appPath === DEFAULT_APP) {
    const msg = "Safari verification requires macOS (skipping on non-darwin host).";
    if (opts.json) console.log(JSON.stringify({ ok: true, skipped: true, reason: msg, checks: [] }));
    else console.log(msg);
    return;
  }

  if (opts.build) {
    const res = spawnSync("npm", ["run", "build:safari"], { cwd: ROOT, stdio: "inherit" });
    if (res.status !== 0) process.exit(res.status ?? 1);
  }

  const bundle = await verifySafariBundle({ appPath: opts.appPath, skipHash: opts.skipHash });
  const allChecks = [...bundle.checks];

  if (process.platform === "darwin" && bundle.checks[0]?.ok) {
    const mac = verifyMacSigningAndPlugInKit({ appPath: opts.appPath });
    allChecks.push(...mac.checks);
  }

  let smokeResult = null;
  if (opts.smoke && process.platform === "darwin") {
    smokeResult = await runSafariWebDriverSmoke();
    allChecks.push({
      name: "safaridriver-smoke",
      ok: smokeResult.ok || (smokeResult.skipped && !opts.requireSmoke),
      skipped: smokeResult.skipped && !opts.requireSmoke,
      detail: smokeResult.detail,
    });
  }

  const ok = allChecks.every((c) => c.ok);
  if (opts.json) {
    console.log(JSON.stringify({ ok, appPath: opts.appPath, checks: allChecks }, null, 2));
  } else {
    console.log(`Safari verification (${path.relative(ROOT, opts.appPath) || opts.appPath})`);
    for (const c of allChecks) {
      const badge = c.skipped ? "SKIP" : c.ok ? "PASS" : "FAIL";
      console.log(`  [${badge}] ${c.name}: ${c.detail}`);
    }
  }
  if (!ok) process.exit(1);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err?.stack || err?.message || err);
    process.exit(1);
  });
}
