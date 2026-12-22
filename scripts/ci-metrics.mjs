// Local CI measurement, logging, and comparison CLI (000118).
//
// Queries GitHub Actions (`test.yml`) via the `gh` CLI so you can measure and
// compare job timings, queue waits, step breakdowns, pass rates, and (when
// uploaded) per-test JSON artifacts across branches, browsers, and OSes.
//
// Usage:
//   npm run ci:report                                    # last 10 runs + per-job stats
//   npm run ci:report -- --limit 20 --branch main        # filter to a branch
//   npm run ci:report -- --compare main HEAD             # compare latest runs on two refs/IDs
//   npm run ci:report -- --compare 50898496756 50900000  # compare two run IDs
//   npm run ci:report -- --run 50898496756               # detailed single run view
//   npm run ci:report -- --save                          # append runs to .cache/ci-history.jsonl
//   npm run ci:report -- --history                       # read saved local history offline
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./ci-step-metrics.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HISTORY_FILE = path.join(ROOT, ".cache", "ci-history.jsonl");
const WORKFLOW_FILE = "test.yml";

function diffMs(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const a = Date.parse(startIso);
  const b = Date.parse(endIso);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, b - a);
}

export function classifyStep(name = "") {
  const lower = name.toLowerCase();
  if (lower.startsWith("set up job") || lower.startsWith("complete job") || lower.startsWith("post ")) {
    return "overhead";
  }
  if (/\bnpm run build\b|^build\b/.test(lower)) {
    return "build";
  }
  if (/\b(run .*tests?|npm test|pytest|e2e|test:e2e)\b/.test(lower)) {
    return "test";
  }
  return "setup";
}

export function summarizeJob(job) {
  const queueMs = diffMs(job.created_at, job.started_at);
  const runMs = diffMs(job.started_at, job.completed_at);
  const totalMs = diffMs(job.created_at, job.completed_at);

  const phases = { setupMs: 0, buildMs: 0, testMs: 0, overheadMs: 0 };
  const steps = [];
  for (const step of job.steps || []) {
    const ms = diffMs(step.started_at, step.completed_at) ?? 0;
    const phase = classifyStep(step.name);
    phases[`${phase}Ms`] += ms;
    steps.push({
      name: step.name,
      phase,
      conclusion: step.conclusion || step.status || null,
      durationMs: ms,
    });
  }

  return {
    id: job.id,
    name: job.name,
    status: job.status,
    conclusion: job.conclusion || job.status,
    runnerName: job.runner_name || null,
    createdAt: job.created_at,
    startedAt: job.started_at,
    completedAt: job.completed_at,
    queueMs,
    runMs,
    totalMs,
    phases,
    steps,
  };
}

export function summarizeRun(run, rawJobs = []) {
  const jobs = rawJobs.map(summarizeJob);
  const completedJobs = jobs.filter((j) => j.completedAt);
  const endTs = completedJobs.length
    ? Math.max(...completedJobs.map((j) => Date.parse(j.completedAt)).filter(Number.isFinite))
    : Date.parse(run.updated_at || run.created_at);
  const startTs = Date.parse(run.created_at);
  const wallMs = Number.isFinite(startTs) && Number.isFinite(endTs) ? Math.max(0, endTs - startTs) : null;

  const queues = jobs.map((j) => j.queueMs).filter((v) => typeof v === "number");
  const maxQueueMs = queues.length ? Math.max(...queues) : null;
  const passedJobs = jobs.filter((j) => j.conclusion === "success").length;
  const failedJobs = jobs.filter((j) => j.conclusion === "failure").length;

  return {
    runId: run.id,
    runNumber: run.run_number ?? null,
    branch: run.head_branch || null,
    commit: run.head_sha ? run.head_sha.slice(0, 7) : null,
    fullSha: run.head_sha || null,
    event: run.event || null,
    title: run.display_title || null,
    status: run.status,
    conclusion: run.conclusion || run.status,
    createdAt: run.created_at,
    url: run.html_url || null,
    wallMs,
    maxQueueMs,
    passedJobs,
    failedJobs,
    totalJobs: jobs.length,
    jobs,
  };
}

