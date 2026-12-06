# Spike: Offline self-contained ONNX Kokoro server

Answers `todo/000079` — whether we can ship a fully offline, self-contained
local Kokoro TTS server bundle using ONNX Runtime (no Python, no `uv`, no
internet required after download), and specifically:

1. **Exact word timestamps:** can per-word timestamps be recovered from ONNX
   duration outputs with PyTorch-grade fidelity?
2. **Speed & startup:** what are cold startup, model load, and CPU/GPU realtime
   factors vs the current PyTorch server?
3. **Offline bundle size:** how big is a complete per-OS bundle (runtime + ORT
   + model + voices + G2P)?
4. **G2P / voice packaging:** how cleanly do phonemization and multi-language
   support work without Python?
5. **Go / No-Go:** should this replace or supplement the `uv`-backed desktop
   installers?

Not part of the test suite and not run in CI. Kept so the measurements and
go/no-go decision remain reproducible.

## Running the prototype

From the repository root (uses `onnxruntime-node` and `phonemizer` already in
root `node_modules`):

```bash
# 1. Download timestamped ONNX models + tokenizer + voice into .models/ (gitignored)
mkdir -p spikes/onnx-server/.models/voices
curl -fsSL -o spikes/onnx-server/.models/tokenizer.json \
  https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/main/tokenizer.json
curl -fsSL -o spikes/onnx-server/.models/voices/af_heart.bin \
  https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/main/voices/af_heart.bin
curl -fsSL -o spikes/onnx-server/.models/model_quantized.onnx \
  https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/main/onnx/model_quantized.onnx
curl -fsSL -o spikes/onnx-server/.models/model.onnx \
  https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/main/onnx/model.onnx

# 2. Run the standalone offline HTTP server (/api/health, /api/voices, /api/tts-with-timestamps)
PORT=7861 node spikes/onnx-server/server.mjs

# 3. Reproduce benchmarks & exact duration fidelity vs live PyTorch Kokoro on :7860
node spikes/onnx-server/benchmark.mjs
node spikes/onnx-server/verify-fidelity.mjs
```

---

## Executive summary (Go / No-Go)

**Technically VIABLE; NO-GO for replacing the `uv` desktop installers before
v0.1 store launch — revisit as a future supplement if users hit `uv`/offline
install friction.**

- **Timestamps survive cleanly (0-sample self-error):**
  Unlike the stock `Kokoro-82M-v1.0-ONNX` tested in `000025`,
  `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped` exports both `waveform` and
  `durations` with zero runtime overhead. Rounding `durations` with
  `Math.max(1, Math.round(d))` (matching `KModel.forward_with_tokens`) yields
  **0 samples of error** between `sum(pred_dur) * 600` and `waveform.length`,
  and **99.2% exact frame match** (`fp32`) / **96.4%** (`q8`) against PyTorch
  Kokoro on identical phonemes.
- **Fast on pure CPU, instant startup:**
  Cold server startup to `/api/health` is **128 ms**; model load is **220–413 ms**
  (vs ~16 s cold first request on PyTorch). Warm synthesis on Apple Silicon CPU
  reaches **5.16x realtime (`fp32`)** and **2.50x realtime (`q8`)** — fast enough
  to stay well ahead of reading without any GPU.
- **Much smaller offline footprint:**
  ~**140–205 MB** (Rust + `ort` + `q8`) or ~**265–290 MB** (Bun + `ort` + `q8`),
  vs **1.32 GB** on macOS (`uv` + PyTorch) and **~3.8 GB** on Windows/Linux
  (CUDA PyTorch).
- **The blocker is G2P, not ONNX:**
  Dropping Python means losing `misaki` (spaCy POS-tagged English prosody +
  Japanese MeCab/UniDic + Chinese `pypinyin`/`jieba`). The bundled WASM
  `phonemizer` (1.26 MiB) only ships English (`en-us`, `en-gb`), and isolated
  eSpeak-NG words speak ~8–12% slower with stiffer function-word cadence.
  Shipping full `espeak-ng` (~21 MB) covers 7 of 9 Kokoro languages but still
  drops Japanese and Mandarin unless separate native G2P stacks are bundled.
  Because the `uv` desktop installers already work cleanly on Windows and macOS
  with full 9-language `misaki` quality, maintaining a second server codebase
  and ~200–450 MB per-OS release binaries is not justified before store launch.

