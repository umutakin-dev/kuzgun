# Unify Chromium and Firefox E2E test suites

**Type:** 🔧 Task
**Status:** 🔨 In Progress
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-22 08:26 UTC

**Parent:** 000117

## Description

Unify Chromium and Firefox real-browser E2E tests into one shared scenario suite backed by browser adapters, bringing Firefox to full parity with Chromium and adding real PDF tab handoff and cold-start server latency scenarios.

## Definition of Done

Shared E2E scenarios pass across Chrome, Edge, Brave, Opera, and Firefox with real PDF tab handoff and cold-start latency covered.

## Estimation

- **Start:** 2026-12-22 10:30 UTC
- **End:** 2026-12-22 12:05 UTC
- **Effort:** ~13m (p75 1h35)

## Actual

- **Start:** 2026-12-22 10:30 UTC
- **End:**
- **Effort:**

## Requirements

- [x] Extract shared cross-browser scenarios.mjs used by both Chromium and Firefox harnesses
- [x] Bring Firefox E2E to full scenario parity with Chromium
- [x] Add real PDF tab handoff and cold-start server latency E2E scenarios

## Log

### 2026-12-22 10:39 UTC
- **Progress:** ☑ Checked (Requirements): Add real PDF tab handoff and cold-start server latency E2E scenarios

### 2026-12-22 10:39 UTC
- **Progress:** ☑ Checked (Requirements): Bring Firefox E2E to full scenario parity with Chromium

### 2026-12-22 10:39 UTC
- **Progress:** ☑ Checked (Requirements): Extract shared cross-browser scenarios.mjs used by both Chromium and Firefox harnesses

### 2026-12-22 10:30 UTC

- **Progress:** Started work

### 2026-12-22 08:26 UTC
- **Note:** Dedup review checked 000080, 000097, and 000070; none cover unifying browser E2E suites.

### 2026-12-22 08:26 UTC

- **Note:** Item created
