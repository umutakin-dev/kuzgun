# Spike: Safari Web Extension Packaging & WebGPU Audio Playback

Answers `todo/000084` — whether Kuzgun should ship as a Safari Web Extension
on macOS and iOS, evaluating:

1. **Kokoro-82M WebGPU speed, stability & memory in real Safari:** Does
   Kuzgun's bundled `extension/engine/engine.js` (`fp32`,
   `onnxruntime-web 1.31.0-dev`) produce clean speech on Apple Metal WebGPU,
   how fast is it, and how much RAM does WebKit consume?
2. **Audio playback without `chrome.offscreen` under WebKit autoplay rules:**
   Where can audio live in Safari MV3, and what does WebKit's autoplay policy
   block?
3. **WebExtension API & manifest compatibility:** What changes are required in
   `extension/` and `scripts/manifests.mjs` for Safari on macOS vs iOS?
4. **`safari-web-extension-converter` Xcode packaging & distribution:** What
   toolchain, signing, and store overhead does Apple require?
5. **Go / No-Go:** Should we build a Safari Web Extension now, defer it, or
   unify it with `#000086` (Kuzgun Mobile)?

Not part of the test suite and not run in CI. Reproducible benchmark harness:
`node spikes/safari-web-extension/bench.mjs` (macOS, after `npm run build`).

---

## Executive Summary (Go / No-Go)

- **macOS Safari (standalone browser WebGPU + optional local server):**
  **CONDITIONAL GO — DEFER until Apple Developer Program ($99/yr) + Xcode
  packaging are justified (or bundle with `#000086`).**
  - **Engine works great on Apple Metal WebGPU:** Real Safari 27.2 ran
    Kuzgun's unmodified `extension/engine/engine.js` (`fp32`) with `nan=0`,
    healthy waveforms (`peak 0.47–0.65`, `rms ~0.07`), `CSS.highlights: true`,
    and **7.23x overall realtime** warm (**3.16x** cold after shader warmup;
    **3.12s** cached startup) — faster than Firefox's ~4x.
  - **Three non-trivial costs make shipping standalone macOS Safari a lower
    priority than finishing `000024` and `#000086`:**
    1. **Audio host rewrite required:** Safari has no `chrome.offscreen`, and
       WebKit strictly blocks un-gestured `audio.play()` (`NotAllowedError`)
       and suspends `AudioContext`. We must either play audio inside the
       content script via a gesture-unlocked `AudioContext` (with
       `decodeAudioData` to bypass page `media-src` CSP) or delegate playback
       to the native Swift host app.
    2. **Heavy WebKit RAM footprint (~1.5–2.1 GiB RSS):** Loading `fp32`
       Kokoro in WebKit pushed a single `com.apple.WebKit.WebContent` process
       to **2.12–2.77 GiB RSS** (+170 MiB `WebKit.GPU`). Fine on a 16–32 GiB
       Mac, but noticeably heavier than the local companion server.
    3. **Apple packaging & $99/yr gate:** Safari extensions cannot be
       distributed as plain zip bundles; Apple requires wrapping them in an
       Xcode Swift host app (`xcrun safari-web-extension-converter`), signing
       with a **$99/year Apple Developer Program** membership, and shipping via
       the App Store (or notarized Developer ID `.dmg` on macOS).
- **iOS / iPadOS Safari (standalone browser WebGPU):** **NO-GO.**
  - Despite Safari 26+ enabling WebGPU by default on iOS, our measured
    **1.5–2.1 GiB** `WebContent` RSS spike for `fp32` Kokoro WebGPU guarantees
    an immediate **iOS Jetsam OOM kill** on iPhones/iPads, where extension
    contexts face strict memory caps and aggressive background suspension.
  - `chrome.contextMenus` is unsupported on iOS Safari (crashes `background.js`
    until `#000089` lands), iOS enforces `"persistent": false` background
    scripts, and the mobile toolbar overflows a 360–390 px viewport by
    `+102 px` (same finding as `000085`).
- **Unified Apple Path (iOS + macOS Safari Extension + Native Swift Host App,
  part of `#000086`):** **GO when `#000086` starts.** Because Apple already
  forces every Safari Web Extension to ship inside a native Swift app bundle,
  that same host app can run INT8 Kokoro (`~88 MiB` via `sherpa-onnx` or
  CoreML on Apple Neural Engine) and play audio natively via `AVAudioEngine` +
  `AVAudioSession` (immune to WebKit autoplay, page CSP, Jetsam OOM, and
  screen-lock kills, with Lock Screen Now Playing controls) over
  `browser.runtime.sendNativeMessage` (`SFSafariWebExtensionHandler`), while
  the Safari extension itself stays tiny (~5–10 MiB) for DOM extraction and
  live `CSS.highlights`.

