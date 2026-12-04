// Selenium real-Firefox harness for testing the built dist/firefox/ extension
// (000081). Uses geckodriver's installAddon(dir, true) to load the unmodified
// MV3 add-on and W3C WebDriver's element.getShadowRoot() to interact with the
// closed Shadow DOM toolbar.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST_FIREFOX = path.join(ROOT, "dist", "firefox");
const ADDON_ID = "read-aloud@umutakin-dev";

const require = createRequire(path.join(ROOT, "package.json"));
const { Builder, By } = require("selenium-webdriver");
const firefox = require("selenium-webdriver/firefox");

export { waitFor } from "./harness.mjs";

function findFirefoxBinary() {
  if (process.env.FIREFOX_BIN && fs.existsSync(process.env.FIREFOX_BIN)) {
    return process.env.FIREFOX_BIN;
  }
  const lookup = process.platform === "win32" ? "where" : "which";
  const found = spawnSync(lookup, ["firefox"], { encoding: "utf8" });
  if (!found.error && found.status === 0) {
    const first = found.stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) return first;
  }
  const candidates =
    process.platform === "win32"
      ? [
          path.join(process.env.ProgramFiles || "C:\\Program Files", "Mozilla Firefox", "firefox.exe"),
          path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Mozilla Firefox", "firefox.exe"),
          path.join(process.env.LOCALAPPDATA || "", "Mozilla Firefox", "firefox.exe"),
        ]
      : process.platform === "darwin"
        ? ["/Applications/Firefox.app/Contents/MacOS/firefox"]
        : ["/usr/bin/firefox", "/usr/bin/firefox-esr"];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

