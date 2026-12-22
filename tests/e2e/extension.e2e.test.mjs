// Real-Chromium E2E entrypoint (Chrome, Edge, Brave, Opera; 000076, 000120):
// loads the unmodified built dist/chrome/ extension via Playwright and executes
// the unified scenario suite in tests/e2e/scenarios.mjs.
import { getBrowserLabel, launchExtension } from "./harness.mjs";
import { registerSharedE2eSuites } from "./scenarios.mjs";

registerSharedE2eSuites({
  browserLabel: getBrowserLabel(),
  mockPort: 7860,
  launch: () => launchExtension(),
  // --disable-gpu makes navigator.gpu.requestAdapter() return null across
  // desktop and CI machines, matching a browser without usable WebGPU.
  launchNoWebGPU: () => launchExtension({ extraArgs: ["--disable-gpu"] }),
});
