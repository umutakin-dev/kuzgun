// Covers scripts/install.sh and scripts/install.ps1 (000077) using a temporary
// HOME/USERPROFILE and mocked uv + read-aloud-server shims, so nothing real is
// installed or touched on the host machine.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const INSTALL_SH = path.join(ROOT, "scripts", "install.sh");
const INSTALL_PS1 = path.join(ROOT, "scripts", "install.ps1");

function findShell(candidates) {
  const lookup = process.platform === "win32" ? "where" : "which";
  for (const bin of candidates) {
    const loc = spawnSync(lookup, [bin], { encoding: "utf8" });
    if (loc.error || loc.status !== 0) continue;
    const resolved = loc.stdout.trim().split(/\r?\n/)[0]?.trim();
    if (!resolved) continue;
    const check = spawnSync(resolved, ["-NoProfile", "-Command", "exit 0"], { encoding: "utf8" });
    if (!check.error && check.status === 0) return resolved;
  }
  return null;
}

const SH_BIN = process.platform === "win32"
  ? null
  : (fs.existsSync("/bin/sh") ? "/bin/sh" : "sh");

const PWSH_BIN = process.platform === "win32"
  ? findShell(["pwsh", "powershell"])
  : findShell(["pwsh"]);

test("install scripts structure and safety invariants (000077)", () => {
  const sh = fs.readFileSync(INSTALL_SH, "utf8");
  assert.ok(sh.startsWith("#!/bin/sh\n"), "install.sh must use POSIX #!/bin/sh with LF");
  assert.equal(sh.includes("\r"), false, "install.sh must use LF line endings, never CRLF");

  const ps1 = fs.readFileSync(INSTALL_PS1, "utf8");
  assert.doesNotMatch(
    ps1,
    /^\s*exit\s+0\b/m,
    "install.ps1 must use return instead of exit 0 so `irm ... | iex` never closes the user's shell"
  );
});

test("scripts/install.sh end-to-end with mocked binaries (000077)", { skip: !SH_BIN && "no POSIX sh" }, async (t) => {
  assert.equal(spawnSync(SH_BIN, ["-n", INSTALL_SH], { encoding: "utf8" }).status, 0);

  function runSh(args, { hasUv = true, extraEnv = {} } = {}) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "read-aloud-sh-"));
    const home = path.join(tmp, "home");
    const binDir = path.join(home, ".local", "bin");
    const logFile = path.join(tmp, "calls.log");
    fs.mkdirSync(binDir, { recursive: true });

    const uvScript = `#!/bin/sh
echo "uv $*" >> "${logFile}"
if [ "$1" = "tool" ] && [ "$2" = "install" ]; then
  cat > "${binDir}/read-aloud-server" <<'SRV'
#!/bin/sh
echo "server $*" >> "${logFile}"
if [ "$1" = "status" ]; then
  echo "Login service: installed"
  echo "Server: running on http://127.0.0.1:7860 (kokoro)"
fi
exit 0
SRV
  chmod +x "${binDir}/read-aloud-server"
fi
exit 0
`;
    if (hasUv) {
      fs.writeFileSync(path.join(binDir, "uv"), uvScript, { mode: 0o755 });
    }
    const uvInstallCmd = `cat > "${binDir}/uv" <<'UV'\n${uvScript}UV\nchmod +x "${binDir}/uv"\necho "uv-installer ran" >> "${logFile}"`;

    // Keep standard utilities (/usr/bin, /bin) while putting tmp bin first and
    // stripping any real uv from PATH when testing the missing-uv bootstrap path.
    const cleanPath = hasUv
      ? `${binDir}:/usr/bin:/bin`
      : `/usr/bin:/bin`;

    const res = spawnSync(SH_BIN, [INSTALL_SH, ...args], {
      encoding: "utf8",
      env: {
        HOME: home,
        PATH: cleanPath,
        READ_ALOUD_WAIT_SECONDS: "1",
        READ_ALOUD_UV_INSTALL_CMD: uvInstallCmd,
        ...extraEnv,
      },
    });
    const calls = fs.existsSync(logFile)
      ? fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean)
      : [];
    fs.rmSync(tmp, { recursive: true, force: true });
    return { res, calls };
  }

  await t.test("installs tts-server, registers login service, and checks status", () => {
    const { res, calls } = runSh([]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      calls[0],
      "uv tool install --upgrade --force git+https://github.com/umutakin-dev/read-aloud#subdirectory=server"
    );
    assert.equal(calls[1], "server install-service");
    assert.ok(calls.includes("server status"));
  });

  await t.test("bootstraps uv when missing before installing tts-server", () => {
    const { res, calls } = runSh([], { hasUv: false });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(calls[0], "uv-installer ran");
    assert.match(calls[1], /^uv tool install /);
    assert.equal(calls[2], "server install-service");
  });

  await t.test("supports --all-languages and --cpu together", () => {
    const { res, calls } = runSh(["--all-languages", "--cpu"]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      calls[0],
      "uv tool install --upgrade --force --no-sources-package torch --torch-backend cpu tts-server[all-languages] @ git+https://github.com/umutakin-dev/read-aloud#subdirectory=server"
    );
  });

  await t.test("supports --no-service and --uninstall", () => {
    const noSvc = runSh(["--no-service"]);
    assert.equal(noSvc.res.status, 0, noSvc.res.stderr);
    assert.equal(noSvc.calls.length, 1);

    const uninst = runSh(["--uninstall"]);
    assert.equal(uninst.res.status, 0, uninst.res.stderr);
    assert.ok(uninst.calls.includes("uv tool uninstall tts-server"));
  });
});