---

## Measured results

Hardware: Apple Silicon MacBook Pro (12-core, 32 GB RAM, macOS 27.2.1),
Node 26.14, `onnxruntime-node` 1.30.0, Bun 1.4.5, PyTorch 2.15.0 (MPS).
Benchmark suite: 6 English sentences totaling ~29.2 s of speech (75 words,
475 phoneme tokens including `<bos>`/`<eos>`).

### 1. Cold startup, model load, and realtime factor

| Configuration | Model size | Startup → `/api/health` | Model load | Cold synth | Warm speed | Audio sanity |
|---|---:|---:|---:|---:|---:|---|
| **ONNX `fp32` (CPU)** | 310.5 MiB | **128 ms** | 413 ms | 1.15 s | **5.16x RT** | Clean (`NaN=0`, peak 0.450, RMS 0.068) |
| **ONNX `q8` (CPU)** | **88.1 MiB** | **128 ms** | **220 ms** | 1.37 s | **2.50x RT** | Clean (`NaN=0`, peak 0.465, RMS 0.067) |
| ONNX `fp16` (CPU) | 155.7 MiB | 128 ms | 352 ms | 0.73 s | 2.63x RT | **Broken** (`166,800` NaNs — fp16 overflow) |
| ONNX `fp16` (CoreML+CPU) | 155.7 MiB | 128 ms | 1.26 s | 0.73 s | 5.43x RT | **Broken** (`166,800` NaNs; only 71/2274 nodes on CoreML) |
| ONNX `fp32` (CoreML+CPU) | 310.5 MiB | 128 ms | 2.38 s | 0.99 s | 4.97x RT | Clean, but CoreML splits into 109 partitions (1038/2255 nodes) — slower than pure CPU |
| **PyTorch Kokoro (MPS, current)** | 327 MiB | ~1.5 s | ~3.7 s (+12 s cold import) | ~16.1 s | **10.99x RT** | Clean |
| PyTorch Kokoro (CUDA, desktop ref) | 327 MiB | ~2 s | ~3 s | — | **16–80x RT** | Clean |

Key takeaways:
- **`fp16` is unusable** on Kokoro ONNX (produces NaNs on both CPU and CoreML,
  matching what `000025` saw on Firefox WebGPU).
- **CoreML EP does not beat CPU** on Apple Silicon because Kokoro's dynamic
  shapes and LSTM/duration-alignment ops fragment the graph into 109 CoreML
  subgraphs with heavy host↔device copy overhead.
- **Pure CPU `fp32` (5.16x RT) and `q8` (2.50x RT)** both comfortably outrun
  real-time playback with clean audio.

### 2. Exact word-timestamp fidelity vs PyTorch Kokoro

Graph I/O on `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped`:
- Inputs: `['input_ids', 'style', 'speed']`
- Outputs: `['waveform', 'durations']`

**Critical implementation detail:** `durations` is exported as **unrounded
`float32`** (pre-`torch.round(duration).clamp(min=1)` inside
`kokoro.model.KModel.forward_with_tokens`). Using raw floats caused up to
2,278 samples (~95 ms) of self-drift. Rounding each entry via
`Math.max(1, Math.round(d))` before running `KPipeline.join_timestamps`
(`MAGIC_DIVISOR = 80`) makes the timestamps exact:

| Comparison (475 tokens across 6 sentences) | Exact token match | Max per-token diff | Max cumulative drift | Self-consistency `\|sum(dur)*600 - samples\|` |
|---|---:|---:|---:|---:|
| **ONNX `fp32` vs PyTorch MPS** *(identical `misaki` phonemes)* | **471 / 475 (99.2%)** | 1 frame (25 ms) | 50.0 ms | **0 samples (0.00 ms)** |
| **ONNX `q8` vs PyTorch MPS** *(identical `misaki` phonemes)* | **458 / 475 (96.4%)** | 2 frames (50 ms) | 75.0 ms | **0 samples (0.00 ms)** |
| ONNX `fp32` (word-by-word eSpeak WASM) vs PyTorch (`misaki`) | 75/75 words aligned | — | 301 ms median / 824 ms max | **0 samples** to ONNX's own audio |

