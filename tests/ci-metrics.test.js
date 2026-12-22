// Unit tests for CI timing instrumentation, Markdown step summaries, and local
// comparison CLI (000118).
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const loadMjs = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test("test-metrics-reporter collects interleaved parallel files without double-counting suites", async () => {
  const { collectTestEvents } = await loadMjs("scripts/test-metrics-reporter.mjs");

  const fileA = path.join(ROOT, "tests", "a.test.js");
  const fileB = path.join(ROOT, "tests", "b.test.js");
  const events = [
    { type: "test:start", data: { name: "Suite A", nesting: 0, file: fileA } },
    { type: "test:start", data: { name: "Suite B", nesting: 0, file: fileB } },
    { type: "test:start", data: { name: "leaf A1", nesting: 1, file: fileA } },
    { type: "test:start", data: { name: "leaf B1", nesting: 1, file: fileB } },
    { type: "test:pass", data: { name: "leaf A1", nesting: 1, file: fileA, details: { duration_ms: 12.345 } } },
    {
      type: "test:fail",
      data: {
        name: "leaf B1",
        nesting: 1,
        file: fileB,
        details: { duration_ms: 45.6, error: { cause: new Error("expected true\nstack...") } },
      },
    },
    { type: "test:pass", data: { name: "skipped A2", nesting: 1, file: fileA, skip: true, details: { duration_ms: 0.1 } } },
    { type: "test:pass", data: { name: "Suite A", nesting: 0, file: fileA, details: { duration_ms: 20 } } },
    {
      type: "test:fail",
      data: {
        name: "Suite B",
        nesting: 0,
        file: fileB,
        details: { duration_ms: 50, error: { failureType: "subtestsFailed" } },
      },
    },
    {
      type: "test:summary",
      data: {
        file: undefined,
        duration_ms: 123.45,
        counts: { tests: 5, passed: 2, failed: 2, skipped: 1, todo: 0, cancelled: 0 },
      },
    },
  ];

  const report = collectTestEvents(events, {
    cwd: ROOT,
    suite: "unit",
    browser: "chrome",
    env: { RUNNER_OS: "Linux", GITHUB_SHA: "abcdef1234", GITHUB_REF_NAME: "main" },
  });

  assert.equal(report.suite, "unit");
  assert.equal(report.browser, "chrome");
  assert.equal(report.runnerOs, "Linux");
  assert.equal(report.durationMs, 123.45);
  assert.equal(report.exitCode, 1);
  assert.equal(report.tests.length, 3, "parent suite rollups must not be duplicated in leaf tests");
  assert.deepEqual(
    report.tests.map((t) => [t.name, t.file, t.status]),
    [
      ["Suite A > leaf A1", "tests/a.test.js", "pass"],
      ["Suite B > leaf B1", "tests/b.test.js", "fail"],
      ["Suite A > skipped A2", "tests/a.test.js", "skip"],
    ]
  );
  assert.equal(report.failures.length, 1);
  assert.equal(report.failures[0].error, "expected true");
});

