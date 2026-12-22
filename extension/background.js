// Safari's chrome.* namespace is callback-only (returns undefined instead of
// Promises); browser.* returns Promises in Safari and Firefox, while Chrome
// uses MV3 Promises on chrome.* (000091).
const api = globalThis.browser ?? chrome;

const DEFAULT_SERVER_URL = "http://localhost:7860";

// Context menu
function registerContextMenu() {
  if (!chrome.contextMenus?.create) return;
  try {
    chrome.contextMenus.create(
      {
        id: "kuzgun",
        title: "Read with Kuzgun",
        contexts: ["page", "selection"],
      },
      () => void chrome.runtime.lastError
    );
  } catch {
    /* ignore duplicate id on restart */
  }
}
chrome.runtime.onInstalled.addListener(registerContextMenu);
chrome.runtime.onStartup?.addListener(registerContextMenu);

// The content script is injected on invocation rather than declared for
// <all_urls>, so 122KB does not load into every page for a feature that is off
// until asked for — and so does not sit behind Chrome's broadest install
// warning either. activeTab covers this: it is granted by all three entry
// points below (action click, context menu item, commands shortcut).
// Order matters: content.js reads ReadAloudText and ReadAloudRecord at load.
const CONTENT_SCRIPTS = [
  "lib/textkit.js",
  "lib/record.js",
  "content.js",
];
const CONTENT_STYLES = ["content.css"];

// ─── PDF reader handoff (000108) ──────────────────────────────────────────
// Built-in browser PDF viewers hide page text behind an <embed> or privileged
// viewer. When Kuzgun is invoked on a PDF tab, we capture same-origin bytes
// via activeTab where scriptable (handling authenticated/no-CORS PDFs without
// <all_urls>) and open our bundled PDF.js reader view.
const PDF_READER_URL = "pdf-reader.html";
const PENDING_PDF_TTL_MS = 60000;
const pendingPdfs = new Map();
let pendingPdfSeq = 0;

function isPdfUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (!/^(https?|file):$/i.test(parsed.protocol)) return false;
  const pathname = decodeURIComponent(parsed.pathname || "");
  if (/\.pdf$/i.test(pathname)) return true;
  if (/\/pdf(?:\/[^/]+)?\/?$/i.test(pathname) && !/\.[a-z]{2,5}$/i.test(pathname)) {
    if (parsed.hostname.includes("arxiv.org") || parsed.hostname.includes("openreview.net")) {
      return true;
    }
  }
  for (const val of parsed.searchParams.values()) {
    if (/\.pdf$/i.test(val)) return true;
  }
  return false;
}

function stashPendingPdf({ base64, url, title }) {
  const token = `pdf-${Date.now()}-${++pendingPdfSeq}`;
  const timer = setTimeout(() => pendingPdfs.delete(token), PENDING_PDF_TTL_MS);
  pendingPdfs.set(token, { base64, url, title, timer });
  return token;
}

function takePendingPdf(token) {
  const entry = pendingPdfs.get(token);
  if (!entry) return null;
  clearTimeout(entry.timer);
  pendingPdfs.delete(token);
  return { base64: entry.base64, url: entry.url, title: entry.title };
}

// Runs inside a scriptable PDF tab (Chromium) via activeTab to read the raw
// PDF bytes same-origin with cookies, avoiding CORS failures and <all_urls>.
async function capturePdfInPage() {
  const MAX_BYTES = 35 * 1024 * 1024;
  try {
    const res = await fetch(location.href, { credentials: "include" });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX_BYTES) return null;
    const bytes = new Uint8Array(buf);
    const parts = [];
    for (let i = 0; i < bytes.length; i += 0x8000) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
    }
    return { base64: btoa(parts.join("")), title: document.title || "" };
  } catch {
    return null;
  }
}

async function capturePdfFromTab(tabId) {
  if (typeof api.scripting?.executeScript !== "function") return null;
  try {
    const results = await api.scripting.executeScript({
      target: { tabId },
      func: capturePdfInPage,
    });
    return results?.[0]?.result || null;
  } catch {
    return null;
  }
}