export function aggregateJobs(runs) {
  const byName = new Map();
  for (const run of runs) {
    for (const job of run.jobs || []) {
      let bucket = byName.get(job.name);
      if (!bucket) {
        bucket = {
          name: job.name,
          runs: 0,
          passed: 0,
          failed: 0,
          runDurations: [],
          queueDurations: [],
          setupDurations: [],
          buildDurations: [],
          testDurations: [],
        };
        byName.set(job.name, bucket);
      }
      bucket.runs++;
      if (job.conclusion === "success") bucket.passed++;
      else if (job.conclusion === "failure") bucket.failed++;
      if (typeof job.runMs === "number") bucket.runDurations.push(job.runMs);
      if (typeof job.queueMs === "number") bucket.queueDurations.push(job.queueMs);
      if (job.phases) {
        bucket.setupDurations.push(job.phases.setupMs || 0);
        bucket.buildDurations.push(job.phases.buildMs || 0);
        bucket.testDurations.push(job.phases.testMs || 0);
      }
    }
  }

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const min = (arr) => (arr.length ? Math.min(...arr) : null);
  const max = (arr) => (arr.length ? Math.max(...arr) : null);

  return [...byName.values()]
    .map((b) => ({
      name: b.name,
      runs: b.runs,
      passed: b.passed,
      failed: b.failed,
      passRate: b.runs ? Math.round((b.passed / b.runs) * 100) : 0,
      avgRunMs: avg(b.runDurations),
      minRunMs: min(b.runDurations),
      maxRunMs: max(b.runDurations),
      avgQueueMs: avg(b.queueDurations),
      avgSetupMs: avg(b.setupDurations),
      avgBuildMs: avg(b.buildDurations),
      avgTestMs: avg(b.testDurations),
    }))
    .sort((a, b) => (b.avgRunMs ?? 0) - (a.avgRunMs ?? 0));
}

export function compareRuns(baseRun, headRun, { baseReports = [], headReports = [] } = {}) {
  const baseByName = new Map((baseRun.jobs || []).map((j) => [j.name, j]));
  const headByName = new Map((headRun.jobs || []).map((j) => [j.name, j]));
  const names = [...new Set([...baseByName.keys(), ...headByName.keys()])].sort();

  const jobs = names.map((name) => {
    const b = baseByName.get(name) || null;
    const h = headByName.get(name) || null;
    const deltaMs =
      b && h && typeof b.runMs === "number" && typeof h.runMs === "number"
        ? h.runMs - b.runMs
        : null;
    const deltaPct =
      deltaMs !== null && b.runMs > 0 ? Number(((deltaMs / b.runMs) * 100).toFixed(1)) : null;

    return {
      name,
      baseConclusion: b?.conclusion || "—",
      headConclusion: h?.conclusion || "—",
      baseRunMs: b?.runMs ?? null,
      headRunMs: h?.runMs ?? null,
      deltaMs,
      deltaPct,
      baseQueueMs: b?.queueMs ?? null,
      headQueueMs: h?.queueMs ?? null,
    };
  });

  // Per-test diff when JSON metric artifacts are available for both runs.
  const indexTests = (reports) => {
    const map = new Map();
    for (const r of reports) {
      const prefix = `${r.suite || "suite"} (${r.runnerOs || r.os || "?"})`;
      for (const t of r.tests || []) {
        map.set(`${prefix} :: ${t.name}`, {
          suite: prefix,
          name: t.name,
          status: t.status,
          durationMs: t.durationMs,
        });
      }
    }
    return map;
  };

  const bTests = indexTests(baseReports);
  const hTests = indexTests(headReports);
  const testDiffs = [];
  for (const [key, h] of hTests.entries()) {
    const b = bTests.get(key);
    if (!b) continue;
    const deltaMs = Number((h.durationMs - b.durationMs).toFixed(2));
    testDiffs.push({
      suite: h.suite,
      name: h.name,
      baseMs: b.durationMs,
      headMs: h.durationMs,
      deltaMs,
      baseStatus: b.status,
      headStatus: h.status,
    });
  }
  testDiffs.sort((a, b) => Math.abs(b.deltaMs) - Math.abs(a.deltaMs));

  const wallDeltaMs =
    typeof baseRun.wallMs === "number" && typeof headRun.wallMs === "number"
      ? headRun.wallMs - baseRun.wallMs
      : null;

  return {
    base: baseRun,
    head: headRun,
    wallDeltaMs,
    jobs,
    testDiffs,
  };
}

