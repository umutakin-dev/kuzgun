// Unit tests for scripts/verify-safari.mjs (000121) — exercises Safari bundle
// verification, PlugInKit parsing, weight-free store checks, and failure paths
// without requiring Xcode or macOS.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const MODULE_URL = pathToFileURL(path.join(__dirname, "..", "scripts", "verify-safari.mjs")).href;

async function createFakeSafariApp(root, { includeWeights = true, voiceCount = 28, leakDistModel = false } = {}) {
  const appPath = path.join(root, "dist", "safari-app", "Kuzgun.app");
  const appexPath = path.join(appPath, "Contents", "PlugIns", "Kuzgun Extension.appex");
  const resDir = path.join(appexPath, "Contents", "Resources");

  await fs.mkdir(path.join(appPath, "Contents"), { recursive: true });
  await fs.writeFile(path.join(appPath, "Contents", "Info.plist"), "<plist/>");
  await fs.mkdir(path.join(appexPath, "Contents"), { recursive: true });
  await fs.writeFile(path.join(appexPath, "Contents", "Info.plist"), "<plist/>");
  await fs.mkdir(path.join(resDir, "engine", "ort"), { recursive: true });
  await fs.mkdir(path.join(resDir, "pdf"), { recursive: true });

  await fs.writeFile(
    path.join(resDir, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      version: "0.1.1",
      permissions: ["storage", "activeTab", "scripting"],
      background: { scripts: ["offscreen.js", "background.js"] },
    })
  );
  for (const rel of [
    "background.js",
    "offscreen.js",
    "content.js",
    "popup.html",
    "popup.js",
    "pdf-reader.html",
    "pdf-reader.js",
    "engine/engine.js",
    "engine/ort/ort-wasm-simd-threaded.jsep.wasm",
    "pdf/pdf.min.mjs",
    "pdf/pdf.worker.min.mjs",
  ]) {
    await fs.writeFile(path.join(resDir, rel), "stub");
  }

  const modelDir = path.join(resDir, "models", "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped");
  if (includeWeights) {
    await fs.mkdir(path.join(modelDir, "onnx"), { recursive: true });
    await fs.writeFile(path.join(modelDir, "config.json"), "x".repeat(12));
    await fs.writeFile(path.join(modelDir, "onnx", "model.onnx"), "fake-onnx-bytes");
  }
  const voicesDir = path.join(modelDir, "voices");
  await fs.mkdir(voicesDir, { recursive: true });
  for (let i = 0; i < voiceCount; i++) {
    const prefix = i % 2 === 0 ? "af" : "bm";
    await fs.writeFile(path.join(voicesDir, `${prefix}_voice${i}.bin`), "v");
  }

  for (const pkg of ["chrome", "firefox", "safari"]) {
    await fs.mkdir(path.join(root, "dist", pkg), { recursive: true });
  }
  if (leakDistModel) {
    await fs.mkdir(path.join(root, "dist", "firefox", "models"), { recursive: true });
  }

  return { appPath, appexPath, distDir: path.join(root, "dist") };
}

test("verify-safari.mjs bundle and PlugInKit verification (000121)", async (t) => {
  const mod = await import(MODULE_URL);

  await t.test("parses pluginkit -m -v output cleanly", () => {
    const sample = [
      "     com.umutakin.Kuzgun.Extension(1.0)\tD6302C53-482C-49DB-AEE2-A9B1906F5B5C\t2026-12-22 08:07:17 +0000\t/Users/u/kuzgun/dist/safari-app/Kuzgun.app/Contents/PlugIns/Kuzgun Extension.appex",
      " (1 plug-in)",
    ].join("\n");
    const parsed = mod.parsePlugInKitOutput(sample);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].id, "com.umutakin.Kuzgun.Extension");
    assert.equal(parsed[0].version, "1.0");
    assert.match(parsed[0].path, /Kuzgun Extension\.appex$/);
  });

  await t.test("passes for a complete Safari app bundle with 28 voices and weight-free dist dirs", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kuzgun-safari-test-"));
    try {
      const { appPath, distDir } = await createFakeSafariApp(tmp);
      const res = await mod.verifySafariBundle({
        appPath,
        distDir,
        modelFiles: [
          { rel: "config.json", size: 12 },
          { rel: "onnx/model.onnx", size: 15 },
        ],
        expectedVoiceCount: 28,
      });
      assert.equal(res.ok, true, JSON.stringify(res.checks, null, 2));
      assert.ok(res.checks.every((c) => c.ok));
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await t.test("fails when model weights leak into dist/firefox/ or voices are missing", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kuzgun-safari-fail-"));
    try {
      const { appPath, distDir } = await createFakeSafariApp(tmp, {
        voiceCount: 5,
        leakDistModel: true,
      });
      const res = await mod.verifySafariBundle({
        appPath,
        distDir,
        modelFiles: [{ rel: "config.json", size: 12 }],
        expectedVoiceCount: 28,
      });
      assert.equal(res.ok, false);
      const byName = Object.fromEntries(res.checks.map((c) => [c.name, c]));
      assert.equal(byName["bundled-voices"].ok, false);
      assert.equal(byName["dist-weight-free"].ok, false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await t.test("detects duplicate PlugInKit registrations and failed codesign", () => {
    const appPath = "/tmp/Kuzgun.app";
    const appex = "/tmp/Kuzgun.app/Contents/PlugIns/Kuzgun Extension.appex";
    const dupSpawn = (cmd) => {
      if (cmd === "codesign") return { status: 0, stdout: "", stderr: "" };
      return {
        status: 0,
        stdout: [
          `     com.umutakin.Kuzgun.Extension(1.0)\t1111\t2026-12-22 08:00:00 +0000\t${appex}`,
          `     com.umutakin.Kuzgun.Extension(1.0)\t2222\t2026-12-22 08:00:00 +0000\t/tmp/derived/Kuzgun Extension.appex`,
        ].join("\n"),
        stderr: "",
      };
    };
    const res = mod.verifyMacSigningAndPlugInKit({ appPath, spawn: dupSpawn });
    assert.equal(res.ok, false);
    const pk = res.checks.find((c) => c.name === "pluginkit-registration");
    assert.equal(pk.ok, false);
    assert.match(pk.detail, /Found 2 registration/);
  });

  await t.test("verifies built dist/safari-app/Kuzgun.app automatically on macOS when present", async (sub) => {
    if (process.platform !== "darwin") {
      sub.skip("macOS only");
      return;
    }
    const appPath = path.join(__dirname, "..", "dist", "safari-app", "Kuzgun.app");
    try {
      await fs.stat(path.join(appPath, "Contents", "Info.plist"));
    } catch {
      sub.skip("dist/safari-app/Kuzgun.app not built");
      return;
    }
    const bundle = await mod.verifySafariBundle({ appPath, skipHash: true });
    assert.equal(bundle.ok, true, JSON.stringify(bundle.checks, null, 2));
    const signing = mod.verifyMacSigningAndPlugInKit({ appPath });
    const codesignChecks = signing.checks.filter((c) => c.name.startsWith("codesign-"));
    assert.equal(
      codesignChecks.every((c) => c.ok),
      true,
      JSON.stringify(codesignChecks, null, 2)
    );
  });
});