async function openPdfReaderTab({ url = "", title = "", base64 = "", autoplay = false, index } = {}) {
  if (typeof api.tabs?.create !== "function") {
    return { ok: false, error: "Cannot open PDF reader tab." };
  }
  const params = new URLSearchParams();
  if (base64) {
    const token = stashPendingPdf({ base64, url, title });
    params.set("token", token);
  }
  if (url) params.set("url", url);
  if (title) params.set("title", title);
  if (autoplay) params.set("autoplay", "1");
  const qs = params.toString();
  const readerUrl = chrome.runtime.getURL(qs ? `${PDF_READER_URL}?${qs}` : PDF_READER_URL);
  const createOpts = { url: readerUrl };
  if (Number.isInteger(index)) createOpts.index = index;
  const created = await api.tabs.create(createOpts);
  return { ok: true, pdf: true, tabId: created?.id };
}

async function getTabInfo(tabId) {
  if (typeof api.tabs?.get !== "function") return null;
  try {
    return await api.tabs.get(tabId);
  } catch {
    return null;
  }
}

async function toggleReadAloud(tabId, selectedText, via) {
  // Logged at each step, so a shortcut that "does nothing" says whether it
  // arrived at all and, if it did, where it stopped.
  log("toggle", { via, tab: tabId });
  if (tabId === undefined) return { ok: false, error: "No active tab to read." };
  const message = { type: "TOGGLE_READ_ALOUD", selectedText: selectedText || null };

  // Try messaging first. A live content script means this is the second
  // invocation — i.e. toggle off — and must not become a second injection.
  // Safari resolves tabs.sendMessage() to undefined instead of rejecting when
  // no content script is listening, so require an explicit { ok: true } ack
  // from content.js (000091).
  try {
    const reply = await api.tabs.sendMessage(tabId, message);
    if (reply?.ok) return { ok: true };
  } catch {
    // Nothing listening: never injected, or orphaned by an extension reload.
  }

  // Detect PDF tabs before attempting standard content-script injection (000108).
  const tabInfo = await getTabInfo(tabId);
  if (tabInfo?.url && isPdfUrl(tabInfo.url)) {
    const captured = /^https?:/i.test(tabInfo.url) ? await capturePdfFromTab(tabId) : null;
    log("toggle.pdf", { tab: tabId, captured: Boolean(captured?.base64) });
    return openPdfReaderTab({
      url: tabInfo.url,
      title: captured?.title || tabInfo.title || "",
      base64: captured?.base64 || "",
      autoplay: true,
      index: Number.isInteger(tabInfo.index) ? tabInfo.index + 1 : undefined,
    });
  }

  try {
    await api.scripting.insertCSS({ target: { tabId }, files: CONTENT_STYLES });
    await api.scripting.executeScript({ target: { tabId }, files: CONTENT_SCRIPTS });
    const reply = await api.tabs.sendMessage(tabId, message);
    if (!reply?.ok) throw new Error("Content script did not respond");
    log("toggle.injected", { tab: tabId });
    return { ok: true };
  } catch (e) {
    // Genuinely unscriptable: chrome:// URLs, the Web Store, privileged viewers.
    log("toggle.fail", { tab: tabId, error: e?.message || String(e) });
    showUnavailableBadge(tabId);
    return { ok: false, error: "Kuzgun can't read this page." };
  }
}

async function getTabReadingState(tabId) {
  const resolved = await resolveTabId(tabId !== undefined ? { id: tabId } : undefined);
  if (resolved === undefined) return { ok: true, reading: false };
  const tabInfo = await getTabInfo(resolved);
  const fallbackSource = tabInfo?.url || "";
  try {
    const reply = await api.tabs.sendMessage(resolved, { type: "GET_READING_STATE" });
    const source = reply?.source || fallbackSource;
    return {
      ok: true,
      reading: Boolean(reply?.ok && reply.active),
      tabId: resolved,
      ...(source ? { source } : {}),
    };
  } catch {
    return {
      ok: true,
      reading: false,
      tabId: resolved,
      ...(fallbackSource ? { source: fallbackSource } : {}),
    };
  }
}

