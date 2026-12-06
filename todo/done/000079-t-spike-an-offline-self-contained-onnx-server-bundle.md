# Spike an offline self-contained ONNX server bundle

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-04 13:47 UTC

**Parent:** 000024

## Description

Timeboxed experiment in spikes/ to test a fully offline, self-contained local Kokoro server bundle using ONNX Runtime (no Python, no uv, no internet required after download). Measure bundle size, cold startup, CPU and GPU realtime factor, whether exact per-word timestamps can be recovered from ONNX duration outputs, and how G2P/espeak data and Kokoro voice weights package cleanly per OS.

## Definition of Done

Working prototype and findings report in spikes/ answering: total offline bundle size, CPU/GPU realtime factor, exact word-timestamp fidelity vs PyTorch Kokoro, and a go/no-go recommendation for replacing or supplementing the uv-backed desktop installers.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~14m (p75 22m)

## Actual

- **Start:** 2026-12-06 15:52 UTC
- **End:** 2026-12-06 16:03 UTC
- **Effort:** 11m

## Requirements

- [ ]

## Checklist

- [ ] Implementation complete
- [ ] Tested
- [ ] Verified

## Log

### 2026-12-06 16:03 UTC

- **Progress:** Completed

### 2026-12-06 16:03 UTC
- **Decision:** Spike complete in spikes/onnx-server/. Exact word timestamps DO survive via onnx-community/Kokoro-82M-v1.0-ONNX-timestamped (0-sample self-error after rounding raw float32 durations; 99.2% exact frame match to PyTorch fp32). Cold start is 128ms, CPU warm speed 5.16x RT (fp32) / 2.50x RT (q8), fp16 overflows NaNs, CoreML fragments. Offline bundle is ~185MB (Rust+q8) vs 1.3-3.8GB PyTorch. Recommendation: No-Go for replacing uv installers pre-launch because dropping Python loses misaki G2P (English prosody + ja/cmn); Go as future offline supplement if users hit uv install friction.

### 2026-12-06 15:52 UTC

- **Progress:** Started work

### 2026-12-04 13:48 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 13:47 UTC

- **Note:** Item created