test("ci-step-metrics parses pytest/flutter output, formats durations, and renders Markdown summaries", async () => {
  const { formatDuration, parsePytestSummary, parseFlutterSummary, buildSummaryMarkdown } = await loadMjs(
    "scripts/ci-step-metrics.mjs"
  );

  assert.equal(formatDuration(450), "450ms");
  assert.equal(formatDuration(12340), "12.3s");
  assert.equal(formatDuration(125400), "2m 05.4s");
  assert.equal(formatDuration(null), "—");

  assert.deepEqual(parsePytestSummary("......\n42 passed in 1.23s\n"), {
    tests: 42,
    passed: 42,
    failed: 0,
    skipped: 0,
    todo: 0,
    cancelled: 0,
  });
  assert.deepEqual(parsePytestSummary("1 failed, 38 passed, 2 skipped, 1 xfailed in 2.40s"), {
    tests: 42,
    passed: 38,
    failed: 1,
    skipped: 2,
    todo: 1,
    cancelled: 0,
  });
  assert.deepEqual(parseFlutterSummary("00:01 +7: All tests passed!\n"), {
    tests: 7,
    passed: 7,
    failed: 0,
    skipped: 0,
    todo: 0,
    cancelled: 0,
  });
  assert.deepEqual(parseFlutterSummary("00:02 +5 ~1 -2: Some tests failed.\n"), {
    tests: 8,
    passed: 5,
    failed: 2,
    skipped: 1,
    todo: 0,
    cancelled: 0,
  });

  const md = buildSummaryMarkdown(
    [
      {
        suite: "e2e-chrome",
        browser: "chrome",
        runnerOs: "Linux",
        exitCode: 1,
        durationMs: 62000,
        counts: { tests: 18, passed: 17, failed: 1, skipped: 0 },
        tests: [
          { name: "Suite > fast | case", status: "pass", durationMs: 250 },
          { name: "Suite > slow case", status: "fail", durationMs: 8500 },
        ],
        failures: [{ name: "Suite > slow case", error: "Timed out" }],
      },
    ],
    { title: "Test Summary", slowestLimit: 2 }
  );

  assert.match(md, /### Test Summary/);
  assert.match(md, /\| e2e-chrome \| chrome \| Linux \| FAIL \| 18 \| 17 \| 1 \| 0 \| 1m 02\.0s \|/);
  assert.match(md, /Suite > fast \\\| case/);
  assert.match(md, /#### Failures \(1\)/);
  assert.match(md, /Timed out/);
});

test("ci-step-metrics record CLI writes JSON even on failing test and preserves exit code", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kuzgun-ci-step-"));
  try {
    const testFile = path.join(tmpDir, "sample.test.js");
    const outFile = path.join(tmpDir, "out.json");
    fs.writeFileSync(
      testFile,
      [
        'const test = require("node:test");',
        'const assert = require("node:assert/strict");',
        'test("passes", () => assert.equal(1, 1));',
        'test("fails", () => assert.equal(1, 2));',
      ].join("\n")
    );

    let exitCode = 0;
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    try {
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, "scripts", "ci-step-metrics.mjs"),
          "record",
          "--suite",
          "unit-sample",
          "--out",
          outFile,
          "--node-test",
          testFile,
        ],
        { stdio: "pipe", env: childEnv }
      );
    } catch (err) {
      exitCode = err.status;
    }

    assert.equal(exitCode, 1, "record must propagate test failure exit code");
    const report = JSON.parse(fs.readFileSync(outFile, "utf8"));
    assert.equal(report.suite, "unit-sample");
    assert.equal(report.exitCode, 1);
    assert.equal(report.counts.passed, 1);
    assert.equal(report.counts.failed, 1);
    assert.equal(report.failures.length, 1);
    assert.equal(report.failures[0].name, "fails");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ci-metrics summarizes runs, aggregates jobs, compares branches/tests, and deduplicates history", async () => {
  const {
    classifyStep,
    summarizeRun,
    aggregateJobs,
    compareRuns,
    formatDelta,
    formatOverviewReport,
    formatComparisonReport,
    formatSingleRunReport,
    saveRunsToHistory,
    loadRunsFromHistory,
  } = await loadMjs("scripts/ci-metrics.mjs");

  assert.equal(classifyStep("Run actions/checkout@v4"), "setup");
  assert.equal(classifyStep("Run npm run build"), "build");
  assert.equal(classifyStep("Run real-Chrome E2E tests"), "test");
  assert.equal(classifyStep("Post Run actions/checkout@v4"), "overhead");

  const run1 = summarizeRun(
    {
      id: 1001,
      head_branch: "main",
      head_sha: "1111111abcdef",
      status: "completed",
      conclusion: "success",
      created_at: "2026-12-20T10:00:00Z",
      updated_at: "2026-12-20T10:05:00Z",
    },
    [
      {
        id: 1,
        name: "E2E Chrome (ubuntu-latest)",
        status: "completed",
        conclusion: "success",
        created_at: "2026-12-20T10:00:00Z",
        started_at: "2026-12-20T10:00:10Z",
        completed_at: "2026-12-20T10:01:50Z",
        steps: [
          { name: "Run npm ci", started_at: "2026-12-20T10:00:10Z", completed_at: "2026-12-20T10:00:30Z" },
          { name: "Run npm run build", started_at: "2026-12-20T10:00:30Z", completed_at: "2026-12-20T10:00:40Z" },
          { name: "Run real-Chrome E2E tests", started_at: "2026-12-20T10:00:40Z", completed_at: "2026-12-20T10:01:50Z" },
        ],
      },
      {
        id: 2,
        name: "macOS",
        status: "completed",
        conclusion: "success",
        created_at: "2026-12-20T10:00:00Z",
        started_at: "2026-12-20T10:02:00Z",
        completed_at: "2026-12-20T10:05:00Z",
        steps: [],
      },
    ]
  );

  const run2 = summarizeRun(
    {
      id: 1002,
      head_branch: "feat/test",
      head_sha: "2222222abcdef",
      status: "completed",
      conclusion: "failure",
      created_at: "2026-12-21T10:00:00Z",
      updated_at: "2026-12-21T10:06:00Z",
    },
    [
      {
        id: 3,
        name: "E2E Chrome (ubuntu-latest)",
        status: "completed",
        conclusion: "failure",
        created_at: "2026-12-21T10:00:00Z",
        started_at: "2026-12-21T10:00:05Z",
        completed_at: "2026-12-21T10:02:05Z",
        steps: [],
      },
    ]
  );

  assert.equal(run1.wallMs, 300000);
  assert.equal(run1.maxQueueMs, 120000);
  assert.equal(run1.passedJobs, 2);
  assert.equal(run1.jobs[0].phases.setupMs, 20000);
  assert.equal(run1.jobs[0].phases.buildMs, 10000);
  assert.equal(run1.jobs[0].phases.testMs, 70000);

  const agg = aggregateJobs([run1, run2]);
  const chromeAgg = agg.find((j) => j.name === "E2E Chrome (ubuntu-latest)");
  assert.equal(chromeAgg.passRate, 50);
  assert.equal(chromeAgg.avgRunMs, 110000);

  const cmp = compareRuns(run1, run2, {
    baseReports: [{ suite: "e2e-chrome", runnerOs: "Linux", tests: [{ name: "PDF test", status: "pass", durationMs: 2000 }] }],
    headReports: [{ suite: "e2e-chrome", runnerOs: "Linux", tests: [{ name: "PDF test", status: "pass", durationMs: 3500 }] }],
  });
  const chromeCmp = cmp.jobs.find((j) => j.name === "E2E Chrome (ubuntu-latest)");
  assert.equal(chromeCmp.deltaMs, 20000);
  assert.equal(chromeCmp.deltaPct, 20);
  assert.equal(cmp.testDiffs.length, 1);
  assert.equal(cmp.testDiffs[0].deltaMs, 1500);
  assert.equal(formatDelta(20000, 20), "+20.0s (+20%)");
  assert.equal(formatDelta(-1500, -10), "-1.5s (-10%)");

  assert.match(formatOverviewReport([run1, run2]), /Per-Job Timing & Reliability Breakdown/);
  assert.match(formatComparisonReport(cmp), /Largest Per-Test Timing Shifts/);
  assert.match(formatSingleRunReport(run1), /Run #1001/);

  // History persistence deduplicates by runId and sorts newest first.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kuzgun-ci-hist-"));
  try {
    const histFile = path.join(tmpDir, "ci-history.jsonl");
    const first = await saveRunsToHistory([run1], histFile);
    assert.deepEqual(first, { total: 1, added: 1 });
    const second = await saveRunsToHistory([run1, run2], histFile);
    assert.deepEqual(second, { total: 2, added: 1 });
    const loaded = await loadRunsFromHistory(histFile);
    assert.deepEqual(loaded.map((r) => r.runId), [1002, 1001]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
