# Spike: Firefox for Android Extension Support & Mobile Toolbar

Answers `todo/000085` — whether Kuzgun should ship on Firefox for Android via
AMO (`browser_specific_settings.gecko_android`), evaluating:

1. **Mobile Kokoro performance & WebGPU status:** Can the in-browser Kokoro
   engine run on Firefox for Android today?
2. **RAM & background lifecycle limits:** Can a phone survive the ~310 MiB fp32
   ONNX model and keep reading with the screen locked?
3. **WebExtension API & activation gaps:** What breaks in `extension/` without
   keyboard shortcuts or right-click context menus?
4. **Mobile toolbar & popup layout:** What UI changes are required on a
   360–412 px phone viewport?
5. **Go / No-Go:** Should we add `gecko_android` now, wait, or invest mobile
   effort in `#000086` (Kuzgun Mobile native app)?

Not part of the test suite and not run in CI. Kept so the audit measurements
and Go/No-Go reasoning remain documented.

---

## Executive Summary (Go / No-Go)

- **Standalone browser-only Firefox for Android (WebGPU):** **NO-GO now.**
  Revisit only after Mozilla enables WebGPU by default on Android Stable.
- **Firefox for Android + Native Android Companion App (`localhost:7860`, part
  of `000086` Kuzgun Mobile):** **GO (once `000086` ships).** Mirrors the
  desktop two-engine architecture: the native Android app runs INT8 Kokoro
  (`~88 MiB` via `sherpa-onnx` on native CPU/NPU/GPU) and exposes the exact
  same `http://127.0.0.1:7860` API over Android loopback while the Firefox
  extension stays tiny (~5–10 MB RAM) and renders live word-exact CSS Custom
  Highlights directly on the webpage.

Three independent blockers make a **standalone** (no companion app) Firefox
for Android release a poor user experience today:

1. **No Kokoro engine on Android Firefox today:** WebGPU is **disabled by
   default** on Firefox for Android (GeckoView; only toggleable via
   `about:config` in Nightly/Beta). There is no local Python companion server
   on Android, and browser WASM runs single-threaded inside extension pages
   (`crossOriginIsolated === false`) at well below 0.5x realtime on mobile
   ARM CPUs. Every Android user would silently fall back to Android's built-in
   `speechSynthesis` (`000069`) while downloading a 7.6 MB WASM extension
   advertised as "Local Neural Kokoro TTS" — and seeing desktop-only
   `kuzgun-server install-service` hints.
2. **Memory & lock-screen OOM risk:** Kuzgun's browser engine requires `fp32`
   weights (~310.5 MiB; `fp16` overflows with NaNs / hangs Firefox per `000025`
   and `000079`, and `q8` is broken on WebGPU). Loading 310 MiB weights + ORT
   buffers + GPU shaders inside a single Android GeckoView extension process
   easily reaches 700 MB–1.2 GB+, triggering Android's Low Memory Killer (LMK)
   on 4–8 GB devices — especially when the screen turns off or Firefox
   backgrounds.
3. **Zero working activation path + broken mobile toolbar today:**
   `extension/background.js` crashes at startup because `chrome.contextMenus`
   and `chrome.commands` are `undefined` on Firefox for Android, `popup.html`
   has no "Read this page" button, and the toolbar overflows a 360 px viewport
   by **+102 px** — clipping the Close button (`#btn-close`) completely
   off-screen.

---

## 1. Mobile Engine, WebGPU & RAM Assessment

| Dimension | Desktop Firefox (140+) | Firefox for Android (GeckoView) | Impact |
|---|---|---|---|
| **WebGPU default status** | Enabled on Windows (141+) & select macOS | **Disabled by default** (only `dom.webgpu.enabled` in Nightly/Beta `about:config`) | **Blocker:** `engine.supported()` returns `{ ok: false }` for ~100% of Stable users |
| **Local companion server** | `kuzgun-server` on `localhost:7860` | Not available (no standard user install on Android) | Cannot bridge missing WebGPU |
| **Browser WASM CPU fallback** | 0.5–0.8x realtime on desktop CPU (`000025`) | Extension pages have `crossOriginIsolated: false` (measured) → single-threaded WASM (~0.15–0.4x RT on mobile ARM) | Too slow to listen in real time |
| **Model weight size (WebGPU)** | 310.5 MiB (`fp32`) | 310.5 MiB (`fp32`) + ORT arenas & GPU buffers (~700 MB–1.2 GB RSS peak) | High OOM / LMK kill risk on 4–8 GB Android phones |
| **Screen-off / background audio** | Event page kept alive by 15s `HEALTH_CHECK` / `KEEPALIVE` | Android + GeckoView aggressively throttle JS timers & kill high-RAM background extension pages on screen lock; no `navigator.mediaSession` integration yet | Audio cuts out when screen locks or switching apps |
| **CSS Custom Highlight API** | Supported (Firefox 140+) | Supported (Firefox for Android 140+) | ✅ Works cleanly |
| **Web Speech API fallback** | Supported | Supported (Firefox for Android 62+) | Works, but not Kokoro — misleading as the *only* mobile engine |

