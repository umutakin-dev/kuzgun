// MacBook -> umutakin-desktop SSH remote Windows test runner (000121).
// Runs build + selected test suites inside an isolated git worktree on the
// Windows desktop (C:/Users/ydran/workspace/ua/kuzgun-ci), leaving the main
// desktop checkout (C:/Users/ydran/workspace/ua/kuzgun) completely untouched.
//
// Follows homelab PowerShell 5.1 rules:
//   - Encodes the remote script as UTF-16LE Base64 (-EncodedCommand) to avoid
//     PowerShell 5.1 quote stripping and nested SSH/zsh escaping bugs.
//   - Resolves Scoop's versioned nodejs-lts folder (never the broken `current`
//     junction over SSH) and prepends it + ~/.local/bin (uv) to PATH.
//   - Never names functions after PS 5.1 built-in aliases.
//
// Usage:
//   npm run test:remote:windows
//   npm run test:remote:windows -- --ref origin/main --suites unit,server,e2e-chrome,e2e-edge
//   npm run test:remote:windows -- --suites live-webgpu --dry-run
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_HOST = process.env.KUZGUN_WINDOWS_HOST || "ydran@umutakin-desktop";
export const DEFAULT_REPO_DIR = process.env.KUZGUN_WINDOWS_REPO || "C:/Users/ydran/workspace/ua/kuzgun";
export const DEFAULT_WORKTREE_DIR =
  process.env.KUZGUN_WINDOWS_WORKTREE || "C:/Users/ydran/workspace/ua/kuzgun-ci";
export const DEFAULT_SUITES = ["unit", "server", "e2e-chrome", "e2e-edge"];

export const RESULT_MARKER = "__KUZGUN_REMOTE_RESULT__:";

export const SUITE_SPECS = {
  unit: {
    needsBuild: false,
    command: "npm test",
  },
  server: {
    needsBuild: false,
    command: "uv run --directory server --no-project --with pytest --with httpx --with starlette pytest",
  },
  "pdf-corpus": {
    needsBuild: false,
    command: "npm run test:pdf-corpus",
  },
  "e2e-chrome": {
    needsBuild: true,
    command: "npm run test:e2e:chrome",
  },
  "e2e-edge": {
    needsBuild: true,
    command: "npm run test:e2e:edge",
  },
  "e2e-brave": {
    needsBuild: true,
    command: "npm run test:e2e:brave",
  },
  "e2e-opera": {
    needsBuild: true,
    command: "npm run test:e2e:opera",
  },
  "e2e-firefox": {
    needsBuild: true,
    command: "npm run test:e2e:firefox",
  },
  "live-webgpu": {
    needsBuild: true,
    command: "npm run test:live:webgpu",
  },
  "live-server": {
    needsBuild: true,
    command: "npm run test:live:server",
  },
};

