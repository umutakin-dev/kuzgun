// Cross-platform CI step runner and Markdown summary generator (000118).
//
// Modes:
//   1. Wrap a Node test run (attaches both `spec` and JSON metrics reporters):
//      node scripts/ci-step-metrics.mjs record --suite e2e-chrome --browser chrome \
//        --out .cache/ci-metrics/e2e-chrome.json --node-test tests/e2e/extension.e2e.test.mjs
//
//   2. Wrap an arbitrary command (e.g. pytest, npm run build):
//      node scripts/ci-step-metrics.mjs record --suite server --parser pytest \
//        --out .cache/ci-metrics/server.json -- uv run ... pytest -q
//
//   3. Summarize one or more JSON reports into Markdown (+ optional $GITHUB_STEP_SUMMARY):
//      node scripts/ci-step-metrics.mjs summarize .cache/ci-metrics --github-summary
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPORTER_URL = pathToFileURL(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "test-metrics-reporter.mjs")
).href;

export function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, "0");
  return `${mins}m ${secs}s`;
}

export function parsePytestSummary(output) {
  const counts = { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0 };
  if (!output) return counts;
  const lines = output.trim().split(/\r?\n/).reverse();
  const summaryLine = lines.find((line) => /\b\d+\s+(passed|failed|error|skipped|xfailed|xpassed)\b/.test(line));
  if (!summaryLine) return counts;

  const grab = (re) => {
    const m = summaryLine.match(re);
    return m ? Number(m[1]) : 0;
  };
  counts.passed = grab(/\b(\d+)\s+passed\b/);
  counts.failed = grab(/\b(\d+)\s+failed\b/) + grab(/\b(\d+)\s+errors?\b/);
  counts.skipped = grab(/\b(\d+)\s+skipped\b/);
  counts.todo = grab(/\b(\d+)\s+xfailed\b/) + grab(/\b(\d+)\s+xpassed\b/);
  counts.tests = counts.passed + counts.failed + counts.skipped + counts.todo;
  return counts;
}

export function parseFlutterSummary(output) {
  const counts = { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0 };
  if (!output) return counts;
  const matches = [...output.matchAll(/\+(\d+)(?:\s+~(\d+))?(?:\s+-(\d+))?:/g)];
  if (!matches.length) return counts;
  const last = matches[matches.length - 1];
  counts.passed = Number(last[1] || 0);
  counts.skipped = Number(last[2] || 0);
  counts.failed = Number(last[3] || 0);
  counts.tests = counts.passed + counts.failed + counts.skipped;
  return counts;
}