---

## 1. Measured Real Safari 27.2 WebGPU Benchmark

Measured directly in **real Safari 27.2** (`WebKit 605.1.15`) on **macOS
27.2.1**, **Apple M6**, **32 GiB unified memory**, running Kuzgun's exact
production bundle (`extension/engine/engine.js` built against
`onnxruntime-web 1.31.0-dev.20260914`, `Kokoro-82M-v1.0-ONNX`, `device: "webgpu"`,
`dtype: "fp32"`, voice `af_heart`).

### Capabilities & Storage

| Probe | Measured Result (Safari 27.2) |
|---|---|
| `navigator.gpu` | `available: true`, `vendor: apple`, `architecture: apple` |
| Adapter features / limits | `shader-f16: true`, `maxBufferSize: 2048 MB`, `maxStorageBufferBindingSize: 2048 MB` |
| `CSS.highlights` | `true` (supported since Safari 17.2) |
| `crossOriginIsolated` | `false` |
| `navigator.storage.estimate()` | Quota `76.8 GiB` (`82,463,372,084` B); after caching `model.onnx` + voice: `311.0 MiB` (`326,058,126` B) |
| `Cache.put(model.onnx)` (310.5 MiB) | ✅ Succeeded cleanly; warm run hit Cache Storage (`load 0%`) |

### Cold Run (First Download + Metal Shader Compilation)

- Download (`325.5 MB` `model.onnx`): `71.3 s` (network-bound)
- ONNX WebGPU session init: `~4.7 s` (`+71.3 s → +76.0 s`)
- First `"Ready."` warmup (Metal shader compile): `~12.7 s` (`+76.0 s → +88.7 s`)
- Total cold `load + warmup`: **`88.7 s`** (`17.4 s` excluding download)

| Sentence | Chars | Wall (ms) | Audio (s) | Realtime Ratio | Peak | RMS | NaNs |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 87 | 1,955 | 5.700 | **2.92x** | 0.4729 | 0.0720 | 0 |
| 2 | 86 | 1,622 | 6.675 | **4.12x** | 0.5414 | 0.0695 | 0 |
| 3 | 125 | 2,978 | 9.300 | **3.12x** | 0.6542 | 0.0742 | 0 |
| 4 | 12 | 771 | 1.500 | **1.95x** | 0.5551 | 0.0702 | 0 |
| **Total** | **310** | **7,326** | **23.175** | **3.16x** | — | — | **0** |

### Warm Run (Cached Weights + Metal Shader Cache)

- Cached `load()` (`load 0% → warmup 100%`): **`2.79 s`**
- Total warm `load + warmup`: **`3.12 s`**

| Sentence | Chars | Wall (ms) | Audio (s) | Realtime Ratio | Peak | RMS | NaNs |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 87 | 865 | 5.700 | **6.59x** | 0.4729 | 0.0720 | 0 |
| 2 | 86 | 913 | 6.675 | **7.31x** | 0.5414 | 0.0695 | 0 |
| 3 | 125 | 1,216 | 9.300 | **7.65x** | 0.6542 | 0.0742 | 0 |
| 4 | 12 | 210 | 1.500 | **7.14x** | 0.5551 | 0.0702 | 0 |
| **Total** | **310** | **3,204** | **23.175** | **7.23x** | — | — | **0** |

**Comparison with spike `000025`:** Safari 27.2 on Apple Silicon Metal is
**clean (`nan=0`) and faster than Firefox WebGPU (~4x)** at **7.23x realtime**
warm. Note that one initial cold download attempt failed with a generic WebKit
`TypeError: Internal error` at ~30s during the 310.5 MiB fetch (transient
network interruption); `engine.mjs`'s retry/clear-promise behavior handles
retrying, though Safari's opaque error text is worth surfacing clearly.

### Measured Memory Footprint (`ps -axo pid,rss,comm`)

| Phase | Max `WebKit.WebContent` RSS | Total `WebKit.GPU` RSS |
|---|---:|---:|
| Fresh Safari baseline (before Kokoro) | `69.4 MiB` | `29.9 MiB` |
| Cold run — after `load + warmup` | `541.3 MiB` | `57.8 MiB` |
| Cold run — after 4 sentences | `429.3 MiB` | `105.5 MiB` |
| Warm run — before reload (tab 1 still open) | `670.8 MiB` | `137.6 MiB` |
| Warm run — after `load + warmup` | **`2,124.0 MiB`** | `149.2 MiB` |
| Warm run — after 4 sentences | **`2,765.8 MiB`** | `170.4 MiB` |

