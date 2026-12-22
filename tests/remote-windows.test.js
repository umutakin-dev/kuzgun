// Unit tests for scripts/remote-windows.mjs and scripts/verify-all.mjs (000121).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const REMOTE_URL = pathToFileURL(path.join(__dirname, "..", "scripts", "remote-windows.mjs")).href;
const VERIFY_ALL_URL = pathToFileURL(path.join(__dirname, "..", "scripts", "verify-all.mjs")).href;

test("remote-windows.mjs PowerShell 5.1 script builder and parser (000121)", async (t) => {
  const mod = await import(REMOTE_URL);

  await t.test("generates isolated worktree PS 5.1 script that never checks out the main repo", () => {
    const ps = mod.buildRemotePowerShellScript({
      repoDir: "C:/Users/ydran/workspace/ua/kuzgun",
      worktreeDir: "C:/Users/ydran/workspace/ua/kuzgun-ci",
      ref: "origin/main",
      suites: ["unit", "server", "e2e-chrome"],
    });

    // Main repo is only fetched and used to create the detached worktree.
    assert.match(ps, /git -C \$repoDir fetch origin --prune/);
    assert.match(ps, /git -C \$repoDir worktree add --detach \$worktreeDir \$targetRef/);
    assert.doesNotMatch(ps, /git -C \$repoDir checkout/);
    assert.doesNotMatch(ps, /git -C \$repoDir reset/);

    // Scoop versioned nodejs-lts PATH fix (never the broken `current` junction over SSH).
    assert.match(ps, /\$_\.Name -ne 'current'/);
    // Uses Verb-Noun helper name, never PS 5.1 built-in aliases.
    assert.match(ps, /function Invoke-SuiteStep/);
    // Includes build step because e2e-chrome requires dist/chrome/.
    assert.match(ps, /Invoke-SuiteStep 'build' 'npm run build'/);
    assert.match(ps, /npm run test:e2e:chrome/);
    assert.match(ps, /KUZGUN_MODEL_CACHE_DIR/);
  });

  await t.test("omits build step when only unit/server suites are requested", () => {
    const ps = mod.buildRemotePowerShellScript({ suites: ["unit", "server"] });
    assert.doesNotMatch(ps, /Invoke-SuiteStep 'build'/);
  });

  await t.test("emits safe tts_server-only pause/restart logic when --pause-server is enabled", () => {
    const ps = mod.buildRemotePowerShellScript({
      suites: ["e2e-chrome"],
      pauseServer: true,
    });
    assert.match(ps, /\$ownerCmd -match 'tts_server'/);
    assert.match(ps, /Stop-Process -Id \$ownerProc\.ProcessId -Force/);
    assert.match(ps, /finally[\s\S]*Invoke-CimMethod -ClassName Win32_Process -MethodName Create/);
  });

  await t.test("encodes PowerShell script as UTF-16LE base64 and parses result marker", () => {
    const encoded = mod.encodePowerShellCommand("Write-Host 'ok'");
    assert.equal(Buffer.from(encoded, "base64").toString("utf16le"), "Write-Host 'ok'");

    const out = [
      "[remote-windows] Worktree ready at abc1234",
      `${mod.RESULT_MARKER}{"ok":true,"sha":"abc1234","steps":[{"name":"unit","ok":true,"exitCode":0,"durationMs":1234}]}`,
    ].join("\n");
    const parsed = mod.parseRemoteResult(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.sha, "abc1234");
    assert.equal(parsed.steps.length, 1);
    assert.equal(parsed.steps[0].name, "unit");

    // PowerShell ConvertTo-Json unwraps single-element arrays in PS 5.1; parser normalizes back to array.
    const single = `${mod.RESULT_MARKER}{"ok":true,"sha":"abc1234","steps":{"name":"unit","ok":true,"exitCode":0,"durationMs":900}}`;
    assert.equal(mod.parseRemoteResult(single).steps.length, 1);
  });

  await t.test("rejects unknown suite names", () => {
    assert.throws(() => mod.validateSuites(["unit", "bogus"]), /Unknown Windows suite/);
  });
});

test("verify-all.mjs scorecard planner and formatter (000121)", async (t) => {
  const mod = await import(VERIFY_ALL_URL);

  await t.test("builds quick, default, live, and remote Windows plans", () => {
    const quick = mod.buildPlan(mod.parseArgs(["--quick"]));
    assert.ok(quick.some((s) => s.name === "unit"));
    assert.ok(!quick.some((s) => s.name === "e2e-chrome"));

    const full = mod.buildPlan(
      mod.parseArgs(["--live", "--windows", "--ref", "origin/main", "--windows-suites", "unit,e2e-edge"])
    );
    assert.ok(full.some((s) => s.name === "live-server"));
    assert.ok(full.some((s) => s.name === "live-webgpu"));
    const win = full.find((s) => s.name === "remote-windows");
    assert.ok(win);
    assert.deepEqual(win.args, [
      "scripts/remote-windows.mjs",
      "--ref",
      "origin/main",
      "--suites",
      "unit,e2e-edge",
    ]);
  });

  await t.test("formats a clean aligned verification scorecard", () => {
    const table = mod.formatScorecard(
      [
        { name: "unit", host: "macOS", ok: true, durationMs: 8400 },
        { name: "remote-windows", host: "windows", ok: true, durationMs: 65200 },
      ],
      73600
    );
    assert.match(table, /Kuzgun Verification Scorecard/);
    assert.match(table, /unit\s+macOS\s+PASS\s+8\.4s/);
    assert.match(table, /remote-windows\s+windows\s+PASS\s+1m 5\.2s/);
    assert.match(table, /Total: 2\/2 passed/);
  });
});
