// Custom Node test runner reporter that emits structured per-test JSON metrics
// (000118). Used alongside the human-readable `spec` reporter via:
//   node --test --test-reporter=spec --test-reporter-destination=stdout \
//     --test-reporter=./scripts/test-metrics-reporter.mjs \
//     --test-reporter-destination=.cache/ci-metrics/unit.json "tests/*.test.js"
import path from "node:path";

function normalizeFile(file, cwd = process.cwd()) {
  if (!file) return null;
  const rel = path.relative(cwd, file).replaceAll(path.sep, "/");
  return rel.startsWith("..") ? file : rel;
}

function errorSummary(err) {
  if (!err) return "Test failed";
  if (typeof err === "string") return err;
  const cause = err.cause && err.cause !== err ? err.cause : err;
  const msg = cause.message || err.message || String(cause);
  return msg.split(/\r?\n/)[0].slice(0, 300);
}

// Pure collector for node:test reporter events. Test files run concurrently in
// node --test, so parent/child stacks are tracked per file path to prevent
// interleaved events from mixing test names across files.
export function createMetricsCollector(meta = {}) {
  const cwd = meta.cwd || process.cwd();
  const stacks = new Map(); // fileKey -> [{ name, nesting, hasChildren }]
  const tests = [];
  const failures = [];
  let summaryCounts = null;
  let summaryDurationMs = null;
  const startedAt = meta.startedAt || new Date().toISOString();

  function stackFor(fileKey) {
    let stack = stacks.get(fileKey);
    if (!stack) {
      stack = [];
      stacks.set(fileKey, stack);
    }
    return stack;
  }

  function handle(event) {
    if (!event || !event.type) return;
    const data = event.data || {};
    const fileKey = data.file || "<default>";

    if (event.type === "test:start") {
      const stack = stackFor(fileKey);
      const nesting = data.nesting ?? 0;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].nesting < nesting) {
          stack[i].hasChildren = true;
          break;
        }
      }
      stack.push({ name: data.name || "(unnamed)", nesting, hasChildren: false });
      return;
    }

    if (event.type === "test:pass" || event.type === "test:fail") {
      const stack = stackFor(fileKey);
      const nesting = data.nesting ?? 0;
      let popped = null;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].nesting === nesting && stack[i].name === data.name) {
          popped = stack.splice(i, 1)[0];
          break;
        }
      }
      if (!popped && stack.length > 0 && stack[stack.length - 1].nesting === nesting) {
        popped = stack.pop();
      }

      const ancestors = stack.filter((f) => f.nesting < nesting).map((f) => f.name);
      const fullName = [...ancestors, data.name || popped?.name || "(unnamed)"].join(" > ");
      const durationMs = Number((data.details?.duration_ms ?? 0).toFixed(2));
      const relFile = normalizeFile(data.file, cwd);
      const hasChildren = Boolean(popped?.hasChildren);

      const isSubtestRollup =
        hasChildren &&
        (event.type === "test:pass" || data.details?.error?.failureType === "subtestsFailed");
      if (isSubtestRollup) return;

      let status;
      if (data.skip) status = "skip";
      else if (data.todo) status = "todo";
      else status = event.type === "test:pass" ? "pass" : "fail";

      const record = {
        name: fullName,
        file: relFile,
        status,
        durationMs,
      };
      tests.push(record);

      if (status === "fail") {
        failures.push({
          name: fullName,
          file: relFile,
          durationMs,
          error: errorSummary(data.details?.error),
        });
      }
      return;
    }

    if (event.type === "test:summary") {
      // Node emits a summary per file and a final overall summary with file == null.
      if (!data.file && data.counts) {
        summaryCounts = {
          tests: data.counts.tests ?? 0,
          passed: data.counts.passed ?? 0,
          failed: data.counts.failed ?? 0,
          skipped: data.counts.skipped ?? 0,
          todo: data.counts.todo ?? 0,
          cancelled: data.counts.cancelled ?? 0,
        };
        if (typeof data.duration_ms === "number") {
          summaryDurationMs = Number(data.duration_ms.toFixed(2));
        }
      }
    }
  }

  function finalize(extraMeta = {}) {
    const counts = summaryCounts || {
      tests: tests.length,
      passed: tests.filter((t) => t.status === "pass").length,
      failed: tests.filter((t) => t.status === "fail").length,
      skipped: tests.filter((t) => t.status === "skip").length,
      todo: tests.filter((t) => t.status === "todo").length,
      cancelled: 0,
    };
    const durationMs =
      summaryDurationMs ??
      Number(tests.reduce((acc, t) => acc + t.durationMs, 0).toFixed(2));

    const env = meta.env || process.env;
    return {
      schemaVersion: 1,
      suite: extraMeta.suite || meta.suite || env.KUZGUN_METRICS_SUITE || "node-test",
      job: extraMeta.job || meta.job || env.KUZGUN_METRICS_JOB || env.GITHUB_JOB || null,
      browser: extraMeta.browser ?? meta.browser ?? (env.KUZGUN_METRICS_BROWSER || null),
      os: extraMeta.os || meta.os || process.platform,
      runnerOs: extraMeta.runnerOs || meta.runnerOs || env.RUNNER_OS || process.platform,
      nodeVersion: extraMeta.nodeVersion || meta.nodeVersion || process.version,
      commit: extraMeta.commit || meta.commit || env.GITHUB_SHA || null,
      branch:
        extraMeta.branch ||
        meta.branch ||
        env.GITHUB_HEAD_REF ||
        env.GITHUB_REF_NAME ||
        null,
      runId: extraMeta.runId || meta.runId || env.GITHUB_RUN_ID || null,
      startedAt,
      finishedAt: extraMeta.finishedAt || new Date().toISOString(),
      durationMs,
      exitCode: counts.failed > 0 || counts.cancelled > 0 ? 1 : 0,
      counts,
      tests,
      failures,
    };
  }

  return { handle, finalize };
}

export function collectTestEvents(events, meta = {}) {
  const collector = createMetricsCollector(meta);
  for (const event of events) collector.handle(event);
  return collector.finalize();
}

export default async function* metricsReporter(source) {
  const collector = createMetricsCollector();
  for await (const event of source) {
    collector.handle(event);
  }
  yield `${JSON.stringify(collector.finalize(), null, 2)}\n`;
}