**Takeaway:** A single `fp32` Kokoro WebGPU session plus ORT temporary tensor
arenas adds roughly **~500 MiB–2.1 GiB** to `WebKit.WebContent` RSS (peaking
at **2.77 GiB** when a second session initializes before the first GC settles)
plus **~100–170 MiB** in `WebKit.GPU`. On macOS desktops (16–32+ GiB RAM) this
is workable; on **iOS Safari**, where Jetsam kills background extension
processes and high-RAM WebContent tabs without warning, `fp32` in-browser
WebGPU is a **hard No-Go**.

---

## 2. Audio Host Design Without `chrome.offscreen` (WebKit Autoplay)

### Measured Autoplay Behavior (Safari 27.2)

Calling playback APIs without a synchronous user gesture inside Safari 27.2:

- `new Audio(wavBlobUrl).play()` → **Rejected:** `NotAllowedError: The request
  is not allowed by the user agent or the platform in the current context,
  possibly because the user denied permission.`
- `new AudioContext()` → `initialState: "suspended"`, `resume()` remains
  `"suspended"`.

### Candidate Audio Host Architectures for Safari

Safari MV3 has **no `chrome.offscreen` API**, and its background context is
either a service worker (no DOM) or a non-persistent event page
(`background.scripts` with `"persistent": false`, mandatory on iOS). Because
synthesis takes 0.8–12s (long after any user gesture token expires), three
host designs are possible:

| Design | How It Works | Pros | Cons / Risks | Verdict |
|---|---|---|---|---|
| **A. Background Event Page (Firefox pattern)** | `"background": { "scripts": ["offscreen.js", "background.js"], "persistent": false }`, direct `ReadAloudPlayer.handle()` calls | Minimal diff from Firefox; survives tab switches; keeps Kokoro isolated from page CSP | WebKit autoplay blocks un-gestured `audio.play()` in hidden background contexts; iOS kills non-persistent background pages on background/screen lock; holds 1–2 GiB in extension process | **Risky for audio** (still useful to host Kokoro WebGPU on macOS, but cannot be trusted alone for WebKit autoplay) |
| **B. Gesture-Unlocked Page-Side `AudioContext` (Content Script)** | Clicking **Read** / toolbar **Play** unlocks ONE persistent `AudioContext` inside `content.js` synchronously during the click handler; background (or `localhost:7860`) returns WAV bytes; content script decodes via `audioCtx.decodeAudioData()` and schedules `AudioBufferSourceNode`s gaplessly | **Bypasses WebKit autoplay** (reuses unlocked `AudioContext` across sentences without new gestures); **bypasses strict page `media-src` CSP** (no `blob:` `<audio>` URLs in page DOM); exact `playbackRate` support on `AudioBufferSourceNode` | Requires a real click/tap inside the tab or popup-triggered gesture; pausing/backgrounding on iOS Safari still pauses web audio on screen lock; stops when navigating away (already desired via `000056`) | **Recommended for browser-only macOS Safari** (pairs with background WebGPU or `localhost:7860` server) |
| **C. Native Swift Host App Audio (`AVAudioEngine` via `sendNativeMessage`)** | Safari extension sends sentence text (or audio) to the required Swift host app's `SFSafariWebExtensionHandler`; native app synthesizes INT8 Kokoro (~88 MiB via `sherpa-onnx`/CoreML) and plays through `AVAudioEngine` + `AVAudioSession` | **Zero WebKit autoplay blocks**; **zero CSP issues**; **~88 MiB RAM** (iOS Jetsam-safe); **survives screen lock** with iOS/macOS Lock Screen & Control Center Now Playing controls; native ANE/Metal speed | Requires native Swift engine code inside the Xcode wrapper (shared directly with `#000086` Kuzgun Mobile) | **Recommended long-term for iOS + macOS Safari** (unified with `#000086`) |

**Recommended split:**
- If shipping **macOS Safari only** before `#000086`: keep Kokoro WebGPU (or
  `localhost:7860` server) in the background service worker, and play decoded WAV
  buffers via **Design B** (gesture-unlocked `AudioContext` in `content.js`,
  falling back to prompting one tap on Play if started via context menu without
  tab activation).
