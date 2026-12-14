# Bundle Kokoro weights in macOS Safari app

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-13 17:31 UTC

## Description

Safari rotates its safari-web-extension:// origin on every Cmd+Q, orphaning CacheStorage and forcing a 310 MB Kokoro re-download on every restart. Bundle the fp32 Kokoro model and English voices directly inside Kuzgun.app (Mac App Store allows 4 GB) while keeping Chrome, Firefox, and Edge zips lightweight.

## Definition of Done

Signed Kuzgun.app starts reading in Safari with zero network downloads on first run and after Cmd+Q, unit tests cover bundled vs remote loading, and Chrome/Firefox/Edge packages remain unchanged and lightweight.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~7m (p75 19m)

## Actual

- **Start:** 2026-12-13 17:32 UTC
- **End:** 2026-12-14 06:17 UTC
- **Effort:**

## Requirements

- [x] engine/engine.mjs detects bundled models under extension models/ and loads weights and voices locally without Hugging Face network requests
- [x] scripts/build-safari.mjs caches Kokoro fp32 files and stages weights plus all 28 English voices into the Safari app bundle without bloating dist/chrome, dist/firefox, or dist/safari
- [x] Unit tests verify local bundled loading, voice URL rewriting, and fallback to remote Hugging Face download when no bundled model is present
- [x] Signed Kuzgun.app verified live in Safari with zero download on first launch and after Cmd+Q restart

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-14 06:17 UTC

- **Progress:** Completed

### 2026-12-14 06:17 UTC
- **Progress:** Verified signed Kuzgun.app live in Safari 27.2: 4.8s cold start (load -> warmup, zero download, down from 65.5s), Cmd+Q restart zero download, voice switching and Save Settings working after fixing Safari port-pattern rejection in popup.js.

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Requirements): Signed Kuzgun.app verified live in Safari with zero download on first launch and after Cmd+Q restart

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Requirements): Unit tests verify local bundled loading, voice URL rewriting, and fallback to remote Hugging Face download when no bundled model is present

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Requirements): scripts/build-safari.mjs caches Kokoro fp32 files and stages weights plus all 28 English voices into the Safari app bundle without bloating dist/chrome, dist/firefox, or dist/safari

### 2026-12-14 06:17 UTC
- **Progress:** ☑ Checked (Requirements): engine/engine.mjs detects bundled models under extension models/ and loads weights and voices locally without Hugging Face network requests

### 2026-12-13 17:32 UTC

- **Progress:** Started work

### 2026-12-13 17:31 UTC

- **Note:** Item created
