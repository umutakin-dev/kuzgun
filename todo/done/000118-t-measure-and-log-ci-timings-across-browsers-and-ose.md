# Measure and log CI timings across browsers and OSes

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-22 08:26 UTC

**Parent:** 000117

## Description

Instrument GitHub Actions test.yml and Node test runs to emit structured per-job and per-test JSON timing metrics, write PR step summaries, and provide a local CLI (npm run ci:report) to compare CI runs across branches, browsers, and OSes.

## Definition of Done

CI jobs emit JSON metrics artifacts and PR step summaries, npm run ci:report compares branches and historical runs via GitHub API, and unit tests pass.

## Estimation

- **Start:** 2026-12-22 08:26 UTC
- **End:** 2026-12-22 10:01 UTC
- **Effort:** ~13m (p75 1h35)

## Actual

- **Start:** 2026-12-22 08:26 UTC
- **End:** 2026-12-22 09:44 UTC
- **Effort:** 7m

## Requirements

- [x] Custom Node test reporter emits structured per-test JSON metrics
- [x] GitHub Actions test.yml uploads per-job JSON artifacts and writes step summaries
- [x] Local npm run ci:report CLI compares branches, browsers, OSes, and queue times
- [x] Unit tests cover metrics reporter, summary formatting, and comparison CLI

## Log

### 2026-12-22 09:44 UTC

- **Progress:** Completed

### 2026-12-22 09:44 UTC
- **Delivered:** PR #88 (feat(ci): measure and log CI timings across browsers and OSes)

### 2026-12-22 08:33 UTC
- **Progress:** ☑ Checked (Requirements): Unit tests cover metrics reporter, summary formatting, and comparison CLI

### 2026-12-22 08:33 UTC
- **Progress:** ☑ Checked (Requirements): Local npm run ci:report CLI compares branches, browsers, OSes, and queue times

### 2026-12-22 08:33 UTC
- **Progress:** ☑ Checked (Requirements): GitHub Actions test.yml uploads per-job JSON artifacts and writes step summaries

### 2026-12-22 08:33 UTC
- **Progress:** ☑ Checked (Requirements): Custom Node test reporter emits structured per-test JSON metrics

### 2026-12-22 08:26 UTC

- **Progress:** Started work

### 2026-12-22 08:26 UTC
- **Note:** Dedup review checked 000080, 000100, and 000102; none cover CI timing telemetry.

### 2026-12-22 08:26 UTC

- **Note:** Item created