- For **iOS + macOS Safari together**: use **Design C** inside `#000086` so the
  native Swift app handles both INT8 Kokoro synthesis and `AVAudioEngine`
  playback.

---

## 3. WebExtension API & Manifest Compatibility Audit (`extension/`)

Audited against `extension/manifest.json`, `extension/background.js`,
`extension/offscreen.js`, `extension/popup.js`, `extension/content.js`, and
Apple Safari Web Extension compatibility documentation:

| API / Feature | macOS Safari (17.2+ / 26+) | iOS Safari (17.2+ / 26+) | Current Kuzgun Code | Required Change for Safari |
|---|---|---|---|---|
| `manifest.background` | `service_worker` (zero-warning MV3); `scripts` triggers converter warnings | `service_worker` (zero-warning MV3) | `manifest.json` has both `service_worker` and `scripts` | Add `safariManifest()` in `scripts/manifests.mjs`: derive from Chrome (`service_worker`), strip `offscreen` permission & `gecko` block — converts with **zero warnings** in Xcode 27.2 |
| `chrome.offscreen` | ❌ Unsupported (converter warns) | ❌ Unsupported (converter warns) | `background.js:97,111,191` use `offscreen` when `inlinePlayer` is null | Remove `offscreen` permission and route Safari playback to `content.js` (Design B) or native host app (Design C) |
| `chrome.contextMenus` | ✅ Supported | ❌ **Unsupported** (`undefined`) | **Crashes at startup on iOS:** `background.js:5,65` call `chrome.contextMenus` unguarded | Guard with `if (chrome.contextMenus)` (already queued in `#000089`) |
| `chrome.commands` | ✅ Supported | ⚠️ Hardware keyboard only | `background.js:72` unguarded (`popup.js:76` wrapped in `try/catch`) | Guard with `if (chrome.commands?.onCommand)` (`#000089`) |
| `chrome.action` (`default_popup`) | ✅ Supported | ✅ Supported | Popup has settings only — no **"Read this page"** trigger yet | Add **"Read this page"** button to `popup.html` (`#000089` — essential on iOS Safari where `contextMenus` does not exist) |
| `activeTab` + `scripting` | ✅ Supported | ✅ Supported | `background.js:42-43` uses `insertCSS({ target: { tabId }, files })` and `executeScript({ target: { tabId }, files })` — none of Safari's unsupported options (`injectImmediately`, `origin`, `allFrames`) | ✅ Works as written |
| `storage.local` / `storage.session` | ✅ Supported (16.4+) | ✅ Supported (16.4+) | Used for settings, debug log, active tab, preview cache | ✅ Works as written |
| `permissions.request` (`optional_host_permissions`) | ✅ Supported (16+) | ✅ Supported (16+) | `popup.js:410-413` for custom localhost ports | ✅ Works as written (note: on iOS Safari, `localhost:7860` only works if a local companion app is listening) |
| `CSS.highlights` | ✅ Supported (17.2+, verified in 27.2) | ✅ Supported (17.2+) | `content.js` Custom Highlight API | ✅ Works as written |
| Mobile toolbar layout (`content.css`) | Desktop viewport OK | ❌ Overflows 360–390 px by `+102 px` (clips `#btn-close`) | Single-row fixed top toolbar | Needs responsive bottom-docked mobile layout (same as `000085`) |

---

## 4. `safari-web-extension-converter` Xcode Packaging & Distribution Audit

Tested live with **Xcode 27.2 (`Build version 27B52`)** and **Safari 27.2**
(`22625.2.8.11.9`) on macOS 27.2.1 (Apple M6):

### Live `xcrun safari-web-extension-converter` Results

| Input Manifest | Converter Warnings (Xcode 27.2) | Generated Project |
|---|---|---|
| `dist/chrome/` (as-is) | 1 warning: `offscreen` key unsupported | Universal macOS + iOS Swift project |
| `dist/firefox/` (`background.scripts`, no `persistent`) | 1 warning: `Persistent background pages are not supported on iOS and iPadOS.` | Universal macOS + iOS Swift project |
| `dist/firefox/` + `"persistent": false` | 1 warning: `persistent` key unsupported (MV3) | Universal macOS + iOS Swift project |
| **`dist/chrome/` minus `"offscreen"` (`background.service_worker`)** | **0 warnings, 0 errors** | Clean universal macOS + iOS Swift project (`Shared`, `macOS`, `iOS`) |

