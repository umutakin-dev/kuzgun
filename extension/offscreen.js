// The audio player. Where it runs depends on the browser:
//
// - Chrome loads it into the offscreen document (offscreen.html), and it talks
//   to the service worker by runtime messages.
// - Firefox has no offscreen API, but its background is a page with a DOM, so
//   the manifest loads this file there, ahead of background.js. In that page
//   runtime.sendMessage never reaches the listeners of the page that sent it,
//   so background.js calls ReadAloudPlayer.handle directly and swaps `emit`
//   for its own relay to the reading tab.
//
// The runtime listener at the bottom is registered in both places. In the
// background page it is inert: nothing there sends a message targeted at
// "offscreen".
const ReadAloudPlayer = (globalThis.ReadAloudPlayer = {
  emit: (message) => chrome.runtime.sendMessage(message),
  handle: handlePlayerMessage,
});

// Debug log (000052). Goes out through emit like the audio events: a runtime
// message in Chrome, kept in the page by background.js in Firefox. Not named
// `log`: in Firefox this file shares one global scope with background.js,
// whose own `log` would silently replace it.
function playerLog(ev, details = {}) {
  try {
    ReadAloudPlayer.emit({ type: "LOG", src: "player", ev, ...details })?.catch?.(() => {});
  } catch (e) {
    // Logging must never be the thing that breaks playback.
  }
}

// One persistent <audio> routed through one persistent AudioContext (000099).
// Creating a separate <audio> per sentence forced Chrome (~200ms) and Firefox
// (~650ms on macOS CoreAudio) to tear down and spin up a fresh OS audio stream
// on every sentence boundary. Reusing one element wired into a single
// AudioContext drops inter-sentence handoff overhead to ~0ms in both browsers
// while keeping HTMLAudioElement's pitch-preserved playbackRate.
let audioCtx = null;
let sharedAudio = null;
let pendingMetaListener = null;

// Brief wall-clock breath between self-advanced sentences (000099). With the
// shared AudioContext dropping browser handoff overhead from ~200-650ms to
// ~0ms, Kokoro's raw waveform alone feels slightly rushed at 2x speed. A fixed
// wall-clock pause adds a consistent beat across both engines and all speeds
// without distorting word timestamps.
const SENTENCE_GAP_MS = 150;
// Longer wall-clock breath at paragraph, heading, and metadata boundaries so
// distinct sections do not run together (000116).
const PARAGRAPH_GAP_MS = 380;
const TIME_REPORT_MS = 25;
// Priming silence played once after creating or waking an AudioContext.
// macOS CoreAudio and Bluetooth A2DP outputs take ~300-700ms to wake and
// unmute on a cold audio stream; awaiting a short silent AudioBuffer (whose
// onended fires only after the hardware render thread clocks out those frames)
// keeps opening syllables audible and synchronized with word highlighting.
const AUDIO_WAKE_MS = 350;
let advanceTimer = null;
let audioCtxWarmed = false;
let audioCtxResumeFailed = false;
let audioWarmPromise = null;
let audioSuspendPromise = null;

let audio = null;
let objectUrl = null;
let timeInterval = null;
let currentKey = null;
// When the last sentence ended, so the debug log can show the silence between
// one sentence and the next (000053), the gap a listener hears.
let lastEndedAt = 0;
const GAP_WINDOW_MS = 10000;

let currentSpeed = 1;

// The sentences after this one, decoded to Blob URLs while it plays: key ->
// { url }. When a sentence ends and the next is here, the player swaps it onto
// the shared element at once and tells the tab afterwards (000059). The tab
// used to decide every next sentence, and Firefox throttles a hidden tab for
// seconds at a time; with several queued, reading carries on through that.
const preloads = new Map();
const MAX_PRELOADS = 8;

