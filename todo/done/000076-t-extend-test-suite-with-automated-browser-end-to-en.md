# Extend test suite with automated browser end-to-end tests

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-04 06:26 UTC

**Parent:** 000028

## Description

Right now the extension test suite runs unit tests in Node `vm` sandboxes with stubbed `chrome.*` APIs, which leaves a whole class of bugs only discoverable by manual browser testing (and risks regressions whenever we fix one thing and test another).

Recent examples that slipped past stubs and required manual testing:
- Chrome closing the `AUDIO_PLAYBACK`-only offscreen document after 30s (`000071`)
- Hidden-tab throttling and player self-advance in real Firefox/Chrome (`000059`)
- Jumping back after hitting the 64MB `record` cap (`000073`)
- Multi-tab takeover (`000033`), keyboard/screen-reader toolbar behavior (`000038`), popup layout overflow

Extend the test suite on two fronts:
1. **End-to-end browser tests** (e.g. Playwright loading the real built `dist/chrome/` extension — and Firefox if feasible — with a mocked TTS endpoint / fake audio so tests run fast in CI with no GPU or 310MB model download) covering injection, playback, pause/resume, forward/backward jumps, selection jump, multi-tab takeover, popup settings, and highlighting.
2. **Deeper integration / state-machine tests** in Node that wire `content.js` + `background.js` + `offscreen.js` + `record.js` + `textkit.js` together (including eviction-cap scenarios, long-session playback, and real-world page fixtures) so cross-component regressions fail locally and in CI before manual checks.

## Definition of Done

- Real-browser automated E2E tests load the built extension and exercise core flows (toggle/inject, play/pause, prev/next/scrub/selection jump, highlighting, popup settings) without needing a GPU or real model weights
- Cross-component integration tests cover full `content.js` + `background.js` + `offscreen.js` + `record.js` flows including cap eviction and backward jumps
- Documented command to run the extended suite locally and wired into CI (`.github/workflows/test.yml`)

## Estimation

- **Start:**
- **End:**
- **Effort:** ~13m (p75 1h12)

## Actual

- **Start:** 2026-12-04 06:45 UTC
- **End:** 2026-12-04 06:56 UTC
- **Effort:** 11m

## Requirements

- [ ]

## Checklist

- [x] Implementation complete
- [x] Tested
- [x] Verified

## Log

### 2026-12-04 06:58 UTC
- **Delivered:** PR #38 (test: add full-stack integration and real-Chrome Playwright E2E suite)

### 2026-12-04 06:56 UTC

- **Progress:** Completed

### 2026-12-04 06:56 UTC
- **Progress:** Built two-layer automated suite: tests/integration.test.js (12 Chrome+Firefox full-stack tests, 0.9s) and tests/e2e/ (9 real-Chrome Playwright tests against built dist/chrome/ + mock :7860 server, 7.0s), wired into CI (.github/workflows/test.yml). Immediately caught and fixed a real bug where handleEngineHealth returned a stale 10s negative cache on manual Play retry.

### 2026-12-04 06:56 UTC
- **Progress:** ☑ Checked (Checklist): Verified

### 2026-12-04 06:56 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-04 06:56 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-04 06:45 UTC

- **Progress:** Started work

### 2026-12-04 06:26 UTC

- **Note:** Item created