function showUnavailableBadge(tabId) {
  Promise.resolve(api.action?.setBadgeText?.({ tabId, text: "!" })).catch(() => {});
  Promise.resolve(api.action?.setBadgeBackgroundColor?.({ tabId, color: "#f38ba8" })).catch(() => {});
  Promise.resolve(api.action?.setTitle?.({ tabId, title: "Kuzgun can't read this page" })).catch(() => {});
  setTimeout(() => {
    Promise.resolve(api.action?.setBadgeText?.({ tabId, text: "" })).catch(() => {});
    Promise.resolve(api.action?.setTitle?.({ tabId, title: "Kuzgun" })).catch(() => {});
  }, 3000);
}

async function resolveTabId(tab) {
  if (tab?.id !== undefined) return tab.id;
  // Safari's commands.onCommand callback omits the 2nd `tab` argument (000091).
  if (typeof api.tabs?.query === "function") {
    const [active] = await api.tabs.query({ active: true, currentWindow: true });
    return active?.id;
  }
  return undefined;
}

// Guard optional browser APIs so platforms without context menus or keyboard
// commands (e.g. Firefox for Android) do not throw on startup (000089).
chrome.contextMenus?.onClicked?.addListener(async (info, tab) => {
  if (info.menuItemId === "kuzgun") {
    toggleReadAloud(await resolveTabId(tab), info.selectionText, "menu");
  }
});

// Keyboard shortcut
chrome.commands?.onCommand?.addListener(async (command, tab) => {
  if (command === "toggle-kuzgun") {
    toggleReadAloud(await resolveTabId(tab), null, "shortcut");
  }
});

// ─── Audio player ─────────────────────────────────────────────────────────
// Firefox: the manifest loads offscreen.js into this same background page, so
// the player is right here and is called directly. Chrome: this is a service
// worker with no DOM, and the player lives in an offscreen document.
const inlinePlayer = globalThis.ReadAloudPlayer ?? null;

if (inlinePlayer) {
  // AUDIO_* events would otherwise go out by runtime.sendMessage, which never
  // reaches this page's own listener. The player's log lines stay here.
  inlinePlayer.emit = (message) =>
    message.type === "LOG" ? recordLog(message) : relayAudioEvent(message);
}

// The offscreen document outlives the service worker, so its existence has to
// be queried rather than remembered in a module flag that resets on eviction.
const OFFSCREEN_URL = "offscreen.html";

async function hasOffscreen() {
  if (inlinePlayer) return true;
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  return contexts.length > 0;
}

// Creating a second document throws, and two callers can race, so they share
// whichever creation is already in flight.
let creating = null;

async function ensureOffscreen() {
  if (inlinePlayer || (await hasOffscreen())) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        // AUDIO_PLAYBACK alone gives the document 30s without audio before
        // Chrome kills it, which aborts a >30s browser-engine model download
        // and loops forever (000071). offscreen.js creates Blob URLs for every
        // synthesized WAV chunk, and BLOBS has no 30s silence teardown.
        reasons: ["AUDIO_PLAYBACK", "BLOBS"],
        justification:
          "Playing TTS audio from Blob URLs and running the in-browser Kokoro engine",
      })
      .finally(() => {
        creating = null;
      });
  }
  try {
    await creating;
  } catch (e) {
    // Lost the race to another caller — the document exists either way.
    if (!e.message?.includes("Only a single offscreen")) throw e;
  }
}

// Resolves null when nothing answered, rather than rejecting — callers decide
// whether that is worth creating the document for.
function sendToOffscreen(message) {
  return new Promise((resolve) => {
    if (inlinePlayer) {
      let answered = false;
      const respond = (response) => {
        answered = true;
        resolve(response ?? null);
      };
      const later = inlinePlayer.handle(message, respond);
      if (later !== true && !answered) resolve(null);
      return;
    }
    chrome.runtime.sendMessage(message, (response) => {
      void chrome.runtime.lastError;
      resolve(response ?? null);
    });
  });
}

// ─── Active reading tab ───────────────────────────────────────────────────
// Chrome evicts the service worker after ~30s idle. During playback the 50ms
// AUDIO_TIME traffic keeps it alive, but pausing stops that, so a module
// variable would be gone by the time playback resumes and every AUDIO_ENDED
// relay would be dropped. Session storage survives; the module variable is
// just a cache so the 50ms relay is not a storage read.
const ACTIVE_TAB_KEY = "activeTabId";
let activeTabId = null;

