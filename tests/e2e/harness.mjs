// Playwright real-Chrome harness for testing the built dist/chrome/ extension
// (000076). Uses CDP DOM piercing to interact with the unmodified closed Shadow
// DOM toolbar and invokes toggleReadAloud directly through the real MV3 service
// worker on http://localhost:7860/* pages (covered by real host_permissions).
import { chromium } from "playwright";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST_CHROME = path.join(ROOT, "dist", "chrome");

const BRAVE_CANDIDATES =
  process.platform === "win32"
    ? [
        path.join(process.env.PROGRAMFILES || "C:\\Program Files", "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        process.env.LOCALAPPDATA
          ? path.join(process.env.LOCALAPPDATA, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")
          : null,
      ].filter(Boolean)
    : process.platform === "darwin"
      ? [
          "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
          path.join(os.homedir(), "Applications", "Brave Browser.app", "Contents", "MacOS", "Brave Browser"),
        ]
      : [
          "/usr/bin/brave-browser",
          "/usr/bin/brave-browser-stable",
          "/snap/bin/brave",
          "/usr/bin/brave",
        ];

const OPERA_CANDIDATES =
  process.platform === "win32"
    ? [
        process.env.LOCALAPPDATA
          ? path.join(process.env.LOCALAPPDATA, "Programs", "Opera", "opera.exe")
          : null,
        path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Opera", "opera.exe"),
        path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Opera", "opera.exe"),
      ].filter(Boolean)
    : process.platform === "darwin"
      ? [
          "/Applications/Opera.app/Contents/MacOS/Opera",
          path.join(os.homedir(), "Applications", "Opera.app", "Contents", "MacOS", "Opera"),
        ]
      : [
          "/usr/bin/opera",
          "/usr/bin/opera-stable",
          "/snap/bin/opera",
        ];

export function findBraveExecutable() {
  if (process.env.KUZGUN_E2E_EXECUTABLE) return process.env.KUZGUN_E2E_EXECUTABLE;
  for (const candidate of BRAVE_CANDIDATES) {
    if (fsSync.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Brave browser executable not found (checked: ${BRAVE_CANDIDATES.join(", ")}). ` +
      `Install Brave or set KUZGUN_E2E_EXECUTABLE to its binary path.`
  );
}

export function findOperaExecutable() {
  if (process.env.KUZGUN_E2E_EXECUTABLE) return process.env.KUZGUN_E2E_EXECUTABLE;
  for (const candidate of OPERA_CANDIDATES) {
    if (fsSync.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Opera browser executable not found (checked: ${OPERA_CANDIDATES.join(", ")}). ` +
      `Install Opera or set KUZGUN_E2E_EXECUTABLE to its binary path.`
  );
}

export function getBrowserId() {
  const raw = (process.env.KUZGUN_E2E_BROWSER || process.env.KUZGUN_E2E_CHANNEL || "chrome").toLowerCase();
  if (raw === "edge" || raw === "msedge") return "edge";
  if (raw === "brave") return "brave";
  if (raw === "opera") return "opera";
  return "chrome";
}

export function getBrowserLabel() {
  const id = getBrowserId();
  if (id === "edge") return "Edge";
  if (id === "brave") return "Brave";
  if (id === "opera") return "Opera";
  return "Chrome";
}

export async function waitFor(fn, { timeout = 8000, interval = 50, label = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  const extra = lastErr ? ` (last error: ${lastErr.message})` : "";
  throw new Error(`Timed out after ${timeout}ms waiting for ${label}${extra}`);
}

export async function launchExtension({
  extensionPath = DIST_CHROME,
  extraArgs = [],
  browser = getBrowserId(),
  channel = process.env.KUZGUN_E2E_CHANNEL || undefined,
  executablePath = process.env.KUZGUN_E2E_EXECUTABLE || undefined,
  headless = process.env.KUZGUN_E2E_HEADLESS !== "0",
} = {}) {
  try {
    await fs.stat(path.join(extensionPath, "manifest.json"));
  } catch {
    throw new Error(`Built extension not found at ${extensionPath} — run "npm run build" first`);
  }

  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "read-aloud-e2e-"));
  const launchOpts = {
    headless,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
      "--no-first-run",
      ...extraArgs,
    ],
  };
  if (browser === "brave") {
    // On macOS, Brave's Sparkle updater opens a modal SUUpdatePermissionPrompt
    // window starting on the second launch after install, blocking the main
    // runloop even in headless mode (000090).
    launchOpts.args.push("--disable-brave-update");
  }
  if (browser === "opera" && process.platform === "linux") {
    // On Ubuntu 24.04 CI, opera-stable has no AppArmor userns profile and
    // blocks on keyring/sandbox initialization in headless mode (000109).
    launchOpts.args.push("--no-sandbox", "--disable-dev-shm-usage", "--password-store=basic");
  }
  if (executablePath) {
    launchOpts.executablePath = executablePath;
  } else if (browser === "brave") {
    launchOpts.executablePath = findBraveExecutable();
  } else if (browser === "opera") {
    launchOpts.executablePath = findOperaExecutable();
  } else if (channel) {
    launchOpts.channel = channel;
  } else if (browser === "edge") {
    launchOpts.channel = "msedge";
  } else {
    launchOpts.channel = "chromium";
  }
  const context = await chromium.launchPersistentContext(userDataDir, launchOpts);

  const getWorker = async () => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 10000 });
    return sw;
  };

  const sw = await getWorker();
  const extensionId = new URL(sw.url()).host;

  // Locate an element inside the toolbar's closed Shadow DOM via CDP.
  function findNodeById(node, targetId) {
    if (!node) return null;
    if (Array.isArray(node.attributes)) {
      for (let i = 0; i < node.attributes.length; i += 2) {
        if (node.attributes[i] === "id" && node.attributes[i + 1] === targetId) {
          return node;
        }
      }
    }
    for (const sr of node.shadowRoots || []) {
      const found = findNodeById(sr, targetId);
      if (found) return found;
    }
    for (const child of node.children || []) {
      const found = findNodeById(child, targetId);
      if (found) return found;
    }
    return null;
  }

  async function withToolbarElement(page, id, fnBody, arg) {
    const cdp = await context.newCDPSession(page);
    try {
      const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
      const host = findNodeById(root, "read-aloud-toolbar-host");
      if (!host) return null;
      const target = id ? findNodeById(host, id) : host;
      if (!target) return null;
      const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: target.backendNodeId });
      const { result } = await cdp.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: fnBody,
        arguments: arg === undefined ? [] : [{ value: arg }],
        returnByValue: true,
      });
      return result.value;
    } finally {
      await cdp.detach().catch(() => {});
    }
  }

  async function toggleOnPage(page, selectedText = null) {
    const worker = await getWorker();
    const pageUrl = page.url();
    const ok = await worker.evaluate(
      async ({ url, text }) => {
        const tabs = await chrome.tabs.query({ url });
        const tab = tabs.find((t) => t.url === url) || tabs[0];
        if (!tab) return false;
        await toggleReadAloud(tab.id, text, "shortcut");
        return true;
      },
      { url: pageUrl, text: selectedText }
    );
    if (!ok) throw new Error(`Could not find Chrome tab matching ${pageUrl}`);
  }

  async function setSettings(values) {
    const worker = await getWorker();
    await worker.evaluate((v) => chrome.storage.local.set(v), values);
  }

  async function clearState() {
    const worker = await getWorker();
    await worker.evaluate(async () => {
      await chrome.storage.local.clear();
      await chrome.storage.session.clear();
      serverSeen = null;
      if (await hasOffscreen()) {
        await chrome.offscreen.closeDocument().catch(() => {});
      }
    });
  }

  async function getLog() {
    const worker = await getWorker();
    return worker.evaluate(async () => {
      const entries = await readLog();
      return { count: entries.length, text: formatLog(entries), entries };
    });
  }

  async function hasOffscreen() {
    const worker = await getWorker();
    return worker.evaluate(() => hasOffscreen());
  }

  async function toolbarVisible(page) {
    return page.evaluate(() => Boolean(document.getElementById("read-aloud-toolbar-host")));
  }

  async function toolbarText(page, id) {
    return withToolbarElement(page, id, "function() { return this.textContent; }");
  }

  async function clickToolbar(page, id) {
    const clicked = await withToolbarElement(page, id, "function() { this.click(); return true; }");
    if (!clicked) throw new Error(`Toolbar element #${id} not found`);
  }

  async function setSpeedSlider(page, speed) {
    const ok = await withToolbarElement(
      page,
      "speed-slider",
      `function(val) {
        this.value = String(val);
        this.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }`,
      speed
    );
    if (!ok) throw new Error("Speed slider not found in toolbar");
  }

  async function getHighlights(page) {
    return page.evaluate(() => {
      const read = (name) => {
        const hl = CSS.highlights?.get(name);
        if (!hl) return [];
        return [...hl].map((r) => r.toString());
      };
      return {
        sentence: read("read-aloud-sentence"),
        word: read("read-aloud-word"),
      };
    });
  }

  async function activateTab(page) {
    const worker = await getWorker();
    const pageUrl = page.url();
    await worker.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({ url });
      const tab = tabs.find((t) => t.url === url) || tabs[0];
      if (tab) await chrome.tabs.update(tab.id, { active: true });
    }, pageUrl);
  }

  async function isTabActive(page) {
    const worker = await getWorker();
    const pageUrl = page.url();
    return worker.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({ url });
      const tab = tabs.find((t) => t.url === url) || tabs[0];
      return Boolean(tab?.active);
    }, pageUrl);
  }

  async function toolbarAttr(page, id, attr) {
    return withToolbarElement(
      page,
      id,
      "function(name) { return this.getAttribute(name); }",
      attr
    );
  }

  async function focusToolbar(page, id) {
    const ok = await withToolbarElement(page, id, "function() { this.focus(); return true; }");
    if (!ok) throw new Error(`Toolbar element #${id} not found`);
  }

  async function toolbarHasClass(page, id, className) {
    return withToolbarElement(
      page,
      id,
      "function(cls) { return this.classList.contains(cls); }",
      className
    );
  }

  async function openPopup() {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    return popup;
  }

  async function close() {
    await context.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }

  return {
    context,
    extensionId,
    getWorker,
    toggleOnPage,
    setSettings,
    clearState,
    getLog,
    hasOffscreen,
    toolbarVisible,
    toolbarText,
    toolbarAttr,
    focusToolbar,
    toolbarHasClass,
    clickToolbar,
    setSpeedSlider,
    getHighlights,
    activateTab,
    isTabActive,
    openPopup,
    close,
  };
}
