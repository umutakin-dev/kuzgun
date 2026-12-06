// Covers the thin desktop installer definitions and Linux AppRun (000078).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");

const UNIX_SCRIPTS = [
  "installers/macos/build-pkg.sh",
  "installers/macos/scripts/postinstall",
  "installers/macos/scripts/autostart-postinstall",
  "installers/macos/uninstall.command",
  "installers/linux/build-appimage.sh",
  "installers/linux/AppRun",
];

const SH_BIN = process.platform === "win32"
  ? null
  : (fs.existsSync("/bin/sh") ? "/bin/sh" : "sh");

test("Windows Inno Setup definition is per-user and wires install + uninstall (000078)", () => {
  const iss = fs.readFileSync(path.join(ROOT, "installers/windows/read-aloud-server.iss"), "utf8");
  assert.match(iss, /PrivilegesRequired=lowest/);
  assert.match(iss, /RedirectionGuard=no/);
  assert.match(iss, /DefaultDirName=\{autopf\}\\Read Aloud Local Server/);
  assert.match(iss, /DisableDirPage=yes/);
  assert.match(iss, /Source:\s*"\.\.\\\.\.\\scripts\\install\.ps1"/);
  assert.match(iss, /Name:\s*"autostart";[^\r\n]*$/m);
  assert.doesNotMatch(iss, /Name:\s*"autostart";[^\r\n]*Flags:\s*unchecked/m);
  assert.match(iss, /if not WizardIsTaskSelected\('autostart'\) then[\s\S]*-NoService/);
  assert.match(iss, /Name:\s*"alllanguages"/);
  assert.match(iss, /Name:\s*"cpuonly"/);
  assert.match(iss, /\[Run\][\s\S]*Flags:\s*runhidden waituntilterminated/);
  assert.match(iss, /\[UninstallRun\][\s\S]*install\.ps1.*-Uninstall/);
  assert.ok(fs.existsSync(path.join(ROOT, "installers/windows/status.cmd")));
});

