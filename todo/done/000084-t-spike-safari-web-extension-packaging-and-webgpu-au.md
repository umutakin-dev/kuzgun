# Spike Safari Web Extension packaging and WebGPU audio playback

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🟢 LOW
**Tracked In:** local
**Created:** 2026-12-06 21:40 UTC

## Description

Timeboxed feasibility spike for Safari on macOS and iOS: evaluate safari-web-extension-converter Xcode packaging, audio playback without chrome.offscreen under WebKit autoplay rules, and kokoro-js ONNX Runtime WebGPU stability and memory limits.

## Definition of Done

Written Go/No-Go verdict with measured Safari WebGPU speed, memory footprint, and audio host design.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~14m (p75 1h35)

## Actual

- **Start:** 2026-12-10 08:36 UTC
- **End:** 2026-12-10 08:45 UTC
- **Effort:** 9m

## Requirements

- [ ]

## Checklist

- [x] Implementation complete
- [x] Tested
- [x] Verified

## Log

### 2026-12-10 08:45 UTC

- **Progress:** Completed

### 2026-12-10 08:45 UTC
- **Delivered:** PR #69 (spike: evaluate Safari Web Extension packaging, WebGPU speed, and audio host)

### 2026-12-10 08:43 UTC
- **Decision:** Go/No-Go verdict in spikes/safari-web-extension/README.md: CONDITIONAL GO (DEFER) for standalone macOS Safari (7.23x warm realtime, nan=0, but needs gesture-unlocked AudioContext audio host, 1.5-2.1 GiB WebContent RSS, full Xcode, and /yr Apple Developer Program + App Store GPL exception); NO-GO for standalone iOS Safari WebGPU (2.1-2.77 GiB RSS guarantees Jetsam OOM); GO for unified iOS+macOS Safari via 000086 native Swift host app (INT8 Kokoro + AVAudioEngine over sendNativeMessage).

### 2026-12-10 08:42 UTC
- **Progress:** ☑ Checked (Checklist): Verified

### 2026-12-10 08:42 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-10 08:42 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-10 08:36 UTC

- **Progress:** Started work

### 2026-12-06 21:40 UTC

- **Note:** Item created