function ensureSharedAudio() {
  if (sharedAudio) return sharedAudio;
  const el = new Audio();
  el.preservesPitch = true;
  el.mozPreservesPitch = true;
  if (typeof AudioContext === "function") {
    try {
      audioCtx = new AudioContext();
      audioCtx.createMediaElementSource(el).connect(audioCtx.destination);
    } catch {
      audioCtx = null;
    }
  }
  for (const ev of ["stalled", "waiting"]) {
    el.addEventListener?.(ev, () => {
      if (el === audio) playerLog(`audio.${ev}`, { key: currentKey, at: roundSeconds(el.currentTime) });
    });
  }
  sharedAudio = el;
  return sharedAudio;
}

function primeAudioContext() {
  if (!audioCtx) return Promise.resolve();
  if (audioCtxResumeFailed && !audioSuspendPromise) {
    if (audioCtx.state === "running") {
      audioCtxResumeFailed = false;
    } else {
      return Promise.resolve();
    }
  }
  if (audioCtxWarmed && audioCtx.state === "running" && !audioSuspendPromise) {
    return Promise.resolve();
  }
  if (audioWarmPromise) return audioWarmPromise;
  const ctx = audioCtx;
  audioWarmPromise = (async () => {
    // Wait for any in-flight suspend() (e.g. STOP immediately followed by PLAY
    // on a jump) to finish transitioning ctx.state to "suspended" before calling
    // resume(); otherwise resume() is skipped while state is still "running" and
    // the late suspend() silences playback completely.
    if (audioSuspendPromise) {
      await Promise.race([
        audioSuspendPromise,
        new Promise((r) => setTimeout(r, 1000)),
      ]);
    }
    if (ctx === audioCtx && ctx.state === "suspended") {
      await Promise.race([
        Promise.resolve(ctx.resume()).catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      // On headless VMs without an audio sink or background pages whose
      // AudioContext stays suspended, avoid burning 1500ms+ on every
      // subsequent sentence boundary while this playback session runs.
      if (ctx === audioCtx && ctx.state !== "running") {
        audioCtxResumeFailed = true;
        return;
      }
    }
    if (
      ctx === audioCtx &&
      ctx.state === "running" &&
      typeof ctx.createBuffer === "function" &&
      typeof ctx.createBufferSource === "function"
    ) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          resolve();
        };
        const guard = setTimeout(finish, 1200);
        try {
          const rate = ctx.sampleRate || 48000;
          const frames = Math.max(1, Math.round((rate * AUDIO_WAKE_MS) / 1000));
          const buf = ctx.createBuffer(1, frames, rate);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          src.onended = finish;
          src.start();
        } catch {
          finish();
        }
      });
      // Defensive check: if an external suspend settled while priming, resume once more.
      if (ctx === audioCtx && ctx.state === "suspended") {
        await Promise.race([
          Promise.resolve(ctx.resume()).catch(() => {}),
          new Promise((r) => setTimeout(r, 1500)),
        ]);
      }
    }
    if (ctx === audioCtx && ctx.state === "running") {
      audioCtxWarmed = true;
      audioCtxResumeFailed = false;
    }
  })().finally(() => {
    audioWarmPromise = null;
  });
  return audioWarmPromise;
}

function suspendAudioContext() {
  audioCtxWarmed = false;
  audioCtxResumeFailed = false;
  audioWarmPromise = null;
  if (audioCtx && audioCtx.state === "running") {
    const p = Promise.resolve(audioCtx.suspend())
      .catch(() => {})
      .finally(() => {
        if (audioSuspendPromise === p) audioSuspendPromise = null;
      });
    audioSuspendPromise = p;
  }
}

function urlFromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

// The content script drives word highlighting off this, so it has to keep
// flowing for as long as audio is actually moving. Emit right away when play
// starts and tick at 25ms with a wall-clock timestamp so the tab can
// compensate for IPC transit and interpolate between ticks (000116).
function emitAudioTime() {
  if (audio && !audio.paused) {
    // Keyed, so a tab that has not yet heard about an advance does not
    // apply the new sentence's time to the old sentence's words.
    ReadAloudPlayer.emit({
      type: "AUDIO_TIME",
      key: currentKey,
      currentTime: audio.currentTime,
      sentAt: Date.now(),
    });
  }
}

function startTimeReporting() {
  clearInterval(timeInterval);
  emitAudioTime();
  timeInterval = setInterval(emitAudioTime, TIME_REPORT_MS);
}