test("scripts/install.ps1 end-to-end with mocked binaries (000077)", { skip: !PWSH_BIN && "no PowerShell" }, async (t) => {
  function runPs1(psArgs, { hasUv = true, viaIex = false, extraEnv = {} } = {}) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "read-aloud-ps1-"));
    const home = path.join(tmp, "home");
    const binDir = path.join(home, ".local", "bin");
    const logFile = path.join(tmp, "calls.log");
    fs.mkdirSync(binDir, { recursive: true });

    const isWin = process.platform === "win32";
    const uvPath = path.join(binDir, isWin ? "uv.cmd" : "uv");
    const srvPath = path.join(binDir, isWin ? "read-aloud-server.cmd" : "read-aloud-server");

    const srvContent = isWin
      ? `@echo off\r\necho server %*>>"${logFile}"\r\nif "%1"=="status" echo Server: running on http://127.0.0.1:7860 (kokoro)\r\nexit /b 0\r\n`
      : `#!/bin/sh\necho "server $*" >> "${logFile}"\nexit 0\n`;

    const uvContent = isWin
      ? `@echo off\r\necho uv %*>>"${logFile}"\r\nif "%1"=="tool" if "%2"=="install" (\r\n  copy /Y "${path.join(tmp, "srv.tpl")}" "${srvPath}" >nul\r\n)\r\nexit /b 0\r\n`
      : `#!/bin/sh\necho "uv $*" >> "${logFile}"\nif [ "$1" = "tool" ] && [ "$2" = "install" ]; then\n  cp "${path.join(tmp, "srv.tpl")}" "${srvPath}"\n  chmod +x "${srvPath}"\nfi\nexit 0\n`;

    fs.writeFileSync(path.join(tmp, "srv.tpl"), srvContent, { mode: 0o755 });
    fs.writeFileSync(path.join(tmp, "uv.tpl"), uvContent, { mode: 0o755 });
    if (hasUv) {
      fs.copyFileSync(path.join(tmp, "uv.tpl"), uvPath);
      if (!isWin) fs.chmodSync(uvPath, 0o755);
    }

    const uvInstallCmd = isWin
      ? `Copy-Item '${path.join(tmp, "uv.tpl")}' '${uvPath}'; Add-Content '${logFile}' 'uv-installer ran'`
      : `Copy-Item '${path.join(tmp, "uv.tpl")}' '${uvPath}'; chmod +x '${uvPath}'; Add-Content '${logFile}' 'uv-installer ran'`;

    const systemPath = isWin
      ? `${process.env.SystemRoot || "C:\\Windows"}\\System32;${process.env.SystemRoot || "C:\\Windows"}`
      : "/usr/bin:/bin";
    const envPath = hasUv ? `${binDir}${path.delimiter}${systemPath}` : systemPath;

    const invokeArgs = viaIex
      ? [
          "-NoProfile",
          "-Command",
          `Get-Content -Raw '${INSTALL_PS1}' | Invoke-Expression; Write-Output 'SURVIVED_IEX'`,
        ]
      : ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", INSTALL_PS1, ...psArgs];

    const res = spawnSync(PWSH_BIN, invokeArgs, {
      encoding: "utf8",
      env: {
        ...process.env,
        USERPROFILE: home,
        HOME: home,
        PATH: envPath,
        READ_ALOUD_WAIT_SECONDS: "1",
        READ_ALOUD_UV_INSTALL_CMD: uvInstallCmd,
        ...extraEnv,
      },
    });
    const calls = fs.existsSync(logFile)
      ? fs.readFileSync(logFile, "utf8").trim().split(/\r?\n/).filter(Boolean)
      : [];
    fs.rmSync(tmp, { recursive: true, force: true });
    return { res, calls };
  }

  await t.test("runs cleanly via `Invoke-Expression` (irm | iex) without exiting the shell", () => {
    const { res, calls } = runPs1([], { viaIex: true });
    assert.equal(res.status, 0, String(res.error || res.stderr || ""));
    assert.match(res.stdout, /SURVIVED_IEX/);
    assert.match(
      calls[0],
      /^uv tool install --upgrade --force "?git\+https:\/\/github\.com\/umutakin-dev\/read-aloud#subdirectory=server"?$/
    );
    assert.equal(calls[1], "server install-service");
    assert.ok(calls.includes("server status"));
  });

  await t.test("bootstraps uv when missing and supports -AllLanguages -Cpu", () => {
    const { res, calls } = runPs1(["-AllLanguages", "-Cpu"], { hasUv: false });
    assert.equal(res.status, 0, String(res.error || res.stderr || ""));
    assert.equal(calls[0], "uv-installer ran");
    assert.match(calls[1], /--no-sources-package torch --torch-backend cpu/);
    assert.match(calls[1], /tts-server\[all-languages\] @ git\+https:\/\/github\.com\/umutakin-dev\/read-aloud#subdirectory=server/);
    assert.equal(calls[2], "server install-service");
  });

  await t.test("supports -NoService and -Uninstall", () => {
    const noSvc = runPs1(["-NoService"]);
    assert.equal(noSvc.res.status, 0, String(noSvc.res.error || noSvc.res.stderr || ""));
    assert.equal(noSvc.calls.length, 1);

    const uninst = runPs1(["-Uninstall"]);
    assert.equal(uninst.res.status, 0, String(uninst.res.error || uninst.res.stderr || ""));
    assert.ok(uninst.calls.includes("uv tool uninstall tts-server"));
  });
});
