# Kuzgun

Browser extension for Chrome, Edge, Firefox, and other Chromium browsers that reads web pages aloud locally with Kokoro TTS, highlighting as it goes.

## Install

- **[Chrome Web Store](https://chromewebstore.google.com/detail/kuzgun/imeleegjceehiknmoadfhlmkabfjnnng)** *(Chrome, Brave, Opera, and other Chromium browsers)*
- **[Firefox Add-ons](https://addons.mozilla.org/addon/kuzgun/)** *(Firefox 140+)*
- **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/kuzgun/pjfapfjhjihgppoininomikpmehpjedm)**
- **Optional Local Server Installers:** [GitHub Releases](https://github.com/umutakin-dev/kuzgun/releases) *(Windows, macOS, and Linux — experimental)* · [Product page](https://www.umutakin.com/products/kuzgun/)

## Two engines

| | In the browser | Local server |
|---|---|---|
| Install | nothing; a ~310MB model downloads once, on first use | one `uv` command; it then starts at login |
| Needs | WebGPU | the server installed |
| Speed | ~4x realtime after a few seconds of warm-up | 16–80x realtime |
| Highlighting | exact per sentence; words estimated within it | exact per word |

By default Kuzgun uses the server when it is running and the browser
otherwise, so it works with nothing installed and gets better when the server
is started. The popup's **Engine** setting can pin either one.

Without WebGPU, the browser engine is not offered: its CPU fallback runs at
0.5–0.8x realtime, slower than listening (measured in `spikes/browser-kokoro`).
Such a browser reads with its own built-in voice instead, unless the server is
running, and switches to Kokoro at the next sentence once it is.

## Features

- High-quality text-to-speech via Kokoro, in the browser on the GPU or on a local server
- Word and sentence-level highlighting using CSS Custom Highlight API
- Built-in local PDF reader (bundled PDF.js, no CDN): invoke Kuzgun on any web PDF or click **Open PDF** in the popup to drop a local file, with multi-column reading order, running header/footer skipping, de-hyphenation, live highlighting, and position resume
- Reads the page itself, by its structure: articles, docs and discussion threads, with menus, sidebars, footers, code listings and hidden text left out
- Toolbar with play/pause, prev/next paragraph, speed control, and a progress bar showing what has been synthesized, and the listening time left at the current speed with the percent read; click or drag it, or use the arrow keys, to jump to a paragraph
- Optional Web Speech API fallback when the server is unavailable (off by default; always on in a browser without WebGPU)
- Auto-reconnect when server comes back online
- Reads one tab at a time: starting in another tab moves reading there, and the first tab says so
- Right-click context menu and keyboard shortcut (Ctrl+Shift+U; on a Mac ⌘⇧U in Chrome, ⌃⇧U in Firefox; in Microsoft Edge, bind any shortcut at `edge://extensions/shortcuts` since Edge reserves Ctrl+Shift+U for its built-in Read Aloud)

## Prerequisites

For the extension:

- Node.js 22+, to build the browser engine (`npm install`, `npm run build`)
- Firefox 140+, or Chrome / a Chromium-based browser

For the optional server:

- [uv](https://docs.astral.sh/uv/getting-started/installation/), which fetches
  Python 3.10+ itself if there is none
- An NVIDIA GPU with CUDA, or an Apple Silicon Mac (recommended) — falls back to CPU automatically

espeak-ng, which Kokoro uses for pronunciation, comes with the server's
dependencies; nothing else needs installing.

## Setup

### TTS Server

#### Desktop installers (no terminal required)

Pre-built per-user installers are published on [GitHub Releases](https://github.com/umutakin-dev/kuzgun/releases) (and can also be built on demand via the **Build and release installers** workflow):

- **Windows:** `KuzgunServer-Setup-<version>.exe` — click-through per-user wizard (no admin prompt), with optional Japanese/Chinese, CPU-only, and start-at-login checkboxes, and clean removal from Windows **Installed apps**.
- **macOS:** `KuzgunServer-<version>.pkg` — per-user installer into `~/Library/Application Support/KuzgunServer` (with optional start-at-login in Customize and a double-clickable `uninstall.command` helper).
- **Linux (experimental):** `KuzgunServer-<version>-x86_64.AppImage` — double-click for a guided menu (via `zenity`/`kdialog`) or run from a terminal with `--cpu`, `--all-languages`, `--no-service`, or `--uninstall`. *(Built in CI; not yet manually verified on a real Linux desktop — see `install.sh` below if you prefer the CLI installer.)*

*(Installers are currently unsigned, so Windows SmartScreen / macOS Gatekeeper may ask you to confirm on first run.)*

#### One-line command-line install

Install it once with a single command (installs `uv` if needed, installs the server, registers it to start at every login, and starts it now):

**macOS / Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/umutakin-dev/kuzgun/main/scripts/install.sh | sh
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/umutakin-dev/kuzgun/main/scripts/install.ps1 | iex
```

Optional flags (pass after `sh -s --` on macOS/Linux, or set `KUZGUN_ALL_LANGUAGES=1` / `KUZGUN_CPU=1` / `KUZGUN_NO_SERVICE=1` / `KUZGUN_UNINSTALL=1` in the environment before running):
- `--all-languages` / `-AllLanguages` — include Japanese and Mandarin Chinese G2P packages
- `--cpu` / `-Cpu` — install the smaller CPU-only PyTorch wheel instead of CUDA
- `--no-service` / `-NoService` — install the CLI without registering the start-at-login service
- `--uninstall` / `-Uninstall` — stop and remove the login service and uninstall `kuzgun-server`

Or, if you already have `uv` and prefer to run the two steps directly:

```bash
uv tool install "git+https://github.com/umutakin-dev/kuzgun#subdirectory=server"
kuzgun-server install-service
```

That registers a per-user login service (a launchd agent on macOS, a systemd
user unit on Linux, a `Run` entry on Windows) and starts the server now on
`http://localhost:7860`. Nothing needs admin rights, and there is no terminal
to keep open. It loads the Kokoro model on the first reading, not at login, so
the first sentence of the day takes a few seconds longer and an unused server
costs little. The first reading ever also downloads the model (~350MB).

Logs go to `~/Library/Logs/kuzgun-server.log` on macOS,
`journalctl --user -u kuzgun-server` on Linux, and
`%LOCALAPPDATA%\kuzgun-server\server.log` on Windows.

```bash
kuzgun-server status              # check whether the login service and server are up
kuzgun-server uninstall-service   # stop starting it at login (and stop the running server)
uv tool upgrade kuzgun-server     # update; the login service keeps working
uv tool uninstall kuzgun-server   # remove it (uninstall the service first)
kuzgun-server                     # or just run it in a terminal instead
```

If the toolbar was already waiting when the server came up, reading resumes
by itself within two seconds.

For working on the server itself, run it from the checkout:

```bash
cd server
uv sync
uv run uvicorn tts_server.main:app --port 7860
```

#### GPU and CPU

`uv sync` installs a CUDA build of torch on Windows and Linux (~2.6GB, pulled
from PyTorch's own index — PyPI only carries the CPU-only wheel). macOS keeps
resolving from PyPI, whose wheel already reaches the Apple GPU through MPS.

The engine tries CUDA, then MPS, then the CPU. A CUDA wheel with no usable GPU
simply reports `cuda.is_available() == False` and the engine runs on CPU. The
device is chosen at startup and logged, along with why it ended up on CPU:

```
Using device: cuda (NVIDIA GeForce RTX 4070 Ti SUPER)
Using device: mps (Apple GPU)
Using device: cpu — torch has CUDA 12.8 support but found no usable GPU.
Using device: cpu — this torch is a CPU-only build (2.10.0+cpu), so any GPU
                    on this machine is invisible to it.
```

That last line means the wrong wheel is installed, not that the machine lacks a
GPU. Re-run `uv sync` in `server/` (or `uv tool install --reinstall` for the
installed server). On a Mac, CPU lines give Mac advice instead.

On MPS the first chunk after a fresh install compiles Metal kernels, so the
server synthesizes one word when it builds the pipeline. Metal also compiles
once for each new chunk length and caches the result on disk. A new length runs
at about CPU speed (10–13x realtime on an M-series MacBook) and a cached one at
about 20x, so MPS gets faster the more you read.

For a deliberately CPU-only install:

```bash
uv sync --index pytorch-cpu=https://download.pytorch.org/whl/cpu
```

#### Languages and G2P dependencies

The in-browser WebGPU engine (`kokoro-js`) currently ships English voices (`en-us` and `en-gb`). The local server supports all 9 Kokoro v1.0 languages and automatically follows the page's `<html lang>` (or detected language), with a manual Language override in the extension popup:

- **Out of the box** (via bundled `espeakng-loader`): American English (`a`), British English (`b`), Spanish (`e`), French (`f`), Hindi (`h`), Italian (`i`), and Brazilian Portuguese (`p`).
- **Optional G2P extras** for Japanese (`j`, `misaki[ja]`) and Mandarin Chinese (`z`, `misaki[zh]`):

```bash
# Installed server tool:
uv tool install "./server[all-languages]"   # or "./server[ja]" / "./server[zh]"

# Development checkout:
uv sync --directory server --extra all-languages
```

#### Logging

`KUZGUN_LOG_LEVEL` controls verbosity (default `INFO`):

```bash
KUZGUN_LOG_LEVEL=DEBUG uv run uvicorn tts_server.main:app --port 7860
```

`INFO` logs one line per synthesis with device, timing and realtime factor, one
per response, and a warning when fewer than 90% of Kokoro's tokens could be
located in the request text — that rate is the best predictor of word
highlighting drifting, since every unaligned token is a word the extension has
to estimate a position for.

`DEBUG` adds per-chunk timing and the full list of unaligned tokens.

Model-download HTTP traffic is suppressed at every level, since it dumps full
headers per file and buries the output you turned `DEBUG` on to read. Set
`KUZGUN_LOG_HTTP=1` on the rare occasion the wire traffic is the problem.

#### Allowed origins

The server only accepts cross-origin requests from extension origins
(`chrome-extension://` and Firefox's `moz-extension://`), so
an arbitrary website you happen to be browsing cannot drive your GPU. The
extension's own requests are unaffected — a host it holds a permission for is
not a cross-origin request at all.

To point another client at it:

| Variable | Default | Purpose |
|----------|---------|---------|
| `KUZGUN_ALLOWED_ORIGINS` | *(empty)* | Comma-separated list of exact origins to allow |
| `KUZGUN_ALLOWED_ORIGIN_REGEX` | any Chrome extension ID or Firefox extension UUID | Origin pattern to allow |

### Building the extension

The browser engine is bundled, since MV3 extensions may not load code from a
CDN. Build it once, and again after pulling engine changes:

```bash
npm install
npm run build        # → extension/engine/, then dist/chrome/ and dist/firefox/
npm run package      # the same, plus dist/kuzgun-{chrome,firefox}-<version>.zip
```

`extension/manifest.json` serves both browsers, so `extension/` loads unpacked
in either while you work on it, with one harmless warning each: Firefox does
not know the `"offscreen"` permission, and Chrome lists "'background.scripts'
requires manifest version of 2 or lower" under the extension's Errors. The
build writes a copy per browser into `dist/` with only that browser's keys, and
that copy is what the store gets. Load it to test a release; it needs
`npm run build` again after every change.

The zips are what you upload to the Chrome Web Store and addons.mozilla.org.
The Firefox one bundles minified code (the engine), so Mozilla also asks for
the source: a zip of this repository and the build steps above.

Without `extension/engine/` the extension still loads and the server engine
still works; the browser engine reports that it is not built. The `dist/`
build refuses to run without it.

### Firefox Extension

1. Open `about:debugging#/runtime/this-firefox`
2. Click "Load Temporary Add-on…"
3. Select `manifest.json` in `dist/firefox/` (or in `extension/` while
   developing)
4. Open `about:addons`, choose Kuzgun > **Permissions**, and make sure
   access to `localhost:7860` is allowed

A temporary add-on is removed when Firefox closes. Release Firefox only keeps
add-ons that Mozilla has signed, so a permanent install needs either a signed
build or Firefox Developer Edition / Nightly with
`xpinstall.signatures.required` set to `false`.

In Firefox the shortcut can be changed under `about:addons` > gear menu >
**Manage Extension Shortcuts**.

### Chrome / Edge / Brave (Chromium) Extension

1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`)
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the `dist/chrome/` directory (or `extension/` while developing)
5. The extension icon should appear in the toolbar

In Microsoft Edge, `Ctrl+Shift+U` is reserved by Edge's built-in Read Aloud feature, so Edge leaves Kuzgun's shortcut unbound on install. You can start reading by clicking the Kuzgun toolbar icon → **Read this page**, via right-click → **Read with Kuzgun**, or by binding any custom shortcut at `edge://extensions/shortcuts`.

### macOS Safari Extension

Requires macOS with Safari (WebGPU enabled in Safari 26+) and Xcode installed:

```bash
# Local ad-hoc signed build ($0, requires Safari Developer -> Allow unsigned extensions):
npm run build:safari

# Or signed with your Apple Developer Team ID (persists across Safari restarts):
DEVELOPMENT_TEAM=YOUR_TEAM_ID npm run build:safari
```

1. Open `dist/safari-app/Kuzgun.app` and click **Quit and Open Safari Extensions Preferences…**
2. Enable **Kuzgun** in **Safari → Settings → Extensions** (for an unsigned local build, first enable **Settings → Advanced → Show features for web developers** and **Developer → Allow unsigned extensions**)
3. Open any web article and start Kuzgun by clicking the Kuzgun toolbar icon → **Read this page**, via **⌘⇧U** (customizable under Safari → Settings → Extensions → Kuzgun → Shortcuts), or via right-click → **Read with Kuzgun**. If Safari holds autoplay on the first read, click **Play** (or press **Space**) once to unlock audio.

## Usage

1. Optionally, start the TTS server
2. Navigate to any article or web page
3. Click the Kuzgun toolbar icon → **Read this page**, press **Ctrl+Shift+U** (on a Mac, **⌘⇧U** in Chrome and **⌃⇧U** in Firefox), or right-click > "Read with Kuzgun"
4. The toolbar appears at the top with playback controls
5. Words highlight as they are spoken
6. Select text anywhere in what is being read to jump to that sentence. While
   paused, reading stays paused there until you press Play. The popup can turn
   this off.

The first read on the browser engine downloads the model (~310MB) and says so
in the toolbar. Every later load comes from the browser's cache, followed by a
few seconds of GPU warm-up.

### Controls

| Control | Action |
|---------|--------|
| Ctrl+Shift+U (Mac: ⌘⇧U in Chrome, ⌃⇧U in Firefox) | Toggle Kuzgun; the popup shows the shortcut actually bound |
| Play/Pause button | Pause or resume playback |
| Prev/Next buttons | Jump between paragraphs |
| Speed slider | Adjust playback speed (0.5x - 3.0x) |
| Stop/Close | Stop reading and remove toolbar |

The toolbar takes keyboard focus when it opens, and while focus is in it:

| Key | Action |
|-----|--------|
| Space | Pause or resume, whichever control has focus (Enter presses the focused button) |
| ← / → | Previous / next paragraph (on the speed slider they change the speed) |
| + / - | Speed up / slow down by 0.1x |
| Escape | Stop reading and close the toolbar; focus goes back where it was |
| Tab | Move between the controls, or out into the page |

On the page itself these keys keep their usual meaning, so Space and the
arrows still scroll. A screen reader hears the toolbar as a "Kuzgun"
region, and is told when reading pauses or resumes, when the speed changes, and
when the Kokoro engine goes away or comes back, but never the time left, which
would talk over the reading.

### Settings (Popup)

Click the extension icon to access:
- **Engine**: Automatic (default), this browser, or the local server only
- **Voice**: Select from available Kokoro voices
- **Speed**: Default playback speed
- **Server URL**: TTS server address (default: `http://localhost:7860`)
- **Read citation markers**: Off by default, so Wikipedia-style `[7]` and
  `[citation needed]`, and footnote links like `¹`, are skipped
- **Fall back to browser speech**: Off by default

"Browser speech" here is the browser's built-in voice (the Web Speech API), not
the browser Kokoro engine. With fallback off, an unreachable engine never
produces browser speech. The toolbar shows a red **Server down** indicator
(or **No engine**, when the browser cannot run Kokoro either) and waits, resuming from the
paragraph it stopped at as soon as the server answers — pressing Play retries
immediately rather than waiting for the next poll. Turn it on if you would
rather hear the browser's built-in voice than nothing.

Only the default `http://localhost:7860` is granted in the manifest. Saving a
different **localhost** port prompts for permission to reach it.

Anything other than localhost has to be allowed by hand, under **Details > Site
access** in `chrome://extensions`. That is deliberate: listing every host as an
optional permission puts Kuzgun under "Access requested" on every site you
visit, which is precisely the broad claim the on-demand injection removed.

Audio is always synthesized at 1.0x and sped up during playback, so the speed
slider applies instantly and does not invalidate already-fetched paragraphs.

## Tests

```bash
npm install                        # once, for jsdom and playwright
npm test                           # extension unit + Chrome/Firefox integration tests (no browser needed)

npx playwright install chromium    # once, for real-Chrome E2E
npm run build                      # writes dist/chrome/ and dist/firefox/
npm run test:e2e:chrome            # real-Chrome E2E against a local mock TTS server on :7860
npm run test:e2e:edge              # real-Edge E2E against dist/chrome/
npm run test:e2e:brave             # real-Brave E2E against dist/chrome/
npm run test:e2e:firefox           # real-Firefox E2E against dist/firefox/ (needs Firefox 140+)
npm run test:e2e                   # Chrome, Edge, Brave, and Firefox E2E suites

uv sync --directory server
uv run --directory server pytest
```

The extension suite covers `extension/lib/textkit.js` — extraction from the
page (checked against saved Hacker News, Wikipedia, MDN, Go blog and Wikinews
pages in `tests/fixtures/pages`), sentence splitting, the text index, word spans — and `extension/lib/record.js`,
the order a page is synthesized in and the cap on the audio it keeps. It also
covers the manifest, the injection flow in `background.js`, reading in a page
(`content.js`), and the preload handshake in `offscreen.js`. The server suite
covers token alignment, the CORS policy and the choice of compute device.

Neither needs a GPU and the Python tests do not import torch: everything they
touch lives in `alignment.py` and `device.py`, which are deliberately kept
clear of it (`device.py` takes torch as an argument). So the
server suite also runs without installing the project at all:

```bash
uv run --directory server --no-project \
  --with pytest --with httpx --with starlette pytest
```

All suites run on push and pull request via `.github/workflows/test.yml` across
Linux, Windows, and macOS: extension unit/integration + install-script tests,
Python server + OS service tests, and all 12 OS × browser real-browser E2E jobs
(`dist/chrome/` on Playwright Chromium, Microsoft Edge, and Brave, plus
`dist/firefox/` on Selenium Firefox, covering MV3 injection, offscreen/single-page
WAV playback, CSS Custom Highlight API, toolbar controls, popup settings, 2s server
pickup, reload resume, and no-WebGPU fallback — with no GPU or 310MB model download
needed).

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/health` | GET | Server health check |
| `/api/tts` | POST | Generate WAV audio |
| `/api/tts-with-timestamps` | POST | Generate audio with word timestamps |
| `/api/voices` | GET | List available voices |

## Architecture

One `extension/` folder serves both browsers. They differ only in where the
background code and the audio player run:

| | Chrome | Firefox |
|---|---|---|
| Background | service worker (`background.service_worker`) | event page (`background.scripts`) |
| Audio player | offscreen document (`offscreen.html`) | the background page itself, since Firefox has no offscreen API |

Each browser ignores the other's manifest key. In Firefox `offscreen.js` is
loaded into the background page ahead of `background.js`, which then calls the
player directly: in that page `runtime.sendMessage` would never reach the
page's own listeners. The diagram shows Chrome.

```
Chrome Extension (MV3)                  Local Python Server

+----------------------+              +----------------------+
| Content Script       |              | Service Worker       |
|  injected on demand  |<------------>|  - CORS relay        |
|  - Toolbar           | chrome.runtime  - Context menu      |
|  - Text extraction   |  .sendMessage|  - Keyboard shortcut |
|  - Highlighting      |              |  - Script injection  |
+----------------------+              +-----+----------+-----+
                                             |          | fetch
                     +-----------------------+          |
                     v                                  v
         +----------------------+        +----------------------+
         | Offscreen Document   |        | FastAPI (port 7860)  |
         |  - Audio playback    |        |  - Kokoro TTS (GPU)  |
         +----------------------+        |  - Word timestamps   |
                                         +----------------------+
```

### Permissions

The content script is injected when you invoke Kuzgun rather than declared
for `<all_urls>`, so the extension does not ask for access to every site you
visit and does not load 122KB into every page for a feature that is off until
you press the shortcut. Page access comes from `activeTab`, which Chrome grants
on the action click, the context menu item, and the keyboard shortcut.

A side effect worth knowing during development: because injection happens on
invocation, tabs that were already open when you reloaded the extension work
without being reloaded themselves.