export function formatDelta(deltaMs, deltaPct = null) {
  if (typeof deltaMs !== "number" || !Number.isFinite(deltaMs)) return "—";
  const sign = deltaMs > 0 ? "+" : deltaMs < 0 ? "-" : "";
  const body = formatDuration(Math.abs(deltaMs));
  if (typeof deltaPct === "number" && Number.isFinite(deltaPct)) {
    const pctSign = deltaPct > 0 ? "+" : "";
    return `${sign}${body} (${pctSign}${deltaPct}%)`;
  }
  return `${sign}${body}`;
}

function renderTable(headers, rows, rightAlign = new Set()) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length))
  );
  const pad = (val, i) => {
    const s = String(val ?? "");
    return rightAlign.has(i) ? s.padStart(widths[i]) : s.padEnd(widths[i]);
  };
  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [
    headers.map(pad).join("  "),
    sep,
    ...rows.map((r) => r.map(pad).join("  ")),
  ].join("\n");
}

export function formatOverviewReport(runs) {
  const lines = [];
  lines.push(`Recent CI Runs (${runs.length})`);
  lines.push("");

  const runRows = runs.map((r) => [
    String(r.runId),
    (r.createdAt || "").slice(0, 16).replace("T", " "),
    (r.branch || "—").slice(0, 32),
    r.commit || "—",
    (r.conclusion || "—").toUpperCase(),
    `${r.passedJobs}/${r.totalJobs}`,
    formatDuration(r.wallMs),
    formatDuration(r.maxQueueMs),
  ]);
  lines.push(
    renderTable(
      ["Run ID", "Created (UTC)", "Branch", "SHA", "Status", "Jobs", "Wall", "Max Queue"],
      runRows,
      new Set([5, 6, 7])
    )
  );

  const agg = aggregateJobs(runs);
  if (agg.length > 0) {
    lines.push("");
    lines.push("Per-Job Timing & Reliability Breakdown (sorted by avg run time)");
    lines.push("");
    const jobRows = agg.map((j) => [
      j.name,
      `${j.passed}/${j.runs} (${j.passRate}%)`,
      formatDuration(j.avgRunMs),
      `${formatDuration(j.minRunMs)} / ${formatDuration(j.maxRunMs)}`,
      formatDuration(j.avgQueueMs),
      formatDuration(j.avgSetupMs),
      formatDuration(j.avgBuildMs),
      formatDuration(j.avgTestMs),
    ]);
    lines.push(
      renderTable(
        ["Job", "Pass Rate", "Avg Run", "Min / Max", "Avg Queue", "Setup", "Build", "Tests"],
        jobRows,
        new Set([1, 2, 3, 4, 5, 6, 7])
      )
    );
  }

  return `${lines.join("\n")}\n`;
}

export function formatComparisonReport(cmp, { maxTests = 10 } = {}) {
  const lines = [];
  lines.push(
    `CI Comparison: ${cmp.base.branch || cmp.base.runId} (${cmp.base.commit || "?"} #${cmp.base.runId}) -> ${cmp.head.branch || cmp.head.runId} (${cmp.head.commit || "?"} #${cmp.head.runId})`
  );
  lines.push(
    `Wall time: ${formatDuration(cmp.base.wallMs)} -> ${formatDuration(cmp.head.wallMs)} (${formatDelta(cmp.wallDeltaMs)}) | Jobs passed: ${cmp.base.passedJobs}/${cmp.base.totalJobs} -> ${cmp.head.passedJobs}/${cmp.head.totalJobs}`
  );
  lines.push("");

  const rows = cmp.jobs.map((j) => [
    j.name,
    `${j.baseConclusion} -> ${j.headConclusion}`,
    formatDuration(j.baseRunMs),
    formatDuration(j.headRunMs),
    formatDelta(j.deltaMs, j.deltaPct),
    `${formatDuration(j.baseQueueMs)} -> ${formatDuration(j.headQueueMs)}`,
  ]);
  lines.push(
    renderTable(
      ["Job", "Status", "Base Run", "Head Run", "Delta", "Queue"],
      rows,
      new Set([2, 3, 4, 5])
    )
  );

  if (cmp.testDiffs.length > 0) {
    lines.push("");
    lines.push(`Largest Per-Test Timing Shifts (top ${Math.min(maxTests, cmp.testDiffs.length)})`);
    lines.push("");
    const testRows = cmp.testDiffs.slice(0, maxTests).map((t) => [
      t.suite,
      t.name.slice(0, 60),
      formatDuration(t.baseMs),
      formatDuration(t.headMs),
      formatDelta(t.deltaMs),
    ]);
    lines.push(
      renderTable(["Suite", "Test", "Base", "Head", "Delta"], testRows, new Set([2, 3, 4]))
    );
  }

  return `${lines.join("\n")}\n`;
}

