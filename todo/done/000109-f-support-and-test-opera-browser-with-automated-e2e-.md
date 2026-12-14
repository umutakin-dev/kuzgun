# Support and test Opera browser with automated E2E suite

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-14 07:36 UTC

## Description

Verify Kuzgun on Opera desktop (Chromium-based, installs via Chrome Web Store or Opera Add-ons), add Opera executable discovery and npm run test:e2e:opera to the Playwright E2E harness, document any Opera-specific quirks, and add Opera E2E coverage to CI where feasible.

## Definition of Done

The full Chromium Playwright E2E suite passes against real Opera on macOS (and CI), any Opera-specific issues are fixed or documented, and README/AGENTS reflect Opera support.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~7m (p75 34m)

## Actual

- **Start:** 2026-12-14 07:37 UTC
- **End:** 2026-12-14 07:41 UTC
- **Effort:** 4m

## Requirements

- [x] Add Opera executable discovery (macOS/Linux/Windows) and browser='opera' support to tests/e2e/harness.mjs, run-browser.mjs, and package.json
- [x] Run the full real-Opera Playwright E2E suite locally on macOS and fix any Opera-specific regressions or quirks
- [x] Verify Opera CI coverage or document platform availability and update AGENTS.md and README.md

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-14 07:41 UTC

- **Progress:** Completed

### 2026-12-14 07:41 UTC
- **Progress:** Verified real Opera 142.0.6098.32 on macOS: 19/19 Playwright E2E tests pass (27s), WebGPU available, HEALTH_CHECK auto selects browser engine, toggle-kuzgun binds Shift+Cmd+U cleanly without conflicts. Added Opera E2E to Ubuntu, Windows, and macOS CI.

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Requirements): Verify Opera CI coverage or document platform availability and update AGENTS.md and README.md

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Requirements): Run the full real-Opera Playwright E2E suite locally on macOS and fix any Opera-specific regressions or quirks

### 2026-12-14 07:41 UTC
- **Progress:** ☑ Checked (Requirements): Add Opera executable discovery (macOS/Linux/Windows) and browser='opera' support to tests/e2e/harness.mjs, run-browser.mjs, and package.json

### 2026-12-14 07:37 UTC

- **Progress:** Started work

### 2026-12-14 07:36 UTC

- **Note:** Item created
