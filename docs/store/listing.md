# Store Listing & Reviewer Kit (Chrome Web Store + Firefox AMO + Microsoft Edge Add-ons)

Copy-paste-ready submission metadata, privacy declarations, permission
justifications, and release decisions for `todo/000027` and `todo/000083`.

---

## Release Decision

- **First release visibility:** **Unlisted** on Chrome Web Store and Firefox
  Add-ons (AMO), and **Hidden** on Microsoft Edge Add-ons (decided 2026-11-26 in
  `000024`), so early testers can install by direct link while the install
  experience settles, before switching to Public.
- **Privacy Policy URL:** `https://www.umutakin.com/products/kuzgun/privacy/`
  *(Hosted on `umutakin.com` via Cloudflare Pages.)*
- **Homepage URL:** `https://www.umutakin.com/products/kuzgun/`
- **Source Repository:** `https://github.com/umutakin-dev/kuzgun`
- **Support / Issue URL:** `https://github.com/umutakin-dev/kuzgun/issues`
- **Category:** Accessibility (Chrome Web Store) / Appearance &amp; Accessibility
  or Language Support (Firefox AMO)
- **Language:** English (with multi-language Kokoro voices supported)

---

## Store Listing Copy

### Name
`Kuzgun — Local Neural Read Aloud`

### Short Description / Summary (Chrome limit: 132 chars)
> Read web pages aloud with local neural Kokoro TTS and live sentence &amp; word highlighting — private, free, and runs on your machine.

*(130 characters; Chrome Web Store limit is 132.)*

### Detailed Description

```text
Kuzgun (Turkish for raven) turns any web page or selected passage into natural neural speech with live sentence and word-level highlighting — running completely locally on your own machine.

No cloud accounts, no subscriptions, no text sent to remote servers.

TWO LOCAL ENGINES — CHOOSE WHAT FITS YOU

1. Built-in Browser Engine (default — zero setup)
• Works out of the box inside Chrome via WebGPU (downloads the 310 MB Kokoro voice model once and caches it locally).
• 28 natural English voices (American & British).
• Sentence-exact highlighting with estimated word-level tracking.

2. Optional Companion Local Server (Windows, macOS, Linux)
• Works on any machine, including browsers or OSes without WebGPU.
• 54 voices across 9 languages & accents (US/UK English, Spanish, French, Italian, Brazilian Portuguese, Hindi, Japanese, Mandarin Chinese).
• Exact token-aligned word highlighting and faster native GPU acceleration (CUDA / Apple Silicon MPS) or CPU.
• Higher-accuracy pronunciation dictionary (Misaki G2P).

KEY FEATURES
• Live highlighting without touching page layout — powered by the CSS Custom Highlight API.
• Floating playback toolbar — play/pause, previous/next paragraph, clickable progress bar with time remaining, and real-time speed control (0.5x–3x).
• Keyboard & screen-reader friendly — toggle with Ctrl+Shift+U (Cmd+Shift+U on macOS), right-click any text and choose "Read with Kuzgun", or select text to jump straight there.
• Smart page reading — skips navigation, sidebars, and code blocks, and reads units, data sizes, currency, acronyms, and Roman numerals naturally.

PRIVACY
Your page text never leaves your machine. The built-in engine runs locally on WebGPU, and the optional companion server runs strictly on localhost. No analytics, no accounts, no telemetry.

OPEN SOURCE & SUPPORT
Product page: https://www.umutakin.com/products/kuzgun/
Source code, optional local server installers, and issue tracker:
https://github.com/umutakin-dev/kuzgun
```

---

## Chrome Web Store — Single Purpose & Permission Justifications

### Single Purpose Statement
> Kuzgun has a single purpose: to extract text from the active web page when invoked by the user and read it aloud locally with synchronized sentence and word highlighting.

### Permission Justifications

| Permission | Justification (paste into CWS Privacy tab) |
|---|---|
| **`activeTab`** | Grants temporary access to the active tab only when the user deliberately invokes Kuzgun (by clicking the extension icon, selecting the context menu item, or pressing the keyboard shortcut). This avoids requesting broad `<all_urls>` access. |
| **`scripting`** | Injects the reading toolbar, text extractor, and CSS Custom Highlight controller on demand into the active tab when the user starts reading. No content scripts are injected automatically on page load. |
| **`contextMenus`** | Adds a "Read with Kuzgun" item to the browser right-click menu so users can start reading a page or a selected passage directly from the context menu. |
| **`storage`** | Stores user preferences locally in the browser (selected voice, playback speed, engine mode, local server URL, reading options, and a bounded local-only debug log) and persists active playback state across MV3 service worker restarts via `storage.session`. |
| **`offscreen`** *(Chrome only)* | Creates an offscreen document (`AUDIO_PLAYBACK` + `BLOBS`) to play synthesized WAV audio via `<audio>` and run the in-browser WebGPU Kokoro engine, since MV3 service workers cannot play audio or host WebGPU playback lifecycles directly. |
| **Host permission: `http://localhost:7860/*`** | Allows the extension to check health and send synthesis requests to the user's optional local Kokoro TTS server (`kuzgun-server`) running on their own machine (`localhost:7860`). No remote hosts are requested. |
| **Optional host permissions: `http://localhost/*`, `http://127.0.0.1/*`** | Requested at runtime only if the user configures a custom localhost port or `127.0.0.1` URL for their local TTS server in the popup settings. |