async function setActiveTab(tabId) {
  if (tabId === undefined) return;
  activeTabId = tabId;
  await api.storage.session.set({ [ACTIVE_TAB_KEY]: tabId });
}

async function getActiveTab() {
  if (activeTabId !== null) return activeTabId;
  const result = await api.storage.session.get(ACTIVE_TAB_KEY);
  activeTabId = result?.[ACTIVE_TAB_KEY] ?? null;
  return activeTabId;
}

async function clearActiveTab() {
  activeTabId = null;
  await api.storage.session.remove(ACTIVE_TAB_KEY);
}

// Reading tab closed mid-playback: stop the audio and tear the document down,
// otherwise it keeps playing with nothing to highlight.
chrome.tabs?.onRemoved?.addListener(async (tabId) => {
  if ((await getActiveTab()) !== tabId) return;
  log("tab.closed", { tab: tabId });
  await clearActiveTab();
  if (inlinePlayer) {
    await sendToOffscreen({ target: "offscreen", type: "STOP" });
  } else if (await hasOffscreen()) {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
});

// One player, so one tab reads at a time (000033). A tab starting to read
// takes the player over, out loud: the player is stopped, so the old tab's
// sentence does not play on under the new tab's toolbar, and the old tab is
// told, so it says where reading went instead of showing a toolbar that
// claims to be playing and will never hear another event.
async function takeOverReading(tabId) {
  if (tabId === undefined) return;
  const before = await getActiveTab();
  await setActiveTab(tabId);
  if (before === null || before === tabId) return;
  log("read.takeover", { from: before, to: tabId });
  if (await hasOffscreen()) await sendToOffscreen({ target: "offscreen", type: "STOP" });
  // Gone, or navigated to a page without the content script: nothing to tell.
  Promise.resolve(api.tabs.sendMessage(before, { type: "READING_MOVED" })).catch(() => {});
}

// A tab that has lost the player must not steer it. Its last messages can
// still be on their way when it is told, and its own Stop on the way out
// would otherwise cut off the tab that now reads. The popup has no tab and
// always may.
async function fromAnotherTab(sender) {
  const tabId = sender?.tab?.id;
  if (tabId === undefined) return false;
  const active = await getActiveTab();
  return active !== null && active !== tabId;
}

// Audio events from the player go to the tab that is reading.
function relayAudioEvent(message) {
  getActiveTab().then((tabId) => {
    if (tabId !== null) Promise.resolve(api.tabs.sendMessage(tabId, message)).catch(() => {});
  });
}

// ─── Debug log (000052) ───────────────────────────────────────────────────
// A record of what happened, so a failure can be read afterwards instead of
// reproduced with two consoles open. The tab, the popup and the player send
// LOG messages here; this file logs its own events directly. Events, not
// content: senders pass at most a short preview of the text involved.
//
// Kept in storage.local so it outlives the service worker (Chrome evicts it
// after ~30s idle) and a browser restart. Entries are batched, and the writes
// are chained so two batches never read the same old log and drop each other.
const LOG_KEY = "debugLog";
const LOG_MAX = 2000;
const LOG_FLUSH_MS = 1000;
let logPending = [];
let logTimer = null;
let logWrites = Promise.resolve();

function recordLog({ src, ev, ...details }, tabId) {
  const entry = { t: new Date().toISOString(), src: src || "?", ev: ev || "?" };
  if (tabId !== undefined) entry.tab = tabId;
  for (const [key, value] of Object.entries(details)) {
    if (key !== "type" && value !== undefined) entry[key] = value;
  }
  logPending.push(entry);
  if (!logTimer) logTimer = setTimeout(flushLog, LOG_FLUSH_MS);
}

function log(ev, details = {}) {
  recordLog({ src: "bg", ev, ...details });
}

function flushLog() {
  clearTimeout(logTimer);
  logTimer = null;
  const batch = logPending;
  logPending = [];
  logWrites = logWrites
    .then(async () => {
      if (!batch.length) return;
      const { [LOG_KEY]: saved = [] } = (await api.storage.local.get(LOG_KEY)) || {};
      await api.storage.local.set({ [LOG_KEY]: saved.concat(batch).slice(-LOG_MAX) });
    })
    .catch(() => {});
  return logWrites;
}

// One line per event: time, source, event, then its details as key=value.
function formatLog(entries) {
  return entries
    .map(({ t, src, ev, ...details }) => {
      const rest = Object.entries(details)
        .map(([k, v]) => `${k}=${typeof v === "string" && /\s/.test(v) ? JSON.stringify(v) : v}`)
        .join(" ");
      return `${t} ${src.padEnd(6)} ${ev}${rest ? " " + rest : ""}`;
    })
    .join("\n");
}

async function readLog() {
  await flushLog();
  const { [LOG_KEY]: saved = [] } = (await api.storage.local.get(LOG_KEY)) || {};
  return saved;
}

// Filters the rolling debug log down to the most recent reading session (for
// `tabId` if it has started reading, otherwise the latest session overall) so
// exported logs reflect the current URL/PDF without unrelated earlier tabs (000114).
function selectSessionLog(entries, tabId) {
  if (!entries.length) return entries;
  let startIdx = -1;
  if (tabId !== undefined) {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].ev === "read.start" && entries[i].tab === tabId) {
        startIdx = i;
        break;
      }
    }
  }
  if (startIdx === -1) {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].ev === "read.start") {
        startIdx = i;
        break;
      }
    }
  }
  if (startIdx === -1) return entries;

  const sessionTab = entries[startIdx].tab;
  // Walk back a few lines to include the triggering toggle / PDF handoff.
  let from = startIdx;
  for (let i = startIdx - 1; i >= Math.max(0, startIdx - 6); i--) {
    const e = entries[i];
    if (e.ev === "read.start") break;
    if (e.ev === "toggle" || e.ev === "toggle.pdf" || e.ev === "toggle.injected") {
      from = i;
    }
  }

  return entries.slice(from).filter((e) => {
    if (e.tab === undefined || sessionTab === undefined) return true;
    if (e.tab === sessionTab) return true;
    // Keep the PDF tab's handoff line right before the reader tab opened.
    return e.ev === "toggle" || e.ev === "toggle.pdf";
  });
}

