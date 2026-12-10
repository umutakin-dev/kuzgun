// Builds the macOS Safari Web Extension container app (dist/safari-app/Kuzgun.app)
// from dist/safari/ using Apple's safari-web-extension-converter and xcodebuild (000091).
//
// Local unsigned build ($0, for testing with Safari Develop -> Allow Unsigned Extensions):
//   npm run build:safari
//
// Signed build (when an Apple Developer Program team is available):
//   DEVELOPMENT_TEAM=XXXXXXXXXX CODE_SIGN_IDENTITY="Developer ID Application: ..." npm run build:safari
import { spawnSync } from "node:child_process";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "dist", "safari");
const XCODE_DIR = path.join(ROOT, "dist", "safari-xcode");
const DERIVED_DIR = path.join(XCODE_DIR, "derived");
const APP_OUT_DIR = path.join(ROOT, "dist", "safari-app");
const APP_NAME = "Kuzgun";
const BUNDLE_ID = process.env.KUZGUN_SAFARI_BUNDLE_ID || "com.umutakin.Kuzgun";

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

await rm(XCODE_DIR, { recursive: true, force: true });
await mkdir(XCODE_DIR, { recursive: true });

console.log(`Converting dist/safari/ -> ${path.relative(ROOT, XCODE_DIR)}/...`);
run(
  "xcrun",
  [
    "safari-web-extension-converter",
    SRC,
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
spawnSync(
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
  ["-f", destApp],
  { stdio: "ignore" }
);
spawnSync("pluginkit", ["-a", destAppex], { stdio: "ignore" });

console.log(`\nBuilt macOS Safari extension app: ${path.relative(ROOT, destApp)}`);
if (!team) {
  console.log("Next steps to test locally in Safari:");
  console.log(`  1. open "${destApp}"`);
  console.log("  2. In Safari: Settings -> Advanced -> Show features for web developers");
  console.log("  3. In Safari: Develop -> Allow Unsigned Extensions");
  console.log("  4. In Safari: Settings -> Extensions -> enable Kuzgun");
}