---

## 2. WebExtension API & Activation Audit (`extension/`)

Audited against MDN Firefox for Android compatibility data and current
`extension/` source:

| API / Feature | Firefox for Android | Current Kuzgun Code | Required Change if Revisited |
|---|---|---|---|
| `chrome.contextMenus` | ❌ Unsupported (`undefined`) | **Crash at load:** `background.js:5` (`onInstalled`) and `background.js:65` (`onClicked.addListener`) call it unguarded | Guard with `if (chrome.contextMenus)` |
| `chrome.commands` | ❌ Unsupported (`undefined`) | **Crash at load:** `background.js:72` (`onCommand.addListener`) calls it unguarded (`popup.js:76` already wraps in `try/catch`) | Guard with `if (chrome.commands?.onCommand)` |
| `chrome.action` (`default_popup`) | ✅ Supported (Extensions menu) | Opens settings `popup.html` only — **no "Read this page" trigger** | Add a primary **"Read this page"** / **"Stop reading"** button in `popup.html` (also helps desktop Edge users where `Ctrl+Shift+U` is unbound) |
| `activeTab` + `scripting` | ✅ Supported (102+) | On-demand injection works once triggered from popup/action | Works cleanly once popup triggers `toggleReadAloud` |
| `storage.local` / `storage.session` | ✅ Supported (131+) | Used for settings, debug log, and active tab state | Works cleanly |
| `host_permissions` (`localhost:7860`) | ✅ Ignored/harmless | Popup & toolbar show desktop `kuzgun-server install-service` hints | Hide or adapt local-server hints on Android (`navigator.userAgent` / `runtime.getPlatformInfo()`) |

---

## 3. Measured Mobile Toolbar & Popup Audit

Measured directly on `dist/chrome/` in Playwright at a standard Android phone
viewport (`360 × 800`, `<meta name="viewport" content="width=device-width,initial-scale=1">`):

| Element | Measured Rect (`360px` viewport) | Issue on Mobile |
|---|---|---|
| `.toolbar` | `scrollWidth: 462px`, `clientWidth: 360px` (**`+102px` overflow**, `toolbarH: 40px`) | Single-row flexbox with no `flex-wrap` or `@media` breakpoint; overflows by `+185px` when `#btn-resume` is visible |
| `#status` | `x: 333`, **`w: 0px`** | Completely crushed — time left & download progress are invisible |
| `#engine` | `x: 341..432` (`w: 91px`, **`clipped: true`**) | Half off-screen |
| `#btn-close` | `x: 440..462` (`23 × 22px`, **`clipped: true`**) | **Completely off-screen** — user cannot close the toolbar |
| `#btn-prev` / `#btn-play` / `#btn-next` / `#btn-stop` | `46×24`, `34×24`, `46×24`, `30×24` px | All `24px` tall — far below Android / WCAG `44–48px` minimum touch targets |
| `#progress` | `360 × 4px` | Too thin for thumb scrubbing; lacks `touch-action: none`, so dragging fights vertical page scroll |
| `.toolbar` positioning | `position: fixed; top: 0` | No `env(safe-area-inset-*)`; top-docked controls are hard to reach one-handed and compete with Firefox Android's collapsing address bar |
| `popup.css` (`.popup`) | Fixed `width: 320px` | Should use `width: 100%; max-width: 360px` for Firefox Android's extension sheet |

### Minimum UI Changes Required If Firefox Android Is Pursued Later

1. **Popup activation:** Add a top-level **"Read this page"** / **"Stop reading"**
   button to `extension/popup.html` + `popup.js` (also valuable on desktop
   Microsoft Edge where `Ctrl+Shift+U` is reserved).
