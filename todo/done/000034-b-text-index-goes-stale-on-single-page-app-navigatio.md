# Text index goes stale on single-page-app navigation

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-08-03

**Parent:** 000028

## Description

The text index is built once per session and cached, holding direct references to text nodes. That was a deliberate improvement — it used to be rebuilt for every chunk — but it assumes the page stops changing, which is false on a large share of the modern web.

Three ways it goes wrong:

- **Client-side navigation.** A single-page app changes the article under the extension without a page load, so the content script survives with an index describing an article that is no longer displayed. Chunks stop matching and highlighting quietly stops.
- **Lazy content.** Images loading, comments expanding, ads settling — all shift the DOM mid-read. `findParagraphOffset` rebuilds on a miss, but only when the *text* fails to match; node references can go stale while the text is unchanged.
- **The reader's own clicks.** Collapsing a Hacker News thread while it is being read mutates the DOM under the index.

**Approach:** watch for both. A `MutationObserver` on the reading container, debounced, to invalidate the index when the document changes materially; and a URL watch — `navigation` API where available, History API patching otherwise — to detect client-side navigation and stop the session rather than read a page that is gone.

Invalidating is cheap because the index rebuilds lazily on next use. The judgement is in deciding what counts as material, so an ad refresh does not restart a reading.

## Definition of Done

Material mid-read DOM mutations invalidate the cached text index and rebuild lazily without interrupting playback Client-side SPA navigation stops the session while #fragment jumps keep reading Trivial mutations (hover classes, toolbar updates, empty nodes, skipped containers) do not interrupt reading or spam rebuilds Observers, timers, and navigation listeners are cleaned up on stop, self-destruct, and teardown Verified with unit tests and real-Chrome Playwright E2E tests

## Estimation

- **Start:**
- **End:**
- **Effort:** ~11m (p75 38m)

## Actual

- **Start:** 2026-12-04 08:57 UTC
- **End:** 2026-12-04 09:01 UTC
- **Effort:** 4m

## Requirements

- [x] Index invalidated when the document changes materially
- [x] Client-side navigation stops the session rather than reading stale text
- [x] Trivial mutations do not interrupt reading
- [x] Expanding or collapsing content mid-read does not break highlighting
- [x] Observer disconnected on stop and on teardown

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-04 09:01 UTC
- **Note:** Took 4m against an estimate of 11m (0.4x) — measured since `todo start`.

### 2026-12-04 09:01 UTC

- **Progress:** Completed

### 2026-12-04 09:01 UTC
- **Progress:** Added debounced MutationObserver and SPA route watcher (window.navigation currententrychange + popstate + mutation/500ms route checks) in extension/content.js, plus isConnected guards in createRangeForSpan() and lazy mid-sentence re-anchoring. Trivial mutations (toolbar updates, hover classes, empty nodes, skipped containers) and #fragment jumps are ignored; all observers/listeners disconnect on stop/self-destruct/teardown. Verified with 4 unit tests in tests/content.test.js and a real-Chrome E2E test in tests/e2e/extension.e2e.test.mjs (461/461 Node, 16/16 Chrome E2E).

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Requirements): Observer disconnected on stop and on teardown

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Requirements): Expanding or collapsing content mid-read does not break highlighting

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Requirements): Trivial mutations do not interrupt reading

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Requirements): Client-side navigation stops the session rather than reading stale text

### 2026-12-04 09:01 UTC
- **Progress:** ☑ Checked (Requirements): Index invalidated when the document changes materially

### 2026-12-04 08:57 UTC

- **Progress:** Started work

### 2026-08-03

- **Note:** Item created
