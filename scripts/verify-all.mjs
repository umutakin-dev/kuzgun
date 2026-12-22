// Unified MacBook verification scorecard (000121): runs selected local macOS,
// live hardware, Safari, and optional remote Windows desktop suites from one
// command and prints a single aligned pass/fail/duration scorecard.
//
// Usage:
//   npm run test:verify-all
//   npm run test:verify-all -- --quick
//   npm run test:verify-all -- --live --windows --ref origin/main
//   npm run test:verify-all -- --all-browsers --out .cache/verify-scorecard.json
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = sec - m * 60;
  return `${m}m ${rem.toFixed(1)}s`;
}

export function buildPlan(opts) {
  const localHost = process.platform === "darwin" ? "macOS" : process.platform;
  const steps = [];

  if (!opts.quick) {
    steps.push({ name: "build", host: localHost, cmd: "npm", args: ["run", "build"] });
  }
  steps.push({ name: "unit", host: localHost, cmd: "npm", args: ["test"] });
  steps.push({
    name: "server",
    host: localHost,
    cmd: "uv",
    args: ["run", "--directory", "server", "--no-project", "--with", "pytest", "--with", "httpx", "--with", "starlette", "pytest"],
  });
  steps.push({ name: "pdf-corpus", host: localHost, cmd: "npm", args: ["run", "test:pdf-corpus"] });

  if (!opts.quick) {
    steps.push({ name: "e2e-chrome", host: localHost, cmd: "npm", args: ["run", "test:e2e:chrome"] });
    if (opts.allBrowsers) {
      steps.push({ name: "e2e-edge", host: localHost, cmd: "npm", args: ["run", "test:e2e:edge"] });
      steps.push({ name: "e2e-brave", host: localHost, cmd: "npm", args: ["run", "test:e2e:brave"] });
      steps.push({ name: "e2e-opera", host: localHost, cmd: "npm", args: ["run", "test:e2e:opera"] });
    }
    steps.push({ name: "e2e-firefox", host: localHost, cmd: "npm", args: ["run", "test:e2e:firefox"] });
  }

  if (process.platform === "darwin") {
    const safariArgs = ["scripts/verify-safari.mjs"];
    if (opts.safariSmoke) safariArgs.push("--smoke");
    steps.push({ name: "safari-verify", host: localHost, cmd: "node", args: safariArgs });
  }

  if (opts.live) {
    steps.push({ name: "live-server", host: localHost, cmd: "npm", args: ["run", "test:live:server"] });
    steps.push({ name: "live-webgpu", host: localHost, cmd: "npm", args: ["run", "test:live:webgpu"] });
  }

  if (opts.windows) {
    const winArgs = ["scripts/remote-windows.mjs"];
    if (opts.ref) winArgs.push("--ref", opts.ref);
    if (opts.windowsSuites) winArgs.push("--suites", opts.windowsSuites);
    if (opts.pauseServer) winArgs.push("--pause-server");
    steps.push({ name: "remote-windows", host: "windows", cmd: "node", args: winArgs });
  }

  return steps;
}

export function formatScorecard(results, totalMs) {
  const rows = results.map((r) => [
    r.name,
    r.host,
    r.ok ? "PASS" : "FAIL",
    formatDuration(r.durationMs),
  ]);
  const headers = ["Step", "Host", "Status", "Duration"];
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmt = (cols) => cols.map((c, i) => (i === 3 ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join("  ");
  const lines = [
    "",
    "Kuzgun Verification Scorecard",
    fmt(headers),
    widths.map((w) => "-".repeat(w)).join("  "),
    ...rows.map(fmt),
    "",
    `Total: ${results.filter((r) => r.ok).length}/${results.length} passed in ${formatDuration(totalMs)}`,
  ];
  return lines.join("\n");
}

export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    quick: false,
    allBrowsers: false,
    live: false,
    windows: false,
    safariSmoke: false,
    pauseServer: false,
    ref: null,
    windowsSuites: null,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--quick") opts.quick = true;
    else if (a === "--all-browsers") opts.allBrowsers = true;
    else if (a === "--live") opts.live = true;
    else if (a === "--windows") opts.windows = true;
    else if (a === "--safari-smoke") opts.safariSmoke = true;
    else if (a === "--pause-server") opts.pauseServer = true;
    else if (a === "--ref" && argv[i + 1]) opts.ref = argv[++i];
    else if (a === "--windows-suites" && argv[i + 1]) opts.windowsSuites = argv[++i];
    else if (a === "--out" && argv[i + 1]) opts.out = path.resolve(argv[++i]);
  }
  return opts;
}

async function main() {
  const opts = parseArgs();
  const plan = buildPlan(opts);
  const results = [];
  const totalStart = Date.now();

  for (const step of plan) {
    console.log(`\n>>> [${step.host}] ${step.name}: ${step.cmd} ${step.args.join(" ")}`);
    const started = Date.now();
    const res = spawnSync(step.cmd, step.args, { cwd: ROOT, stdio: "inherit" });
    const durationMs = Date.now() - started;
    const ok = !res.error && res.status === 0;
    results.push({
      name: step.name,
      host: step.host,
      ok,
      exitCode: res.status ?? 1,
      durationMs,
    });
  }

  const totalMs = Date.now() - totalStart;
  console.log(formatScorecard(results, totalMs));

  if (opts.out) {
    await fs.mkdir(path.dirname(opts.out), { recursive: true });
    await fs.writeFile(
      opts.out,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          ok: results.every((r) => r.ok),
          totalMs,
          steps: results,
        },
        null,
        2
      ) + "\n"
    );
  }

  if (results.some((r) => !r.ok)) process.exit(1);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err?.stack || err?.message || err);
    process.exit(1);
  });
}