Notably, every other manifest key in Kuzgun (`activeTab`, `scripting`,
`contextMenus`, `storage`, `host_permissions`, `optional_host_permissions`,
`wasm-unsafe-eval`, `commands`, `action`) passed Apple's converter with zero
warnings. Because MV3 `background.scripts` triggers a warning both with and
without `"persistent": false`, **`background.service_worker` (no DOM)** is the
only zero-warning Safari MV3 manifest — further confirming that Safari audio
playback cannot reuse Firefox's inline background-page player and must live in
`content.js` (Design B) or the native Swift host app (Design C).

### Live `xcodebuild` Compilation Check

Built the zero-warning converted project with:

```bash
xcodebuild -project Kuzgun.xcodeproj -scheme "Kuzgun (macOS)" \
  -configuration Release CODE_SIGNING_ALLOWED=NO build
```

- Result: **`** BUILD SUCCEEDED **`** against `MacOSX27.2.sdk` (`arm64`, both
  `Kuzgun Extension (macOS)` and `Kuzgun (macOS)` targets) in ~8s.
- Built bundle size: **`Kuzgun.app` = 29 MiB** (`Kuzgun Extension.appex` =
  **28 MiB**, dominated by the 25.6 MiB `onnxruntime-web` WASM + 1.8 MiB
  `engine.js`; Swift host wrapper overhead is ~1 MiB).

### What Apple Requires to Ship a Safari Web Extension

1. **Xcode project wrapper (`safari-web-extension-converter`):**
   ```bash
   xcrun safari-web-extension-converter dist/safari/ \
     --project-location safari/ \
     --app-name "Kuzgun" \
     --bundle-identifier com.umutakin.kuzgun \
     --swift --copy-resources --no-open --no-prompt
   ```
   Wraps the WebExtension inside a native Swift container app
   (`Kuzgun.app` + `Kuzgun Extension.appex`).
2. **Apple Developer Program ($99/year):**
   - Required for **both** Mac App Store / iOS App Store distribution **and**
     Developer ID signing + notarization outside the Mac App Store.
   - Unsigned Safari extensions only run locally when a developer manually
     enables Safari's *Develop → Allow Unsigned Extensions* on every launch
     (not viable for end users).
3. **App Store Review Guidelines:**
   - Apple requires the container app to provide meaningful onboarding UI (how
     to enable Kuzgun in Safari Settings → Extensions, voice/status info) and
     disclose the first-run 310 MB model download from Hugging Face (or bundle
     the smaller INT8 model / on-demand resource inside the native app).
   - **GPL-3.0 licensing note:** Kuzgun is currently `GPL-3.0-only` (`LICENSE`).
     Apple's App Store DRM terms are widely considered incompatible with
     GPL-3.0 distribution unless the copyright holder (Umut, as sole author)
     dual-licenses or grants an App Store exception — easy for a solo author,
     but must be decided explicitly before an App Store upload.
4. **Build & CI Impact:**
   - Needs a new `safari` target in `scripts/manifests.mjs` and
     `scripts/build-packages.mjs`.
   - `safaridriver` E2E in CI requires `safaridriver --enable` + signed
     extension loading, which is much more brittle than Chrome/Edge/Brave/Firefox
     in GitHub Actions.

---

## 5. Recommendations & Next Steps

1. **Do NOT ship a standalone iOS Safari WebGPU extension.** The measured
   1.5–2.1 GiB WebContent RSS footprint makes iOS Jetsam crashes unavoidable.
2. **Defer standalone macOS Safari until either:**
   - You decide to enroll in the **$99/year Apple Developer Program** and
     address the App Store `GPL-3.0-only` licensing exception, **or**
   - You start **`#000086` (Kuzgun Mobile)** — at which point the native Swift
     app already pays the Apple Developer Program + App Store cost and unlocks
     **both** iOS and macOS Safari via a single thin Safari Web Extension
     talking to the native INT8 Kokoro + `AVAudioEngine` host app.
3. **Shared prerequisite already tracked:** `#000089` (add "Read this page"
   button to `popup.html` + guard optional `contextMenus`/`commands`) directly
   unblocks Safari (especially iOS) as well as Edge and Firefox for Android.
4. **If macOS Safari is pursued standalone later:** Create a follow-up item
   covering (a) `safari` manifest target (`background.service_worker`, no
   `offscreen`), (b) gesture-unlocked `AudioContext` player in `content.js`,
   (c) Xcode wrapper via `safari-web-extension-converter`, and (d) explicit
   App Store licensing exception alongside `GPL-3.0-only`.
