# Read PDF documents aloud with sentence and word highlighting

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-14 07:36 UTC

## Description

Allow users to listen to PDF documents (web PDFs and local PDF files) with Kuzgun's Kokoro TTS and live sentence/word highlighting. Browser built-in PDF viewers block standard content-script DOM reading, so provide a clean PDF text-extraction and reader view (e.g. bundled PDF.js text layer) with column/header-footer cleanup.

## Definition of Done

Opening or invoking Kuzgun on a PDF renders readable text with sentence/word highlighting, skips running headers/footers/page numbers where possible, works on Chrome/Firefox/Edge/Safari, and is covered by automated tests.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~7m (p75 34m)

## Actual

- **Start:** 2026-12-14 08:57 UTC
- **End:** 2026-12-14 09:14 UTC
- **Effort:** 17m

## Requirements

- [x] Detect PDF tabs when Kuzgun is invoked and open or render them in a Kuzgun PDF reader view using bundled PDF.js (no CDN)
- [x] Extract reading-order text across multi-column layouts and skip repetitive page headers/footers
- [x] Support live sentence and word highlighting, click/selection jump, and reading position resume across PDF pages
- [x] Add automated tests with sample PDF fixtures

## Checklist

- [ ] Design/approach decided
- [ ] Implementation complete
- [ ] Tested
- [ ] Code reviewed
- [ ] Documentation updated

## Log

### 2026-12-14 09:14 UTC
- **Note:** Took 17m against an estimate of 7m (2.4x) — measured since `todo start`.

### 2026-12-14 09:14 UTC

- **Progress:** Completed

### 2026-12-14 09:14 UTC
- **Progress:** ☑ Checked (Requirements): Add automated tests with sample PDF fixtures

### 2026-12-14 09:14 UTC
- **Progress:** ☑ Checked (Requirements): Support live sentence and word highlighting, click/selection jump, and reading position resume across PDF pages

### 2026-12-14 09:14 UTC
- **Progress:** ☑ Checked (Requirements): Extract reading-order text across multi-column layouts and skip repetitive page headers/footers

### 2026-12-14 09:14 UTC
- **Progress:** ☑ Checked (Requirements): Detect PDF tabs when Kuzgun is invoked and open or render them in a Kuzgun PDF reader view using bundled PDF.js (no CDN)

### 2026-12-14 08:57 UTC

- **Progress:** Started work

### 2026-12-14 07:36 UTC

- **Note:** Item created