export function buildSummaryMarkdown(reports, { title = "CI Test Metrics", slowestLimit = 5 } = {}) {
  const sorted = [...reports].sort((a, b) => (a.suite || "").localeCompare(b.suite || ""));
  const lines = [];
  lines.push(`### ${title}`);
  lines.push("");
  lines.push("| Suite | Browser | OS | Status | Tests | Passed | Failed | Skipped | Duration |");
  lines.push("|---|---|---|---|---:|---:|---:|---:|---:|");

  for (const r of sorted) {
    const status = r.exitCode === 0 ? "PASS" : "FAIL";
    const c = r.counts || {};
    const tests = c.tests ?? "—";
    const passed = c.passed ?? "—";
    const failed = c.failed ?? "—";
    const skipped = c.skipped ?? "—";
    lines.push(
      `| ${r.suite || "unknown"} | ${r.browser || "—"} | ${r.runnerOs || r.os || "—"} | ${status} | ${tests} | ${passed} | ${failed} | ${skipped} | ${formatDuration(r.durationMs)} |`
    );
  }

  const allTests = sorted.flatMap((r) =>
    (r.tests || []).map((t) => ({ ...t, suite: r.suite, browser: r.browser }))
  );
  if (allTests.length > 0 && slowestLimit > 0) {
    const slowest = [...allTests]
      .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
      .slice(0, slowestLimit);
    lines.push("");
    lines.push(`#### Slowest ${slowest.length} tests`);
    lines.push("");
    lines.push("| Suite | Test | Status | Duration |");
    lines.push("|---|---|---|---:|");
    for (const t of slowest) {
      const safeName = String(t.name || "").replaceAll("|", "\\|");
      lines.push(`| ${t.suite} | ${safeName} | ${t.status} | ${formatDuration(t.durationMs)} |`);
    }
  }

  const allFailures = sorted.flatMap((r) =>
    (r.failures || []).map((f) => ({ ...f, suite: r.suite }))
  );
  if (allFailures.length > 0) {
    lines.push("");
    lines.push(`#### Failures (${allFailures.length})`);
    lines.push("");
    for (const f of allFailures) {
      lines.push(`- **${f.suite}** — \`${f.name}\`: ${f.error}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

function parseRecordArgs(argv) {
  const opts = {
    suite: "test",
    browser: null,
    job: process.env.GITHUB_JOB || null,
    out: null,
    parser: null,
    cwd: process.cwd(),
    nodeTestTargets: [],
    cmd: [],
    env: {},
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--" || a === "--cmd") {
      opts.cmd = argv.slice(i + 1);
      break;
    }
    if (a === "--suite") opts.suite = argv[++i];
    else if (a === "--browser") opts.browser = argv[++i];
    else if (a === "--job") opts.job = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--parser") opts.parser = argv[++i];
    else if (a === "--cwd") opts.cwd = path.resolve(argv[++i]);
    else if (a === "--node-test") opts.nodeTestTargets.push(argv[++i]);
    else if (a === "--env") {
      const pair = argv[++i] || "";
      const eq = pair.indexOf("=");
      if (eq > 0) opts.env[pair.slice(0, eq)] = pair.slice(eq + 1);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  if (!opts.out) throw new Error("record requires --out <file>");
  if (opts.nodeTestTargets.length === 0 && opts.cmd.length === 0) {
    throw new Error("record requires --node-test <target> or -- <command...>");
  }
  return opts;
}

function spawnCapture(command, args, { cwd, env }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["inherit", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      stderr += `\n${err.message}`;
      resolve({ exitCode: 1, stdout, stderr });
    });
    child.on("close", (code, signal) => {
      resolve({ exitCode: code ?? (signal ? 1 : 0), stdout, stderr });
    });
  });
}

async function runRecord(argv) {
  const opts = parseRecordArgs(argv);
  const outPath = path.resolve(opts.out);
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const childEnv = {
    ...process.env,
    ...opts.env,
    KUZGUN_METRICS_SUITE: opts.suite,
    ...(opts.browser ? { KUZGUN_METRICS_BROWSER: opts.browser, KUZGUN_E2E_BROWSER: opts.browser } : {}),
    ...(opts.job ? { KUZGUN_METRICS_JOB: opts.job } : {}),
  };

  let res;
  if (opts.nodeTestTargets.length > 0) {
    const args = [
      "--test",
      "--test-reporter=spec",
      "--test-reporter-destination=stdout",
      `--test-reporter=${REPORTER_URL}`,
      `--test-reporter-destination=${outPath}`,
      ...opts.nodeTestTargets,
    ];
    res = await spawnCapture(process.execPath, args, { cwd: opts.cwd, env: childEnv });
  } else {
    res = await spawnCapture(opts.cmd[0], opts.cmd.slice(1), { cwd: opts.cwd, env: childEnv });
  }

  const finishedAt = new Date().toISOString();
  const wallMs = Date.now() - startMs;

  let report = null;
  if (opts.nodeTestTargets.length > 0) {
    try {
      report = JSON.parse(await fs.readFile(outPath, "utf8"));
    } catch {
      report = null;
    }
  }

  if (!report) {
    const counts =
      opts.parser === "pytest"
        ? parsePytestSummary(`${res.stdout}\n${res.stderr}`)
        : opts.parser === "flutter"
          ? parseFlutterSummary(`${res.stdout}\n${res.stderr}`)
          : null;
    report = {
      schemaVersion: 1,
      suite: opts.suite,
      job: opts.job,
      browser: opts.browser,
      os: process.platform,
      runnerOs: process.env.RUNNER_OS || process.platform,
      nodeVersion: process.version,
      commit: process.env.GITHUB_SHA || null,
      branch: process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || null,
      runId: process.env.GITHUB_RUN_ID || null,
      startedAt,
      finishedAt,
      durationMs: wallMs,
      exitCode: res.exitCode,
      counts,
      tests: [],
      failures: [],
    };
  } else {
    report.suite = opts.suite;
    report.job = opts.job || report.job;
    report.browser = opts.browser ?? report.browser;
    report.startedAt = startedAt;
    report.finishedAt = finishedAt;
    report.wallDurationMs = wallMs;
    report.durationMs = report.durationMs || wallMs;
    report.exitCode = res.exitCode;
  }

  await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.exitCode = res.exitCode;
}

async function readReports(inputs) {
  const reports = [];
  for (const target of inputs) {
    const resolved = path.resolve(target);
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory()) {
      const entries = (await fs.readdir(resolved)).filter((f) => f.endsWith(".json")).sort();
      for (const file of entries) {
        const raw = await fs.readFile(path.join(resolved, file), "utf8");
        reports.push(JSON.parse(raw));
      }
    } else if (resolved.endsWith(".json")) {
      const raw = await fs.readFile(resolved, "utf8");
      reports.push(JSON.parse(raw));
    }
  }
  return reports;
}

async function runSummarize(argv) {
  const inputs = [];
  let githubSummary = false;
  let title = "CI Test Metrics";
  let slowestLimit = 5;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--github-summary") githubSummary = true;
    else if (a === "--title") title = argv[++i];
    else if (a === "--slowest") slowestLimit = Number(argv[++i]);
    else inputs.push(a);
  }

  const reports = await readReports(inputs);
  if (reports.length === 0) {
    console.log("No CI metric JSON files found.");
    return;
  }

  const markdown = buildSummaryMarkdown(reports, { title, slowestLimit });
  process.stdout.write(markdown);

  if (githubSummary && process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `\n${markdown}\n`, "utf8");
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [subcmd, ...rest] = process.argv.slice(2);
  if (subcmd === "record") {
    await runRecord(rest);
  } else if (subcmd === "summarize") {
    await runSummarize(rest);
  } else {
    console.error("Usage: node scripts/ci-step-metrics.mjs <record|summarize> [options]");
    process.exit(2);
  }
}
