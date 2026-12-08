# Smoke-test Edge and Brave and publish to Edge Add-ons

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-06 21:40 UTC

**Parent:** 000024

## Description

Verify Kuzgun works cleanly on Microsoft Edge and Brave (shortcut clashes with Edge built-in Read Aloud, Brave Shields localhost and WebGPU behavior, live highlighting) and submit dist/kuzgun-chrome-*.zip to Microsoft Edge Add-ons.

## Definition of Done

Kuzgun verified end-to-end on Edge and Brave with no regressions, and submitted to Microsoft Edge Add-ons.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~14m (p75 1h35)

## Actual

- **Start:** 2026-12-08 06:34 UTC
- **End:** 2026-12-08 08:51 UTC
- **Effort:** 2h17

## Requirements

- [ ]

## Checklist

- [x] Implementation complete
- [x] Tested
- [x] Verified

## Log

### 2026-12-08 08:51 UTC
- **Note:** Took 2h17 against an estimate of 14m (9.8x) — measured since `todo start`.

### 2026-12-08 08:51 UTC

- **Progress:** Completed

### 2026-12-08 08:51 UTC
- **Progress:** ☑ Checked (Checklist): Verified

### 2026-12-08 08:51 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-08 08:51 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-08 08:49 UTC
- **Delivered:** PR #66 (Edge and Brave E2E suites + Edge Add-ons store kit)

### 2026-12-08 08:49 UTC
- **Progress:** Enrolled Microsoft Edge Add-ons developer account (umutakin, Individual) and submitted Kuzgun v0.1.0 (dist/kuzgun-chrome-0.1.0.zip, Hidden visibility, Accessibility, privacy justifications, 300x300 logo, screenshots, promo tiles, and certification notes) for review.

### 2026-12-08 07:09 UTC
- **Progress:** Installed Brave 158.1.100.62 and verified all 19/19 E2E tests pass on real Chrome, real Microsoft Edge, and real Brave (including WebGPU, Brave Shields + localhost, Edge Ctrl+Shift+U shortcut check, and --disable-gpu fallback). Added npm run test:e2e:edge and test:e2e:brave plus Linux/Windows/macOS Edge and Brave CI jobs in .github/workflows/test.yml.

### 2026-12-08 06:46 UTC
- **Progress:** Smoke-tested dist/chrome/ on real Microsoft Edge 158 (Windows): all 5 E2E suites passed (on-demand injection, offscreen WAV audio + hidden-tab self-advance, CSS Custom Highlight API, toolbar controls, selection jump, popup settings/preview, Wikipedia/HN/MDN fixtures) and WebGPU engine verified (NVIDIA adapter detected, offscreen BLOBS+AUDIO_PLAYBACK survived >30s download). Caught Edge shortcut clash: Edge reserves Ctrl+Shift+U for built-in Read Aloud so toggle-kuzgun stays unbound; popup.js already prompts user to set a shortcut. Prepared Edge Add-ons submission kit (docs/store/edge-fields.txt, 300x300 logo, browser-agnostic small promo tile) and added KUZGUN_E2E_CHANNEL/KUZGUN_E2E_EXECUTABLE support to tests/e2e/harness.mjs. Brave not installed on this machine yet.

### 2026-12-08 06:34 UTC

- **Progress:** Started work

### 2026-12-06 21:40 UTC

- **Note:** Item created
