// Derives each browser's manifest from extension/manifest.json (000055).
//
// The source manifest serves both browsers so extension/ loads unpacked in
// either during development (000044); each browser ignores the other's keys
// but warns about them. The store packages carry only their own browser's
// keys, so neither store reviewer sees a warning. Pure functions: the tests
// check them against the real source manifest.

// Files in extension/ that one browser never loads.
export const SKIP = {
  // Firefox and macOS Safari run the player in their background page; there is
  // no offscreen document to create.
  firefox: ["offscreen.html"],
  safari: ["offscreen.html"],
  chrome: [],
};

function stripOptionalPermission(manifest, permission) {
  if (!Array.isArray(manifest.optional_permissions)) return;
  const kept = manifest.optional_permissions.filter((p) => p !== permission);
  if (kept.length) manifest.optional_permissions = kept;
  else delete manifest.optional_permissions;
}

export function chromeManifest(source, { store = false } = {}) {
  const manifest = structuredClone(source);
  // Chrome runs the background as a service worker; `scripts` is Firefox's.
  manifest.background = { service_worker: source.background.service_worker };
  delete manifest.browser_specific_settings;
  // Date-organized debug log folders use optional "downloads" only in local dev
  // builds; store zips drop it so releases add no new permission (000114).
  if (store) stripOptionalPermission(manifest, "downloads");
  return manifest;
}

export function firefoxManifest(source, { store = false } = {}) {
  const manifest = structuredClone(source);
  // Firefox has no offscreen API: offscreen.js runs in the background page,
  // ahead of background.js.
  manifest.permissions = source.permissions.filter((p) => p !== "offscreen");
  manifest.background = { scripts: source.background.scripts };
  if (store) stripOptionalPermission(manifest, "downloads");
  // On a Mac, Ctrl in a shortcut means Command, and ⇧⌘U never reaches
  // Firefox on Umut's machine, while ⌃⇧U does (000060). MacCtrl is the
  // Control key itself. Chrome keeps ⇧⌘U, which works there.
  const toggle = manifest.commands?.["toggle-kuzgun"]?.suggested_key;
  if (toggle) toggle.mac = "MacCtrl+Shift+U";
  return manifest;
}

export function safariManifest(source) {
  const manifest = structuredClone(source);
  // macOS Safari has no offscreen API; like Firefox, it runs offscreen.js
  // ahead of background.js in the background page (000091). Verified zero
  // warnings under `safari-web-extension-converter --macos-only` (Xcode 27.2).
  manifest.permissions = source.permissions.filter((p) => p !== "offscreen");
  stripOptionalPermission(manifest, "downloads");
  manifest.background = { scripts: source.background.scripts };
  delete manifest.browser_specific_settings;
  return manifest;
}

export const MANIFESTS = {
  chrome: chromeManifest,
  firefox: firefoxManifest,
  safari: safariManifest,
};