export function formatSingleRunReport(run, reports = []) {
  const lines = [];
  lines.push(
    `Run #${run.runId} (${run.branch || "?"} @ ${run.commit || "?"}) — ${(run.conclusion || "").toUpperCase()}`
  );
  lines.push(
    `Wall: ${formatDuration(run.wallMs)} | Max Queue: ${formatDuration(run.maxQueueMs)} | Jobs: ${run.passedJobs}/${run.totalJobs} passed`
  );
  if (run.url) lines.push(`URL: ${run.url}`);
  lines.push("");

  const rows = [...run.jobs]
    .sort((a, b) => (b.runMs ?? 0) - (a.runMs ?? 0))
    .map((j) => [
      j.name,
      (j.conclusion || "—").toUpperCase(),
      formatDuration(j.queueMs),
      formatDuration(j.runMs),
      formatDuration(j.phases?.setupMs),
      formatDuration(j.phases?.buildMs),
      formatDuration(j.phases?.testMs),
    ]);
  lines.push(
    renderTable(
      ["Job", "Status", "Queue", "Run", "Setup", "Build", "Tests"],
      rows,
      new Set([2, 3, 4, 5, 6])
    )
  );

  const allTests = reports.flatMap((r) =>
    (r.tests || []).map((t) => ({ ...t, suite: `${r.suite} (${r.runnerOs || r.os})` }))
  );
  if (allTests.length > 0) {
    lines.push("");
    lines.push("Slowest 10 Individual Tests (from uploaded CI metric artifacts)");
    lines.push("");
    const slowest = [...allTests]
      .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
      .slice(0, 10)
      .map((t) => [t.suite, t.name.slice(0, 65), t.status, formatDuration(t.durationMs)]);
    lines.push(renderTable(["Suite", "Test", "Status", "Duration"], slowest, new Set([3])));
  }

  return `${lines.join("\n")}\n`;
}

function ghJson(args) {
  const out = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out);
}

function detectRepo() {
  if (process.env.KUZGUN_GH_REPO) return process.env.KUZGUN_GH_REPO;
  try {
    const out = execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (out) return out;
  } catch {
    // Fallback to git remote below.
  }
  const remote = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  const match = remote.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
  if (!match) throw new Error(`Could not infer GitHub repo from origin: ${remote}`);
  return match[1];
}

function currentBranch() {
  return execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
}

function fetchRuns(repo, { limit = 10, branch = null } = {}) {
  const params = new URLSearchParams({ per_page: String(limit), status: "completed" });
  if (branch) params.set("branch", branch);
  const data = ghJson(["api", `repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?${params}`]);
  return data.workflow_runs || [];
}

function fetchRunWithJobs(repo, run) {
  const jobsData = ghJson(["api", `repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`]);
  return summarizeRun(run, jobsData.jobs || []);
}

