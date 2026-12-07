**Kuzgun** *(Turkish for raven)* turns any web page or selected passage into natural speech with live sentence and word-level highlighting - running completely locally on your own machine.

No cloud accounts, no subscriptions, no text sent to remote servers.

**Two Local Engines - Choose What Fits You**

1. **Built-in Browser Engine (default - zero setup)**
   * Works out of the box inside Firefox via WebGPU (downloads the 310 MB Kokoro voice model once and caches it locally).
   * 28 natural English voices (American & British).
   * Sentence-exact highlighting with estimated word-level tracking.

2. **Optional Companion Local Server (Windows, macOS, Linux)**
   * Works on any machine, including browsers or OSes without WebGPU.
   * 54 voices across 9 languages & accents (US/UK English, Spanish, French, Italian, Brazilian Portuguese, Hindi, Japanese, Mandarin Chinese).
   * Exact token-aligned word highlighting and faster native GPU acceleration (CUDA / Apple Silicon MPS) or CPU.
   * Higher-accuracy pronunciation dictionary (Misaki G2P).

**Key Features**
* **Live highlighting without touching page layout** - powered by the CSS Custom Highlight API.
* **Floating playback toolbar** - play/pause, previous/next paragraph, clickable progress bar with time remaining, and real-time speed control (`0.5x` to `3x`).
* **Keyboard & screen-reader friendly** - toggle with `Ctrl+Shift+U`, right-click any text and choose *Read with Kuzgun*, or select text to jump straight there.
* **Smart page reading** - skips navigation, sidebars, and code blocks, and reads units, data sizes, currency, acronyms, and Roman numerals naturally.

**Privacy**
Your page text never leaves your machine. The built-in engine runs locally on WebGPU, and the optional companion server runs strictly on `localhost`. No analytics, no accounts, no telemetry.

**Open Source & Support**
* Product page: [umutakin.com/products/kuzgun](https://www.umutakin.com/products/kuzgun/)
* Source code, optional local server installers, and issue tracker: [github.com/umutakin-dev/kuzgun](https://github.com/umutakin-dev/kuzgun)
