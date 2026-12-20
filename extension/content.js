(() => {
  "use strict";

  // This file is injected on demand, so it can run twice in one isolated world:
  // two invocations racing, or a copy orphaned by an extension reload whose
  // context is dead but whose globals are still here. A plain "already loaded"
  // flag would lock that tab out of a fresh injection — precisely the case
  // on-demand injection exists to fix — so the previous copy is torn down and
  // replaced instead.
  if (typeof window.__readAloudTeardown === "function") {
    try {
      window.__readAloudTeardown();
    } catch (e) {
      // The previous copy's extension context is already invalidated, which
      // makes its listeners inert anyway.
    }
  }

  // The handshake above only reaches a copy new enough to publish that hook.
  // A copy left by a build that predates it — or one whose context died partway
  // through its own cleanup — strands its toolbar in the page instead. Clear any
  // stray host directly so a fresh injection never stacks a second one on top.
  document.getElementById("read-aloud-toolbar-host")?.remove();

  // Same reasoning for the highlight registry: it is per-document, so an
  // orphaned copy's ranges outlive it and would sit on the page as a dead
  // highlight until something else cleared them.
  if (CSS.highlights) {
    CSS.highlights.delete("read-aloud-word");
    CSS.highlights.delete("read-aloud-sentence");
  }

  // ─── State ──────────────────────────────────────────────────────────────────
  let state = {
    active: false,
    playing: false,
    // Two different units. Chunks are what gets synthesized and played: one
    // sentence each (000053). Paragraphs are what the reader navigates by.
    chunks: [],            // [{ text, paragraph }]
    paragraphStarts: [],   // chunk index each paragraph begins at
    currentChunk: 0,
    timestamps: [],
    speed: 1.0,
    voice: "af_heart",
    serverUrl: "http://localhost:7860",
    useServer: true,       // false = Web Speech API fallback
    serverHealthy: null,   // last observed health, independent of what is in use
    // Which Kokoro is speaking: "server" or "browser" (000046). "Server" in
    // the names around here means "a Kokoro engine", either one.
    engine: null,
    unavailableReason: null, // why neither engine can speak, from HEALTH_CHECK
    allowBrowserFallback: false,  // opt-in; otherwise we wait for Kokoro
    noKokoroHere: false,   // this browser can't run Kokoro and no server is up (000069)
    readCitations: false,  // speak "[7]"-style markers (000047); skipped by default
    readCaptions: false,   // speak <figcaption> / .thumbcaption (000107); skipped by default
    readFromSelection: true, // selecting text jumps there (000039); on by default
    userPaused: false,     // the reader pressed pause, as opposed to waiting on audio
    waitingForServer: false,
    toolbar: null,
    utterance: null,       // for Web Speech API fallback
    // The page's sentence record (lib/record.js): each chunk's state and, once
    // made, its audio, kept for the session so going back never re-synthesizes.
    record: null,
    _preloaded: new Set(), // sentence indices handed to the player ahead of time
    // Progress (000040): where each sentence starts in characters, and how
    // many characters per second the made sentences actually take.
    _charStarts: null,
    _totalChars: 0,
    _timed: new Set(),
    _timedChars: 0,
    _timedSeconds: 0,
    _currentDuration: 0,
    healthCheckTimer: null,
    fastHealthCheckTimer: null,
    animFrameId: null,
    textIndex: null,       // { text, nodes, offsets } — collapsed page text mapped to the DOM
    _chunkOffsets: {},     // chunk index -> where it was found in textIndex.text
  };

  function paragraphCount() {
    return state.paragraphStarts.length;
  }

  function currentParagraph() {
    return state.chunks[state.currentChunk]?.paragraph ?? 0;
  }

  // CSS Custom Highlight API registries
  let wordHighlight = null;
  let sentenceHighlight = null;

  if (CSS.highlights) {
    wordHighlight = new Highlight();
    sentenceHighlight = new Highlight();
    // The word paints over the sentence it sits in, so its own text colour
    // applies there (see content.css).
    wordHighlight.priority = 1;
    CSS.highlights.set("read-aloud-word", wordHighlight);
    CSS.highlights.set("read-aloud-sentence", sentenceHighlight);
  }

  // Safari's chrome.* is callback-only; browser.* returns Promises (000091).
  const api = globalThis.browser ?? chrome;

  // ─── Load settings ──────────────────────────────────────────────────────────
  async function loadSettings() {
    const result = (await api.storage.local.get([
      "voice",
      "language",
      "speed",
      "serverUrl",
      "allowBrowserFallback",
      "readCitations",
      "readCaptions",
      "readFromSelection",
    ])) || {};
    // Skipped unless asked for; read once per session, since the chunks are
    // cut from the extraction it shapes.
    state.readCitations = result.readCitations === true;
    state.readCaptions = result.readCaptions === true;
    state.readFromSelection = result.readFromSelection !== false;
    state.languageSetting = result.language || "auto";
    if (result.voice) state.voice = result.voice;
    if (result.speed) state.speed = result.speed;
    if (result.serverUrl) state.serverUrl = result.serverUrl;
    state.allowBrowserFallback = result.allowBrowserFallback === true;
  }

  // Settings were read once per session, so saving from the popup mid-read did
  // nothing while the popup said "Saved!". Apply them to the session in flight.
  function onSettingsChanged(changes, area) {
    if (area !== "local" || !state.active) return;

    if (changes.serverUrl) {
      state.serverUrl = changes.serverUrl.newValue || state.serverUrl;
    }
    if (changes.readFromSelection) {
      state.readFromSelection = changes.readFromSelection.newValue !== false;
    }
    if (changes.allowBrowserFallback) {
      state.allowBrowserFallback = changes.allowBrowserFallback.newValue === true;
      updateEngineIndicator();
    }
    if (changes.speed && changes.speed.newValue !== state.speed) {
      if (state.playing && state._currentTimeAt) {
        state._currentTime = estimatedPlaybackTime();
        state._currentTimeAt = performance.now();
      }
      state.speed = changes.speed.newValue;
      updateSpeedControl(state.speed);
      if (usePageAudio) pageAudio.setSpeed(state.speed);
      else postMessage({ type: "SET_AUDIO_SPEED", speed: state.speed });
    }
    let voiceChanged = false;
    if (changes.language && changes.language.newValue !== state.languageSetting) {
      state.languageSetting = changes.language.newValue || "auto";
      state.activeLanguage = normalizeLanguage(state.languageSetting) || state.pageLanguage || "en";
      voiceChanged = true;
    }
    if (changes.voice && changes.voice.newValue !== state.voice) {
      state.voice = changes.voice.newValue;
      voiceChanged = true;
    }
    if (voiceChanged) applyNewVoice();
  }

  chrome.storage.onChanged.addListener(onSettingsChanged);

  // Nothing already synthesized can be reused: the record and the player's
  // decoded preload are both in the previous voice.
  function applyNewVoice() {
    const wasPlaying = state.playing;
    const chunk = state.currentChunk;
    stopCurrentAudio();
    state.record?.clear("voice changed");
    scheduleProgressPaint();
    synthesis.generation++;
    state.currentChunk = chunk;
    // A change made while paused should not start it reading.
    if (wasPlaying) playCurrentChunk();
  }

  // ─── Text Extraction ───────────────────────────────────────────────────────
  // The logic below this line lives in lib/textkit.js — paragraph extraction,
  // chunking, the text index and word spans. It is separated because that is
  // where the subtle bugs are, and it is covered by tests/textkit.test.js.
  const {
    extractParagraphs: extractFromPage,
    splitIntoParagraphs,
    buildChunks,
    buildTextIndex,
    findChunkOffset,
    searchStartFor,
    resolveWordSpans,
    spokenForm,
    spansToPage,
    normalizeLanguage,
    detectLanguage,
    voiceLanguage,
    voiceForLanguage,
  } = ReadAloudText;

  // Extraction and the text index must be built with the same options: a
  // marker dropped from one and not the other leaves every chunk after it
  // unmatchable, and its highlighting gone (000047).
  function textOptions() {
    return {
      skipCitations: !state.readCitations,
      skipCaptions: !state.readCaptions,
    };
  }

  // Read from the live page by our own rules (000058), not from a copy: what
  // is extracted is then exactly what the text index finds.
  function extractParagraphs() {
    const paragraphs = extractFromPage(document, textOptions());
    if (paragraphs.length) return paragraphs;
    // Nothing structured survived the rules: read what the page shows.
    return splitIntoParagraphs(document.body.innerText);
  }

  // Logged with its time and why it was built (000058): a rebuild on every
  // miss would freeze the tab on a large page, and the log has to show it.
  function timedIndex(reason, chunkIndex) {
    const started = performance.now();
    const index = buildTextIndex(document.body, textOptions());
    log("index.build", { reason, chunk: chunkIndex, ms: Math.round(performance.now() - started) });
    return index;
  }

  function findParagraphOffset(paragraphText, chunkIndex) {
    if (!state.textIndex) {
      state.textIndex = timedIndex(indexInvalidated ? "mutation" : "first", chunkIndex);
      indexInvalidated = false;
      state._sentenceStarts = null;
    }

    // When jumping ahead over unvisited chunks (selection jump, progress bar,
    // resume, or Next), resolve chunk offsets in document order once so a
    // duplicate sentence highlights the occurrence being jumped to rather than
    // an earlier copy in the document.
    if (
      state.chunks[chunkIndex]?.text === paragraphText &&
      (state._sentenceStarts || (chunkIndex > 0 && state._chunkOffsets[chunkIndex - 1] == null))
    ) {
      const starts = sentenceStarts();
      if (starts[chunkIndex] >= 0) {
        state._chunkOffsets[chunkIndex] = starts[chunkIndex];
        return starts[chunkIndex];
      }
    }

    // Search forward from the nearest chunk already located, so a phrase that
    // appears more than once on the page resolves to the copy being read
    // rather than the first one in the document.
    const from = searchStartFor(state._chunkOffsets, chunkIndex);
    let idx = findChunkOffset(state.textIndex.text, paragraphText, from);

    if (idx === -1) {
      // The page may have changed since the index was built — lazy-loaded
      // images, expanding sections, ads settling. Rebuild once before giving up.
      // Every remembered offset pointed into the old index, so they go with it,
      // and this search starts from the beginning rather than a stale hint.
      state.textIndex = timedIndex("miss", chunkIndex);
      state._chunkOffsets = {};
      state._sentenceStarts = null;
      idx = findChunkOffset(state.textIndex.text, paragraphText, 0);
    }
    if (idx === -1) {
      // The page may have changed inside the paragraph since it was read (an
      // edited comment, a live counter). A prefix match still anchors it.
      const probe = paragraphText.slice(0, 60);
      if (probe.length >= 20) {
        idx = findChunkOffset(state.textIndex.text, probe, from);
      }
    }
    if (idx === -1) {
      console.warn(
        "Kuzgun: paragraph not found in page DOM, highlighting disabled for it:",
        paragraphText.slice(0, 60)
      );
      return null;
    }

    // Remembered so the chunks after this one, and a later jump back to it,
    // start their search from the right place.
    state._chunkOffsets[chunkIndex] = idx;
    return idx;
  }

  // `end` is exclusive. Anchoring the end to the last character rather than the
  // position after it keeps the Range off a collapsed space, which may belong to
  // a different text node than the character preceding it.
  function createRangeForSpan(start, end, index) {
    if (!index || start < 0 || end <= start || end > index.text.length) return null;
    const startNode = index.nodes[start];
    const endNode = index.nodes[end - 1];
    // Range.setStart() on a detached Text node succeeds silently and paints
    // nothing — guard explicitly so stale nodes never appear highlighted (000034).
    if (!startNode?.isConnected || !endNode?.isConnected) return null;
    try {
      const range = document.createRange();
      range.setStart(startNode, index.offsets[start]);
      range.setEnd(endNode, index.offsets[end - 1] + 1);
      return range;
    } catch (e) {
      // Node detached since the index was built.
      return null;
    }
  }

  // ─── Highlighting ──────────────────────────────────────────────────────────
  let lastHighlightedWord = -1;

  function clearHighlights() {
    if (wordHighlight) wordHighlight.clear();
    if (sentenceHighlight) sentenceHighlight.clear();
    lastHighlightedWord = -1;
  }

  let lastAutoScrollAt = 0;

  function scrollRangeIntoView(range) {
    const el = range.startContainer.parentElement;
    // Notify host reader views (e.g. single-page PDF mode) before measuring so
    // an active page turn completes synchronously before scrolling.
    if (el && typeof CustomEvent === "function") {
      document.dispatchEvent(new CustomEvent("kuzgun:focus-range", { detail: { element: el } }));
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const vh = window.innerHeight || 0;
    if (vh <= 0) return;

    // Comfort band: keep the active highlight clear of the top toolbar/header
    // (~16%) and gently re-center before it sinks into the bottom ~22%, while
    // staying completely still across the middle of the viewport.
    const topSafe = Math.min(Math.max(104, vh * 0.16), vh * 0.35);
    const bottomSafe = Math.max(topSafe + 60, vh - Math.max(120, vh * 0.22));
    if (rect.top >= topSafe && rect.bottom <= bottomSafe) return;

    const now = Date.now();
    const farOffscreen = rect.top < -vh * 0.25 || rect.bottom > vh * 1.25;
    if (!farOffscreen && now - lastAutoScrollAt < 650) return;
    lastAutoScrollAt = now;

    if (typeof window.scrollTo === "function" && Number.isFinite(window.scrollY)) {
      const targetTop = Math.max(0, window.scrollY + rect.top - Math.max(topSafe + 24, vh * 0.36));
      try {
        window.scrollTo({ top: targetTop, behavior: "smooth" });
        return;
      } catch {
        /* jsdom does not implement window.scrollTo; fall through */
      }
    }
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  const SENTENCE_END = /[.!?;]$/;

  function highlightWord(timestamps, currentTime, index, paragraphOffset) {
    // Loose check on purpose — the offset is undefined until the first
    // paragraph resolves, and arithmetic on that would silently produce NaN.
    if (!wordHighlight || !index || paragraphOffset == null) return;

    let current = -1;
    for (let i = 0; i < timestamps.length; i++) {
      if (currentTime >= timestamps[i].start && currentTime < timestamps[i].end) {
        current = i;
        break;
      }
    }
    // Nothing to do between words, and repeating the work every frame would
    // re-trigger the smooth scroll below before it has finished.
    if (current === -1 || current === lastHighlightedWord) return;
    lastHighlightedWord = current;

    wordHighlight.clear();
    sentenceHighlight.clear();

    const word = timestamps[current];
    const wordRange = createRangeForSpan(
      paragraphOffset + word._start,
      paragraphOffset + word._end,
      index
    );
    if (wordRange) {
      wordHighlight.add(wordRange);
      scrollRangeIntoView(wordRange);
    }

    // Sentence runs from just after the previous terminator to the next one.
    let first = current;
    let last = current;
    while (first > 0 && !SENTENCE_END.test(timestamps[first - 1].word)) first--;
    while (last < timestamps.length - 1 && !SENTENCE_END.test(timestamps[last].word)) last++;

    addSentenceHighlight(
      paragraphOffset + timestamps[first]._start,
      paragraphOffset + timestamps[last]._end,
      index
    );
  }

  function addSentenceHighlight(start, end, index) {
    if (!sentenceHighlight || !index || start < 0 || end <= start || end > index.text.length) return;
    const startPage = index.nodes[start]?.parentElement?.closest?.(".pdf-page") || null;
    const endPage = index.nodes[end - 1]?.parentElement?.closest?.(".pdf-page") || null;
    if (!startPage || startPage === endPage) {
      const sentRange = createRangeForSpan(start, end, index);
      if (sentRange) sentenceHighlight.add(sentRange);
      return;
    }
    // Sentence spans a PDF page break: emit one Range per page so skipped
    // footnotes and the next page's label between the two <section>s are not highlighted.
    let segStart = start;
    let segPage = startPage;
    for (let i = start + 1; i < end; i++) {
      const page = index.nodes[i]?.parentElement?.closest?.(".pdf-page") || null;
      if (page !== segPage) {
        const range = createRangeForSpan(segStart, i, index);
        if (range) sentenceHighlight.add(range);
        segStart = i;
        segPage = page;
      }
    }
    const lastRange = createRangeForSpan(segStart, end, index);
    if (lastRange) sentenceHighlight.add(lastRange);
  }

  // Interpolate playback time between AUDIO_TIME ticks so word highlighting
  // stays locked to the audio on every frame instead of trailing by a full
  // poll interval + IPC hop (especially noticeable at 1.5x-2.5x speed, 000116).
  function estimatedPlaybackTime() {
    const base = state._currentTime || 0;
    if (!state.playing || !state._currentTimeAt) return base;
    const elapsedSec = Math.max(0, (performance.now() - state._currentTimeAt) / 1000);
    // Cap extrapolation so a stalled audio element cannot pull highlights ahead.
    const advanced = Math.min(elapsedSec, 0.25) * (state.speed || 1);
    const maxTime = state._currentDuration > 0 ? state._currentDuration : Infinity;
    return Math.min(maxTime, base + advanced);
  }

  // ─── Animation loop for highlighting ──────────────────────────────────────
  function startHighlightLoop() {
    function tick() {
      if (!state.playing) return;
      // Re-anchor lazily if a DOM mutation invalidated the index mid-sentence (000034).
      if (!state.textIndex && state.chunks[state.currentChunk]) {
        state._paragraphOffset = findParagraphOffset(
          state.chunks[state.currentChunk].text,
          state.currentChunk
        );
        lastHighlightedWord = -1;
      }
      highlightWord(
        state.timestamps,
        estimatedPlaybackTime(),
        state.textIndex,
        state._paragraphOffset
      );
      paintPlayed();
      state.animFrameId = requestAnimationFrame(tick);
    }
    state.animFrameId = requestAnimationFrame(tick);
  }

  function stopHighlightLoop() {
    if (state.animFrameId) {
      cancelAnimationFrame(state.animFrameId);
      state.animFrameId = null;
    }
  }

  // ─── Messaging ────────────────────────────────────────────────────────────
  // Reloading the extension invalidates this script's chrome.* bridge but does
  // not stop the script. Every send then throws "Extension context invalidated"
  // — synchronously, inside a promise executor, so it surfaces as an unhandled
  // rejection on every health-check tick for as long as the tab stays open.
  function extensionAlive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  // Resolves null instead of throwing when there is nothing to talk to.
  function sendMessage(message) {
    return new Promise((resolve) => {
      if (!extensionAlive()) {
        resolve(null);
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (response) => {
          // Read it, or Chrome logs it as an unchecked error.
          void chrome.runtime.lastError;
          resolve(response ?? null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  // Fire-and-forget for the playback controls, where there is nothing useful to
  // do with a failure.
  function postMessage(message) {
    sendMessage(message);
  }

  // Debug log (000052): events go to the background's log, which the popup
  // downloads. Text appears only as a short preview, never whole.
  function log(ev, details = {}) {
    postMessage({ type: "LOG", src: "tab", ev, ...details });
  }

  function preview(text) {
    const t = (text || "").trim();
    return t.length > 40 ? `${t.slice(0, 40)}…` : t;
  }

  // An orphan cannot do anything useful and would otherwise keep its timers
  // firing and — worse — keep speaking. Go quiet and leave the page clean.
  function selfDestruct() {
    console.warn("Kuzgun: extension was reloaded, stopping this copy");
    stopPageWatch();
    stopHealthCheckTimer();
    stopHighlightLoop();
    try {
      chrome.storage.onChanged.removeListener(onSettingsChanged);
    } catch (e) {
      /* bridge is already gone */
    }
    cancelBrowserSpeech();
    clearHighlights();
    removeToolbar();
    state.active = false;
    state.playing = false;
    state.utterance = null;
  }

  // ─── Server Communication (via background service worker) ────────────────
  // True when some Kokoro engine can speak: the server, or the browser engine.
  // The background decides which, by the engine setting (000046).
  async function checkServerHealth() {
    const response = await sendMessage({
      type: "HEALTH_CHECK",
      serverUrl: state.serverUrl,
    });
    if (response?.engine) state.engine = response.engine;
    state.engineSetting = response?.setting || state.engineSetting;
    state.unavailableReason = response?.ok ? null : response?.reason || null;
    state.noKokoroHere = !response?.ok && response?.noKokoro === true;
    return Boolean(response && response.ok);
  }

  // Some Chromium builds (notably Opera on Linux) omit the Web Speech API
  // altogether, so touching `speechSynthesis` unguarded throws a
  // ReferenceError before Kokoro synthesis can start (000109).
  function hasBrowserSpeech() {
    return typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
  }

  function cancelBrowserSpeech() {
    if (typeof speechSynthesis === "undefined") return;
    try {
      speechSynthesis.cancel();
    } catch (e) {
      /* page may be unloading */
    }
  }

  // Browser speech is opt-in (000018): someone here for Kokoro's voice would
  // rather wait for the server than hear a substitute. But where this browser
  // cannot run Kokoro at all (no WebGPU) and no server is up, waiting means
  // never reading, so the system voice speaks instead (000069).
  function mayUseBrowserSpeech() {
    return hasBrowserSpeech() && (state.allowBrowserFallback || state.noKokoroHere);
  }

  // Audio is always synthesized at 1.0x and sped up at playback time via
  // audio.playbackRate. Doing it server-side too would compound the two rates,
  // and would bake a speed into every prefetched paragraph.
  //
  // The engine is sent the chunk's spoken form ("GTA six" for "GTA VI",
  // 000063), and the word spans it returns are mapped back onto the chunk's
  // page text here, before anything else sees them: the record, highlighting
  // and progress only ever deal in page offsets.
  // Resolves the voice to synthesize with: follows the manual language override
  // when set, else the detected page language on the local server (the browser
  // WebGPU engine currently supports English voices only, 000043).
  function effectiveVoice() {
    const override = normalizeLanguage(state.languageSetting);
    if (override) return voiceForLanguage(override, state.voice);
    const lang = state.pageLanguage || "en";
    if (!lang.startsWith("en") && state.engine === "browser") return state.voice;
    return voiceForLanguage(lang, state.voice);
  }

  async function requestTTSWithTimestamps(text, index) {
    if (!extensionAlive()) throw new Error("Extension context invalidated");
    const started = Date.now();
    const voice = effectiveVoice();
    const spoken = spokenForm(text, { language: voiceLanguage(voice) });
    log("chunk.request", { chunk: index, chars: text.length, text: preview(spoken.text) });
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type: "TTS_REQUEST",
          text: spoken.text,
          voice,
          serverUrl: state.serverUrl,
        },
        (response) => {
          if (chrome.runtime.lastError) {
            log("chunk.fail", { chunk: index, error: chrome.runtime.lastError.message });
            reject(new Error(chrome.runtime.lastError.message));
          } else if (response && response.ok) {
            log("chunk.ready", { chunk: index, engine: response.engine, ms: Date.now() - started });
            if (response.engine && response.engine !== state.engine) {
              log("engine.switch", { from: state.engine, to: response.engine });
              state.engine = response.engine;
              updateEngineIndicator();
            }
            if (response.data) spansToPage(response.data.timestamps, spoken.edits);
            resolve(response.data);
          } else {
            log("chunk.fail", { chunk: index, error: response?.error || "no response" });
            reject(new Error(response?.error || "TTS request failed"));
          }
        }
      );
    });
  }

  // ─── Audio Playback (via offscreen document through background) ─────────
  // Playback lives in the offscreen document, so "this paragraph finished" is
  // a message rather than an event on an audio element. The promise for it must
  // be settled on every exit path — including cancellation — or the awaiting
  // call sits pending forever, holding its whole closure alive.
  let audioResolve = null;
  let audioReject = null;

  function finishAudio(outcome) {
    if (!audioResolve) return;
    const resolve = audioResolve;
    audioResolve = null;
    audioReject = null;
    resolve(outcome);
  }

  function failAudio(err) {
    if (!audioReject) return;
    const reject = audioReject;
    audioResolve = null;
    audioReject = null;
    reject(err);
  }

  // Firefox plays the audio in its background page, and suspends that page
  // after ~30s without an incoming event; the player's AUDIO_TIME traffic is
  // outgoing, so it does not count. A 500-character chunk runs ~35s at 1x, with
  // no message from here between its PLAY and the next one, so it could be cut
  // off near the end. A ping well inside the window keeps the page alive for
  // exactly as long as audio is moving. In Chrome it is a no-op the service
  // worker ignores.
  const KEEPALIVE_MS = 20000;
  let lastKeepalive = 0;

  // Listen for audio events relayed from background
  function onAudioMessage(msg) {
    // A keyed event about another sentence is stale: the player moved on by
    // itself (000059) and the tab has not caught up, or a jump overtook it.
    const otherSentence = msg.key != null && msg.key !== state.currentChunk;
    if (msg.type === "AUDIO_TIME" && state.playing && !otherSentence) {
      const ipcMs =
        typeof msg.sentAt === "number"
          ? Math.max(0, Math.min(200, Date.now() - msg.sentAt))
          : 0;
      const maxTime = state._currentDuration > 0 ? state._currentDuration : Infinity;
      state._currentTime = Math.min(maxTime, msg.currentTime + (ipcMs / 1000) * (state.speed || 1));
      state._currentTimeAt = performance.now();
      const now = Date.now();
      if (now - lastKeepalive > KEEPALIVE_MS) {
        lastKeepalive = now;
        postMessage({ type: "KEEPALIVE" });
      }
    }
    if (msg.type === "AUDIO_ENDED" && !otherSentence) {
      // advancedTo: the player has already started the next sentence.
      finishAudio(msg.advancedTo != null ? { advancedTo: msg.advancedTo } : "ended");
    }
    if (msg.type === "AUDIO_ERROR") {
      if (msg.autoplayBlocked) {
        usePageAudio = true;
        log("audio.pageFallback", { via: "advance" });
      }
      failAudio(new Error(msg.message || "Audio playback error"));
    }
    // The browser engine downloads ~310MB the first time and compiles its GPU
    // shaders on every load. Both take long enough to look like a hang, so
    // say what is happening in place of "synthesizing...".
    if (msg.type === "ENGINE_PROGRESS" && state.active) {
      // Only the browser engine reports progress, so this settles which engine
      // is running. Without it, switching the popup to this browser left the
      // label on the engine the last health check saw, and the model download
      // ran under "Kokoro · server" (000051).
      if (state.engine !== "browser") {
        state.engine = "browser";
        updateEngineIndicator();
      }
      const status = {
        download: `Downloading the voice model, one time only: ${msg.percent}%`,
        load: "Loading the voice model...",
      };
      updateToolbarStatus(status[msg.phase] || "Preparing the voice model...");
    }
  }

  chrome.runtime.onMessage.addListener(onAudioMessage);

  // ─── Page-side HTMLAudioElement player for Safari (000091) ───────────────
  // Safari has no chrome.offscreen API, and HTMLAudioElement.play() inside its
  // hidden background page stalls indefinitely at `waiting` instead of playing.
  // On Safari we play through ONE reusable HTMLAudioElement in the page so
  // WebKit's preservesPitch keeps 1.5x–3x speech natural (AudioBufferSourceNode
  // has no pitch preservation and shifts pitch up at 2x), and unlocking that
  // one element on a click/Space gesture carries across every later sentence.
  // Chrome, Edge, Brave and Firefox keep using the background/offscreen player
  // unless autoplay fails.
  const isSafari =
    /^((?!chrome|android|chromium|crios|edg|opr|firefox|fxios).)*safari/i.test(
      globalThis.navigator?.userAgent || ""
    );
  let usePageAudio = isSafari;

  // Minimal 1-sample silent PCM WAV used to unlock the single <audio> element
  // synchronously inside a user gesture before real audio arrives.
  const SILENT_WAV_DATA_URI =
    "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==";

  const pageAudio = (() => {
    let el = null;
    let objectUrl = null;
    let timer = null;
    let rate = 1;
    let hasMedia = false;
    let unlocked = false;
    let playSeq = 0;

    function ensureElement() {
      if (el) return el;
      const AudioCtor = globalThis.Audio;
      if (!AudioCtor) return null;
      el = new AudioCtor();
      el.preservesPitch = true;
      el.webkitPreservesPitch = true;
      return el;
    }

    function revokeUrl() {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    }

    function clearPlayback() {
      clearInterval(timer);
      timer = null;
      if (el) {
        el.onended = null;
        el.onerror = null;
        try {
          el.pause();
        } catch {
          /* ignore */
        }
      }
      hasMedia = false;
      revokeUrl();
    }

    function syncTime() {
      if (!el || el.paused || !state.playing) return;
      state._currentTime = el.currentTime || 0;
      state._currentTimeAt = performance.now();
      const now = Date.now();
      if (now - lastKeepalive > KEEPALIVE_MS) {
        lastKeepalive = now;
        postMessage({ type: "KEEPALIVE" });
      }
    }

    function startTimer() {
      clearInterval(timer);
      syncTime();
      timer = setInterval(syncTime, 25);
    }

    function urlFromBase64(base64) {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    }

    return {
      unlock() {
        const a = ensureElement();
        if (!a || unlocked) return;
        // Unlocking the single element synchronously during a user gesture lets
        // later async plays on this same element succeed without a new gesture.
        if (!hasMedia) {
          a.src = SILENT_WAV_DATA_URI;
          a.muted = true;
          const p = a.play();
          if (p && typeof p.then === "function") {
            p.then(() => {
              unlocked = true;
              if (!hasMedia && a.src === SILENT_WAV_DATA_URI) {
                a.pause();
                a.muted = false;
              }
            }).catch(() => {
              if (!hasMedia && a.src === SILENT_WAV_DATA_URI) a.muted = false;
            });
          } else {
            unlocked = true;
            a.muted = false;
          }
        }
      },
      async play(base64, speed, startAt = 0) {
        const a = ensureElement();
        if (!a) return { ok: false, error: "Audio playback unavailable" };
        const seq = ++playSeq;
        clearPlayback();
        rate = speed > 0 ? speed : 1;
        objectUrl = urlFromBase64(base64);
        a.muted = false;
        a.preservesPitch = true;
        a.webkitPreservesPitch = true;
        a.src = objectUrl;
        a.playbackRate = rate;
        hasMedia = true;
        if (startAt > 0) {
          const seek = () => {
            if (seq !== playSeq) return;
            try {
              a.currentTime = startAt;
            } catch {
              /* ignore */
            }
          };
          if (a.readyState >= 1) seek();
          else a.addEventListener("loadedmetadata", seek, { once: true });
        }
        a.onended = () => {
          if (seq !== playSeq) return;
          clearPlayback();
          finishAudio("ended");
        };
        a.onerror = () => {
          if (seq !== playSeq) return;
          const msg = a.error?.message || "Audio playback error";
          clearPlayback();
          failAudio(new Error(msg));
        };
        try {
          await a.play();
        } catch (err) {
          if (seq !== playSeq) return { ok: true, cancelled: true };
          clearPlayback();
          if (err?.name === "NotAllowedError") return { ok: false, needGesture: true };
          return { ok: false, error: err?.message || String(err) };
        }
        if (seq !== playSeq || !state.active) return { ok: true, cancelled: true };
        unlocked = true;
        a.playbackRate = rate;
        startTimer();
        return { ok: true };
      },
      pause() {
        clearInterval(timer);
        timer = null;
        if (el) {
          try {
            el.pause();
          } catch {
            /* ignore */
          }
        }
      },
      async resume(speed) {
        if (!el || !hasMedia) return false;
        if (speed > 0) {
          rate = speed;
          el.playbackRate = rate;
        }
        el.preservesPitch = true;
        el.webkitPreservesPitch = true;
        try {
          await el.play();
          unlocked = true;
          startTimer();
          return true;
        } catch {
          return false;
        }
      },
      setSpeed(newSpeed) {
        if (!(newSpeed > 0)) return;
        rate = newSpeed;
        if (el) {
          el.preservesPitch = true;
          el.webkitPreservesPitch = true;
          el.playbackRate = newSpeed;
        }
      },
      stop() {
        playSeq++;
        clearPlayback();
      },
      close() {
        this.stop();
        el = null;
        unlocked = false;
      },
    };
  })();

  function holdForGesture() {
    state.playing = false;
    state.userPaused = true;
    stopHighlightLoop();
    updatePlayButton(false);
    const prompt = "Click Play or press Space to start audio";
    updateToolbarStatus(prompt);
    announce(prompt);
    finishAudio("cancelled");
  }

  function startPageAudio(base64, startAt = 0) {
    pageAudio
      .play(base64, state.speed, startAt)
      .then((res) => {
        if (res.needGesture) {
          log("audio.needGesture", { chunk: state.currentChunk });
          holdForGesture();
          return;
        }
        if (!res.ok) {
          failAudio(new Error(res.error || "Page audio play failed"));
        }
      })
      .catch((err) => failAudio(err));
  }

  function playAudioFromBase64(base64, key) {
    return new Promise((resolve, reject) => {
      audioResolve = resolve;
      audioReject = reject;

      if (usePageAudio) {
        startPageAudio(base64, 0);
        return;
      }

      const send = (withAudio) =>
        sendMessage({
          type: "PLAY_AUDIO",
          key,
          audio_base64: withAudio ? base64 : undefined,
          speed: state.speed,
        });

      const handle = (response) => {
        if (!response) {
          failAudio(new Error("Could not reach the extension"));
        } else if (!response.ok) {
          if (response.autoplayBlocked) {
            usePageAudio = true;
            log("audio.pageFallback", { chunk: key });
            startPageAudio(base64, 0);
            return;
          }
          failAudio(new Error(response.error || "Audio play failed"));
        } else {
          state._preloaded.delete(key);
          // Only now: a PLAY drops the player's preloads that do not lie just
          // ahead of it, so ones sent before it could be thrown away (000053,
          // seen as preloaded=false on every audio.play in the debug log).
          preloadAhead();
        }
      };

      // Ask the player to use what it already decoded. Shipping ~1.8MB of
      // base64 through two message hops is most of the gap at a chunk
      // boundary, so only do it when the player says it has nothing.
      send(!state._preloaded.has(key)).then((response) => {
        if (response?.needAudio) {
          state._preloaded.delete(key);
          send(true).then(handle);
          return;
        }
        handle(response);
      });
    });
  }

  // ─── Synthesis: the whole page, one sentence at a time (000053) ──────────
  // The record says which sentence is next: forward from the reader, then the
  // gaps a jump left behind. One request at a time, so after a jump the
  // target waits behind at most the one sentence already in flight, never a
  // queue of stale work.
  //
  // A failure stalls the loop rather than retrying at once, or a server that
  // is down would be asked again in a tight loop. Playing a sentence kicks it
  // again, and so does the retry or recovery path that plays one.
  const synthesis = {
    inFlight: null,   // index being synthesized
    stalled: false,
    generation: 0,    // bumped when what is made would be unusable
  };

  // The audio kept for one page, as base64. ~64MB is about 17 minutes of
  // speech; past it, sentences the reader has passed are dropped oldest first.
  const RECORD_CAP_BYTES = 64 * 2 ** 20;
  // Cap in-browser WebGPU lookahead to match the player's preload window so
  // long PDFs don't hammer Firefox's WebGPU with 60+ back-to-back dispatches
  // and trigger Context lost (000112).
  const BROWSER_LOOKAHEAD = 6;

  function pumpSynthesis({ kick = false } = {}) {
    if (kick) synthesis.stalled = false;
    const record = state.record;
    if (!state.active || !record || synthesis.inFlight != null || synthesis.stalled) return;
    // Browser speech reads the text itself; there is nothing to make.
    if (!state.useServer) return;

    const index = record.next();
    if (index === -1) return;
    // While paused, only finish the current sentence so Play is instant without
    // burning GPU/CPU cycles dozens of chunks ahead (000112).
    if (state.userPaused && index > record.cursor) return;
    if (state.engine === "browser" && index > record.cursor + BROWSER_LOOKAHEAD) return;
    synthesis.inFlight = index;
    record.start(index);
    const generation = synthesis.generation;

    requestTTSWithTimestamps(state.chunks[index].text, index)
      .then(
        (data) => {
          if (generation !== synthesis.generation || state.record !== record) return;
          const dropped = record.store(index, data);
          noteDuration(index, data);
          scheduleProgressPaint();
          if (dropped.length) log("record.drop", { sentences: dropped.length, kept: record.usedBytes });
          preloadAhead();
        },
        (error) => {
          if (generation !== synthesis.generation || state.record !== record) return;
          record.fail(index, error);
          // Stall only when that is safe. If the reader is waiting on some
          // other sentence (a jump landed while this one was in flight), it
          // has to be asked for, or the reader waits forever. Its own failure
          // then reaches playback, which retries or waits for the server.
          const reader = record.cursor;
          synthesis.stalled = index === reader || record.has(reader);
        }
      )
      .finally(() => {
        // A request from a cleared record still held the one slot until now.
        if (synthesis.inFlight === index) synthesis.inFlight = null;
        pumpSynthesis();
      });
  }

  // Hand the sentences just ahead to the player so it can decode them while
  // this one plays, and start each next one itself when this one ends
  // (000059). Several, not one: a hidden tab can be held back for longer than
  // a sentence lasts, and the player must not run dry while it is.
  const PRELOAD_AHEAD = 6;

  function isParagraphStart(index) {
    if (index <= 0 || index >= state.chunks.length) return false;
    return state.chunks[index].paragraph !== state.chunks[index - 1].paragraph;
  }

  function preloadAhead() {
    if (usePageAudio) return;
    const record = state.record;
    if (!record) return;
    const here = state.currentChunk;
    for (const key of state._preloaded) if (key <= here) state._preloaded.delete(key);
    for (let i = here + 1; i <= here + PRELOAD_AHEAD && i < state.chunks.length; i++) {
      if (state._preloaded.has(i)) continue;
      const data = record.get(i);
      if (!data) break; // in order: the player can only advance into the next one
      state._preloaded.add(i);
      postMessage({
        type: "PRELOAD_AUDIO",
        key: i,
        audio_base64: data.audio_base64,
        ...(isParagraphStart(i) ? { paragraphBreak: true } : {}),
      });
    }
  }

  // Bumped by every start and stop, so a call still waiting on its sentence
  // knows it has been overtaken by a jump, a stop or a voice change.
  let playToken = 0;

  // `started`: the player already began this sentence on its own when the
  // one before ended (000059); set up for it, but send no PLAY. `paused`: the
  // reader paused just as that happened, so stay paused on it.
  async function playChunkWithServer(index, { started = false, paused = false } = {}) {
    if (index >= state.chunks.length) {
      clearSavedPosition();
      stopReadAloud();
      return;
    }

    // Cancel any browser TTS that might be running
    cancelBrowserSpeech();
    state.utterance = null;

    state.currentChunk = index;
    if (index > 0) {
      if (resumeOfferChunk != null && index >= 2) clearResumeOffer();
      saveReadingPosition(index);
    }
    const token = ++playToken;
    const label = statusLabel();

    try {
      const record = state.record;
      record.setCursor(index);
      if (!record.has(index)) {
        // Say so while waiting. A cold server has to load the model before it
        // can synthesize anything, and jumping straight to the progress label
        // makes that look like a hang.
        updateToolbarStatus(`${label} — synthesizing...`);
      }
      pumpSynthesis({ kick: true });
      const data = await record.whenReady(index);
      if (token !== playToken || !state.active) return;
      noteDuration(index, data);
      state._currentDuration = durationOf(data);
      updateToolbarStatus(statusLabel());

      state.timestamps = resolveWordSpans(data.timestamps || []);
      state._paragraphOffset = findParagraphOffset(state.chunks[index].text, index);
      lastHighlightedWord = -1;
      // The previous chunk's time is still here when it ended by itself (only
      // Stop/Prev/Next reset it). Left alone, the highlight loop would read
      // the new timestamps at the old chunk's end time and light a word
      // seconds into this chunk until the first AUDIO_TIME corrected it (000048).
      state._currentTime = 0;
      state._currentTimeAt = 0;
      // Kept so playback can be rebuilt if Chrome discards the offscreen
      // document during a pause — see resumePlayback.
      state._audioBase64 = data.audio_base64;

      // Audio is on its way, so whatever hold we were in is over. Covers the
      // request succeeding on a path that did not go through retryServerNow.
      if (state.waitingForServer) {
        state.waitingForServer = false;
        state.serverHealthy = true;
        updatePlayButton(true);
        updateEngineIndicator();
      }

      state.playing = !paused;
      if (state.playing) startHighlightLoop();
      paintProgress();

      // The next sentences are preloaded once the player has started this one
      // (see playAudioFromBase64), or by synthesis the moment each is stored.
      let outcome;
      if (started) {
        state._preloaded.delete(index);
        preloadAhead();
        outcome = await new Promise((resolve, reject) => {
          audioResolve = resolve;
          audioReject = reject;
        });
      } else {
        outcome = await playAudioFromBase64(data.audio_base64, index);
      }
      const advancedTo = outcome?.advancedTo;
      log("chunk.played", { chunk: index, outcome: advancedTo != null ? "advanced" : outcome });

      // Stop/prev/next already tore down the highlight state and may have
      // started somewhere else — leave it alone.
      if (outcome === "cancelled" || token !== playToken) return;
      record.markPlayed(index);

      stopHighlightLoop();
      clearHighlights();

      if (!state.active) return;
      if (advancedTo === index + 1) {
        // The audio is already moving; catch up with it, paused or not.
        const wasPlaying = state.playing;
        state.playing = false;
        playChunkWithServer(index + 1, { started: true, paused: !wasPlaying });
      } else if (state.playing) {
        state.playing = false;
        playChunkWithServer(index + 1);
      }
    } catch (err) {
      // Overtaken while waiting: a jump, a stop or a voice change. Whoever
      // overtook it is in charge now.
      if (token !== playToken || !state.active) return;
      console.error("Kuzgun: TTS playback error", err);
      log("chunk.error", {
        chunk: index,
        at: Math.round((state._currentTime || 0) * 100) / 100,
        error: err?.message || String(err),
      });
      // Only fall back if the server is actually down, not on transient audio errors
      const serverOk = await checkServerHealth();
      if (!state.active) return;
      state.serverHealthy = serverOk;
      if (!serverOk) {
        if (!mayUseBrowserSpeech()) {
          // Reading in a voice the user did not ask for is worse than not
          // reading. Hold here; the health poll picks it up when it returns.
          log("wait.server", { chunk: index, reason: state.unavailableReason || undefined });
          waitForServer(index);
          return;
        }
        log("fallback.webspeech", { chunk: index });
        state.useServer = false;
        updateEngineIndicator();
        // Re-check on the way in: stopping during the delay must not restart it.
        setTimeout(() => state.active && playChunkWithWebSpeech(index), 1000);
      } else {
        log("chunk.retry", { chunk: index });
        updateToolbarStatus(`${statusLabel()} — retrying...`);
        setTimeout(() => state.active && playChunkWithServer(index), 500);
      }
    }
  }

  // ─── Waiting for the server ───────────────────────────────────────────────
  // Reached when the server is unreachable and browser fallback is off. The
  // toolbar is open because the reader wants to read, and the likeliest reason
  // the server is down is that it has not been started yet — so hold position
  // and resume rather than tearing down. Stop is still right there.
  function waitForServer(chunkIndex) {
    state.currentChunk = chunkIndex;
    state.playing = false;
    state.waitingForServer = true;
    state.useServer = true; // still the intent, just not reachable
    stopHighlightLoop();
    clearHighlights();
    updatePlayButton(false);
    updateToolbarStatus(
      state.engine === "browser" && state.unavailableReason
        ? `Can't read here: ${state.unavailableReason}`
        : `Waiting for the Kokoro server at ${state.serverUrl}`
    );
    updateEngineIndicator();
  }

  async function retryServerNow() {
    updateToolbarStatus("Checking the Kokoro server...");
    const healthy = await checkServerHealth();
    if (!state.active) return;
    state.serverHealthy = healthy;
    if (!healthy) {
      waitForServer(state.currentChunk);
      // The indicator has not changed, so it says nothing; say this instead.
      announce("Still waiting for the Kokoro server");
      return;
    }
    state.waitingForServer = false;
    updatePlayButton(true);
    updateEngineIndicator();
    playCurrentChunk();
  }

  // ─── Web Speech API Fallback ──────────────────────────────────────────────
  function playChunkWithWebSpeech(index) {
    if (index >= state.chunks.length) {
      clearSavedPosition();
      stopReadAloud();
      return;
    }

    state.currentChunk = index;
    if (index > 0) {
      if (resumeOfferChunk != null && index >= 2) clearResumeOffer();
      saveReadingPosition(index);
    }
    updateToolbarStatus(statusLabel());

    if (!hasBrowserSpeech()) {
      waitForServer(index);
      return;
    }

    const chunkText = state.chunks[index].text;
    const utterance = new SpeechSynthesisUtterance(chunkText);
    utterance.rate = state.speed;
    if (state.activeLanguage) utterance.lang = state.activeLanguage;
    state.utterance = utterance;

    // Word boundary highlighting
    state._paragraphOffset = findParagraphOffset(chunkText, index);

    utterance.onboundary = (event) => {
      if (event.name !== "word") return;
      if (!state.textIndex) state._paragraphOffset = findParagraphOffset(chunkText, index);
      if (!state.textIndex || state._paragraphOffset == null) return;
      // charLength is optional in the spec and Chrome omits it, so measure the
      // word at charIndex ourselves when it is missing.
      const length =
        event.charLength || (chunkText.slice(event.charIndex).match(/^\S+/) || [""])[0].length;
      if (!length) return;

      const charStart = state._paragraphOffset + event.charIndex;
      const range = createRangeForSpan(charStart, charStart + length, state.textIndex);
      if (range) {
        wordHighlight.clear();
        wordHighlight.add(range);
        scrollRangeIntoView(range);
      }
    };

    utterance.onend = () => {
      clearHighlights();
      // Stop at the chunk boundary rather than waiting up to a poll interval
      // for the health timer to notice — this one is audible.
      if (!extensionAlive()) {
        selfDestruct();
        return;
      }
      if (state.active) {
        // Through playCurrentChunk, not straight to the next utterance, so a
        // Kokoro engine that came up meanwhile (the poll sets useServer) takes
        // over at this sentence boundary instead of never (000069).
        if (index + 1 >= state.chunks.length) {
          clearSavedPosition();
          stopReadAloud();
          return;
        }
        state.currentChunk = index + 1;
        playCurrentChunk();
      }
    };

    utterance.onerror = (e) => {
      if (e.error !== "canceled") {
        console.error("Kuzgun: Web Speech error", e);
      }
      clearHighlights();
    };

    state.playing = true;
    speechSynthesis.speak(utterance);
  }

  function playCurrentChunk() {
    // Browser speech only ever runs when it has been opted into — a stale
    // useServer=false must not become a silent voice swap.
    if (!state.useServer && mayUseBrowserSpeech()) {
      playChunkWithWebSpeech(state.currentChunk);
    } else {
      playChunkWithServer(state.currentChunk);
    }
  }

  // ─── Health Check Timer ────────────────────────────────────────────────────
  // Polls in both directions. Previously it only ran while already fallen back,
  // so a server that died mid-article went unreported until the next chunk
  // failed — the toolbar kept claiming Kokoro while nothing was wrong yet.
  // While nothing can speak Kokoro, the likeliest next event is the reader
  // starting the server, so look every 2s instead of making them wait up to a
  // full poll for reading to resume (000070). Once healthy, only the 15s poll
  // runs; that one is also the keepalive Firefox's event page needs, so it
  // must stay under 30s.
  const HEALTH_POLL_MS = 15000;
  const HEALTH_POLL_DOWN_MS = 2000;
  let healthTickRunning = false;

  function startHealthCheckTimer() {
    startStallWatch();
    state.healthCheckTimer = setInterval(healthTick, HEALTH_POLL_MS);
    state.fastHealthCheckTimer = setInterval(() => {
      if (state.serverHealthy === false && !healthTickRunning) healthTick();
    }, HEALTH_POLL_DOWN_MS);
  }

  async function healthTick() {
    // This interval is what kept an orphaned copy alive, throwing on every
    // tick for as long as the tab stayed open. Nothing else notices, because
    // the teardown handshake only runs when a replacement is injected.
    if (!extensionAlive()) {
      selfDestruct();
      return;
    }
    healthTickRunning = true;
    try {
      const healthy = await checkServerHealth();
      if (!state.active || healthy === state.serverHealthy) return;
      log("health.change", { ok: healthy, engine: state.engine, reason: state.unavailableReason || undefined });
      state.serverHealthy = healthy;

      // Held waiting because fallback is off — pick up from the chunk that
      // failed, which is usually the moment the user finally started the server.
      if (healthy && state.waitingForServer) {
        state.waitingForServer = false;
        updatePlayButton(true);
        updateEngineIndicator();
        playCurrentChunk();
        return;
      }

      // Recovering is safe to act on immediately; going down is not. The
      // current chunk may already be playing from cache, and one failed poll
      // is not reason enough to drop to browser TTS — the playback error path
      // handles that with better evidence.
      if (healthy && !state.useServer) {
        state.useServer = true;
      }
      updateEngineIndicator();
    } finally {
      healthTickRunning = false;
    }
  }

  // A tick that arrives seconds late means this tab's thread was busy, or the
  // browser held its timers back because the tab was hidden. Either one stops
  // reading for that long, so it goes in the debug log with which it was
  // (000058: one 6.3s silence on Hacker News that the log could not explain).
  const STALL_TICK_MS = 500;
  const STALL_LOG_MS = 2000;
  let stallTimer = null;

  function startStallWatch() {
    clearInterval(stallTimer);
    let last = performance.now();
    stallTimer = setInterval(() => {
      const now = performance.now();
      const late = now - last - STALL_TICK_MS;
      last = now;
      if (checkRouteChange()) return;
      if (late > STALL_LOG_MS && state.active) {
        log("tab.stall", { ms: Math.round(late), hidden: document.hidden, chunk: state.currentChunk });
      }
    }, STALL_TICK_MS);
  }

  function stopHealthCheckTimer() {
    clearInterval(stallTimer);
    stallTimer = null;
    if (state.healthCheckTimer) {
      clearInterval(state.healthCheckTimer);
      state.healthCheckTimer = null;
    }
    clearInterval(state.fastHealthCheckTimer);
    state.fastHealthCheckTimer = null;
  }

  // ─── Progress through the page (000040) ───────────────────────────────────
  // Position is measured in characters, which track speaking time far better
  // than a count of sentences or paragraphs: thirty short comments and thirty
  // long ones are very different listens.

  function charStarts() {
    if (!state._charStarts) {
      let total = 0;
      state._charStarts = state.chunks.map((chunk) => {
        const at = total;
        total += chunk.text.length;
        return at;
      });
      state._totalChars = total;
    }
    return state._charStarts;
  }

  // How long a sentence lasts at 1x: its last word's end when the engine
  // timed words, else the length of its 16-bit mono WAV.
  function durationOf(data) {
    const last = data?.timestamps?.at?.(-1);
    if (last && last.end > 0) return last.end;
    const bytes = ((data?.audio_base64?.length || 0) * 3) / 4 - 44;
    return bytes > 0 ? bytes / 2 / (data.sample_rate || 24000) : 0;
  }

  // Characters per second of speech, from every sentence made so far, so the
  // estimate improves as synthesis goes on.
  function noteDuration(index, data) {
    const seconds = durationOf(data);
    if (!(seconds > 0) || state._timed.has(index)) return;
    state._timed.add(index);
    state._timedChars += state.chunks[index].text.length;
    state._timedSeconds += seconds;
  }

  function playedChars() {
    const starts = charStarts();
    const index = Math.min(state.currentChunk, state.chunks.length - 1);
    if (index < 0) return 0;
    const length = state.chunks[index].text.length;
    const duration = state._currentDuration || 0;
    const within = duration > 0 ? Math.min(1, estimatedPlaybackTime() / duration) : 0;
    return starts[index] + length * within;
  }

  function formatTimeLeft(seconds) {
    if (seconds < 60) return "under a minute left";
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min left`;
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
  }

  // Listening time from a point in the page to its end, at the current speed:
  // not synthesis time. Null until some audio has been measured.
  function timeLeftFrom(chars) {
    charStarts(); // also sets _totalChars, which nothing may have asked for yet
    if (!state._timedSeconds || !state._totalChars) return null;
    const perSecond = state._timedChars / state._timedSeconds;
    const remaining = Math.max(0, state._totalChars - chars);
    return remaining / perSecond / (state.speed || 1);
  }

  function timeLeft() {
    return timeLeftFrom(playedChars());
  }

  // "31 min left · 2%". No paragraph count: the extractor's blocks include
  // headings, captions and list items, so "Paragraph 3/119" named the page
  // title paragraph 1 and meant nothing to a listener (000061). Floored, so
  // 100% means finished.
  function labelAt(chars) {
    charStarts();
    const total = state._totalChars || 0;
    const percent = total ? Math.floor((Math.min(chars, total) / total) * 100) : 0;
    const left = timeLeftFrom(chars);
    return left == null ? `${percent}%` : `${formatTimeLeft(left)} · ${percent}%`;
  }

  function statusLabel() {
    return labelAt(playedChars());
  }

  // The played part follows the audio every frame; the synthesized shade only
  // changes when the record does, so it is repainted on a short delay.
  function paintPlayed() {
    const played = state._shadow?.getElementById("progress-played");
    if (!played || !state.chunks.length) return;
    charStarts();
    const fraction = state._totalChars ? playedChars() / state._totalChars : 0;
    played.style.width = `${(fraction * 100).toFixed(2)}%`;
  }

  function paintProgress() {
    const bar = state._shadow?.getElementById("progress");
    const record = state.record;
    if (!bar || !record || !state.chunks.length) return;
    const starts = charStarts();
    const total = state._totalChars || 1;
    const BASE = "#313244";
    const MADE = "#585b70";
    const stops = [];
    for (let i = 0; i < state.chunks.length; ) {
      if (!record.has(i)) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < state.chunks.length && record.has(j + 1)) j++;
      const from = ((starts[i] / total) * 100).toFixed(2);
      const to = (((starts[j] + state.chunks[j].text.length) / total) * 100).toFixed(2);
      stops.push(`${BASE} ${from}%`, `${MADE} ${from}%`, `${MADE} ${to}%`, `${BASE} ${to}%`);
      i = j + 1;
    }
    bar.style.background = stops.length ? `linear-gradient(to right, ${stops.join(", ")})` : BASE;
    bar.setAttribute("aria-valuemax", String(paragraphCount()));
    bar.setAttribute("aria-valuenow", String(currentParagraph() + 1));
    bar.setAttribute("aria-valuetext", statusLabel());
    paintPlayed();
  }

  let progressTimer = null;

  function scheduleProgressPaint() {
    if (progressTimer) return;
    progressTimer = setTimeout(() => {
      progressTimer = null;
      paintProgress();
    }, 250);
  }

  // The paragraph whose start is nearest to a point along the bar: snapping
  // to paragraphs, the unit Prev and Next already move by.
  function paragraphAtFraction(fraction) {
    const starts = charStarts();
    const target = Math.max(0, Math.min(1, fraction)) * (state._totalChars || 0);
    let best = 0;
    state.paragraphStarts.forEach((chunk, p) => {
      if (Math.abs(starts[chunk] - target) < Math.abs(starts[state.paragraphStarts[best]] - target)) best = p;
    });
    return best;
  }

  function jumpToParagraphStart(paragraph) {
    const p = Math.max(0, Math.min(paragraph, paragraphCount() - 1));
    log("jump.progress", { paragraph: p, from: currentParagraph() });
    jumpToSentence(state.paragraphStarts[p]);
    paintProgress();
  }

  // Click or drag to jump; while dragging the status line shows where a
  // release would land. Arrow keys move a paragraph, Home and End go to the
  // ends, so the bar works without a mouse too.
  function wireProgress(bar) {
    if (!bar) return;
    let dragging = false;
    const fractionAt = (event) => {
      const rect = bar.getBoundingClientRect();
      return rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
    };
    // Where a release would land: the start of the nearest paragraph.
    const preview = (event) => {
      const paragraph = paragraphAtFraction(fractionAt(event));
      updateToolbarStatus(labelAt(charStarts()[state.paragraphStarts[paragraph]]));
    };
    bar.addEventListener("pointerdown", (event) => {
      dragging = true;
      bar.classList.add("dragging");
      bar.setPointerCapture?.(event.pointerId);
      preview(event);
    });
    bar.addEventListener("pointermove", (event) => {
      if (dragging) preview(event);
    });
    const finish = (event, jump) => {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove("dragging");
      if (jump) jumpToParagraphStart(paragraphAtFraction(fractionAt(event)));
      else updateToolbarStatus(statusLabel());
    };
    bar.addEventListener("pointerup", (event) => finish(event, true));
    bar.addEventListener("pointercancel", (event) => finish(event, false));
    bar.addEventListener("keydown", (event) => {
      const here = currentParagraph();
      const to = {
        ArrowRight: here + 1,
        ArrowUp: here + 1,
        ArrowLeft: here - 1,
        ArrowDown: here - 1,
        Home: 0,
        End: paragraphCount() - 1,
      }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      if (to >= 0 && to < paragraphCount() && to !== here) jumpToParagraphStart(to);
    });
  }

  // ─── Toolbar UI ────────────────────────────────────────────────────────────
  function createToolbar() {
    if (state.toolbar) return state.toolbar;

    const host = document.createElement("div");
    host.id = "read-aloud-toolbar-host";
    const shadow = host.attachShadow({ mode: "closed" });

    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
        }
        .toolbar {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          z-index: 2147483647;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px 16px;
          background: #1e1e2e;
          color: #cdd6f4;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          font-size: 14px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.3);
          user-select: none;
        }
        button {
          background: none;
          border: 1px solid #585b70;
          color: #cdd6f4;
          border-radius: 6px;
          padding: 4px 10px;
          cursor: pointer;
          font-size: 14px;
          line-height: 1;
          transition: background 0.15s;
        }
        button:hover {
          background: #313244;
        }
        button:focus-visible, input[type="range"]:focus-visible {
          outline: 2px solid #89b4fa;
          outline-offset: 2px;
        }
        /* Heard, not seen: the live region that announces state changes. */
        .sr-only {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }
        button.active {
          background: #89b4fa;
          color: #1e1e2e;
          border-color: #89b4fa;
        }
        .status {
          flex: 1;
          text-align: center;
          color: #a6adc8;
          font-size: 13px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .speed-group {
          display: flex;
          align-items: center;
          gap: 4px;
        }
        input[type="range"] {
          width: 80px;
          accent-color: #89b4fa;
        }
        .speed-label {
          font-size: 12px;
          color: #a6adc8;
          min-width: 32px;
          text-align: center;
        }
        .close-btn {
          border: none;
          font-size: 18px;
          padding: 2px 6px;
        }
        .engine {
          display: flex;
          align-items: center;
          gap: 5px;
          font-size: 12px;
          color: #a6adc8;
          white-space: nowrap;
          cursor: default;
        }
        .engine::before {
          content: "";
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #6c7086;
        }
        .engine.ok::before { background: #a6e3a1; }
        .engine.warn::before { background: #f9e2af; }
        .engine.fallback::before { background: #fab387; }
        .engine.down::before { background: #f38ba8; }
        /* Offered when reopening a partially read page (000035). */
        .resume-btn {
          width: auto;
          height: 24px;
          padding: 0 9px;
          border-radius: 12px;
          font-size: 12px;
          font-weight: 500;
          background: rgba(137, 180, 250, 0.16);
          color: #89b4fa;
          white-space: nowrap;
        }
        .resume-btn:hover { background: rgba(137, 180, 250, 0.28); color: #cdd6f4; }
        /* Reading moved to another tab (000033): only the reason and Close
           are left, so nothing here claims to be playing or can be pressed. */
        .toolbar.moved #btn-prev, .toolbar.moved #btn-play, .toolbar.moved #btn-next,
        .toolbar.moved #btn-stop, .toolbar.moved #btn-resume, .toolbar.moved .speed-group,
        .toolbar.moved .engine, .toolbar.moved .progress { display: none; }
        .resume-btn[hidden] { display: none; }
        /* Position through the page (000040): played in the accent colour,
           synthesized but not yet played in a lighter shade (painted as a
           gradient from the sentence record), the rest dark. A strip along
           the bottom edge, so the controls row keeps its width. */
        .progress {
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          height: 4px;
          background: #313244;
          cursor: pointer;
          transition: height 0.1s;
        }
        .progress:hover, .progress.dragging, .progress:focus-visible { height: 8px; }
        .progress:focus-visible { outline: 2px solid #89b4fa; outline-offset: -2px; }
        .played {
          width: 0;
          height: 100%;
          background: #89b4fa;
          pointer-events: none;
        }
      </style>
      <div class="toolbar" role="region" aria-label="Kuzgun">
        <button id="btn-prev" title="Previous paragraph (Left arrow)" aria-label="Previous paragraph">&#9664;&#9664;</button>
        <button id="btn-play" title="Play/Pause (Space)" aria-label="Play" aria-pressed="false">&#9654;</button>
        <button id="btn-next" title="Next paragraph (Right arrow)" aria-label="Next paragraph">&#9654;&#9654;</button>
        <button id="btn-stop" title="Stop" aria-label="Stop">&#9632;</button>
        <div class="speed-group">
          <span class="speed-label" id="speed-label" aria-hidden="true">1.0x</span>
          <input type="range" id="speed-slider" min="0.5" max="3" step="0.1" value="1.0"
                 aria-label="Speed" aria-valuetext="1.0x" title="Speed (- and +)" />
        </div>
        <span class="status" id="status">Starting...</span>
        <button class="resume-btn" id="btn-resume" hidden></button>
        <span class="engine" id="engine">Connecting</span>
        <button class="close-btn" id="btn-close" title="Close (Escape)" aria-label="Close Kuzgun">&times;</button>
        <div class="sr-only" id="announcer" role="status" aria-live="polite"></div>
        <div class="progress" id="progress" role="slider" tabindex="0"
             aria-label="Position in the page" aria-valuemin="1"
             title="Drag or click to jump; time left is listening time at this speed"><div class="played" id="progress-played"></div></div>
      </div>
    `;

    const toolbar = shadow.querySelector(".toolbar");
    const btnPlay = shadow.getElementById("btn-play");
    const btnPrev = shadow.getElementById("btn-prev");
    const btnNext = shadow.getElementById("btn-next");
    const btnStop = shadow.getElementById("btn-stop");
    const btnClose = shadow.getElementById("btn-close");
    const btnResume = shadow.getElementById("btn-resume");
    const speedSlider = shadow.getElementById("speed-slider");
    const speedLabel = shadow.getElementById("speed-label");
    wireProgress(shadow.getElementById("progress"));

    speedSlider.value = state.speed;
    speedLabel.textContent = `${state.speed}x`;
    speedSlider.setAttribute("aria-valuetext", `${Number(state.speed).toFixed(1)}x`);

    function togglePlay() {
      if (usePageAudio) pageAudio.unlock();
      if (state.playing) {
        pausePlayback();
        updatePlayButton(false);
        announce("Paused");
      } else {
        // While held for the server, Play is "try again now"; what that finds
        // is announced by retryServerNow and the engine indicator.
        if (state.waitingForServer) announce("Checking the Kokoro server");
        else announce("Playing");
        resumePlayback();
        updatePlayButton(true);
      }
    }

    // Prev/next move a whole paragraph, however many chunks it was split into.
    function jumpToParagraph(index) {
      if (index < 0 || index >= paragraphCount()) return;
      if (usePageAudio) pageAudio.unlock();
      clearResumeOffer();
      stopCurrentAudio();
      state.currentChunk = state.paragraphStarts[index];
      playCurrentChunk();
    }

    function previousParagraph() {
      const here = currentParagraph();
      // Part-way into a paragraph, Prev restarts it rather than skipping back,
      // the way a track-skip does. At the start, it goes to the previous one.
      const atStart = state.currentChunk === state.paragraphStarts[here];
      jumpToParagraph(atStart ? here - 1 : here);
    }

    function nextParagraph() {
      jumpToParagraph(currentParagraph() + 1);
    }

    function setSpeed(val) {
      if (state.playing && state._currentTimeAt) {
        state._currentTime = estimatedPlaybackTime();
        state._currentTimeAt = performance.now();
      }
      state.speed = val;
      speedSlider.value = val;
      speedLabel.textContent = `${val.toFixed(1)}x`;
      speedSlider.setAttribute("aria-valuetext", `${val.toFixed(1)}x`);
      // Time left is listening time at this speed, so it moves with the slider.
      if (state.playing) updateToolbarStatus(statusLabel());
      if (usePageAudio) pageAudio.setSpeed(val);
      else postMessage({ type: "SET_AUDIO_SPEED", speed: val });
      api.storage.local.set({ speed: val });
    }

    function stepSpeed(by) {
      const min = parseFloat(speedSlider.min);
      const max = parseFloat(speedSlider.max);
      const val = Math.round(Math.min(max, Math.max(min, Number(state.speed) + by)) * 10) / 10;
      if (val === state.speed) return;
      setSpeed(val);
      announce(`Speed ${val.toFixed(1)}x`);
    }

    btnPlay.addEventListener("click", togglePlay);
    btnPrev.addEventListener("click", previousParagraph);
    btnNext.addEventListener("click", nextParagraph);
    btnStop.addEventListener("click", stopReadAloud);
    btnClose.addEventListener("click", stopReadAloud);
    btnResume.addEventListener("click", () => {
      if (resumeOfferChunk == null) return;
      if (usePageAudio) pageAudio.unlock();
      const target = resumeOfferChunk;
      clearResumeOffer();
      state.userPaused = false;
      updatePlayButton(true);
      log("position.resume", { chunk: target });
      announce("Resumed");
      jumpToSentence(target);
    });
    speedSlider.addEventListener("input", () => setSpeed(parseFloat(speedSlider.value)));

    // Keys act only while focus is in the toolbar (Umut, 2026-11-27), which
    // takes focus when reading starts. On the page Space and the arrows scroll,
    // and taking them from every page for a whole session would be worse than
    // a Tab away. Keys typed into a page's own fields never reach here at all.
    // The page's own key handlers are not told about a key used here, so a
    // site shortcut does not fire as well.
    const KEYS = {
      " ": togglePlay,
      ArrowLeft: previousParagraph,
      ArrowRight: nextParagraph,
      "+": () => stepSpeed(0.1),
      "=": () => stepSpeed(0.1),
      "-": () => stepSpeed(-0.1),
      _: () => stepSpeed(-0.1),
      Escape: stopReadAloud,
    };
    toolbar.addEventListener("keydown", (event) => {
      // The position bar handles its own arrows; the speed slider's arrows
      // change the speed, as a slider's do.
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const onSlider = event.target === speedSlider || event.target.id === "progress";
      if (onSlider && event.key.startsWith("Arrow")) return;
      const action = KEYS[event.key];
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    });
    // A focused button activates on Space's keyup; Space is play/pause here
    // wherever focus is, and Enter still presses the button.
    toolbar.addEventListener("keyup", (event) => {
      if (event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
      }
    });

    document.body.appendChild(host);
    state.toolbar = host;
    state._shadow = shadow;
    return host;
  }

  // Said once by a screen reader, politely, after whatever it is saying. Kept
  // to changes the listener needs to know about: play and pause, the engine
  // going away or coming back, nothing to read. Never the time left, which
  // changes every sentence and would talk over the reading itself. Cleared
  // first so the same words twice ("Paused" again) are still announced.
  let announceTimer = null;

  function announce(text) {
    const el = state._shadow?.getElementById("announcer");
    if (!el) return;
    el.textContent = "";
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      el.textContent = text;
    }, 50);
  }

  // Focus goes to the toolbar when it opens, so its keys work at once and a
  // screen reader says the "Read Aloud" region has appeared. It goes back to
  // where it was when the toolbar closes, but only if it is still in the
  // toolbar: a reader who has moved on into the page is left there.
  function focusToolbar() {
    state._focusBefore = document.activeElement;
    state._shadow?.getElementById("btn-play")?.focus({ preventScroll: true });
  }

  function restoreFocus(host) {
    const before = state._focusBefore;
    state._focusBefore = null;
    if (document.activeElement !== host) return;
    if (before && before !== host && before.isConnected && typeof before.focus === "function") {
      before.focus({ preventScroll: true });
    } else {
      host.blur?.();
    }
  }

  function updateToolbarStatus(text) {
    if (!state._shadow) return;
    const status = state._shadow.getElementById("status");
    if (status) status.textContent = text;
  }

  // Keeps the toolbar honest when speed is changed from the popup instead.
  function updateSpeedControl(value) {
    if (!state._shadow) return;
    const slider = state._shadow.getElementById("speed-slider");
    const label = state._shadow.getElementById("speed-label");
    if (slider) slider.value = value;
    if (label) label.textContent = `${Number(value).toFixed(1)}x`;
  }

  // Said wherever the toolbar asks for the server, since the likeliest reason
  // it is down is that it was never installed to start by itself (000070).
  const SERVER_INSTALL_HINT =
    "Installed with kuzgun-server install-service, it starts at every login (see the README).";

  // Which engine is producing the audio is persistent state, so it gets its own
  // persistent indicator rather than borrowing the status line — which is
  // rewritten on every chunk and so lost any "(Browser TTS)" suffix almost
  // immediately.
  function updateEngineIndicator() {
    if (!state._shadow) return;
    const el = state._shadow.getElementById("engine");
    if (!el) return;

    let label, cls, title;
    if (state.waitingForServer && state.engine === "browser") {
      // Neither engine can speak: no server, and this browser cannot run the
      // in-browser one. Waiting is still right — the server may be started.
      label = "No engine";
      cls = "engine down";
      title =
        `Can't read in this browser (${state.unavailableReason || "unknown reason"}). ` +
        `Start the Kokoro server at ${state.serverUrl}, or enable browser speech in the popup. ` +
        SERVER_INSTALL_HINT;
    } else if (state.waitingForServer) {
      label = "Server down";
      cls = "engine down";
      title =
        `Waiting for the Kokoro server at ${state.serverUrl}. ` +
        "Enable browser fallback in the extension popup to read without it. " +
        SERVER_INSTALL_HINT;
    } else if (!state.useServer) {
      label = "Browser TTS";
      cls = "engine fallback";
      title = state.noKokoroHere
        ? `This browser can't run Kokoro (${state.unavailableReason || "no WebGPU"}), so its ` +
          `built-in speech is reading. Start the Kokoro server at ${state.serverUrl} to hear Kokoro. ` +
          SERVER_INSTALL_HINT
        : "Kokoro server unavailable — using the browser's built-in speech";
    } else if (state.serverHealthy === false) {
      // Reached while buffered chunks are still playing — the poll notices the
      // server before the prefetch runs out. What happens when it does depends
      // on the fallback setting, so say which.
      label = "Reconnecting";
      cls = "engine warn";
      title = state.allowBrowserFallback
        ? "Kokoro server is not responding; will switch to browser speech if it stays down"
        : "Kokoro server is not responding; playing already-fetched audio until it returns";
    } else if (state.serverHealthy === null) {
      label = "Connecting";
      cls = "engine";
      title = "Checking the Kokoro TTS server";
    } else if (state.engine === "browser") {
      label = "Kokoro · browser";
      cls = "engine ok";
      title =
        "Kokoro running in this browser on the GPU. Sentences are highlighted exactly; " +
        "word positions within a sentence are estimated. Start the local server for exact words.";
    } else {
      label = "Kokoro · server";
      cls = "engine ok";
      title = `Using the Kokoro TTS server at ${state.serverUrl}`;
    }

    // The engine going away, coming back or changing is announced, with the
    // tooltip's words, which say what to do about it. Not "Connecting", and
    // not the first answer when it is a working engine: reading starting is
    // news enough, and talking over its first sentence is not.
    const before = el.textContent;
    const opening = before === "Connecting" && cls === "engine ok";
    if (label !== before && label !== "Connecting" && !opening) announce(title);

    el.textContent = label;
    el.className = cls;
    el.title = title;
  }

  function updatePlayButton(isPlaying) {
    if (!state._shadow) return;
    const btn = state._shadow.getElementById("btn-play");
    if (btn) {
      btn.innerHTML = isPlaying ? "&#10074;&#10074;" : "&#9654;";
      if (isPlaying) btn.classList.add("active");
      else btn.classList.remove("active");
      // The glyph and the colour are seen; this is what a screen reader hears.
      btn.setAttribute("aria-pressed", String(Boolean(isPlaying)));
    }
  }

  function removeToolbar() {
    cancelMovedClose();
    if (state.toolbar) {
      clearTimeout(announceTimer);
      restoreFocus(state.toolbar);
      state.toolbar.remove();
      state.toolbar = null;
      state._shadow = null;
    }
  }

  // ─── Playback Controls ────────────────────────────────────────────────────
  function stopCurrentAudio() {
    playToken++;
    stopHighlightLoop();
    clearHighlights();
    state.playing = false;
    state._currentTime = 0;
    state._currentTimeAt = 0;
    // STOP drops the preload too, so the key must not survive it.
    state._preloaded.clear();
    if (usePageAudio) pageAudio.stop();
    postMessage({ type: "STOP_AUDIO" });
    // Settle rather than drop it — a pending promise here would strand the
    // paragraph that is awaiting it.
    finishAudio("cancelled");
    if (state.utterance) {
      cancelBrowserSpeech();
      state.utterance = null;
    }
  }

  function pausePlayback() {
    state.userPaused = true;
    state._currentTime = estimatedPlaybackTime();
    state._currentTimeAt = 0;
    log("pause", { chunk: state.currentChunk, at: Math.round((state._currentTime || 0) * 100) / 100 });
    state.playing = false;
    // Paused while its sentence was still being made: it must not start when
    // the audio arrives. Play starts it over, from the record.
    if (!audioResolve) playToken++;
    stopHighlightLoop();
    if (usePageAudio) pageAudio.pause();
    else postMessage({ type: "PAUSE_AUDIO" });
    if (state.utterance && typeof speechSynthesis !== "undefined") {
      speechSynthesis.pause();
    }
  }

  function resumePlayback() {
    state.userPaused = false;
    // Pressing Play while held is an explicit "try again now" — don't make the
    // user wait out the poll interval.
    if (state.waitingForServer) {
      retryServerNow();
      return;
    }
    if (state.utterance && typeof speechSynthesis !== "undefined") {
      state.playing = true;
      speechSynthesis.resume();
      return;
    }
    if (!audioResolve) {
      // Nothing is mid-play, so this starts the sentence over, from the record
      // when it is there and synthesizing it otherwise.
      log("resume.restart", { chunk: state.currentChunk });
      playCurrentChunk();
      return;
    }

    state.playing = true;
    // Resume lookahead synthesis that was paused while userPaused was true (000112).
    pumpSynthesis({ kick: true });
    // Force the next tick to repaint. highlightWord skips work when the current
    // word has not changed, and after a pause that check would suppress the
    // first frame — leaving whatever was on screen before the pause.
    lastHighlightedWord = -1;
    if (usePageAudio) {
      pageAudio.resume(state.speed).then((resumed) => {
        if (!state.playing) return;
        if (resumed) startHighlightLoop();
        else replayFromCurrentPosition();
      });
      return;
    }
    sendMessage({ type: "RESUME_AUDIO" }).then((response) => {
      log("resume", { chunk: state.currentChunk, resumed: Boolean(response?.resumed), reason: response?.reason });
      if (!response?.resumed) {
        // Chrome discards an AUDIO_PLAYBACK offscreen document once it stops
        // playing, so a pause of more than a minute or two leaves nothing to
        // resume. Rebuild it and pick up from where the audio had reached.
        replayFromCurrentPosition();
        return;
      }
      startHighlightLoop();
    });
  }

  function replayFromCurrentPosition() {
    if (!state._audioBase64) {
      // Nothing cached to replay from — restart the chunk.
      playCurrentChunk();
      return;
    }
    if (usePageAudio) {
      startPageAudio(state._audioBase64, state._currentTime || 0);
      startHighlightLoop();
      return;
    }
    // Always carries the audio: any preload belongs to the next chunk, not
    // this one, and the document may have just been rebuilt anyway.
    sendMessage({
      type: "PLAY_AUDIO",
      key: state.currentChunk,
      audio_base64: state._audioBase64,
      speed: state.speed,
      startAt: state._currentTime || 0,
    }).then((response) => {
      if (!response) {
        failAudio(new Error("Could not reach the extension"));
      } else if (!response.ok) {
        failAudio(new Error(response.error || "Audio replay failed"));
      } else {
        // The promise from the original play is still pending and will settle
        // on AUDIO_ENDED as usual, so nothing else needs rewiring.
        startHighlightLoop();
      }
    });
  }

  function isPdfDocument() {
    if (document.contentType === "application/pdf") return true;
    const embeds = document.querySelectorAll?.('embed[type="application/pdf"]');
    return Boolean(embeds && embeds.length === 1 && (document.body?.innerText || "").trim().length === 0);
  }

  async function handOffPdfToReader() {
    const MAX_BYTES = 35 * 1024 * 1024;
    let base64 = "";
    try {
      if (/^https?:/i.test(location.protocol)) {
        const res = await fetch(location.href, { credentials: "include" });
        if (res.ok) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength && buf.byteLength <= MAX_BYTES) {
            const bytes = new Uint8Array(buf);
            const parts = [];
            for (let i = 0; i < bytes.length; i += 0x8000) {
              parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
            }
            base64 = btoa(parts.join(""));
          }
        }
      }
    } catch {
      /* fall back to URL-only handoff */
    }
    await sendMessage({
      type: "OPEN_PDF_READER",
      url: location.href,
      title: document.title || "",
      base64,
      autoplay: true,
    });
  }

  // ─── Main Toggle ──────────────────────────────────────────────────────────
  async function toggleReadAloud(selectedText) {
    if (state.active) {
      stopReadAloud();
      return;
    }

    if (!selectedText && isPdfDocument()) {
      await handOffPdfToReader();
      return;
    }

    await loadSettings();
    state.active = true;
    state._fromSelection = Boolean(selectedText);
    state.userPaused = false;
    lastSavedChunk = -1;
    resumeOfferChunk = null;
    state._charStarts = null;
    state._totalChars = 0;
    state._timed = new Set();
    state._timedChars = 0;
    state._timedSeconds = 0;
    state._currentDuration = 0;
    state._chunkOffsets = {};
    state._sentenceStarts = null;

    // A toolbar still saying reading moved away from here is replaced.
    removeToolbar();
    createToolbar();
    startPageWatch();
    focusToolbar();
    updateToolbarStatus("Extracting text...");

    // A selection is plain text with no structure to read; the page has both.
    const extractStarted = performance.now();
    const paragraphs = selectedText
      ? splitIntoParagraphs(selectedText)
      : extractParagraphs();
    const built = buildChunks(paragraphs);
    state.chunks = built.chunks;
    state.paragraphStarts = built.paragraphStarts;
    state.pageLanguage = detectLanguage(document, paragraphs.slice(0, 10).join(" "));
    state.activeLanguage = normalizeLanguage(state.languageSetting) || state.pageLanguage;
    state.record = ReadAloudRecord.create(state.chunks.length, { capBytes: RECORD_CAP_BYTES });

    if (state.chunks.length === 0) {
      updateToolbarStatus("No readable text found");
      announce("No readable text found");
      setTimeout(stopReadAloud, 3000);
      return;
    }

    // Offer to resume if this URL has a valid saved position (000035).
    checkSavedPosition();

    // Claim the one player before anything can play. A tab reading elsewhere
    // is stopped and told (000033); awaited, so that stop cannot land on this
    // tab's first sentence.
    await sendMessage({ type: "READING_STARTED" });
    if (!state.active) return;

    updateToolbarStatus(`Found ${paragraphCount()} paragraphs. Checking server...`);
    updateEngineIndicator();

    // Check server health
    const serverOk = await checkServerHealth();
    state.serverHealthy = serverOk;
    state.currentChunk = 0;
    // The host only: enough to tell sessions apart, without the page's path.
    // On Kuzgun's PDF reader view, log the real PDF host (or "local-pdf")
    // rather than the browser's opaque extension UUID (000114).
    const docSource = document.documentElement?.dataset?.kuzgunDocSource || "";
    let logHost = location.hostname;
    if (docSource) {
      if (/^file:/i.test(docSource)) {
        logHost = "local-pdf";
      } else {
        try {
          logHost = new URL(docSource).hostname || logHost;
        } catch {
          /* fall back to location.hostname */
        }
      }
    }
    log("read.start", {
      host: logHost,
      paragraphs: paragraphCount(),
      chunks: state.chunks.length,
      extractMs: Math.round(performance.now() - extractStarted),
      engine: state.engine,
      ok: serverOk,
      speed: state.speed,
      voice: effectiveVoice(),
      lang: state.activeLanguage,
    });

    if (!serverOk && !mayUseBrowserSpeech()) {
      // Start the poll before waiting, or nothing would ever notice recovery.
      startHealthCheckTimer();
      waitForServer(0);
      return;
    }

    state.useServer = serverOk;
    updateEngineIndicator();
    updatePlayButton(true);
    playCurrentChunk();
    startHealthCheckTimer();
  }

  // keepToolbar leaves the toolbar up to say why reading stopped; it is only
  // ever set by readingMoved, never by a click handler's event argument.
  function stopReadAloud({ keepToolbar = false } = {}) {
    if (state.active) {
      log("read.stop", { chunk: state.currentChunk, of: state.chunks.length, ...state.record?.summary() });
    }
    stopCurrentAudio();
    stopHighlightLoop();
    stopHealthCheckTimer();
    stopPageWatch();
    clearResumeOffer();
    lastSavedChunk = -1;
    clearHighlights();
    if (keepToolbar !== true) removeToolbar();
    postMessage({ type: "STOP_AUDIO" });
    state.active = false;
    state.playing = false;
    state.waitingForServer = false;
    state.userPaused = false;
    state._sentenceStarts = null;
    clearTimeout(progressTimer);
    progressTimer = null;
    state._charStarts = null;
    state._totalChars = 0;
    state._timed = new Set();
    state._timedChars = 0;
    state._timedSeconds = 0;
    state._currentDuration = 0;
    state.chunks = [];
    state.paragraphStarts = [];
    state.currentChunk = 0;
    state.timestamps = [];
    // Waiters on the old record are rejected, and a request still in flight
    // finds a different generation when it lands and is dropped.
    state.record?.clear("stopped");
    state.record = null;
    synthesis.generation++;
    synthesis.stalled = false;
    state.textIndex = null;
    state._chunkOffsets = {};
    state._paragraphOffset = null;
    state._currentTime = 0;
    state._currentTimeAt = 0;
    state._audioBase64 = null;
    state._preloaded.clear();
  }

  // ─── Message Listener ─────────────────────────────────────────────────────
  function onToggleMessage(message, _sender, sendResponse) {
    if (message.type === "TOGGLE_READ_ALOUD") {
      sendResponse({ ok: true });
      toggleReadAloud(message.selectedText);
    } else if (message.type === "GET_READING_STATE") {
      const docSource = document.documentElement?.dataset?.kuzgunDocSource || "";
      sendResponse({
        ok: true,
        active: Boolean(state.active),
        ...(docSource ? { source: docSource } : {}),
      });
    } else if (message.type === "READING_MOVED") {
      readingMoved();
    }
  }

  // ─── Another tab took the player (000033) ─────────────────────────────────
  // There is one player, so a second tab starting to read stops this one. The
  // background has already stopped the audio; this stops everything else and
  // says why, rather than leaving a toolbar that claims to be playing and will
  // never hear another event. The notice stays until the reader has seen it:
  // this tab is usually hidden when it happens, so the clock starts only once
  // it is shown again.
  const MOVED_NOTICE_MS = 6000;
  let movedTimer = null;
  let movedWatch = null;

  function readingMoved() {
    if (!state.active) return;
    log("read.moved", { chunk: state.currentChunk, hidden: document.hidden });
    stopReadAloud({ keepToolbar: true });
    const toolbar = state._shadow?.querySelector(".toolbar");
    if (!toolbar) return;
    toolbar.classList.add("moved");
    updatePlayButton(false);
    updateToolbarStatus("Reading moved to another tab. Kuzgun can read one tab at a time.");
    closeMovedLater();
  }

  function closeMovedLater() {
    cancelMovedClose();
    const later = () => {
      movedTimer = setTimeout(() => {
        movedTimer = null;
        if (!state.active) removeToolbar();
      }, MOVED_NOTICE_MS);
    };
    if (!document.hidden) {
      later();
      return;
    }
    movedWatch = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", movedWatch);
      movedWatch = null;
      later();
    };
    document.addEventListener("visibilitychange", movedWatch);
  }

  function cancelMovedClose() {
    clearTimeout(movedTimer);
    movedTimer = null;
    if (movedWatch) document.removeEventListener("visibilitychange", movedWatch);
    movedWatch = null;
  }

  chrome.runtime.onMessage.addListener(onToggleMessage);

  // Leaving the page (a reload, a link, the back button) stops reading here.
  // The audio plays in another context that outlives this page, so without
  // this it finished its sentence after the page was gone (000056). pagehide
  // fires for all of those, and for a page going into the back-forward cache,
  // but not for a #fragment jump within the page (Hacker News's "parent").
  function onPageHide() {
    if (!state.active) return;
    log("page.leave", { chunk: state.currentChunk });
    stopReadAloud();
  }

  window.addEventListener("pagehide", onPageHide);

  // ─── SPA navigation & DOM mutation watch (000034) ─────────────────────────
  // Single-page apps swap the article via History/Navigation API without firing
  // pagehide, leaving the extension reading a vanished page. And mid-read DOM
  // changes (lazy content, collapsing comments, framework re-renders) can detach
  // Text nodes held by state.textIndex even when the text string is unchanged.
  //
  // Watch both while a session is active:
  //   - Route change (ignoring #fragment): stop reading immediately.
  //   - Material DOM mutation: debounce and lazily invalidate state.textIndex so
  //     the next highlight/chunk/selection rebuilds without interrupting audio.
  const INDEX_INVALIDATE_MS = 200;
  const IGNORED_MUTATION_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG"]);
  const IGNORED_MUTATION_CONTAINERS =
    "nav, aside, form, button, script, style, noscript, svg, #read-aloud-toolbar-host";
  let domObserver = null;
  let invalidateTimer = null;
  let indexInvalidated = false;
  let sessionRoute = null;

  function currentRoute() {
    return document.documentElement?.dataset?.kuzgunDocKey || location.href.split("#")[0];
  }

  function checkRouteChange() {
    if (!state.active || !sessionRoute) return false;
    if (currentRoute() === sessionRoute) return false;
    log("page.navigate", { chunk: state.currentChunk });
    stopReadAloud();
    return true;
  }

  function onRouteEvent() {
    checkRouteChange();
  }

  function firstNonWhitespaceText(node) {
    if (!node) return null;
    if (node.nodeType === 3) return /\S/.test(node.textContent || "") ? node : null;
    if (node.nodeType !== 1 || IGNORED_MUTATION_TAGS.has(node.tagName)) return null;
    const walker = document.createTreeWalker(node, 4 /* NodeFilter.SHOW_TEXT */);
    let cur;
    while ((cur = walker.nextNode())) {
      if (/\S/.test(cur.textContent || "")) return cur;
    }
    return null;
  }

  function isElementVisible(el) {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    if (typeof el.checkVisibility === "function") {
      return el.checkVisibility({ visibilityProperty: true });
    }
    const style = el.getAttribute("style") || "";
    return !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
  }

  function nodeHasMaterialText(node) {
    if (!node) return false;
    if (node.nodeType === 3) return /\S/.test(node.textContent || "");
    if (node.nodeType !== 1) return false;
    if (node.id === "read-aloud-toolbar-host" || IGNORED_MUTATION_TAGS.has(node.tagName)) return false;
    return /\S/.test(node.textContent || "");
  }

  function isMaterialMutation(records) {
    for (const record of records) {
      const target = record.target;
      const element = target?.nodeType === 1 ? target : target?.parentElement;
      if (!element || element.closest?.(IGNORED_MUTATION_CONTAINERS)) continue;

      if (record.type === "childList") {
        for (const n of record.addedNodes) {
          if (nodeHasMaterialText(n)) return true;
        }
        for (const n of record.removedNodes) {
          if (nodeHasMaterialText(n)) return true;
        }
      } else if (record.type === "characterData") {
        if (state.textIndex?.starts?.has(target) || /\S/.test(target.textContent || "")) return true;
      } else if (record.type === "attributes") {
        const sample = firstNonWhitespaceText(element);
        if (!sample) continue;
        if (
          record.attributeName === "hidden" ||
          record.attributeName === "aria-hidden" ||
          record.attributeName === "open"
        ) {
          return true;
        }
        // For style/class changes, only invalidate if visibility actually
        // flipped relative to whether this element's text is in the index —
        // hover states, animations, and sticky headers stay ignored.
        if (state.textIndex?.starts) {
          const indexed = state.textIndex.starts.has(sample);
          const visible = isElementVisible(element);
          if (visible !== indexed) return true;
        }
      }
    }
    return false;
  }

  function invalidateIndex() {
    invalidateTimer = null;
    if (!state.active || !state.textIndex) return;
    state.textIndex = null;
    state._chunkOffsets = {};
    state._sentenceStarts = null;
    state._paragraphOffset = null;
    indexInvalidated = true;
  }

  function onMutations(records) {
    if (!state.active) return;
    if (checkRouteChange()) return;
    if (!state.textIndex || !isMaterialMutation(records)) return;
    clearTimeout(invalidateTimer);
    invalidateTimer = setTimeout(invalidateIndex, INDEX_INVALIDATE_MS);
  }

  function startPageWatch() {
    stopPageWatch();
    sessionRoute = currentRoute();
    window.addEventListener("popstate", onRouteEvent);
    if (typeof window.navigation?.addEventListener === "function") {
      window.navigation.addEventListener("currententrychange", onRouteEvent);
    }
    if (typeof MutationObserver === "function" && document.body) {
      domObserver = new MutationObserver(onMutations);
      domObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["hidden", "aria-hidden", "style", "open", "class"],
      });
    }
  }

  function stopPageWatch() {
    sessionRoute = null;
    indexInvalidated = false;
    clearTimeout(invalidateTimer);
    invalidateTimer = null;
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    window.removeEventListener("popstate", onRouteEvent);
    if (typeof window.navigation?.removeEventListener === "function") {
      window.navigation.removeEventListener("currententrychange", onRouteEvent);
    }
  }

  // ─── Read from the selected text (000039) ─────────────────────────────────
  // Selecting text in what is being read jumps to the sentence where the
  // selection starts: at once while playing, and staying paused while paused
  // (Umut, 2026-11-23). Acted on once the selection settles, so dragging
  // across a paragraph jumps once. A selection that does not start inside a
  // read sentence (a menu, a form, the page's chrome) is left alone.
  const SELECTION_SETTLE_MS = 350;
  let selectionTimer = null;
  let lastJumpedFrom = null; // the selection start already acted on

  function onSelectionChange() {
    if (!state.active || !state.readFromSelection) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(jumpToSelection, SELECTION_SETTLE_MS);
  }

  // Where each sentence starts in the text index, found in reading order the
  // way highlighting finds them. Built on first use and kept for the session.
  function sentenceStarts() {
    if (state._sentenceStarts) return state._sentenceStarts;
    if (!state.textIndex) {
      state.textIndex = timedIndex(indexInvalidated ? "mutation" : "first", state.currentChunk);
      indexInvalidated = false;
    }
    const text = state.textIndex.text;
    let from = 0;
    state._sentenceStarts = state.chunks.map((chunk) => {
      const at = findChunkOffset(text, chunk.text, from);
      if (at >= from) from = at + chunk.text.length;
      return at;
    });
    return state._sentenceStarts;
  }

  function sentenceAt(position) {
    if (position < 0) return -1;
    const starts = sentenceStarts();
    for (let i = starts.length - 1; i >= 0; i--) {
      const at = starts[i];
      if (at === -1 || at > position) continue;
      return position < at + state.chunks[i].text.length ? i : -1;
    }
    return -1;
  }

  function jumpToSelection() {
    if (!state.active || !state.readFromSelection) return;
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      lastJumpedFrom = null;
      return;
    }
    const range = selection.getRangeAt(0);
    const start = range.startContainer;
    const element = start.nodeType === 1 ? start : start.parentElement;
    // Text being typed, not read.
    if (element?.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;

    if (!state.textIndex) {
      state.textIndex = timedIndex(indexInvalidated ? "mutation" : "first", state.currentChunk);
      indexInvalidated = false;
    }
    const position = ReadAloudText.positionInIndex(state.textIndex, start, range.startOffset);
    if (position === lastJumpedFrom) return; // the same selection, grown or shrunk at its end
    const index = sentenceAt(position);
    if (index === -1) return;
    lastJumpedFrom = position;
    log("jump.selection", { chunk: index, from: state.currentChunk, paused: state.userPaused || undefined });
    jumpToSentence(index);
  }

  // ─── Remember reading position across reloads (000035) ────────────────────
  // Kept per URL (without #fragment) in chrome.storage.local, with a text
  // fingerprint of the chunk so a changed page discards a stale offset. Offered
  // in the toolbar on reopen rather than jumping silently.
  const POSITIONS_KEY = "readingPositions";
  const POSITION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const POSITION_MAX_ENTRIES = 200;
  let positionWrites = Promise.resolve();
  let lastSavedChunk = -1;
  let resumeOfferChunk = null;

  function positionFingerprint(text) {
    return (text || "").replace(/\s+/g, " ").trim().slice(0, 80);
  }

  function prunePositions(map, now = Date.now()) {
    const entries = Object.entries(map || {}).filter(
      ([, v]) => v && typeof v.savedAt === "number" && now - v.savedAt <= POSITION_TTL_MS
    );
    entries.sort((a, b) => b[1].savedAt - a[1].savedAt);
    return Object.fromEntries(entries.slice(0, POSITION_MAX_ENTRIES));
  }

  function canTrackPosition() {
    return Boolean(
      !state._fromSelection &&
        state.chunks.length > 1 &&
        sessionRoute &&
        !sessionRoute.startsWith("about:")
    );
  }

  function saveReadingPosition(index) {
    if (!canTrackPosition() || index <= 0 || index >= state.chunks.length) return;
    if (index === lastSavedChunk) return;
    lastSavedChunk = index;
    const route = sessionRoute;
    const chunk = state.chunks[index];
    const starts = charStarts();
    const percent = state._totalChars > 0 ? Math.round((starts[index] / state._totalChars) * 100) : 0;
    const entry = {
      chunk: index,
      paragraph: chunk.paragraph,
      fingerprint: positionFingerprint(chunk.text),
      percent,
      savedAt: Date.now(),
    };
    positionWrites = positionWrites
      .then(async () => {
        if (!extensionAlive()) return;
        const stored = await api.storage.local.get(POSITIONS_KEY);
        const next = prunePositions({ ...(stored?.[POSITIONS_KEY] || {}), [route]: entry });
        await api.storage.local.set({ [POSITIONS_KEY]: next });
      })
      .catch(() => {});
  }

  function clearSavedPosition() {
    if (!sessionRoute || state._fromSelection) return;
    const route = sessionRoute;
    lastSavedChunk = -1;
    positionWrites = positionWrites
      .then(async () => {
        if (!extensionAlive()) return;
        const stored = await api.storage.local.get(POSITIONS_KEY);
        const map = { ...(stored?.[POSITIONS_KEY] || {}) };
        if (!(route in map)) return;
        delete map[route];
        await api.storage.local.set({ [POSITIONS_KEY]: prunePositions(map) });
      })
      .catch(() => {});
  }

  function matchSavedPosition(entry, chunks) {
    if (!entry || typeof entry.fingerprint !== "string" || !entry.fingerprint) return -1;
    if (Date.now() - (entry.savedAt || 0) > POSITION_TTL_MS) return -1;
    if (
      Number.isInteger(entry.chunk) &&
      entry.chunk > 0 &&
      entry.chunk < chunks.length &&
      positionFingerprint(chunks[entry.chunk].text) === entry.fingerprint
    ) {
      return entry.chunk;
    }
    // Page gained or lost blocks above: locate by fingerprint.
    for (let i = 1; i < chunks.length; i++) {
      if (positionFingerprint(chunks[i].text) === entry.fingerprint) return i;
    }
    return -1;
  }

  async function checkSavedPosition() {
    if (!canTrackPosition()) return;
    const route = sessionRoute;
    try {
      const stored = await api.storage.local.get(POSITIONS_KEY);
      if (!state.active || sessionRoute !== route) return;
      const entry = stored?.[POSITIONS_KEY]?.[route];
      if (!entry) return;
      const matched = matchSavedPosition(entry, state.chunks);
      if (matched === -1) {
        // Stale or expired: discard quietly.
        clearSavedPosition();
        return;
      }
      showResumeOffer(matched);
    } catch {
      /* storage unavailable */
    }
  }

  function showResumeOffer(chunkIndex) {
    const btn = state._shadow?.getElementById("btn-resume");
    if (!btn) return;
    resumeOfferChunk = chunkIndex;
    const starts = charStarts();
    const pct = state._totalChars > 0 ? Math.round((starts[chunkIndex] / state._totalChars) * 100) : 0;
    const label = pct >= 1 ? `Resume ${pct}%` : "Resume";
    btn.textContent = label;
    btn.title = "Jump back to where you left off";
    btn.setAttribute("aria-label", pct >= 1 ? `Resume from ${pct}%` : "Resume where you left off");
    btn.hidden = false;
  }

  function clearResumeOffer() {
    resumeOfferChunk = null;
    const btn = state._shadow?.getElementById("btn-resume");
    if (btn) btn.hidden = true;
  }

  function jumpToSentence(index) {
    clearResumeOffer();
    if (index === state.currentChunk && state.playing) return;
    stopCurrentAudio();
    state.currentChunk = index;
    if (index > 0) saveReadingPosition(index);
    if (state.userPaused || state.waitingForServer) {
      // Stay put, but have the sentence made, so Play starts it at once.
      state.record?.setCursor(index);
      pumpSynthesis({ kick: true });
      state._currentTime = 0;
      state._currentTimeAt = 0;
      if (!state.waitingForServer) updateToolbarStatus(`${statusLabel()} — paused`);
      paintProgress();
      return;
    }
    playCurrentChunk();
  }

  document.addEventListener("selectionchange", onSelectionChange);

  // Published so a later injection can replace this copy cleanly. DOM and timer
  // cleanup comes first: everything below it can throw once this copy's
  // extension context has been invalidated, and a stranded toolbar or a live
  // health-check interval is what the user would actually notice.
  window.__readAloudTeardown = () => {
    window.removeEventListener("pagehide", onPageHide);
    document.removeEventListener("selectionchange", onSelectionChange);
    clearTimeout(selectionTimer);
    stopPageWatch();
    removeToolbar();
    stopHighlightLoop();
    stopHealthCheckTimer();
    clearHighlights();
    pageAudio.close();
    cancelBrowserSpeech();
    state.active = false;
    state.playing = false;
    chrome.runtime.onMessage.removeListener(onAudioMessage);
    chrome.runtime.onMessage.removeListener(onToggleMessage);
    chrome.storage.onChanged.removeListener(onSettingsChanged);
    postMessage({ type: "STOP_AUDIO" });
  };
})();
