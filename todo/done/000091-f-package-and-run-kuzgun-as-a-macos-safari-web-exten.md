# Package and run Kuzgun as a macOS Safari Web Extension

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-10 10:57 UTC

**Parent:** 000024

## Description

Add a macOS Safari Web Extension target (scripts/manifests.mjs, scripts/build-safari.mjs, npm run build:safari) using macOS background.scripts without offscreen, plus a gesture-unlocked page-side AudioContext playback fallback in content.js when WebKit autoplay blocks background HTMLAudioElement.play() (NotAllowedError). Supports local unsigned testing (zsh) and optional DEVELOPMENT_TEAM / CODE_SIGN_IDENTITY env vars for future Developer ID signing and notarization.

## Definition of Done

dist/safari/ builds cleanly with zero converter warnings, npm run build:safari produces a runnable macOS Kuzgun.app, unit tests cover safariManifest and page-side AudioContext fallback, and Kuzgun is verified reading a page in real macOS Safari.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~6m (p75 19m)

## Actual

- **Start:** 2026-12-10 10:58 UTC
- **End:** 2026-12-10 12:47 UTC
- **Effort:** 1h49

## Requirements

- [ ]

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-10 12:47 UTC
- **Note:** Took 1h49 against an estimate of 6m (18.2x) — measured since `todo start`.

### 2026-12-10 12:47 UTC

- **Progress:** Completed

### 2026-12-10 12:47 UTC
- **Delivered:** PR #70 (feat: package and run Kuzgun as a macOS Safari Web Extension)

### 2026-12-10 12:44 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-10 12:44 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-10 12:44 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-10 12:44 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-10 12:44 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-10 12:43 UTC
- **Progress:** Added Safari target (scripts/manifests.mjs, scripts/build-safari.mjs, npm run build:safari), Promise-safe browser??chrome API usage across background/popup/content, data-URL debug log download, Safari tabs.sendMessage reply check, and reusable pitch-preserved HTMLAudioElement page player in content.js with Resume-from-hold fix. Verified live in macOS Safari 27.2 (natural 2x playback, live highlighting, debug log download), 515/515 unit+integration tests, and all 4 browser E2E suites (Chrome 19/19, Edge 19/19, Brave 19/19, Firefox 7/7).

### 2026-12-10 10:58 UTC

- **Progress:** Started work

### 2026-12-10 10:58 UTC
- **Note:** Dedup check: ran todo similar; 000084 was the feasibility spike (done), and open items 000088/000080/000086/000024/000070 do not cover macOS Safari extension packaging or WebKit autoplay fallback.

### 2026-12-10 10:57 UTC

- **Note:** Item created
