// Cross-platform launcher for running the Chromium E2E suite against a specific
// Chromium browser (chrome, edge, brave, opera) without needing cross-env.
import { spawnSync } from "node:child_process";

const browser = process.argv[2];
if (!browser) {
  console.error("Usage: node tests/e2e/run-browser.mjs <chrome|edge|brave|opera>");
  process.exit(2);
}

const result = spawnSync(
  process.execPath,
  ["--test", "tests/e2e/extension.e2e.test.mjs"],
  {
    stdio: "inherit",
    env: { ...process.env, KUZGUN_E2E_BROWSER: browser },
  }
);
process.exit(result.status ?? 1);
