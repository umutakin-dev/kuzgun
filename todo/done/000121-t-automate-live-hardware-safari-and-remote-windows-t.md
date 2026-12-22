# Automate live hardware, Safari, and remote Windows test runs

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-22 08:26 UTC

**Parent:** 000117

## Description

Build one-command MacBook orchestration for real Kokoro server (MPS/CUDA) and real WebGPU browser-engine smoke tests, macOS Safari build/smoke checks, and remote Windows runs on umutakin-desktop over SSH using an isolated git worktree.

## Definition of Done

Live server, live WebGPU, macOS Safari verification, and SSH remote Windows runner all execute cleanly from the MacBook.

## Estimation

- **Start:** 2026-12-22 11:36 UTC
- **End:** 2026-12-22 12:42 UTC
- **Effort:** ~14m (p75 1h06)

## Actual

- **Start:** 2026-12-22 11:36 UTC
- **End:** 2026-12-22 11:48 UTC
- **Effort:** 12m

## Requirements

- [x] Add live real-server and real-WebGPU E2E smoke scripts
- [x] Add macOS Safari artifact verification and smoke automation
- [x] Add MacBook-to-desktop SSH test runner using an isolated Windows worktree

## Log

### 2026-12-22 11:48 UTC

- **Progress:** Completed

### 2026-12-22 11:48 UTC
- **Delivered:** PR #91 (feat(test): add live server/WebGPU smoke, Safari verification, remote Windows runner, and scorecard (000121))

### 2026-12-22 11:47 UTC
- **Progress:** ☑ Checked (Requirements): Add MacBook-to-desktop SSH test runner using an isolated Windows worktree

### 2026-12-22 11:47 UTC
- **Progress:** ☑ Checked (Requirements): Add macOS Safari artifact verification and smoke automation

### 2026-12-22 11:47 UTC
- **Progress:** ☑ Checked (Requirements): Add live real-server and real-WebGPU E2E smoke scripts

### 2026-12-22 11:36 UTC

- **Progress:** Started work

### 2026-12-22 08:26 UTC
- **Note:** Dedup review checked 000080, 000097, and 000070; distinct from manual desktop installer verification (000080).

### 2026-12-22 08:26 UTC

- **Note:** Item created
