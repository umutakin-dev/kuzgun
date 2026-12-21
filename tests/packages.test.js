// Covers scripts/manifests.mjs against the real extension/manifest.json: each
// store package carries only its own browser's keys and loses nothing else
// (000055).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const EXT = path.join(__dirname, "..", "extension");
const SOURCE = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const load = () => import("../scripts/manifests.mjs");

// Everything but the keys a browser-specific build is allowed to change.
function shared(manifest) {
  const { background, permissions, browser_specific_settings, ...rest } = manifest;
  return rest;
}

test("the Chrome package's manifest (000055)", async (t) => {
  const { chromeManifest } = await load();
  const chrome = chromeManifest(SOURCE);

  await t.test("runs the background as a service worker only", () => {
    assert.deepEqual(chrome.background, { service_worker: "background.js" });
  });

  await t.test("drops Firefox's settings", () => {
    assert.equal("browser_specific_settings" in chrome, false);
  });

  await t.test("keeps every permission, offscreen included", () => {
    assert.deepEqual(chrome.permissions, SOURCE.permissions);
    assert.ok(chrome.permissions.includes("offscreen"));
  });

  await t.test("keeps ⇧⌘U on a Mac, which works in Chrome (000060)", () => {
    assert.equal(chrome.commands["toggle-kuzgun"].suggested_key.mac, undefined);
  });

  await t.test("changes nothing else", () => {
    assert.deepEqual(shared(chrome), shared(SOURCE));
  });

  await t.test("drops optional downloads permission in store zips while keeping it in dev builds", () => {
    assert.deepEqual(chrome.optional_permissions, ["downloads"]);
    const storeChrome = chromeManifest(SOURCE, { store: true });
    assert.equal(storeChrome.optional_permissions, undefined);
  });
});

test("the Firefox package's manifest (000055)", async (t) => {
  const { firefoxManifest, SKIP } = await load();
  const firefox = firefoxManifest(SOURCE);

  await t.test("loads the player ahead of the background script, with no service worker", () => {
    assert.deepEqual(firefox.background, { scripts: ["offscreen.js", "background.js"] });
  });

  await t.test("asks for no offscreen permission, and only drops that one", () => {
    assert.deepEqual(
      firefox.permissions,
      SOURCE.permissions.filter((p) => p !== "offscreen")
    );
  });

  await t.test("keeps the add-on id, minimum version and data declaration", () => {
    assert.deepEqual(firefox.browser_specific_settings, SOURCE.browser_specific_settings);
    assert.ok(firefox.browser_specific_settings.gecko.id);
  });

  await t.test("leaves out the offscreen page, which nothing opens", () => {
    assert.deepEqual(SKIP.firefox, ["offscreen.html"]);
    assert.ok(fs.existsSync(path.join(EXT, "offscreen.html")));
  });

  await t.test("defaults to ⌃⇧U on a Mac, where ⇧⌘U never reaches Firefox (000060)", () => {
    const keys = firefox.commands["toggle-kuzgun"].suggested_key;
    assert.equal(keys.mac, "MacCtrl+Shift+U");
    assert.equal(keys.default, SOURCE.commands["toggle-kuzgun"].suggested_key.default);
  });

  await t.test("changes nothing else", () => {
    const { commands, ...rest } = shared(firefox);
    const { commands: sourceCommands, ...sourceRest } = shared(SOURCE);
    assert.deepEqual(rest, sourceRest);
    const strip = (c) => {
      const copy = structuredClone(c);
      delete copy["toggle-kuzgun"].suggested_key.mac;
      return copy;
    };
    assert.deepEqual(strip(commands), strip(sourceCommands));
  });

  await t.test("drops optional downloads permission in store zips while keeping it in dev builds", () => {
    assert.deepEqual(firefox.optional_permissions, ["downloads"]);
    const storeFirefox = firefoxManifest(SOURCE, { store: true });
    assert.equal(storeFirefox.optional_permissions, undefined);
  });
});

test("the macOS Safari package's manifest (000091)", async (t) => {
  const { safariManifest, SKIP } = await load();
  const safari = safariManifest(SOURCE);

  await t.test("loads the player ahead of the background script, with no service worker", () => {
    assert.deepEqual(safari.background, { scripts: ["offscreen.js", "background.js"] });
    assert.equal("persistent" in safari.background, false);
  });

  await t.test("asks for no offscreen permission, and only drops that one", () => {
    assert.deepEqual(
      safari.permissions,
      SOURCE.permissions.filter((p) => p !== "offscreen")
    );
  });

  await t.test("drops Firefox's settings", () => {
    assert.equal("browser_specific_settings" in safari, false);
  });

  await t.test("leaves out the offscreen page", () => {
    assert.deepEqual(SKIP.safari, ["offscreen.html"]);
  });

  await t.test("keeps default Ctrl+Shift+U (mapped to ⌘⇧U in macOS Safari)", () => {
    assert.equal(safari.commands["toggle-kuzgun"].suggested_key.default, SOURCE.commands["toggle-kuzgun"].suggested_key.default);
    assert.equal(safari.commands["toggle-kuzgun"].suggested_key.mac, undefined);
  });

  await t.test("drops optional downloads permission which Safari lacks (000114)", () => {
    assert.equal(safari.optional_permissions, undefined);
  });

  await t.test("changes nothing else", () => {
    const { optional_permissions: _o, ...sourceRest } = shared(SOURCE);
    assert.deepEqual(shared(safari), sourceRest);
  });
});

test("deriving a manifest leaves the source alone", async () => {
  const { chromeManifest, firefoxManifest, safariManifest } = await load();
  const before = structuredClone(SOURCE);
  chromeManifest(SOURCE);
  firefoxManifest(SOURCE);
  safariManifest(SOURCE);
  assert.deepEqual(SOURCE, before);
});
