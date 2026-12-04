# Automate Chrome and Firefox E2E tests across Windows, macOS, and Linux

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-04 14:28 UTC

**Parent:** 000024

## Description

Expand automated CI coverage to all 6 OS x browser cells (Linux, Windows, macOS x Chrome and Firefox) plus unit and server tests on all 3 OSes. Add a real-Firefox E2E suite loading dist/firefox/ (via WebDriver BiDi webExtension.install or geckodriver) alongside the existing real-Chrome Playwright E2E suite, verifying injection, highlighting, toolbar controls, popup status, and local server / no-WebGPU flows.

## Definition of Done

GitHub Actions runs extension and server unit tests on Linux, Windows, and macOS, plus real-Chrome and real-Firefox E2E tests (6 OS x browser jobs) green on push and PR.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~9m (p75 19m)

## Actual

- **Start:** 2026-12-04 15:36 UTC
- **End:** 2026-12-04 15:58 UTC
- **Effort:** 22m

## Requirements

- [x] Extension and server unit suites run on ubuntu-latest, windows-latest, and macos-latest in CI
- [x] Real-Chrome E2E suite runs on ubuntu-latest, windows-latest, and macos-latest
- [x] Real-Firefox E2E suite loads dist/firefox/ and verifies core reading, highlighting, toolbar, and popup flows on ubuntu-latest, windows-latest, and macos-latest
- [x] All 6 OS x browser E2E jobs pass in CI

## Checklist

- [ ] Implementation complete
- [ ] Tested
- [ ] Verified

## Log

### 2026-12-04 15:58 UTC
- **Note:** Took 22m against an estimate of 9m (2.4x) — measured since `todo start`.

### 2026-12-04 15:58 UTC

- **Progress:** Completed

### 2026-12-04 15:57 UTC
- **Progress:** ☑ Checked (Requirements): All 6 OS x browser E2E jobs pass in CI

### 2026-12-04 15:57 UTC
- **Progress:** ☑ Checked (Requirements): Real-Firefox E2E suite loads dist/firefox/ and verifies core reading, highlighting, toolbar, and popup flows on ubuntu-latest, windows-latest, and macos-latest

### 2026-12-04 15:57 UTC
- **Progress:** ☑ Checked (Requirements): Real-Chrome E2E suite runs on ubuntu-latest, windows-latest, and macos-latest

### 2026-12-04 15:57 UTC
- **Progress:** ☑ Checked (Requirements): Extension and server unit suites run on ubuntu-latest, windows-latest, and macos-latest in CI

### 2026-12-04 15:36 UTC

- **Progress:** Started work

### 2026-12-04 14:30 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 14:28 UTC

- **Note:** Item created
