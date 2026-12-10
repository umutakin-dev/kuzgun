# Brave E2E hangs on macOS from Sparkle auto-update prompt

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-10 07:53 UTC

## Description

On a fresh macOS Brave install, launch #1 writes SUHasLaunchedBefore=1 to com.brave.Browser without SUEnableAutomaticChecks. Starting on launch #2 (the without-WebGPU E2E suite), Brave's Sparkle updater opens a modal SUUpdatePermissionPrompt dialog via NSApplication runModalForWindow:, blocking Brave's main runloop even in headless mode and causing launchPersistentContext and ctx.close() to hang. Pass --disable-brave-update when launching Brave in tests/e2e/harness.mjs.

## Definition of Done

tests/e2e/harness.mjs passes --disable-brave-update for Brave, and npm run test:e2e:brave passes 19/19 on macOS without hanging across consecutive launches.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~6m (p75 29m)

## Actual

- **Start:** 2026-12-10 07:55 UTC
- **End:** 2026-12-10 08:19 UTC
- **Effort:** 24m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-10 08:19 UTC
- **Note:** Took 24m against an estimate of 6m (4.0x) — measured since `todo start`.

### 2026-12-10 08:19 UTC

- **Progress:** Completed

### 2026-12-10 08:18 UTC
- **Delivered:** PR #68 (fix(e2e): disable Brave updater to avoid macOS Sparkle modal hang)

### 2026-12-10 07:57 UTC
- **Progress:** Added --disable-brave-update for Brave launches in tests/e2e/harness.mjs. Verified npm test (502/502 pass) and two consecutive npm run test:e2e:brave runs on macOS (19/19 pass in ~12s each).

### 2026-12-10 07:57 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-10 07:57 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-10 07:57 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-10 07:57 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-10 07:57 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-10 07:55 UTC

- **Progress:** Started work

### 2026-12-10 07:54 UTC
- **Note:** Dedup check: ran todo similar; candidates 000080 (desktop installers), 000070 (server login install), and 000084 (Safari spike) are unrelated, and 000083 is already closed.

### 2026-12-10 07:53 UTC

- **Note:** Item created