function clearPendingMeta() {
  if (pendingMetaListener && sharedAudio) {
    sharedAudio.removeEventListener?.("loadedmetadata", pendingMetaListener);
  }
  pendingMetaListener = null;
}

function clearAdvanceTimer() {
  if (advanceTimer !== null) {
    clearTimeout(advanceTimer);
    advanceTimer = null;
  }
}

function releaseAudio({ suspend = false } = {}) {
  clearInterval(timeInterval);
  clearPendingMeta();
  clearAdvanceTimer();
  if (audio) {
    // Detach before stopping, or the pause below fires a stale ended/error
    // event against the chunk that has already been abandoned.
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio = null;
  }
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  if (suspend) suspendAudioContext();
}

function releasePreload(key) {
  const entry = preloads.get(key);
  if (!entry) return;
  URL.revokeObjectURL(entry.url);
  preloads.delete(key);
}

function releasePreloads(keep = () => false) {
  for (const key of [...preloads.keys()]) if (!keep(key)) releasePreload(key);
}

// Starts a sentence on the shared element. Shared by PLAY and by self-advance.
function start(url, key, startAt, { delayMs = 0 } = {}) {
  clearInterval(timeInterval);
  clearPendingMeta();
  clearAdvanceTimer();
  const prevUrl = objectUrl;
  const el = ensureSharedAudio();
  el.onended = null;
  el.onerror = null;
  if (audio && !el.paused) el.pause();

  currentKey = key;
  audio = el;
  objectUrl = url;
  el.defaultPlaybackRate = currentSpeed;
  el.src = url;
  el.playbackRate = currentSpeed;
  if (prevUrl) URL.revokeObjectURL(prevUrl);

  attach(el, key, startAt || 0);
  const begin = async () => {
    if (audio !== el || currentKey !== key) return false;
    await primeAudioContext();
    if (audio !== el || currentKey !== key) return false;
    await el.play();
    startTimeReporting();
    return true;
  };
  if (delayMs > 0) {
    return new Promise((resolve, reject) => {
      advanceTimer = setTimeout(() => {
        advanceTimer = null;
        begin().then(resolve, reject);
      }, delayMs);
    });
  }
  return begin();
}

// The sentence after the one that just ended, if it is already queued.
function advance(endedKey) {
  const next = typeof endedKey === "number" ? preloads.get(endedKey + 1) : null;
  if (!next) return false;
  preloads.delete(endedKey + 1);
  releasePreloads((key) => key > endedKey + 1);
  const endedAt = lastEndedAt;
  lastEndedAt = 0;
  const delayMs = next.paragraphBreak ? PARAGRAPH_GAP_MS : SENTENCE_GAP_MS;
  start(next.url, endedKey + 1, 0, { delayMs }).then(
    (started) => {
      if (started) {
        playerLog("audio.play", { key: endedKey + 1, preloaded: true, advanced: true, gapMs: Date.now() - endedAt });
      }
    },
    (err) => {
      playerLog("audio.play.fail", { key: endedKey + 1, error: `${err.name}: ${err.message}` });
      ReadAloudPlayer.emit({
        type: "AUDIO_ERROR",
        message: err.message,
        autoplayBlocked: err.name === "NotAllowedError",
      });
    }
  );
  return true;
}

function attach(element, key, startAt) {
  // Resuming after this document was torn down mid-pause: pick up where the
  // previous element left off rather than restarting. Seeking needs the
  // duration, which is not known until metadata lands.
  if (startAt > 0) {
    const seek = () => {
      clearPendingMeta();
      if (audio === element && currentKey === key) {
        element.currentTime = Math.min(startAt, element.duration || startAt);
      }
    };
    pendingMetaListener = seek;
    element.addEventListener("loadedmetadata", seek);
  }

  element.onended = () => {
    clearInterval(timeInterval);
    lastEndedAt = Date.now();
    const endedKey = currentKey;
    playerLog("audio.ended", { key: endedKey, at: roundSeconds(audio?.currentTime) });
    const advanced = advance(endedKey);
    ReadAloudPlayer.emit({
      type: "AUDIO_ENDED",
      key: endedKey,
      advancedTo: advanced ? endedKey + 1 : undefined,
    });
  };
  element.onerror = () => {
    clearInterval(timeInterval);
    playerLog("audio.error", {
      key: currentKey,
      at: roundSeconds(audio?.currentTime),
      code: audio?.error?.code,
      error: audio?.error?.message || "unknown",
    });
    ReadAloudPlayer.emit({
      type: "AUDIO_ERROR",
      message: audio?.error?.message || "unknown",
    });
  };
}

