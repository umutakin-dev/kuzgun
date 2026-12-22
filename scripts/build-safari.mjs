// Builds the macOS Safari Web Extension container app (dist/safari-app/Kuzgun.app)
// from dist/safari/ using Apple's safari-web-extension-converter and xcodebuild (000091).
//
// Bundles the fp32 Kokoro weights and all 28 English voices directly inside
// Kuzgun.app (000105) so Safari starts completely offline in ~2-3s and never
// re-downloads 310MB when Safari rotates its extension origin after Cmd+Q.
// Chrome, Firefox, and Edge packages in dist/ remain untouched and lightweight.
//
// Local unsigned build ($0, for testing with Safari Develop -> Allow Unsigned Extensions):
//   npm run build:safari
//
// Signed build (when an Apple Developer Program team is available):
//   DEVELOPMENT_TEAM=XXXXXXXXXX CODE_SIGN_IDENTITY="Developer ID Application: ..." npm run build:safari
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { copyFile, cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { verifyMacSigningAndPlugInKit, verifySafariBundle } from "./verify-safari.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "dist", "safari");
const STAGE_DIR = path.join(ROOT, "dist", "safari-stage");
const XCODE_DIR = path.join(ROOT, "dist", "safari-xcode");
const DERIVED_DIR = path.join(XCODE_DIR, "derived");
const APP_OUT_DIR = path.join(ROOT, "dist", "safari-app");
const APP_NAME = "Kuzgun";
const BUNDLE_ID = process.env.KUZGUN_SAFARI_BUNDLE_ID || "com.umutakin.Kuzgun";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped";
const MODEL_BASE_URL = (
  process.env.KUZGUN_MODEL_BASE_URL ||
  `https://models.umutakin.com/${MODEL}/resolve/main`
).replace(/\/$/, "");
const CACHE_DIR = path.resolve(
  process.env.KUZGUN_MODEL_CACHE_DIR || path.join(ROOT, ".cache", "kokoro-fp32", MODEL)
);
const VOICES_SRC = path.join(ROOT, "node_modules", "kokoro-js", "voices");
const ENGLISH_VOICE_RE = /^(af|am|bf|bm)_.*\.bin$/;

const MODEL_FILES = [
  { rel: "config.json", size: 44 },
  { rel: "tokenizer.json", size: 3497 },
  { rel: "tokenizer_config.json", size: 113 },
  {
    rel: "onnx/model.onnx",
    size: 325532171,
    sha256: "651ea8291843a92276a4a003581a215cb07d15e47dde6fcfb1b768f9a1682054",
  },
];

if (process.platform !== "darwin") {
  console.error("build:safari requires macOS with Xcode installed.");
  process.exit(1);
}

try {
  await stat(path.join(SRC, "manifest.json"));
} catch {
  console.error("dist/safari/manifest.json is missing — run `npm run build` first.");
  process.exit(1);
}

function run(cmd, args, label) {
  const res = spawnSync(cmd, args, { stdio: "inherit" });
  if (res.error) {
    console.error(`${label} failed: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`${label} exited with code ${res.status}`);
    process.exit(res.status ?? 1);
  }
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    createReadStream(filePath)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", resolve)
      .on("error", reject);
  });
  return hash.digest("hex");
}

async function isValidCached(filePath, spec) {
  try {
    const info = await stat(filePath);
    if (info.size !== spec.size) return false;
    if (spec.sha256 && (await sha256File(filePath)) !== spec.sha256) return false;
    return true;
  } catch {
    return false;
  }
}

async function ensureCachedModel() {
  for (const spec of MODEL_FILES) {
    const dest = path.join(CACHE_DIR, spec.rel);
    if (await isValidCached(dest, spec)) {
      continue;
    }
    await mkdir(path.dirname(dest), { recursive: true });
    const url = `${MODEL_BASE_URL}/${spec.rel}`;
    const mb = (spec.size / 2 ** 20).toFixed(1);
    console.log(`Downloading ${spec.rel} (${spec.size > 1024 * 1024 ? `${mb} MB` : `${spec.size} B`})...`);
    const res = await fetch(url);
    if (!res.ok || !res.body) {
      throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
    }
    const tmp = `${dest}.tmp`;
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    if (!(await isValidCached(tmp, spec))) {
      await rm(tmp, { force: true });
      throw new Error(`Downloaded ${spec.rel} failed size/sha256 verification`);
    }
    await rename(tmp, dest);
  }
  console.log(`Using cached Kokoro fp32 model at ${path.relative(ROOT, CACHE_DIR)}`);
}

async function stageSafariExtension() {
  await ensureCachedModel();
  await rm(STAGE_DIR, { recursive: true, force: true });
  await cp(SRC, STAGE_DIR, { recursive: true });

  const modelOut = path.join(STAGE_DIR, "models", MODEL);
  for (const spec of MODEL_FILES) {
    const dest = path.join(modelOut, spec.rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(path.join(CACHE_DIR, spec.rel), dest, constants.COPYFILE_FICLONE);
  }

  const voicesOut = path.join(modelOut, "voices");
  await mkdir(voicesOut, { recursive: true });
  const voiceFiles = (await readdir(VOICES_SRC)).filter((f) => ENGLISH_VOICE_RE.test(f)).sort();
  if (voiceFiles.length === 0) {
    throw new Error(`No English voice .bin files found in ${VOICES_SRC}`);
  }
  for (const file of voiceFiles) {
    await copyFile(path.join(VOICES_SRC, file), path.join(voicesOut, file), constants.COPYFILE_FICLONE);
  }
  console.log(`Staged Safari bundle with fp32 model + ${voiceFiles.length} English voices`);
}

await stageSafariExtension();

await rm(XCODE_DIR, { recursive: true, force: true });
await mkdir(XCODE_DIR, { recursive: true });

console.log(`Converting ${path.relative(ROOT, STAGE_DIR)}/ -> ${path.relative(ROOT, XCODE_DIR)}/...`);
run(
  "xcrun",
  [
    "safari-web-extension-converter",
    STAGE_DIR,
    "--project-location",
    XCODE_DIR,
    "--app-name",
    APP_NAME,
    "--bundle-identifier",
    BUNDLE_ID,
    "--swift",
    "--macos-only",
    "--copy-resources",
    "--no-open",
    "--no-prompt",
    "--force",
  ],
  "safari-web-extension-converter"
);

const projectPath = path.join(XCODE_DIR, APP_NAME, `${APP_NAME}.xcodeproj`);
const buildArgs = [
  "-project",
  projectPath,
  "-scheme",
  APP_NAME,
  "-configuration",
  "Release",
  "-derivedDataPath",
  DERIVED_DIR,
];

const team = process.env.DEVELOPMENT_TEAM;
const identity = process.env.CODE_SIGN_IDENTITY;
if (team) {
  buildArgs.push(`DEVELOPMENT_TEAM=${team}`, "-allowProvisioningUpdates");
  if (identity) buildArgs.push(`CODE_SIGN_IDENTITY=${identity}`);
} else {
  // Real ad-hoc signing binds Info.plist, resources, and entitlements so
  // PlugInKit registers the .appex under Safari's "Allow unsigned extensions".
  // CODE_SIGNING_ALLOWED=NO leaves a bare linker signature that PlugInKit ignores.
  buildArgs.push("CODE_SIGN_IDENTITY=-", "CODE_SIGN_STYLE=Manual", "DEVELOPMENT_TEAM=");
}
buildArgs.push("build");

console.log(`Building ${APP_NAME}.app (${team ? `team ${team}` : "unsigned local build"})...`);
run("xcodebuild", buildArgs, "xcodebuild");

const builtApp = path.join(DERIVED_DIR, "Build", "Products", "Release", `${APP_NAME}.app`);
const destApp = path.join(APP_OUT_DIR, `${APP_NAME}.app`);
const builtAppex = path.join(builtApp, "Contents", "PlugIns", `${APP_NAME} Extension.appex`);
const destAppex = path.join(destApp, "Contents", "PlugIns", `${APP_NAME} Extension.appex`);
// Unregister the derived-data copy and move (not copy) the app so Safari only
// ever sees one Kuzgun extension in Settings -> Extensions.
spawnSync("pluginkit", ["-r", builtAppex], { stdio: "ignore" });
await rm(destApp, { recursive: true, force: true });
await mkdir(APP_OUT_DIR, { recursive: true });
await rename(builtApp, destApp);
await rm(STAGE_DIR, { recursive: true, force: true });
spawnSync(
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
  ["-f", destApp],
  { stdio: "ignore" }
);
spawnSync("pluginkit", ["-a", destAppex], { stdio: "ignore" });

// Automatically verify the built app, bundled offline weights, 28 voices,
// code signature, PlugInKit registration, and weight-free store packages.
const bundleCheck = await verifySafariBundle({ appPath: destApp });
const signingCheck = verifyMacSigningAndPlugInKit({ appPath: destApp });
const allChecks = [...bundleCheck.checks, ...signingCheck.checks];
for (const c of allChecks) {
  console.log(`  [${c.ok ? "PASS" : "FAIL"}] ${c.name}: ${c.detail}`);
}
if (!bundleCheck.ok || !signingCheck.ok) {
  console.error("Safari bundle verification failed.");
  process.exit(1);
}

console.log(`\nBuilt and verified macOS Safari extension app: ${path.relative(ROOT, destApp)}`);
if (!team) {
  console.log("Next steps to test locally in Safari:");
  console.log(`  1. open "${destApp}"`);
  console.log("  2. In Safari: Settings -> Advanced -> Show features for web developers");
  console.log("  3. In Safari: Develop -> Allow Unsigned Extensions");
  console.log("  4. In Safari: Settings -> Extensions -> enable Kuzgun");
}