Takeaway: **The ONNX duration head itself is sample-exact (0-sample error to
its own waveform) and 99.2% identical to PyTorch.** All of the 301 ms median
shift in the end-to-end eSpeak run came from G2P differences (word-by-word
eSpeak assigns full citation stress to function words, making sentences ~8–12%
longer than `misaki`'s POS-aware phonemization), not from timestamp drift.

### 3. Offline bundle size per OS

Measured component sizes on disk:

| Component | macOS arm64 | Windows x64 | Linux x64 | Notes |
|---|---:|---:|---:|---|
| Runtime + server (Bun `--compile`) | 88 MB | ~95 MB | ~95 MB | Measured `bun build --compile` = 88 MB (140 ms build); a Rust `ort` binary would be ~5–8 MB |
| `onnxruntime` native lib | 43 MB | 64 MB | 44 MB | macOS dylib (after deduping symlink); Windows includes DirectML GPU (`DirectML.dll` + `dxcompiler.dll` + `onnxruntime.dll`); Linux arm64 = 24 MB |
| Kokoro ONNX model (`q8` / `fp32`) | 88 / 311 MiB | 88 / 311 MiB | 88 / 311 MiB | `q8` = 88.1 MiB, `fp32` = 310.5 MiB |
| Voice embeddings (5 / all 55) | 2.5 / 27.4 MiB | 2.5 / 27.4 MiB | 2.5 / 27.4 MiB | 512 KiB per voice (`.bin`, raw `Float32Array`) |
| G2P (`phonemizer` WASM / full `espeak-ng`) | 1.3 / 21 MB | 1.3 / 21 MB | 1.3 / 21 MB | WASM = EN-only (8 voices); `espeakng_loader` full data = 21 MB |
| **Total (Rust + `ort`, `q8`, all voices + full eSpeak)** | **~185 MB** | **~205 MB** | **~186 MB** | ~405–425 MB with `fp32` |
| **Total (Bun + `ort`, `q8`, all voices + full eSpeak)** | **~268 MB** | **~295 MB** | **~275 MB** | ~490–515 MB with `fp32` |
| *Current `uv` + PyTorch install (reference)* | *1,320 MB* | *~3,800 MB* | *~3,800 MB* | *Measured macOS venv = 989 MB + 327 MiB weights (608 MB torch, 21 MB espeakng, 15 MB misaki, 16 MB spacy)* |

### 4. G2P & voice packaging analysis

- **Voices:** Packaging is trivial — each voice is a flat 512 KiB `Float32Array`
  `.bin` file (`27.4 MiB` for all 55 voices). Can either bundle a default set
  (e.g. 4–6 popular English voices = ~2.5 MiB) with lazy download or bundle all
  55 offline.
- **G2P without Python:**
  - `phonemizer` (npm WASM, `1.26 MiB`) only includes English (`en-us`, `en-gb`),
    zero other languages.
  - Bundling native `libespeak-ng` + `espeak-ng-data` (~21 MB) adds Spanish,
    French, Hindi, Italian, and Portuguese (7 of 9 Kokoro languages) and works
    completely offline across macOS/Windows/Linux.
  - To match `misaki`'s English prosody without spaCy, an offline bundle can
    bundle `misaki`'s static JSON gold/silver lexicons (~8 MB) with `espeak-ng`
    as OOV fallback (loses only POS-disambiguated homographs like *read*/*lead*).
  - Japanese (`ja`) and Mandarin (`cmn`) remain the hardest gap offline without
    Python (would need native MeCab+UniDic / jieba+pinyin dictionaries).

---

## Recommendation

1. **Now (before store launch):** **No-Go** on replacing the `uv`-backed desktop
   installers (`000078`). They already work cleanly on Windows and macOS, require
   zero extra server codebase, deliver 10–80x GPU speed, and preserve full
   9-language `misaki` quality.
2. **Later (if real users hit `uv` / corporate proxy / offline-install pain):**
   **Go** on a dedicated offline bundle built in **Rust (`ort` + static
   `libespeak-ng` + `misaki` English JSON lexicons)** shipping `q8` by default
   (~185 MB total, 0-sample timestamp accuracy, 128 ms startup, 2.5x+ CPU speed,
   DirectML GPU on Windows).