export async function launchFirefoxExtension({
  extensionPath = DIST_FIREFOX,
  disableWebGPU = false,
  origin = "http://localhost:7860/*",
} = {}) {
  try {
    await fsp.stat(path.join(extensionPath, "manifest.json"));
  } catch {
    throw new Error(`Built extension not found at ${extensionPath} — run "npm run build" first`);
  }

  // Firefox 139+ requires this env var for Marionette chrome-context calls,
  // which we use once at startup to look up the installed add-on's UUID and
  // confirm localhost host permission.
  process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS = "1";

  const options = new firefox.Options();
  options.addArguments("-headless");
  options.setPreference("media.volume_scale", "0.0");
  options.setPreference("media.autoplay.default", 0);
  if (disableWebGPU) {
    options.setPreference("dom.webgpu.enabled", false);
  }
  const binary = findFirefoxBinary();
  if (binary) options.setBinary(binary);

  const driver = await new Builder().forBrowser("firefox").setFirefoxOptions(options).build();

  let uuid;
  try {
    await driver.installAddon(extensionPath, true);
    await driver.setContext(firefox.Context.CHROME);
    const info = await driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      (async () => {
        const id = ${JSON.stringify(ADDON_ID)};
        const uuids = JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids", "{}"));
        const { ExtensionPermissions } = ChromeUtils.importESModule(
          "resource://gre/modules/ExtensionPermissions.sys.mjs"
        );
        const policy = WebExtensionPolicy.getByID(id);
        await ExtensionPermissions.add(
          id,
          {
            permissions: [],
            origins: ["http://localhost/*", "http://127.0.0.1/*"],
          },
          policy && policy.extension
        );
        done({ uuid: uuids[id] });
      })().catch((e) => done({ error: String(e) }));
    `);
    await driver.setContext(firefox.Context.CONTENT);
    if (info?.error || !info?.uuid) {
      throw new Error(`Could not resolve Firefox extension UUID: ${info?.error || "missing"}`);
    }
    uuid = info.uuid;
  } catch (err) {
    await driver.quit().catch(() => {});
    throw err;
  }

  // Keep a dedicated extension control tab open so we can drive the background
  // page (toggleReadAloud, storage, debug log) without disturbing content tabs.
  const controlHandle = await driver.getWindowHandle();
  await driver.get(`moz-extension://${uuid}/popup.html`);

  async function inBackground(fnSource, arg = null) {
    const prev = await driver.getWindowHandle();
    await driver.switchTo().window(controlHandle);
    try {
      return await driver.executeAsyncScript(
        `
        const arg = arguments[0];
        const done = arguments[arguments.length - 1];
        browser.runtime.getBackgroundPage().then(async (bg) => {
          try {
            const fn = ${fnSource};
            const val = await fn(bg, arg);
            done({ ok: true, value: val });
          } catch (e) {
            done({ ok: false, error: String(e && e.stack || e) });
          }
        }, (e) => done({ ok: false, error: String(e) }));
        `,
        arg
      );
    } finally {
      if (prev && prev !== controlHandle) {
        await driver.switchTo().window(prev).catch(() => {});
      }
    }
  }

  async function evalBg(fnSource, arg = null) {
    const res = await inBackground(fnSource, arg);
    if (!res?.ok) throw new Error(`Firefox background eval failed: ${res?.error}`);
    return res.value;
  }

  async function openPage(url) {
    await driver.switchTo().newWindow("tab");
    const handle = await driver.getWindowHandle();
    await driver.get(url);
    return {
      handle,
      url: () => driver.getCurrentUrl(),
      reload: async () => {
        await driver.switchTo().window(handle);
        await driver.navigate().refresh();
      },
      close: async () => {
        await driver.switchTo().window(handle).catch(() => {});
        await driver.close().catch(() => {});
        await driver.switchTo().window(controlHandle).catch(() => {});
      },
    };
  }

  async function openPopup() {
    return openPage(`moz-extension://${uuid}/popup.html`);
  }

  async function toggleOnPage(page, selectedText = null) {
    await driver.switchTo().window(page.handle);
    const pageUrl = await driver.getCurrentUrl();
    const ok = await evalBg(
      `async (bg, { url, text }) => {
        const tabs = await bg.browser.tabs.query({});
        const tab = tabs.find((t) => t.url === url);
        if (!tab) return { ok: false, seen: tabs.map((t) => t.url || "(no url)") };
        await bg.toggleReadAloud(tab.id, text, "shortcut");
        return { ok: true };
      }`,
      { url: pageUrl, text: selectedText }
    );
    await driver.switchTo().window(page.handle);
    if (!ok?.ok) {
      throw new Error(`Could not find Firefox tab matching ${pageUrl} (seen: ${(ok?.seen || []).join(", ")})`);
    }
  }

  async function setSettings(values) {
    await evalBg(`async (bg, v) => bg.chrome.storage.local.set(v)`, values);
  }

  async function clearState() {
    await evalBg(`async (bg) => {
      try { await bg.ReadAloudPlayer?.handle({ type: "OFFSCREEN_STOP" }); } catch {}
      await bg.chrome.storage.local.clear();
      await bg.chrome.storage.session?.clear?.();
      bg.serverSeen = null;
    }`);
  }

  async function getLog() {
    return evalBg(`async (bg) => {
      const entries = await bg.readLog();
      return { count: entries.length, text: bg.formatLog(entries), entries };
    }`);
  }

  async function getBackgroundInfo() {
    return evalBg(`async (bg) => ({
      hasToggle: typeof bg.toggleReadAloud === "function",
      hasPlayer: typeof bg.ReadAloudPlayer?.handle === "function",
    })`);
  }

  async function toolbarVisible(page) {
    await driver.switchTo().window(page.handle);
    return driver.executeScript("return Boolean(document.getElementById('read-aloud-toolbar-host'))");
  }

  async function findToolbarEl(page, id) {
    await driver.switchTo().window(page.handle);
    const hosts = await driver.findElements(By.id("read-aloud-toolbar-host"));
    if (hosts.length === 0) return null;
    const sr = await hosts[0].getShadowRoot();
    const els = await sr.findElements(By.id(id));
    return els[0] || null;
  }

  async function toolbarText(page, id) {
    const el = await findToolbarEl(page, id);
    return el ? driver.executeScript("return arguments[0].textContent;", el) : null;
  }

  async function toolbarAttr(page, id, attr) {
    const el = await findToolbarEl(page, id);
    return el ? el.getAttribute(attr) : null;
  }

  async function clickToolbar(page, id) {
    const el = await findToolbarEl(page, id);
    if (!el) throw new Error(`Toolbar element #${id} not found`);
    await driver.executeScript("arguments[0].click();", el);
  }

  async function setSpeedSlider(page, speed) {
    const el = await findToolbarEl(page, "speed-slider");
    if (!el) throw new Error("Speed slider not found in toolbar");
    await driver.executeScript(
      `arguments[0].value = String(arguments[1]);
       arguments[0].dispatchEvent(new Event("input", { bubbles: true }));`,
      el,
      speed
    );
  }

  async function getHighlights(page) {
    await driver.switchTo().window(page.handle);
    return driver.executeScript(`
      const read = (name) => {
        const hl = CSS.highlights?.get(name);
        if (!hl) return [];
        return [...hl].map((r) => r.toString());
      };
      return {
        sentence: read("read-aloud-sentence"),
        word: read("read-aloud-word"),
      };
    `);
  }

  async function close() {
    await driver.quit().catch(() => {});
  }

  return {
    driver,
    uuid,
    openPage,
    openPopup,
    toggleOnPage,
    setSettings,
    clearState,
    getLog,
    getBackgroundInfo,
    toolbarVisible,
    toolbarText,
    toolbarAttr,
    clickToolbar,
    setSpeedSlider,
    getHighlights,
    close,
  };
}