export function encodePowerShellCommand(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function validateSuites(suites) {
  const unknown = suites.filter((s) => !Object.prototype.hasOwnProperty.call(SUITE_SPECS, s));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown Windows suite(s): ${unknown.join(", ")}. Valid suites: ${Object.keys(SUITE_SPECS).join(", ")}`
    );
  }
  return suites;
}

export function buildRemotePowerShellScript({
  repoDir = DEFAULT_REPO_DIR,
  worktreeDir = DEFAULT_WORKTREE_DIR,
  ref = "origin/main",
  suites = DEFAULT_SUITES,
  pauseServer = false,
} = {}) {
  validateSuites(suites);
  const needsBuild = suites.some((s) => SUITE_SPECS[s].needsBuild);
  const needsPort7860 = suites.some((s) =>
    ["e2e-chrome", "e2e-edge", "e2e-brave", "e2e-opera", "live-webgpu", "live-server"].includes(s)
  );
  const suiteArray = suites
    .map((name) => `@{ name = ${psQuote(name)}; cmd = ${psQuote(SUITE_SPECS[name].command)} }`)
    .join(",\n  ");

  return `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Prepend Scoop's versioned nodejs-lts dir (current junction does not resolve over SSH)
$nodeRoot = Join-Path $env:USERPROFILE 'scoop\\apps\\nodejs-lts'
if (Test-Path -LiteralPath $nodeRoot) {
  $nodeVer = Get-ChildItem -LiteralPath $nodeRoot -Directory |
    Where-Object { $_.Name -ne 'current' } |
    Sort-Object Name -Descending |
    Select-Object -First 1
  if ($nodeVer) {
    $env:PATH = "$($nodeVer.FullName);$env:PATH"
  }
}
$uvDir = Join-Path $env:USERPROFILE '.local\\bin'
if (Test-Path -LiteralPath $uvDir) {
  $env:PATH = "$uvDir;$env:PATH"
}
$gitCmd = 'C:\\Program Files\\Git\\cmd'
if (Test-Path -LiteralPath $gitCmd) {
  $env:PATH = "$gitCmd;$env:PATH"
}

$repoDir = ${psQuote(repoDir)}
$worktreeDir = ${psQuote(worktreeDir)}
$targetRef = ${psQuote(ref)}

# Reuse desktop's cached Kokoro fp32 weights without duplicating 310MB into the worktree.
$sharedModelCache = Join-Path $repoDir '.cache\\kokoro-fp32\\onnx-community\\Kokoro-82M-v1.0-ONNX-timestamped'
if (Test-Path -LiteralPath $sharedModelCache) {
  $env:KUZGUN_MODEL_CACHE_DIR = $sharedModelCache
}

Write-Host "[remote-windows] Fetching origin in $repoDir (main checkout untouched)..."
& git -C $repoDir fetch origin --prune
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not (Test-Path -LiteralPath $worktreeDir)) {
  Write-Host "[remote-windows] Creating isolated worktree at $worktreeDir @ $targetRef..."
  & git -C $repoDir worktree add --detach $worktreeDir $targetRef
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "[remote-windows] Updating isolated worktree at $worktreeDir -> $targetRef..."
  & git -C $worktreeDir checkout --detach $targetRef
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & git -C $worktreeDir reset --hard $targetRef
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Set-Location -LiteralPath $worktreeDir
$resolvedSha = (& git rev-parse --short HEAD).Trim()
Write-Host "[remote-windows] Worktree ready at $resolvedSha (node $((& node -v).Trim()))"

# Install npm deps only when node_modules is missing or package-lock.json changed.
$lockPath = Join-Path $worktreeDir 'package-lock.json'
$lockStamp = Join-Path $worktreeDir 'node_modules\\.kuzgun-lock-sha'
$lockHash = (Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash
$installedHash = if (Test-Path -LiteralPath $lockStamp) { (Get-Content -LiteralPath $lockStamp -Raw).Trim() } else { '' }
if ($lockHash -ne $installedHash) {
  Write-Host "[remote-windows] Installing npm dependencies (npm ci)..."
  & npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Set-Content -LiteralPath $lockStamp -Value $lockHash -NoNewline
}

$results = @()
function Invoke-SuiteStep([string]$Name, [string]$Command) {
  Write-Host ""
  Write-Host "=== [windows] $Name ==="
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & cmd.exe /d /s /c $Command | Out-Host
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevPref
  }
  $sw.Stop()
  $ok = ($code -eq 0)
  $status = if ($ok) { 'pass' } else { 'fail' }
  Write-Host "=== [windows] $Name -> $status ($($sw.ElapsedMilliseconds)ms) ==="
  return [PSCustomObject]@{
    name = $Name
    ok = $ok
    exitCode = $code
    durationMs = [int]$sw.ElapsedMilliseconds
  }
}

${needsBuild ? `$buildRes = Invoke-SuiteStep 'build' 'npm run build'\n$results += $buildRes\nif (-not $buildRes.ok) {\n  $payload = [PSCustomObject]@{ ok = $false; sha = $resolvedSha; steps = $results } | ConvertTo-Json -Depth 5 -Compress\n  Write-Host "${RESULT_MARKER}$payload"\n  exit 1\n}` : ""}

$suiteList = @(
  ${suiteArray}
)

$pausedServerCmd = $null
${needsPort7860 ? `$port7860Conn = Get-NetTCPConnection -LocalPort 7860 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($port7860Conn) {
  $ownerProc = Get-CimInstance Win32_Process -Filter "ProcessId=$($port7860Conn.OwningProcess)" -ErrorAction SilentlyContinue
  $ownerCmd = if ($ownerProc) { [string]$ownerProc.CommandLine } else { '' }
  if (${pauseServer ? "$true" : "$false"} -and $ownerProc -and ($ownerCmd -match 'tts_server')) {
    Write-Host "[remote-windows] Pausing local kuzgun-server (PID $($ownerProc.ProcessId)) for port 7860 E2E suites..."
    $pausedServerCmd = $ownerCmd
    Stop-Process -Id $ownerProc.ProcessId -Force
    Start-Sleep -Milliseconds 500
  } else {
    Write-Host "[remote-windows] WARNING: Port 7860 is occupied by PID $($port7860Conn.OwningProcess) ($ownerCmd). Pass --pause-server to temporarily pause and restart kuzgun-server."
  }
}` : ""}

$allOk = $true
try {
  foreach ($s in $suiteList) {
    $res = Invoke-SuiteStep $s.name $s.cmd
    $results += $res
    if (-not $res.ok) { $allOk = $false }
  }
} finally {
  if ($pausedServerCmd) {
    Write-Host "[remote-windows] Restarting paused kuzgun-server (detached via Win32_Process)..."
    Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $pausedServerCmd } | Out-Null
  }
}

$payload = [PSCustomObject]@{
  ok = $allOk
  sha = $resolvedSha
  steps = $results
} | ConvertTo-Json -Depth 5 -Compress
Write-Host "${RESULT_MARKER}$payload"
if (-not $allOk) { exit 1 }
`;
}

export function parseRemoteResult(output) {
  const lines = String(output || "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf(RESULT_MARKER);
    if (idx !== -1) {
      const jsonText = lines[i].slice(idx + RESULT_MARKER.length).trim();
      const parsed = JSON.parse(jsonText);
      const steps = Array.isArray(parsed.steps) ? parsed.steps : parsed.steps ? [parsed.steps] : [];
      return { ...parsed, steps };
    }
  }
  return null;
}

export function resolveDefaultRef({ cwd = ROOT, spawn = spawnSync } = {}) {
  const head = spawn("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" });
  if (head.status !== 0) return "origin/main";
  const sha = head.stdout.trim();
  const remoteRefs = spawn("git", ["branch", "-r", "--contains", sha], { cwd, encoding: "utf8" });
  const hasOrigin =
    remoteRefs.status === 0 &&
    remoteRefs.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .some((l) => l.startsWith("origin/"));
  if (hasOrigin) return sha;
  return { unpushed: true, sha };
}

export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    host: DEFAULT_HOST,
    repoDir: DEFAULT_REPO_DIR,
    worktreeDir: DEFAULT_WORKTREE_DIR,
    ref: null,
    suites: [...DEFAULT_SUITES],
    pauseServer: false,
    dryRun: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--host" && argv[i + 1]) opts.host = argv[++i];
    else if (a === "--repo" && argv[i + 1]) opts.repoDir = argv[++i];
    else if (a === "--worktree" && argv[i + 1]) opts.worktreeDir = argv[++i];
    else if (a === "--ref" && argv[i + 1]) opts.ref = argv[++i];
    else if (a === "--suites" && argv[i + 1]) {
      opts.suites = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === "--pause-server") opts.pauseServer = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--json") opts.json = true;
  }
  validateSuites(opts.suites);
  return opts;
}

function main() {
  const opts = parseArgs();
  let ref = opts.ref;
  if (!ref) {
    const resolved = resolveDefaultRef();
    if (typeof resolved === "string") {
      ref = resolved;
    } else {
      console.error(
        `Local HEAD (${resolved.sha.slice(0, 7)}) is not pushed to origin yet.\n` +
          `Push your branch first or pass --ref origin/main to run against main.`
      );
      process.exit(2);
    }
  }

  const psScript = buildRemotePowerShellScript({
    repoDir: opts.repoDir,
    worktreeDir: opts.worktreeDir,
    ref,
    suites: opts.suites,
    pauseServer: opts.pauseServer,
  });

  if (opts.dryRun) {
    console.log(`Target: ${opts.host}`);
    console.log(`Ref: ${ref}`);
    console.log(`Suites: ${opts.suites.join(", ")}`);
    console.log("\n--- Remote PowerShell Script ---\n" + psScript);
    return;
  }

  const encoded = encodePowerShellCommand(psScript);
  const res = spawnSync(
    "ssh",
    [
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
      opts.host,
      `powershell -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${encoded}`,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );

  if (!opts.json) {
    if (res.stdout) process.stdout.write(res.stdout);
    // PowerShell 5.1 mirrors Write-Host information records as #< CLIXML on stderr
    // under -EncodedCommand; suppress that XML noise while preserving real errors.
    if (res.stderr && !res.stderr.trimStart().startsWith("#< CLIXML")) {
      process.stderr.write(res.stderr);
    }
  }

  const parsed = parseRemoteResult(res.stdout || "");
  if (opts.json) {
    console.log(
      JSON.stringify(
        parsed || {
          ok: res.status === 0,
          exitCode: res.status,
          error: (res.stderr || res.error?.message || "No structured result marker received").trim(),
          steps: [],
        },
        null,
        2
      )
    );
  }

  if (res.error) {
    console.error(`SSH execution failed: ${res.error.message}`);
    process.exit(1);
  }
  process.exit(res.status ?? 1);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main();
}