test("macOS and Linux installer scripts use LF endings and valid POSIX shell syntax (000078)", () => {
  for (const rel of UNIX_SCRIPTS) {
    const full = path.join(ROOT, rel);
    const content = fs.readFileSync(full, "utf8");
    assert.ok(content.startsWith("#!/bin/sh\n"), `${rel} must start with #!/bin/sh and LF`);
    assert.equal(content.includes("\r"), false, `${rel} must not contain CRLF`);
    if (SH_BIN) {
      const check = spawnSync(SH_BIN, ["-n", full], { encoding: "utf8" });
      assert.equal(check.status, 0, `${rel} failed sh -n: ${check.stderr}`);
    }
  }

  const pkg = fs.readFileSync(path.join(ROOT, "installers/macos/build-pkg.sh"), "utf8");
  assert.match(pkg, /customize="allow"/);
  assert.match(pkg, /enable_currentUserHome="true"/);
  assert.match(pkg, /enable_localSystem="false"/);
  assert.match(pkg, /io\.github\.umutakin-dev\.read-aloud-server\.autostart/);
  assert.match(pkg, /choice id="autostart"[\s\S]*start_selected="true"/);
  assert.match(pkg, /pkgbuild/);
  assert.match(pkg, /productbuild/);

  const macPost = fs.readFileSync(path.join(ROOT, "installers/macos/scripts/postinstall"), "utf8");
  assert.match(macPost, /install\.sh"\s+--no-service/);
  const macAuto = fs.readFileSync(path.join(ROOT, "installers/macos/scripts/autostart-postinstall"), "utf8");
  assert.match(macAuto, /install-service/);

  const desktop = fs.readFileSync(path.join(ROOT, "installers/linux/read-aloud-server.desktop"), "utf8");
  assert.match(desktop, /^Exec=AppRun$/m);
  assert.match(desktop, /^Icon=read-aloud-server$/m);

  const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/release-installers.yml"), "utf8");
  assert.match(workflow, /build-windows:/);
  assert.match(workflow, /build-macos:/);
  assert.match(workflow, /build-linux:/);
  assert.match(workflow, /workflow_dispatch:/);
});

test("Linux AppRun forwards CLI arguments and supports GUI zenity dispatch (000078)", { skip: !SH_BIN && "no POSIX sh" }, async (t) => {
  const appRun = path.join(ROOT, "installers/linux/AppRun");

  await t.test("forwards CLI flags directly to the bundled install.sh", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "read-aloud-apprun-"));
    const fakeInstaller = path.join(tmp, "install.sh");
    const logFile = path.join(tmp, "calls.log");
    fs.writeFileSync(fakeInstaller, `#!/bin/sh\necho "installer $*" >> "${logFile}"\n`, { mode: 0o755 });

    const res = spawnSync(SH_BIN, [appRun, "--cpu", "--all-languages"], {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", READ_ALOUD_BUNDLED_INSTALLER: fakeInstaller },
    });
    const log = fs.readFileSync(logFile, "utf8").trim();
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(log, "installer --cpu --all-languages");
  });

  await t.test("invokes zenity menu when run without args or TTY (autostart accepted)", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "read-aloud-apprun-gui-"));
    const binDir = path.join(tmp, "bin");
    const fakeInstaller = path.join(tmp, "install.sh");
    const logFile = path.join(tmp, "calls.log");
    fs.mkdirSync(binDir);

    fs.writeFileSync(fakeInstaller, `#!/bin/sh\necho "installer $*" >> "${logFile}"\n`, { mode: 0o755 });
    fs.writeFileSync(
      path.join(binDir, "zenity"),
      `#!/bin/sh\necho "zenity $1" >> "${logFile}"\nif [ "$1" = "--list" ]; then echo "install-cpu"; fi\nexit 0\n`,
      { mode: 0o755 }
    );

    const res = spawnSync(SH_BIN, [appRun], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        HOME: tmp,
        PATH: `${binDir}:/usr/bin:/bin`,
        READ_ALOUD_BUNDLED_INSTALLER: fakeInstaller,
      },
    });
    const lines = fs.readFileSync(logFile, "utf8").trim().split("\n");
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(lines, ["zenity --list", "zenity --question", "installer --cpu", "zenity --text-info"]);
  });

  await t.test("passes --no-service when user declines start-at-login in zenity", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "read-aloud-apprun-gui-no-"));
    const binDir = path.join(tmp, "bin");
    const fakeInstaller = path.join(tmp, "install.sh");
    const logFile = path.join(tmp, "calls.log");
    fs.mkdirSync(binDir);

    fs.writeFileSync(fakeInstaller, `#!/bin/sh\necho "installer $*" >> "${logFile}"\n`, { mode: 0o755 });
    fs.writeFileSync(
      path.join(binDir, "zenity"),
      `#!/bin/sh\necho "zenity $1" >> "${logFile}"\nif [ "$1" = "--list" ]; then echo "install-cpu"; exit 0; fi\nif [ "$1" = "--question" ]; then exit 1; fi\nexit 0\n`,
      { mode: 0o755 }
    );

    const res = spawnSync(SH_BIN, [appRun], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        HOME: tmp,
        PATH: `${binDir}:/usr/bin:/bin`,
        READ_ALOUD_BUNDLED_INSTALLER: fakeInstaller,
      },
    });
    const lines = fs.readFileSync(logFile, "utf8").trim().split("\n");
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(lines, [
      "zenity --list",
      "zenity --question",
      "installer --cpu --no-service",
      "zenity --text-info",
    ]);
  });

  await t.test("skips start-at-login prompt for uninstall in zenity", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "read-aloud-apprun-gui-un-"));
    const binDir = path.join(tmp, "bin");
    const fakeInstaller = path.join(tmp, "install.sh");
    const logFile = path.join(tmp, "calls.log");
    fs.mkdirSync(binDir);

    fs.writeFileSync(fakeInstaller, `#!/bin/sh\necho "installer $*" >> "${logFile}"\n`, { mode: 0o755 });
    fs.writeFileSync(
      path.join(binDir, "zenity"),
      `#!/bin/sh\necho "zenity $1" >> "${logFile}"\nif [ "$1" = "--list" ]; then echo "uninstall"; fi\nexit 0\n`,
      { mode: 0o755 }
    );

    const res = spawnSync(SH_BIN, [appRun], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        HOME: tmp,
        PATH: `${binDir}:/usr/bin:/bin`,
        READ_ALOUD_BUNDLED_INSTALLER: fakeInstaller,
      },
    });
    const lines = fs.readFileSync(logFile, "utf8").trim().split("\n");
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(lines, ["zenity --list", "installer --uninstall", "zenity --text-info"]);
  });
});