function roundSeconds(seconds) {
  return typeof seconds === "number" ? Math.round(seconds * 100) / 100 : undefined;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== "offscreen") return;
  return handlePlayerMessage(msg, sendResponse);
});

// ─── In-browser engine (000046) ───────────────────────────────────────────
// Kokoro on WebGPU, built by `npm run build` into engine/. It lives here, with
// the player, because this is the one context in both browsers that has a DOM
// and WebGPU: Chrome's offscreen document, Firefox's background page. Imported
// on first use, so a reader on the server engine never loads 1.8MB of it.
let enginePromise = null;
let engineGeneration = 0;

function isWebGpuContextLost(err) {
  const msg = typeof err === "string" ? err : err?.message || String(err || "");
  return /context lost|device\s*(is\s*)?lost|webgpu.*lost|instance.*dropped|MapAsyncStatus|Invalid input shape:\s*\{0\}/i.test(msg);
}

function engine() {
  if (!enginePromise) {
    // A cache-busted query string after a WebGPU Context lost forces the JS
    // module loader to instantiate a fresh WASM/WebGPU runtime + GPUDevice
    // instead of reusing onnxruntime-web's lost singleton (000112).
    const baseUrl = chrome.runtime.getURL("engine/engine.js");
    const moduleUrl = engineGeneration > 0 ? `${baseUrl}?r=${engineGeneration}` : baseUrl;
    enginePromise = import(moduleUrl)
      .then((mod) => {
        mod.configure(chrome.runtime.getURL("engine/ort/"), chrome.runtime.getURL("models/"));
        return mod;
      })
      .catch((e) => {
        enginePromise = null;
        throw new Error(
          `browser engine is not built (run npm run build): ${e.message}`
        );
      });
  }
  return enginePromise;
}

// Progress arrives many times a second during a download; log each phase once.
let loggedPhase = null;

function reportEngineProgress(progress) {
  if (progress.phase !== loggedPhase) {
    loggedPhase = progress.phase;
    playerLog("engine.phase", { phase: progress.phase });
  }
  ReadAloudPlayer.emit({ type: "ENGINE_PROGRESS", ...progress });
}

function answer(sendResponse, work) {
  work
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true;
}

