# Chrome kills the offscreen document after 30s while downloading the browser model

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-02 21:31 UTC

**Parent:** 000028

## Description

In Chrome, `ensureOffscreen()` creates the offscreen document with only `reasons: ["AUDIO_PLAYBACK"]`. Chromium's `AudioLifetimeEnforcer` automatically closes an `AUDIO_PLAYBACK`-only offscreen document after 30 seconds without audio playback.

On first use of the browser Kokoro engine, downloading the ~310MB model (plus WebGPU warmup) can take longer than 30 seconds. At exactly 30.0s after `createDocument`, Chrome kills the offscreen document mid-download (`synth.fail error="the audio player did not respond"`), the content script retries, a new offscreen document restarts the download from 0%, and Chrome kills it again 30s later in an infinite loop (seen in Umut's Chrome log `read-aloud-log-20261202-2123.txt`, 2026-12-02: 5 consecutive kills at 29.7s–30.0s).

**Fix:** Include `"BLOBS"` alongside `"AUDIO_PLAYBACK"` in `chrome.offscreen.createDocument` (`offscreen.js` creates `Blob` object URLs via `URL.createObjectURL` for every synthesized WAV chunk). `BLOBS` has no 30-second silence teardown, so the document stays alive through downloads, warmup, and pauses.

## Definition of Done

- `chrome.offscreen.createDocument` passes `BLOBS` alongside `AUDIO_PLAYBACK` so Chrome does not close the offscreen document after 30s without audio playback
- Unit test in `tests/background.test.js` covers the offscreen creation reasons and fails on the old code
- Decision recorded in `AGENTS.md`
- Verified in Chrome: a browser-engine model download taking longer than 30s completes and starts reading without looping

## Estimation

- **Start:**
- **End:**
- **Effort:** ~13m (p75 1h12)

## Actual

- **Start:** 2026-12-02 21:32 UTC
- **End:** 2026-12-04 06:22 UTC
- **Effort:**

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-04 06:30 UTC
- **Delivered:** PR #36 (fix: keep Chrome offscreen document alive past 30s during model download)

### 2026-12-04 06:22 UTC

- **Progress:** Completed

### 2026-12-04 06:21 UTC
- **Progress:** Verified by Umut in Chrome 158 on Windows (read-aloud-log-20261204-0552.txt): 30.5s model download + 3.7s warmup (34.2s total) completed past the 30s mark and started reading on the first try.

### 2026-12-04 06:21 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-04 06:21 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-04 06:21 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-04 06:21 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-04 06:21 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-02 21:34 UTC
- **Progress:** Added BLOBS alongside AUDIO_PLAYBACK in ensureOffscreen(), added regression test in tests/background.test.js, documented decision in AGENTS.md

### 2026-12-02 21:32 UTC

- **Progress:** Started work

### 2026-12-02 21:31 UTC

- **Note:** Item created
