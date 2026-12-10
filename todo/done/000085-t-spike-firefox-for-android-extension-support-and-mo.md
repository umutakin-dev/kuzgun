# Spike Firefox for Android extension support and mobile toolbar

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🟢 LOW
**Tracked In:** local
**Created:** 2026-12-06 21:41 UTC

## Description

Timeboxed feasibility spike for running Kuzgun on Firefox for Android via AMO (gecko_android): evaluate mobile WebGPU and RAM limits for the 310MB model, mobile-responsive toolbar layout, and activation without keyboard shortcuts or desktop context menus.

## Definition of Done

Written Go/No-Go verdict covering mobile performance, RAM limits, and UI changes required for Firefox Android.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~14m (p75 1h36)

## Actual

- **Start:** 2026-12-08 16:01 UTC
- **End:** 2026-12-08 16:06 UTC
- **Effort:** 5m

## Requirements

- [ ]

## Checklist

- [x] Implementation complete
- [x] Tested
- [x] Verified

## Log

### 2026-12-08 19:43 UTC
- **Note:** Updated spikes/firefox-android/README.md with the Android Companion App (localhost:7860 via 000086 Foreground Service) architecture: Go once 000086 ships, bypassing GeckoView WebGPU and 310 MiB fp32 OOM completely.

### 2026-12-08 16:06 UTC
- **Note:** Took 5m against an estimate of 14m (0.4x) — measured since `todo start`.

### 2026-12-08 16:06 UTC

- **Progress:** Completed

### 2026-12-08 16:06 UTC
- **Progress:** ☑ Checked (Checklist): Verified

### 2026-12-08 16:06 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-08 16:06 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-08 16:06 UTC
- **Decision:** NO-GO for shipping Firefox for Android (gecko_android) now. See spikes/firefox-android/README.md: WebGPU is disabled by default on Firefox for Android Stable (and extension pages have crossOriginIsolated=false so WASM is single-threaded and too slow), 310 MiB fp32 weights risk Android LMK OOM kills + lock-screen suspension, background.js crashes on unsupported contextMenus/commands, popup.html lacks a Read button, and the toolbar overflows 360px by +102px clipping #btn-close off-screen. Focus mobile effort on 000086 (Kuzgun Mobile native Flutter + sherpa-onnx INT8); revisit Firefox Android once Mozilla enables WebGPU by default on Stable.

### 2026-12-08 16:01 UTC

- **Progress:** Started work

### 2026-12-06 21:41 UTC

- **Note:** Item created
