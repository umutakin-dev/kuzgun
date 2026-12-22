# Add Safari integration, engine and PDF unit tests, and arXiv corpus

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-22 08:26 UTC

**Parent:** 000117

## Description

Close Tier 1 testing blind spots by adding Safari mode to tests/integration.test.js, unit tests for pdf-reader.js and engine.mjs, a URL-based arXiv PDF regression corpus cached locally, and Flutter mobile tests in CI.

## Definition of Done

Safari integration mode, pdf-reader/engine unit tests, URL-based arXiv PDF corpus runner, and mobile CI checks all run and pass.

## Estimation

- **Start:** 2026-12-22 09:44 UTC
- **End:** 2026-12-22 11:19 UTC
- **Effort:** ~13m (p75 1h35)

## Actual

- **Start:** 2026-12-22 09:44 UTC
- **End:** 2026-12-22 10:30 UTC
- **Effort:** 46m

## Requirements

- [x] Add Safari runtime mode to tests/integration.test.js
- [x] Add unit tests for pdf-reader.js and engine.mjs
- [x] Add URL-based arXiv PDF regression corpus manifest and runner
- [x] Wire Flutter mobile tests into CI when mobile files change

## Log

### 2026-12-22 10:30 UTC
- **Note:** Took 46m against an estimate of 13m (3.5x) — measured since `todo start`.

### 2026-12-22 10:30 UTC

- **Progress:** Completed

### 2026-12-22 10:30 UTC
- **Delivered:** PR #89 (test: add Safari integration, engine/pdf-reader unit tests, arXiv PDF corpus, and mobile CI)

### 2026-12-22 09:54 UTC
- **Progress:** ☑ Checked (Requirements): Wire Flutter mobile tests into CI when mobile files change

### 2026-12-22 09:54 UTC
- **Progress:** ☑ Checked (Requirements): Add URL-based arXiv PDF regression corpus manifest and runner

### 2026-12-22 09:54 UTC
- **Progress:** ☑ Checked (Requirements): Add unit tests for pdf-reader.js and engine.mjs

### 2026-12-22 09:54 UTC
- **Progress:** ☑ Checked (Requirements): Add Safari runtime mode to tests/integration.test.js

### 2026-12-22 09:44 UTC

- **Progress:** Started work

### 2026-12-22 08:26 UTC
- **Note:** Dedup review checked 000097, 000095, 000070, and 000096; none cover desktop Safari integration, engine/PDF unit tests, or arXiv corpus.

### 2026-12-22 08:26 UTC

- **Note:** Item created
