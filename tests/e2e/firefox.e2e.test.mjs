// Real-Firefox E2E entrypoint (000081, 000120): loads the unmodified built
// dist/firefox/ MV3 add-on via Selenium/geckodriver and executes the exact same
// unified scenario suite in tests/e2e/scenarios.mjs as Chromium browsers.
import { launchFirefoxExtension } from "./firefox-harness.mjs";
import { registerSharedE2eSuites } from "./scenarios.mjs";

registerSharedE2eSuites({
  browserLabel: "Firefox",
  mockPort: 0,
  launch: () => launchFirefoxExtension(),
  launchNoWebGPU: () => launchFirefoxExtension({ disableWebGPU: true }),
});