### Remote Code Declaration (Chrome Web Store)
- **Are you using remote code?** **No.**
- **Explanation (if prompted):** All JavaScript and WebAssembly (`extension/engine/engine.js` and `extension/engine/ort/*.wasm`, built via `npm run build`) are bundled directly inside the extension package. No scripts or WASM are loaded from any CDN. On first use of the in-browser engine, only static binary neural-network model weights and voice embeddings (non-executable data) are fetched from `models.umutakin.com` and cached locally.

### Data Usage Disclosures (Chrome Web Store)
- Kuzgun does **not** collect or transmit any user data.
- Leave all user-data collection checkboxes **unchecked**, and certify all three Limited Use / compliance boxes.

---

## Firefox Add-ons (AMO) — Reviewer Notes & Build Verification

Paste into the **Notes to Reviewer** field when uploading `dist/kuzgun-firefox-0.1.0.zip` alongside the source archive:

```text
Kuzgun is built from open-source code with a reproducible build step for its bundled in-browser TTS engine (`extension/engine/`, built from `engine/` using esbuild + kokoro-js + onnxruntime-web).

To reproduce the exact Firefox package from source:
1. Node.js 22+ and npm are required.
2. Run:
     npm ci
     npm run package
3. The resulting Firefox package is written to:
     dist/firefox/ (unpacked) and dist/kuzgun-firefox-0.1.0.zip

Notes:
- Minimum Firefox version is 140.0 because live sentence/word highlighting uses the CSS Custom Highlight API.
- Content scripts are injected strictly on demand via `activeTab` + `scripting` when the user invokes the extension (toolbar button, context menu, or Ctrl+Shift+U).
- `wasm-unsafe-eval` in content_security_policy is used solely for the bundled `onnxruntime-web` WASM runtime inside `extension/engine/ort/`.
- No remote code is executed; only static Kokoro model weight files are downloaded from models.umutakin.com on first use of the in-browser WebGPU engine.
- `http://localhost:7860/*` communicates exclusively with an optional local TTS server on the user's own machine.
```

---

## Microsoft Edge Add-ons (Partner Center)

Full copy-paste-ready fields, description, and certification notes live in
`docs/store/edge-fields.txt`.

- **Package:** `dist/kuzgun-chrome-0.1.0.zip` (same MV3 Chromium zip as Chrome Web Store).
- **Visibility:** **Hidden** (matches Unlisted on CWS/AMO for v0.1.0).
- **Keyboard shortcut note:** Microsoft Edge reserves `Ctrl+Shift+U` (and `Cmd+Shift+U` on macOS) for its built-in Read Aloud feature, so Edge leaves `toggle-kuzgun` unbound on install. The popup detects this via `chrome.commands.getAll()` and prompts the user to choose a shortcut in extension shortcut settings (`edge://extensions/shortcuts`), and users can always start reading via right-click → **Read with Kuzgun**. The Edge store description and certification notes call this out explicitly so reviewers and users know what to expect.

---

## Store Graphic Assets (`docs/store/assets/`)

All assets can be regenerated with `node docs/store/capture-assets.mjs` (requires `npm run build` and Playwright Chromium):

| File | Dimensions | Purpose |
|---|---|---|
| `edge-logo-300.png` | `300 × 300` | Microsoft Edge Add-ons square store logo |
| `screenshot-1-reading.png` | `1280 × 800` | Live article reading with sentence & word highlighting and floating playback toolbar |
| `screenshot-2-dark-mode.png` | `1280 × 800` | Dark-theme article reading with expanded playback controls & progress bar |
| `screenshot-3-popup.png` | `1280 × 800` | Extension settings popup (voice picker, preview, engine mode, server status) over an article |
| `promo-tile-small.png` | `440 × 280` | Chrome Web Store / Edge Add-ons small promotional tile |
| `promo-tile-marquee.png` | `1400 × 560` | Chrome Web Store / Edge Add-ons marquee promotional tile |