// Returns true when sendResponse will be called later, as a runtime listener
// does. Messages that never answer (PRELOAD, PAUSE, STOP, SET_SPEED) return
// undefined.
function handlePlayerMessage(msg, sendResponse) {
  if (msg.type === "ENGINE_SUPPORTED") {
    return answer(
      sendResponse,
      engine().then(async (mod) => {
        const support = await mod.supported();
        return { supported: support.ok, reason: support.reason };
      })
    );
  }

  if (msg.type === "ENGINE_SYNTHESIZE") {
    // Wake the hardware audio output stream in parallel with synthesis so the
    // first sentence starts immediately with zero clipped opening syllables.
    if (typeof Audio === "function" && typeof AudioContext === "function" && !audioCtxWarmed) {
      ensureSharedAudio();
      void primeAudioContext();
    }
    const started = Date.now();
    const runWithRecovery = async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const mod = await engine();
        try {
          const data = await mod.synthesize(msg.text, msg.voice || "af_heart", reportEngineProgress);
          return { data, timing: mod.timingMode?.() };
        } catch (e) {
          if (attempt === 0 && isWebGpuContextLost(e)) {
            enginePromise = null;
            engineGeneration++;
            loggedPhase = null;
            playerLog("engine.recover", { generation: engineGeneration });
            continue;
          }
          throw e;
        }
      }
    };
    return answer(
      sendResponse,
      runWithRecovery().then(
        (result) => {
          playerLog("engine.synth", {
            ms: Date.now() - started,
            chars: msg.text?.length,
            ...(result.timing ? { timing: result.timing } : {}),
          });
          return { data: result.data };
        },
        (e) => {
          playerLog("engine.fail", { ms: Date.now() - started, error: e.message });
          throw e;
        }
      )
    );
  }

  if (msg.type === "ENGINE_VOICES") {
    return answer(
      sendResponse,
      engine().then((mod) => ({ voices: mod.voices() }))
    );
  }

  if (msg.type === "PRELOAD") {
    releasePreload(msg.key);
    const url = urlFromBase64(msg.audio_base64);
    preloads.set(msg.key, { url, paragraphBreak: Boolean(msg.paragraphBreak) });
    // Over the limit, the furthest ahead goes: it is needed last.
    while (preloads.size > MAX_PRELOADS) releasePreload(Math.max(...preloads.keys()));
    return;
  }

  if (msg.type === "PLAY") {
    const ready = preloads.get(msg.key) || null;

    // No audio and nothing preloaded under this key — the document was torn
    // down, or the preload never arrived. Ask for the bytes.
    if (!ready && !msg.audio_base64) {
      sendResponse({ ok: false, needAudio: true });
      return true;
    }

    let url;
    if (ready) {
      preloads.delete(msg.key);
      url = ready.url;
    } else {
      url = urlFromBase64(msg.audio_base64);
    }
    // A jump makes the queue stale, except what still lies just ahead of the
    // new position.
    releasePreloads((key) => key > msg.key && key <= msg.key + MAX_PRELOADS);
    if (msg.speed > 0) currentSpeed = msg.speed;

    // Only a sentence following one that just ended has a gap to report; the
    // first, a jump or a resume after a long pause does not.
    const endedAt = lastEndedAt && Date.now() - lastEndedAt < GAP_WINDOW_MS ? lastEndedAt : 0;
    lastEndedAt = 0;

    start(url, msg.key, msg.startAt)
      .then(() => {
        // Logged once playback has started, so the gap covers all of the
        // silence: the message hops, the decode and the start itself.
        playerLog("audio.play", {
          key: msg.key,
          preloaded: Boolean(ready),
          startAt: msg.startAt || undefined,
          gapMs: endedAt ? Date.now() - endedAt : undefined,
        });
        sendResponse({ ok: true, usedPreload: Boolean(ready) });
      })
      .catch((err) => {
        playerLog("audio.play.fail", { key: msg.key, error: `${err.name}: ${err.message}` });
        sendResponse({
          ok: false,
          error: err.message,
          autoplayBlocked: err.name === "NotAllowedError",
        });
      });

    return true; // async sendResponse
  }

  if (msg.type === "PAUSE") {
    clearAdvanceTimer();
    if (audio) audio.pause();
    clearInterval(timeInterval);
    suspendAudioContext();
    return;
  }

  if (msg.type === "RESUME") {
    clearAdvanceTimer();
    // Report whether there was anything left to resume. Chrome may have torn
    // this document down during the pause, in which case the content script
    // has to replay from its saved position instead.
    if (!audio) {
      sendResponse({ resumed: false });
      return true;
    }
    const target = audio;
    primeAudioContext()
      .then(() => {
        if (audio !== target) return false;
        return target.play().then(() => true);
      })
      .then((resumed) => {
        if (resumed) startTimeReporting();
        sendResponse({ resumed });
      })
      .catch((err) => {
        sendResponse({ resumed: false, error: err.message });
      });
    return true;
  }

  if (msg.type === "STOP") {
    releaseAudio({ suspend: true });
    releasePreloads();
    currentKey = null;
    return;
  }

  if (msg.type === "SET_SPEED") {
    if (msg.speed > 0) currentSpeed = msg.speed;
    if (sharedAudio && msg.speed > 0) {
      try {
        sharedAudio.defaultPlaybackRate = msg.speed;
        sharedAudio.playbackRate = msg.speed;
      } catch (e) {
        /* ignore */
      }
    }
    return;
  }
}