2. **Responsive mobile toolbar (`@media (max-width: 600px)`):**
   - Dock to bottom (`bottom: 0; top: auto; padding-bottom: calc(10px + env(safe-area-inset-bottom))`).
   - Two-row layout: Row 1 = primary controls (`Prev`, `Play/Pause`, `Next`,
     compact speed cycle button like `1.0x` instead of an 80px slider, `Close`)
     with `min-width: 44px; min-height: 44px` touch targets; Row 2 = status
     text + compact engine badge.
   - Progress bar: `height: 12px` hit area (4px visible bar via pseudo-element
     or padding) with `touch-action: none` so thumb scrubbing works without
     scrolling the page.
3. **Media Session API:** Wire `navigator.mediaSession` (`metadata`,
   `playbackState`, `play`/`pause`/`previoustrack`/`nexttrack` action handlers)
   in `offscreen.js` so Android keeps audio alive in the background and exposes
   lock-screen controls.

---

## 4. Companion App Architecture (`localhost:7860` on Android)

Mirrors desktop Kuzgun's two-engine architecture on Android by having
**Kuzgun Mobile (`000086`)** do double duty:

1. **Standalone Share-to-Listen** for Chrome, Safari, in-app browsers, and
   offline pocket listening (native OS lock-screen media controls).
2. **Local Companion Server mode (`http://127.0.0.1:7860`)** for Firefox for
   Android — exposing the exact same `/api/health`, `/api/voices`, and
   `/api/tts-with-timestamps` contract using native `sherpa-onnx` INT8 Kokoro.

Why this solves every standalone Firefox Android blocker:

| Standalone Blocker | Companion App (`localhost:7860`) Solution |
|---|---|
| WebGPU disabled by default on Firefox Android | Bypassed — native `sherpa-onnx` runs INT8 Kokoro on Android CPU/NNAPI/GPU |
| 310 MiB `fp32` OOM crash in GeckoView | Bypassed — extension never loads `engine/engine.js` (~5–10 MB RAM in Firefox); native app uses ~88 MiB INT8 |
| Slow single-threaded WASM | Bypassed — native compiled ONNX Runtime + exact token-aligned word timestamps |
| `nativeMessaging` unsupported on Android | Bypassed — Android apps share the `lo` (`127.0.0.1`) network namespace; `http://localhost:7860/*` is already in `manifest.json` with zero new permissions |

### Android-Specific Design Requirements for Companion Mode

- **Foreground Service + idle auto-stop:** Android kills idle background
  apps, so Companion Server mode must run as a lightweight Android Foreground
  Service (showing a persistent `"Kuzgun TTS server ready — Stop"`
  notification) with an automatic idle timeout (e.g., 15 min) to protect
  battery.
- **On-demand wake-up:** When the Firefox extension sees `localhost:7860` is
  down on Android, it can offer a tap-to-wake deep link
  (`kuzgun://start-server`) that starts the companion Foreground Service and
  returns to Firefox where the 2s poll picks it up automatically.
- **CORS & security:** Keep the same `moz-extension://` origin allowlist on
  the local HTTP server so arbitrary mobile websites cannot call
  `localhost:7860`.
- **iOS caveat:** iOS suspends background apps within ~30s, so a background
  localhost server does not stay alive behind Safari. On iOS, `000086` remains
  Share-to-Listen (or a Safari App Extension sharing an App Group in `000084`).

---

## 5. Recommendation & Revisit Triggers

1. **Now:** **No-Go** on standalone `gecko_android`. Do **not** publish a
   broken or system-voice-only Android build to AMO.
2. **Primary mobile path (`000086`):** Build **Kuzgun Mobile** (Flutter +
   `sherpa-onnx` INT8 Kokoro) with both Share-to-Listen and an optional
   Android **Companion Server (`127.0.0.1:7860`)** foreground service. Once
   that exists, revisit `gecko_android` together with the mobile toolbar and
   popup activation work so Firefox for Android users get full live word-exact
   highlighting on the live page.
3. **Standalone browser-only revisit trigger:** Only reconsider standalone
   Firefox Android (no companion app) once Mozilla ships WebGPU enabled by
   default on Firefox for Android Stable and quantized (`q8`) WebGPU works
   cleanly within Android LMK limits.
4. **Immediate desktop takeaway:** Guarding `chrome.contextMenus` /
   `chrome.commands` and adding a **"Read this page"** button to `popup.html`
   immediately improves **Microsoft Edge** (where `Ctrl+Shift+U` is unbound)
   and prepares the mobile activation path in advance.
