document.addEventListener("DOMContentLoaded", async () => {
  // Safari's chrome.* is callback-only; browser.* returns Promises (000091).
  const api = globalThis.browser ?? chrome;
  const statusDot = document.getElementById("status-dot");
  const statusText = document.getElementById("status-text");
  const languageSelect = document.getElementById("language-select");
  const voiceSelect = document.getElementById("voice-select");
  const speedInput = document.getElementById("speed-input");
  const speedValue = document.getElementById("speed-value");
  const serverUrlInput = document.getElementById("server-url");
  const allowFallback = document.getElementById("allow-fallback");
  const engineSelect = document.getElementById("engine-select");
  const readCitations = document.getElementById("read-citations");
  const readCaptions = document.getElementById("read-captions");
  const readFromSelection = document.getElementById("read-from-selection");
  const btnPreview = document.getElementById("btn-preview");
  const previewStatus = document.getElementById("preview-status");
  const btnRead = document.getElementById("btn-read");
  const btnOpenPdf = document.getElementById("btn-open-pdf");
  const readError = document.getElementById("read-error");
  const btnSave = document.getElementById("btn-save");

  // Primary Read / Stop action (000089): lets users start or stop reading
  // straight from the popup (helpful on Edge where Ctrl+Shift+U is reserved,
  // Safari, and Firefox for Android where shortcuts/menus are absent).
  let tabReading = false;

  function setReadButtonState(reading) {
    tabReading = Boolean(reading);
    if (!btnRead) return;
    btnRead.textContent = tabReading ? "Stop reading" : "Read this page";
    btnRead.classList.toggle("reading", tabReading);
  }

  async function refreshTabState() {
    if (!btnRead) return;
    const response = await ask({ type: "GET_TAB_STATE" });
    if (response?.ok) setReadButtonState(response.reading);
  }

  refreshTabState();

  btnRead?.addEventListener("click", async () => {
    if (readError) readError.textContent = "";
    btnRead.disabled = true;
    const response = await ask({ type: "TOGGLE_ACTIVE_TAB" });
    btnRead.disabled = false;
    if (response?.ok) {
      setReadButtonState(!tabReading);
      try {
        window.close();
      } catch {
        /* ignore when popup cannot close itself */
      }
      return;
    }
    if (readError) {
      readError.textContent = response?.error || "Kuzgun can't read this page.";
    }
  });

  btnOpenPdf?.addEventListener("click", async () => {
    const response = await ask({ type: "OPEN_PDF_READER" });
    if (response?.ok) {
      try {
        window.close();
      } catch {
        /* ignore when popup cannot close itself */
      }
    }
  });

  // Load saved settings
  const settings = (await api.storage.local.get([
    "voice",
    "language",
    "speed",
    "serverUrl",
    "allowBrowserFallback",
    "engine",
    "readCitations",
    "readCaptions",
    "readFromSelection",
  ])) || {};
  engineSelect.value = settings.engine || "auto";
  if (languageSelect) languageSelect.value = settings.language || "auto";
  readCitations.checked = settings.readCitations === true;
  if (readCaptions) readCaptions.checked = settings.readCaptions === true;
  // On unless turned off (000039).
  readFromSelection.checked = settings.readFromSelection !== false;

  // Saved on change rather than on Save: the status line below reports what
  // the background would actually use, and it reads the stored setting.
  engineSelect.addEventListener("change", async () => {
    await api.storage.local.set({ engine: engineSelect.value });
    settings.engine = engineSelect.value;
    checkServer();
  });
  // Off unless explicitly turned on — swapping in a noticeably worse voice
  // without being asked is not a graceful degradation.
  allowFallback.checked = settings.allowBrowserFallback === true;
  if (settings.speed) {
    speedInput.value = settings.speed;
    speedValue.textContent = `${settings.speed}x`;
  }
  if (settings.serverUrl) {
    serverUrlInput.value = settings.serverUrl;
  }

  // The toggle's real shortcut, not a hard-coded one. On a Mac both browsers
  // bind the manifest's "Ctrl+Shift+U" as Command+Shift+U, and the user can
  // rebind it, so a fixed hint named a key that did nothing (000050).
  // Chrome reports the binding as the platform shows it ("⇧⌘U"); Firefox
  // reports manifest syntax, where Ctrl means Command on macOS and MacCtrl
  // means Control. On a Mac, Firefox's form is turned into the same symbols,
  // so both browsers show the shortcut the way macOS menus do.
  const MAC_SYMBOLS = { MacCtrl: "⌃", Alt: "⌥", Option: "⌥", Shift: "⇧", Ctrl: "⌘", Command: "⌘" };
  // macOS always lists modifiers in this order, whatever order they were typed.
  const MAC_ORDER = ["⌃", "⌥", "⇧", "⌘"];

  function macShortcut(shortcut) {
    const parts = shortcut.split("+");
    if (parts.length < 2) return shortcut; // Chrome's symbols, already right
    const key = parts.pop();
    const mods = parts.map((p) => MAC_SYMBOLS[p] || p);
    mods.sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b));
    return mods.join("") + key;
  }

  async function showShortcut() {
    const hint = document.getElementById("shortcut-hint");
    if (!api.commands?.getAll) return;
    let shortcut = "";
    try {
      const commands = await api.commands.getAll();
      shortcut = commands.find((c) => c.name === "toggle-kuzgun")?.shortcut || "";
    } catch (e) {
      // No commands API: say nothing rather than guess.
      return;
    }
    const isMac = /mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
    if (isMac) {
      shortcut = macShortcut(shortcut);
    }
    hint.textContent = "";
    if (!shortcut) {
      hint.textContent =
        "No keyboard shortcut is set. Choose one in the browser's extension shortcut settings.";
      return;
    }
    const key = document.createElement("kbd");
    key.textContent = shortcut;
    hint.append("Press ", key, " to toggle Kuzgun on any page");
  }

  showShortcut();

  // Show the saved voice straight away. Without this the select holds only the
  // hardcoded default until the voice list arrives, and saving while the server
  // is unreachable would silently overwrite the user's choice.
  function showSavedVoice() {
    if (!settings.voice) return;
    if (!voiceSelect.querySelector(`option[value="${CSS.escape(settings.voice)}"]`)) {
      const opt = document.createElement("option");
      opt.value = settings.voice;
      opt.textContent = settings.voice;
      voiceSelect.appendChild(opt);
    }
    voiceSelect.value = settings.voice;
  }

  showSavedVoice();

  speedInput.addEventListener("input", () => {
    const val = parseFloat(speedInput.value);
    speedValue.textContent = `${val.toFixed(1)}x`;
    if (previewAudio) previewAudio.playbackRate = val || 1.0;
  });

  // ─── Voice preview (000041) ───────────────────────────────────────────────
  // Synthesizes a fixed sample sentence at 1.0x via the active Kokoro engine
  // (respecting the voice's accent per 000032), plays it at the currently
  // selected speed via audio.playbackRate, and caches samples in memory and
  // chrome.storage.session so reopening the popup does not re-synthesize.
  const LANGUAGE_LABELS = {
    "en-us": "American English",
    "en-gb": "British English",
    es: "Spanish",
    fr: "French",
    hi: "Hindi",
    it: "Italian",
    ja: "Japanese",
    "pt-br": "Portuguese (Brazil)",
    zh: "Mandarin Chinese",
  };
  const VOICE_PREFIX_TO_LANG = {
    a: "en-us",
    b: "en-gb",
    e: "es",
    f: "fr",
    h: "hi",
    i: "it",
    j: "ja",
    p: "pt-br",
    z: "zh",
  };
  const PREVIEW_SAMPLES = {
    "en-us": "The quick brown fox jumps over the lazy dog, and a clear voice makes long articles effortless to follow.",
    "en-gb": "The quick brown fox jumps over the lazy dog, and a clear voice makes long articles effortless to follow.",
    es: "Una voz clara hace que leer artículos largos en voz alta sea cómodo y natural.",
    fr: "Une voix claire rend l'écoute des longs articles agréable et naturelle.",
    hi: "स्पष्ट आवाज़ लंबे लेखों को सुनना आसान और सुखद बनाती है।",
    it: "Una voce chiara rende piacevole e naturale ascoltare anche gli articoli più lunghi.",
    ja: "はっきりとした声があると、長い記事も楽に聞き取ることができます。",
    "pt-br": "Uma voz clara torna a leitura de artigos longos agradável e fácil de acompanhar.",
    zh: "清晰自然的声音能让听长篇文章变得轻松愉快。",
  };

  function previewSampleFor(voiceId) {
    const lang = VOICE_PREFIX_TO_LANG[(voiceId || "").slice(0, 1).toLowerCase()] || "en-us";
    return PREVIEW_SAMPLES[lang] || PREVIEW_SAMPLES["en-us"];
  }

  const PREVIEW_CACHE_KEY = "voicePreviewCache";
  const PREVIEW_CACHE_MAX = 12;
  const previewCache = new Map();
  let previewAudio = null;
  let previewBlobUrl = null;
  let previewToken = 0;
  let engineReady = false;

  async function loadPreviewCache() {
    try {
      const stored = await api.storage.session?.get?.(PREVIEW_CACHE_KEY);
      for (const [voiceId, b64] of Object.entries(stored?.[PREVIEW_CACHE_KEY] || {})) {
        if (typeof b64 === "string" && b64) previewCache.set(voiceId, b64);
      }
      if (btnPreview && !engineReady && previewCache.has(voiceSelect.value)) {
        btnPreview.disabled = false;
      }
    } catch {
      /* session storage optional in older stubs */
    }
  }

  async function persistPreviewCache() {
    try {
      const entries = [...previewCache.entries()].slice(-PREVIEW_CACHE_MAX);
      await api.storage.session?.set?.({ [PREVIEW_CACHE_KEY]: Object.fromEntries(entries) });
    } catch {
      /* ignore quota / stub errors */
    }
  }

  loadPreviewCache();

  function setPreviewState(playing, message = "", isError = false) {
    if (!btnPreview) return;
    btnPreview.classList.toggle("active", playing);
    btnPreview.innerHTML = playing ? "&#9632;" : "&#9654;";
    btnPreview.setAttribute("aria-label", playing ? "Stop preview" : "Preview voice");
    btnPreview.title = playing
      ? "Stop voice preview"
      : engineReady
        ? "Preview selected voice"
        : "No Kokoro engine available to preview";
    if (previewStatus) {
      previewStatus.textContent = message;
      previewStatus.classList.toggle("error", Boolean(isError));
    }
  }

  function stopPreview() {
    previewToken++;
    if (previewAudio) {
      previewAudio.onended = null;
      previewAudio.onerror = null;
      try {
        previewAudio.pause();
      } catch {
        /* ignore */
      }
      previewAudio = null;
    }
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      previewBlobUrl = null;
    }
    setPreviewState(false, "");
  }

  function base64ToWavBlobUrl(base64) {
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  }

  async function playPreview() {
    if (previewAudio || btnPreview?.classList.contains("active")) {
      stopPreview();
      return;
    }
    const voice = voiceSelect.value || "af_heart";
    const token = ++previewToken;
    const serverUrl = serverUrlInput.value.trim().replace(/\/$/, "");
    let audioBase64 = previewCache.get(voice);

    if (!audioBase64) {
      if (!engineReady) {
        setPreviewState(false, "Preview unavailable — no Kokoro engine ready", true);
        return;
      }
      setPreviewState(true, "Generating preview...");
      const response = await ask({
        type: "TTS_REQUEST",
        text: previewSampleFor(voice),
        voice,
        serverUrl,
      });
      if (token !== previewToken) return;
      if (!response?.ok || !response.data?.audio_base64) {
        setPreviewState(false, response?.error || "Could not preview this voice", true);
        return;
      }
      audioBase64 = response.data.audio_base64;
      previewCache.set(voice, audioBase64);
      persistPreviewCache();
    }

    if (token !== previewToken) return;
    if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    previewBlobUrl = base64ToWavBlobUrl(audioBase64);
    const audio = new Audio(previewBlobUrl);
    audio.playbackRate = parseFloat(speedInput.value) || 1.0;
    previewAudio = audio;
    setPreviewState(true, "");

    audio.onended = () => {
      if (previewAudio === audio) stopPreview();
    };
    audio.onerror = () => {
      if (previewAudio === audio) {
        stopPreview();
        setPreviewState(false, "Could not play preview audio", true);
      }
    };
    try {
      await audio.play();
    } catch (e) {
      if (previewAudio === audio) {
        stopPreview();
        setPreviewState(false, e?.message || "Could not play preview audio", true);
      }
    }
  }

  btnPreview?.addEventListener("click", playPreview);
  voiceSelect.addEventListener("change", () => {
    if (previewAudio || btnPreview?.classList.contains("active")) stopPreview();
    else if (previewStatus) {
      previewStatus.textContent = "";
      previewStatus.classList.remove("error");
    }
    if (btnPreview) btnPreview.disabled = !engineReady && !previewCache.has(voiceSelect.value);
  });
  window.addEventListener("unload", stopPreview);

  // The offline message depends on this, so refresh it without waiting for Save.
  allowFallback.addEventListener("change", () => {
    if (statusDot.classList.contains("disconnected")) checkServer();
  });

  // Check server health and load voices
  async function checkServer() {
    const serverUrl = serverUrlInput.value.replace(/\/$/, "");
    statusDot.className = "dot";
    statusText.textContent = "Checking server...";

    const healthResponse = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: "HEALTH_CHECK", serverUrl },
        resolve
      );
    });

    if (healthResponse && healthResponse.ok) {
      engineReady = true;
      if (btnPreview) btnPreview.disabled = false;
      if (!previewAudio) setPreviewState(false, "");
      statusDot.classList.add("connected");
      statusText.textContent =
        healthResponse.engine === "browser"
          ? "Ready: Kokoro in this browser"
          : "Connected: Kokoro server";

      // Load voices
      const voicesResponse = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { type: "GET_VOICES", serverUrl },
          resolve
        );
      });

      if (voicesResponse && voicesResponse.ok) {
        const previousSelection = voiceSelect.value;
        voiceSelect.innerHTML = "";
        // Group voices by language (000043).
        const groups = new Map();
        for (const voice of voicesResponse.voices) {
          const lang = (voice.language || "").toLowerCase() ||
            VOICE_PREFIX_TO_LANG[(voice.id || "").slice(0, 1).toLowerCase()] || "en-us";
          if (!groups.has(lang)) groups.set(lang, []);
          groups.get(lang).push(voice);
        }
        for (const [lang, list] of groups) {
          const group = document.createElement("optgroup");
          group.label = LANGUAGE_LABELS[lang] || lang;
          for (const voice of list) {
            const opt = document.createElement("option");
            opt.value = voice.id;
            opt.textContent = `${voice.name} (${voice.gender})`;
            group.appendChild(opt);
          }
          voiceSelect.appendChild(group);
        }
        // Preserve a voice the user already picked while GET_VOICES was in
        // flight; otherwise restore the saved voice (keeping it even if the
        // server no longer offers it).
        if (
          previousSelection &&
          voiceSelect.querySelector(`option[value="${CSS.escape(previousSelection)}"]`)
        ) {
          voiceSelect.value = previousSelection;
        } else {
          showSavedVoice();
        }
      }
    } else {
      engineReady = false;
      if (btnPreview) btnPreview.disabled = !previewCache.has(voiceSelect.value);
      if (!previewAudio) setPreviewState(false, "");
      statusDot.classList.add("disconnected");
      const what =
        healthResponse?.engine === "browser"
          ? `Can't run in this browser: ${healthResponse.reason || "unknown reason"}`
          : "Server unavailable";
      if (healthResponse?.noKokoro) {
        // Without WebGPU and with no server up, 000069 reads with the system
        // voice automatically even when fallback is off; point to the login
        // server install so the user knows how to get Kokoro (000070).
        statusText.textContent =
          `${what} — using browser speech. Install the local server ` +
          "(kuzgun-server install-service) for Kokoro.";
      } else if (allowFallback.checked) {
        statusText.textContent = `${what} (will use browser speech)`;
      } else {
        statusText.textContent =
          `${what} (Kuzgun will wait — run kuzgun-server install-service to start at login)`;
      }
    }
  }

  checkServer();

  const DEFAULT_SERVER_URL = "http://localhost:7860";

  // The manifest already declares the default localhost:7860 server. Any other
  // host needs its permission requested at runtime — and it has to happen
  // inside the click handler, since permissions.request() requires a gesture.
  async function ensureServerPermission(serverUrl) {
    let parsed;
    try {
      parsed = new URL(serverUrl);
    } catch {
      return { ok: false, error: "Not a valid URL" };
    }
    // WebExtension match patterns forbid port numbers in Safari (and Firefox
    // ignores them); match optional_host_permissions ("http://localhost/*").
    const origin = `${parsed.protocol}//${parsed.hostname}/*`;

    try {
      if (await api.permissions.contains({ origins: [origin] })) {
        return { ok: true };
      }
      const granted = await api.permissions.request({ origins: [origin] });
      return granted
        ? { ok: true }
        : { ok: false, error: `Permission denied for ${origin}` };
    } catch (e) {
      // Only localhost is listed as optional in the manifest, deliberately —
      // claiming every host would put Read Aloud under "Access requested" on
      // every site you visit. Anything else has to be granted by hand.
      return {
        ok: false,
        error: "Only localhost can be granted here — for another host, allow it under Site access in your browser's extension settings",
      };
    }
  }

  function showSaveError(message) {
    statusDot.className = "dot disconnected";
    statusText.textContent = message;
    btnSave.textContent = "Save Settings";
  }

  btnSave.addEventListener("click", async () => {
    const serverUrl = serverUrlInput.value.trim().replace(/\/$/, "");

    if (engineSelect.value !== "browser" && serverUrl !== DEFAULT_SERVER_URL) {
      const permission = await ensureServerPermission(serverUrl);
      if (!permission.ok) {
        showSaveError(permission.error);
        return;
      }
    }

    const newSettings = {
      voice: voiceSelect.value,
      language: languageSelect ? languageSelect.value : "auto",
      speed: parseFloat(speedInput.value),
      serverUrl,
      allowBrowserFallback: allowFallback.checked,
      engine: engineSelect.value,
      readCitations: readCitations.checked,
      readCaptions: readCaptions ? readCaptions.checked : false,
      readFromSelection: readFromSelection.checked,
    };
    await api.storage.local.set(newSettings);
    // Keep the snapshot current — checkServer() below re-applies settings.voice.
    Object.assign(settings, newSettings);
    serverUrlInput.value = serverUrl;
    btnSave.textContent = "Saved!";
    setTimeout(() => {
      btnSave.textContent = "Save Settings";
    }, 1500);
    checkServer();
  });

  // ─── Debug log (000052, 000114) ─────────────────────────────────────────
  // The background keeps the log; this saves the active session into a
  // date-organized folder (`kuzgun-logs/YYYY-MM-DD/<url-slug>-HHMM.txt`) using
  // optional "downloads" permission when available, falling back to a plain
  // <a download> data: URL (required on Safari, 000091).
  const btnDownloadLog = document.getElementById("btn-download-log");
  const btnClearLog = document.getElementById("btn-clear-log");

  // Callback form, as checkServer uses, rather than relying on the promise.
  function ask(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        void chrome.runtime.lastError;
        resolve(response ?? null);
      });
    });
  }

  function flash(button, text) {
    const original = button.textContent;
    button.textContent = text;
    setTimeout(() => (button.textContent = original), 1500);
  }

  function slugFromSource(source) {
    if (!source || typeof source !== "string") return "";
    let raw = source.trim();
    if (!raw) return "";
    if (/^file:/i.test(raw)) {
      raw = raw.replace(/^file:\/*/i, "");
      const parts = raw.split(/[\\/]/).filter(Boolean);
      raw = parts.at(-1) || raw;
    } else {
      try {
        const u = new URL(raw);
        if (u.protocol === "chrome-extension:" || u.protocol === "moz-extension:" || u.protocol === "safari-web-extension:") {
          const nested = u.searchParams.get("url");
          if (nested) return slugFromSource(nested);
          return "";
        }
        const pathPart = decodeURIComponent(u.pathname || "").replace(/\/+$/, "");
        raw = `${u.hostname}${pathPart}`;
      } catch {
        /* use raw string */
      }
    }
    return raw
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/_+/g, "_")
      .slice(0, 80);
  }

  function buildLogPaths(source, now = new Date()) {
    const iso = now.toISOString();
    const dateFolder = iso.slice(0, 10); // YYYY-MM-DD
    const compactDate = dateFolder.replace(/-/g, "");
    const timeStamp = iso.slice(11, 16).replace(":", ""); // HHMM
    const slug = slugFromSource(source);
    const folderFilename = `kuzgun-logs/${dateFolder}/${slug || "session"}-${timeStamp}.txt`;
    const flatFilename = slug
      ? `kuzgun-log-${compactDate}-${timeStamp}-${slug}.txt`
      : `kuzgun-log-${compactDate}-${timeStamp}.txt`;
    return { folderFilename, flatFilename };
  }

  async function ensureDownloadsApi() {
    const current = globalThis.browser ?? chrome;
    if (typeof current?.downloads?.download === "function") return current.downloads;
    const optional = chrome.runtime.getManifest?.()?.optional_permissions;
    if (!Array.isArray(optional) || !optional.includes("downloads")) return null;
    if (typeof api.permissions?.request !== "function") return null;
    try {
      const granted = await api.permissions.request({ permissions: ["downloads"] });
      if (!granted) return null;
      const refreshed = globalThis.browser ?? chrome;
      return typeof refreshed?.downloads?.download === "function" ? refreshed.downloads : null;
    } catch {
      return null;
    }
  }

  function triggerAnchorDownload(payload, filename) {
    // Use a data: URL rather than a blob: URL: Safari closes the popup as soon
    // as the download starts, tearing down blob:safari-web-extension:// URLs
    // with WebKitBlobResource error 1 before the file saves (000091).
    const link = document.createElement("a");
    link.href = "data:text/plain;charset=utf-8," + encodeURIComponent(payload);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  btnDownloadLog.addEventListener("click", async () => {
    // Request optional "downloads" permission synchronously inside the click
    // gesture before any async message round-trip so Firefox accepts it (000114).
    const downloadsApi = await ensureDownloadsApi();

    const tabState = await ask({ type: "GET_TAB_STATE" });
    const tabId = tabState?.tabId;
    const source = tabState?.source || "";

    const response = await ask({ type: "GET_LOG", scope: "session", tabId });
    if (!response?.ok) {
      flash(btnDownloadLog, "Couldn't read the log");
      return;
    }
    const manifest = chrome.runtime.getManifest();
    const headerLines = [
      `Kuzgun ${manifest.version} debug log, ${response.count} events`,
      `Saved ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
    ];
    if (source) headerLines.push(`Source: ${source}`);
    headerLines.push("");

    const payload = headerLines.join("\n") + response.text + "\n";
    const { folderFilename, flatFilename } = buildLogPaths(source);

    if (downloadsApi) {
      let blobUrl = null;
      try {
        blobUrl = URL.createObjectURL(new Blob([payload], { type: "text/plain;charset=utf-8" }));
        await downloadsApi.download({
          url: blobUrl,
          filename: folderFilename,
          saveAs: false,
          conflictAction: "uniquify",
        });
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
        flash(btnDownloadLog, "Saved!");
        return;
      } catch {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        /* fall back to plain anchor download below */
      }
    }

    triggerAnchorDownload(payload, flatFilename);
  });

  btnClearLog.addEventListener("click", async () => {
    const response = await ask({ type: "CLEAR_LOG" });
    flash(btnClearLog, response?.ok ? "Cleared" : "Couldn't clear");
  });
}, { once: true });