function resolveRefToRun(repo, ref) {
  if (/^\d+$/.test(ref)) {
    const run = ghJson(["api", `repos/${repo}/actions/runs/${ref}`]);
    return fetchRunWithJobs(repo, run);
  }
  let branch = ref;
  if (ref === "HEAD") {
    branch = currentBranch();
  } else if (/^(#|pr:)\d+$/i.test(ref)) {
    const num = ref.replace(/^(#|pr:)/i, "");
    const pr = ghJson(["pr", "view", num, "--json", "headRefName"]);
    branch = pr.headRefName;
  }
  const runs = fetchRuns(repo, { limit: 1, branch });
  if (runs.length === 0) {
    throw new Error(`No completed ${WORKFLOW_FILE} runs found for "${ref}" (branch: ${branch})`);
  }
  return fetchRunWithJobs(repo, runs[0]);
}

async function downloadRunMetricArtifacts(repo, runId) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `kuzgun-ci-${runId}-`));
  try {
    execFileSync(
      "gh",
      ["run", "download", String(runId), "--repo", repo, "--pattern", "ci-metrics-*", "--dir", tmpDir],
      { stdio: "ignore" }
    );
    const reports = [];
    async function walk(dir) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (e.name.endsWith(".json")) {
          reports.push(JSON.parse(await fs.readFile(full, "utf8")));
        }
      }
    }
    await walk(tmpDir);
    return reports;
  } catch {
    return [];
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function saveRunsToHistory(runs, historyPath = HISTORY_FILE) {
  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  const existing = new Map();
  try {
    const raw = await fs.readFile(historyPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const obj = JSON.parse(line);
      existing.set(obj.runId, obj);
    }
  } catch {
    // No existing history yet.
  }
  let added = 0;
  for (const r of runs) {
    if (!existing.has(r.runId)) added++;
    existing.set(r.runId, r);
  }
  const ordered = [...existing.values()].sort(
    (a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)
  );
  const content = ordered.map((r) => JSON.stringify(r)).join("\n") + (ordered.length ? "\n" : "");
  await fs.writeFile(historyPath, content, "utf8");
  return { total: ordered.length, added };
}

export async function loadRunsFromHistory(historyPath = HISTORY_FILE) {
  try {
    const raw = await fs.readFile(historyPath, "utf8");
    return raw
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

function parseCliArgs(argv) {
  const opts = {
    limit: 10,
    branch: null,
    compare: null,
    run: null,
    save: false,
    history: false,
    details: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--limit") opts.limit = Number(argv[++i]);
    else if (a === "--branch") opts.branch = argv[++i];
    else if (a === "--compare") {
      const baseRef = argv[++i];
      const headRef = argv[++i];
      if (!baseRef || !headRef || baseRef.startsWith("--") || headRef.startsWith("--")) {
        throw new Error("--compare requires two refs: <base> <head> (e.g. main pr:87)");
      }
      opts.compare = [baseRef, headRef];
    }
    else if (a === "--run") opts.run = argv[++i];
    else if (a === "--save") opts.save = true;
    else if (a === "--history") opts.history = true;
    else if (a === "--details") opts.details = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") {
      console.log(
        [
          "Usage: node scripts/ci-metrics.mjs [options]",
          "  --limit <N>              Number of recent runs to fetch (default: 10)",
          "  --branch <name>          Filter recent runs to a branch",
          "  --compare <base> <head>  Compare two branches, PRs (pr:87), or run IDs (supports HEAD)",
          "  --run <id>               Inspect a single run in detail",
          "  --details                Also download ci-metrics-* artifacts for per-test breakdown",
          "  --save                   Append fetched runs to .cache/ci-history.jsonl",
          "  --history                Read saved runs from .cache/ci-history.jsonl offline",
          "  --json                   Output raw JSON",
        ].join("\n")
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.history) {
    let runs = await loadRunsFromHistory();
    if (opts.branch) runs = runs.filter((r) => r.branch === opts.branch);
    runs = runs.slice(0, opts.limit);
    if (runs.length === 0) {
      console.log("No saved CI history in .cache/ci-history.jsonl yet. Run with --save first.");
      return;
    }
    if (opts.json) console.log(JSON.stringify(runs, null, 2));
    else process.stdout.write(formatOverviewReport(runs));
    return;
  }

  const repo = detectRepo();

  if (opts.compare) {
    const [baseRef, headRef] = opts.compare;
    const baseRun = resolveRefToRun(repo, baseRef);
    const headRun = resolveRefToRun(repo, headRef);
    const baseReports = opts.details ? await downloadRunMetricArtifacts(repo, baseRun.runId) : [];
    const headReports = opts.details ? await downloadRunMetricArtifacts(repo, headRun.runId) : [];
    const cmp = compareRuns(baseRun, headRun, { baseReports, headReports });
    if (opts.save) await saveRunsToHistory([baseRun, headRun]);
    if (opts.json) console.log(JSON.stringify(cmp, null, 2));
    else process.stdout.write(formatComparisonReport(cmp));
    return;
  }

  if (opts.run) {
    const run = resolveRefToRun(repo, opts.run);
    const reports = opts.details ? await downloadRunMetricArtifacts(repo, run.runId) : [];
    if (opts.save) await saveRunsToHistory([run]);
    if (opts.json) console.log(JSON.stringify({ run, reports }, null, 2));
    else process.stdout.write(formatSingleRunReport(run, reports));
    return;
  }

  const rawRuns = fetchRuns(repo, { limit: opts.limit, branch: opts.branch });
  const runs = rawRuns.map((r) => fetchRunWithJobs(repo, r));
  if (opts.save) {
    const { total, added } = await saveRunsToHistory(runs);
    if (!opts.json) console.error(`Saved CI history (${added} new, ${total} total) -> .cache/ci-history.jsonl`);
  }
  if (opts.json) console.log(JSON.stringify(runs, null, 2));
  else process.stdout.write(formatOverviewReport(runs));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
