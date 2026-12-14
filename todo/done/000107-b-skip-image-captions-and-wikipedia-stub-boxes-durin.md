# Skip image captions and Wikipedia stub boxes during extraction

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-13 17:47 UTC

## Description

Extraction currently reads figure captions (e.g. Wikipedia figcaption 'Aerial view over Barič plant, 2015') mid-article and Wikipedia asbox stub boxes ('This article about a dam... is a stub'), which also leaves an empty 'References' heading above the stub.

## Definition of Done

FIGCAPTION, MediaWiki .thumbcaption, and MediaWiki asbox stub notices are skipped by textkit skipRule, orphan headings above stub boxes are dropped, and regression tests pass.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~10m (p75 29m)

## Actual

- **Start:** 2026-12-14 06:26 UTC
- **End:** 2026-12-14 06:29 UTC
- **Effort:** 3m

## Requirements

- [x] Skip FIGCAPTION (and legacy MediaWiki .thumbcaption) in textkit skipRule
- [x] Add asbox to WIKI_MBOX_CLASS in textkit.js so Wikipedia stub notices and orphan References headings above them are skipped
- [x] Add regression tests in tests/textkit.test.js and tests/pages.test.js
- [x] Add off-by-default 'Read image captions' checkbox under Advanced settings in popup.html/popup.js wired through content.js to textkit skipRule

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-14 06:29 UTC
- **Note:** Took 3m against an estimate of 10m (0.3x) — measured since `todo start`.

### 2026-12-14 06:29 UTC

- **Progress:** Completed

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Requirements): Add off-by-default 'Read image captions' checkbox under Advanced settings in popup.html/popup.js wired through content.js to textkit skipRule

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Requirements): Add regression tests in tests/textkit.test.js and tests/pages.test.js

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Requirements): Add asbox to WIKI_MBOX_CLASS in textkit.js so Wikipedia stub notices and orphan References headings above them are skipped

### 2026-12-14 06:29 UTC
- **Progress:** ☑ Checked (Requirements): Skip FIGCAPTION (and legacy MediaWiki .thumbcaption) in textkit skipRule

### 2026-12-14 06:26 UTC

- **Progress:** Started work

### 2026-12-14 06:26 UTC
- **Decision:** Skip Wikipedia asbox stubs unconditionally; skip image captions (figcaption/.thumbcaption) by default behind an off-by-default 'Read image captions' toggle under Advanced settings for accessibility.

### 2026-12-13 17:47 UTC

- **Note:** Item created
