# Rename Read Aloud to Kuzgun across extension, server, and installers

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-06 17:45 UTC

**Parent:** 000024

## Description

Rename the product from Read Aloud to Kuzgun before Chrome Web Store and Firefox AMO submission to avoid colliding with the existing Read Aloud extension (millions of installs). Updates extension manifest, UI strings, raven icons, kuzgun-server CLI and login services, desktop installers, packaging, release workflow, and tests.

## Definition of Done

Extension manifest, UI, raven icons, kuzgun-server CLI/service, desktop installers, packaging, workflows, and all unit/integration/E2E tests renamed cleanly to Kuzgun and passing.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~13m (p75 22m)

## Actual

- **Start:** 2026-12-06 17:46 UTC
- **End:** 2026-12-06 20:20 UTC
- **Effort:** 2h34

## Requirements

- [ ]

## Checklist

- [ ] Implementation complete
- [ ] Tested
- [ ] Verified

## Log

### 2026-12-06 20:20 UTC
- **Note:** Took 2h34 against an estimate of 13m (11.8x) — measured since `todo start`.

### 2026-12-06 20:20 UTC

- **Progress:** Completed

### 2026-12-06 20:20 UTC
- **Progress:** Renamed extension manifest/UI/icons (new raven emblem), kuzgun-server CLI/service, install.sh/install.ps1, Windows/macOS/Linux installers, build-packages.mjs, release workflow, AGENTS.md, and all unit/integration/E2E tests. Verified 495 JS tests, 95 Python tests, extension build, and macOS .pkg build.

### 2026-12-06 17:46 UTC

- **Progress:** Started work

### 2026-12-06 17:46 UTC
- **Note:** Dedup check: read 000024, 000070, 000080, 000027; cross-cutting brand rename deserves its own task under 000024 ahead of 000027 store submission.

### 2026-12-06 17:45 UTC

- **Note:** Item created