// Each start is a restart of the service worker (Chrome) or of the background
// page (Firefox). Anything held only in memory was lost at that point.
log("bg.start", { player: inlinePlayer ? "inline" : "offscreen" });

// ─── Message handler ──────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "LOG") {
    recordLog(message, sender?.tab?.id);
    return;
  }

  if (message.type === "GET_LOG") {
    readLog()
      .then((entries) => {
        const selected =
          message.scope === "session" ? selectSessionLog(entries, message.tabId) : entries;
        sendResponse({
          ok: true,
          count: selected.length,
          totalCount: entries.length,
          text: formatLog(selected),
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "CLEAR_LOG") {
    flushLog()
      .then(() => api.storage.local.remove(LOG_KEY))
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (
    message.type === "AUDIO_ENDED" ||
    message.type === "AUDIO_ERROR" ||
    message.type === "AUDIO_TIME" ||
    message.type === "ENGINE_PROGRESS"
  ) {
    relayAudioEvent(message);
    return;
  }

  if (message.type === "TTS_REQUEST") {
    handleSpeechRequest(message, sender).then(sendResponse).catch((err) => {
      sendResponse({ ok: false, error: err.message });
    });
    return true;
  }

  if (message.type === "HEALTH_CHECK") {
    handleEngineHealth(message.serverUrl).then(sendResponse).catch((err) => {
      sendResponse({ ok: false, error: err.message });
    });
    return true;
  }

  if (message.type === "GET_VOICES") {
    handleVoices(message.serverUrl).then(sendResponse).catch((err) => {
      sendResponse({ ok: false, error: err.message });
    });
    return true;
  }

  if (message.type === "GET_TAB_STATE") {
    const targetTab =
      message.tabId !== undefined ? message.tabId : message.selfTab ? sender?.tab?.id : undefined;
    getTabReadingState(targetTab)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, reading: false, error: err.message }));
    return true;
  }

  if (message.type === "TOGGLE_ACTIVE_TAB") {
    const explicitTab =
      message.tabId !== undefined ? message.tabId : message.selfTab ? sender?.tab?.id : undefined;
    resolveTabId(explicitTab !== undefined ? { id: explicitTab } : undefined)
      .then((tabId) => toggleReadAloud(tabId, null, "popup"))
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "OPEN_PDF_READER") {
    const index = Number.isInteger(sender?.tab?.index) ? sender.tab.index + 1 : undefined;
    openPdfReaderTab({
      url: message.url || "",
      title: message.title || "",
      base64: message.base64 || "",
      autoplay: Boolean(message.autoplay),
      index,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "GET_PENDING_PDF") {
    const entry = takePendingPdf(message.token);
    sendResponse(entry ? { ok: true, ...entry } : { ok: false });
    return;
  }

  if (message.type === "READING_STARTED") {
    takeOverReading(sender?.tab?.id)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  // Everything below steers the one player, which only the reading tab may do.
  const PLAYER_MESSAGES = ["PLAY_AUDIO", "PRELOAD_AUDIO", "RESUME_AUDIO", "PAUSE_AUDIO", "STOP_AUDIO", "SET_AUDIO_SPEED"];
  if (PLAYER_MESSAGES.includes(message.type) && sender?.tab?.id !== undefined) {
    fromAnotherTab(sender).then((other) => {
      if (other) {
        log("player.refused", { type: message.type, tab: sender.tab.id });
        sendResponse({ ok: false, resumed: false, moved: true, error: "Reading moved to another tab" });
        return;
      }
      // A fire-and-forget control answers nothing; close its channel.
      if (handlePlayerMessage(message, sender, sendResponse) !== true) sendResponse();
    });
    return true;
  }
  return handlePlayerMessage(message, sender, sendResponse);
});

function handlePlayerMessage(message, sender, sendResponse) {
  // Audio control messages from content script → offscreen
  if (message.type === "PLAY_AUDIO") {
    const play = {
      target: "offscreen",
      type: "PLAY",
      key: message.key,
      audio_base64: message.audio_base64,
      speed: message.speed,
      startAt: message.startAt,
    };

    const senderTabId = sender.tab?.id;
    const stillActive = async () =>
      senderTabId === undefined || (await getActiveTab()) === senderTabId;

    // Try the document first. Checking it exists costs a getContexts round
    // trip, and this runs at every chunk boundary where the gap is audible —
    // so pay for it only when the send actually fails.
    setActiveTab(senderTabId)
      .then(() => sendToOffscreen(play))
      .then(async (response) => {
        if (response) {
          sendResponse(response);
          return;
        }
        // If the tab closed (or reading moved) while PLAY was in flight — e.g.
        // tabs.onRemoved closed the offscreen document while primeAudioContext
        // was warming up — do not resurrect the document for a dead tab.
        if (!(await stillActive())) {
          sendResponse({ ok: false, error: "tab is no longer active" });
          return;
        }
        log("player.missing", { key: message.key });
        await ensureOffscreen();
        if (!(await stillActive())) {
          if (!inlinePlayer && (await hasOffscreen())) {
            await chrome.offscreen.closeDocument().catch(() => {});
          }
          sendResponse({ ok: false, error: "tab is no longer active" });
          return;
        }
        const retry = await sendToOffscreen(play);
        if (!retry) log("player.noanswer", { key: message.key });
        sendResponse(retry || { ok: false, error: "offscreen player did not respond" });
      })
      .catch((err) => {
        log("play.fail", { key: message.key, error: err.message });
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }

  // Fire-and-forget: a lost preload only costs the fast path, and PLAY falls
  // back to carrying the audio itself.
  if (message.type === "PRELOAD_AUDIO") {
    sendToOffscreen({
      target: "offscreen",
      type: "PRELOAD",
      key: message.key,
      audio_base64: message.audio_base64,
      ...(message.paragraphBreak ? { paragraphBreak: true } : {}),
    });
    return;
  }

  // Resume is the one control that can legitimately find nothing to talk to:
  // Chrome may still discard the offscreen document (e.g. under memory
  // pressure), leaving nothing to resume. Say so rather than dropping the
  // message, and the content script replays instead.
  if (message.type === "RESUME_AUDIO") {
    hasOffscreen()
      .then((exists) => {
        if (!exists) {
          log("resume.nodocument");
          sendResponse({ resumed: false, reason: "offscreen document is gone" });
          return;
        }
        return sendToOffscreen({ target: "offscreen", type: "RESUME" }).then((response) =>
          sendResponse(response || { resumed: false, reason: "player did not respond" })
        );
      })
      .catch((err) => sendResponse({ resumed: false, reason: err.message }));
    return true;
  }

  const CONTROL = {
    PAUSE_AUDIO: "PAUSE",
    STOP_AUDIO: "STOP",
    SET_AUDIO_SPEED: "SET_SPEED",
  };

  if (CONTROL[message.type]) {
    hasOffscreen().then((exists) => {
      if (!exists) return;
      sendToOffscreen({
        target: "offscreen",
        type: CONTROL[message.type],
        speed: message.speed,
      });
    });
    return;
  }
}

// ─── Choosing an engine (000046) ──────────────────────────────────────────
// Two engines produce the same response: the local server (exact word timings,
// 16–80x realtime) and Kokoro in the browser on WebGPU (sentence-exact, words
// estimated, ~4x). The `engine` setting picks one:
//
//   auto     the server when it answers, otherwise the browser (the default,
//            so installing nothing works and starting the server upgrades)
//   server   only the server; when it is down, reading waits for it
//   browser  only the browser engine
const DEFAULT_ENGINE = "auto";

async function getEngineSetting() {
  const { engine } = (await api.storage.local.get("engine")) || {};
  return engine === "server" || engine === "browser" ? engine : DEFAULT_ENGINE;
}

// In auto mode every request asks "is the server up?". A refused localhost
// connection is fast, but a few seconds of memory saves a round trip per
// chunk. Module state is fine here: losing it on eviction costs one check.
const SERVER_MEMORY_MS = 10000;
let serverSeen = null; // { url, ok, at }
// Counts active /api/tts-with-timestamps requests per server URL so a health
// poll that times out during a cold-start model load cannot poison serverSeen
// and trigger a spurious fallback to the browser engine (000110).
const serverSynthInFlight = new Map();

function hasServerSynthInFlight(url) {
  return (serverSynthInFlight.get(url) || 0) > 0;
}

async function serverReachable(serverUrl, { fresh = false } = {}) {
  const url = serverUrl || (await getServerUrl());
  if (!fresh && serverSeen && serverSeen.url === url && Date.now() - serverSeen.at < SERVER_MEMORY_MS) {
    return serverSeen.ok;
  }
  const checkStartedAt = Date.now();
  const { ok } = await handleHealthCheck(url);
  if (!ok && hasServerSynthInFlight(url)) {
    return true;
  }
  // If a synthesis succeeded after this health check started, do not let the
  // older check overwrite the fresh proof that the server is alive (000110).
  if (serverSeen && serverSeen.url === url && serverSeen.at > checkStartedAt) {
    return serverSeen.ok;
  }
  serverSeen = { url, ok, at: Date.now() };
  return ok;
}

// Whether this browser can run the engine never changes within a session.
let browserSupport = null;

async function browserEngineSupport() {
  if (!browserSupport) {
    browserSupport = ensureOffscreen()
      .then(() => sendToOffscreen({ target: "offscreen", type: "ENGINE_SUPPORTED" }))
      .then((r) =>
        r?.ok ? { ok: r.supported, reason: r.reason } : { ok: false, reason: r?.error || "no player" }
      );
    // A failure to even ask (engine not built, player missing) is worth
    // asking again after the developer fixes it.
    browserSupport.then((s) => {
      if (!s.ok && !/WebGPU/.test(s.reason || "")) browserSupport = null;
    });
  }
  return browserSupport;
}

async function chooseEngine(serverUrl) {
  const setting = await getEngineSetting();
  if (setting !== "auto") return setting;
  return (await serverReachable(serverUrl)) ? "server" : "browser";
}

// "Can anything speak right now, and which engine would?" — what the toolbar
// polls and the popup shows. ok:false is what puts the toolbar into waiting.
async function handleEngineHealth(serverUrl) {
  const setting = await getEngineSetting();
  if (setting !== "browser" && (await serverReachable(serverUrl, { fresh: true }))) {
    return { ok: true, engine: "server", setting };
  }
  if (setting === "server") {
    return { ok: false, engine: "server", setting, reason: "server unreachable" };
  }
  const support = await browserEngineSupport();
  if (support.ok) return { ok: true, engine: "browser", setting };
  // Without WebGPU no Kokoro will ever speak in this browser unless a server
  // is started, so the tab reads with the system voice instead of nothing
  // (000069). Other failures (the engine not built) may be fixed and are
  // asked again, so they still wait, as does a setting of server only.
  const noKokoro = /WebGPU/.test(support.reason || "");
  return { ok: false, engine: "browser", setting, reason: support.reason, noKokoro };
}

async function handleSpeechRequest(message, sender) {
  const started = Date.now();
  const response = await synthesizeWithEngine(message, sender);
  log(response.ok ? "synth.done" : "synth.fail", {
    engine: response.engine,
    ms: Date.now() - started,
    chars: message.text?.length,
    error: response.error,
  });
  return response;
}

async function synthesizeWithEngine(message, sender) {
  const engine = await chooseEngine(message.serverUrl);
  if (engine === "server") {
    const url = message.serverUrl || (await getServerUrl());
    serverSynthInFlight.set(url, (serverSynthInFlight.get(url) || 0) + 1);
    let response;
    try {
      response = await handleTTSRequest({ ...message, serverUrl: url });
    } finally {
      const remaining = (serverSynthInFlight.get(url) || 1) - 1;
      if (remaining <= 0) serverSynthInFlight.delete(url);
      else serverSynthInFlight.set(url, remaining);
    }
    // A successful synthesis proves the server is alive right now (refreshing
    // any stale negative cache from a slow cold start, 000110); a failure
    // clears the cache so auto mode re-checks immediately.
    serverSeen = response.ok ? { url, ok: true, at: Date.now() } : null;
    return { ...response, engine };
  }

  const voice = message.voice || "af_heart";
  if (!/^[ab]/i.test(voice)) {
    return {
      ok: false,
      error: "The browser engine supports English voices only; start the local Kokoro server for other languages.",
      engine,
    };
  }

  // Download progress goes to the tab that asked, and the first request can
  // arrive before any audio has made it the active tab.
  await setActiveTab(sender?.tab?.id);
  await ensureOffscreen();
  const response = await sendToOffscreen({
    target: "offscreen",
    type: "ENGINE_SYNTHESIZE",
    text: message.text,
    voice,
  });
  return response
    ? { ok: response.ok, data: response.data, error: response.error, engine }
    : { ok: false, error: "the audio player did not respond", engine };
}

async function handleVoices(serverUrl) {
  const engine = await chooseEngine(serverUrl);
  if (engine === "server") return { ...(await handleGetVoices(serverUrl)), engine };
  await ensureOffscreen();
  const response = await sendToOffscreen({ target: "offscreen", type: "ENGINE_VOICES" });
  return { ok: Boolean(response?.ok), voices: response?.voices || [], error: response?.error, engine };
}

async function getServerUrl() {
  const result = (await api.storage.local.get("serverUrl")) || {};
  return result.serverUrl || DEFAULT_SERVER_URL;
}

async function handleHealthCheck(serverUrl) {
  const url = serverUrl || (await getServerUrl());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${url}/api/health`, {
      signal: controller.signal,
    });
    const data = await response.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

async function handleGetVoices(serverUrl) {
  const url = serverUrl || (await getServerUrl());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${url}/api/voices`, {
      signal: controller.signal,
    });
    const data = await response.json();
    return { ok: true, voices: data };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

async function handleTTSRequest(message) {
  const serverUrl = message.serverUrl || (await getServerUrl());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(`${serverUrl}/api/tts-with-timestamps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: message.text,
        voice: message.voice || "af_heart",
        // Always 1.0 — playback speed is applied by the offscreen player via
        // audio.playbackRate. Synthesizing at a rate as well would compound them.
        speed: 1.0,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`TTS server error: ${response.status}`);
    }

    const data = await response.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
}
