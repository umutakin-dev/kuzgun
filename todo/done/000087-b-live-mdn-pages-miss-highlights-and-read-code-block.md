# Live MDN pages miss highlights and read code blocks

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-06 22:10 UTC

## Description

Live MDN Web Docs (2026 Web Components DOM) misses live highlights on extracted chunks and reads skip-link navigation and custom `<mdn-code-example>` code blocks. Capture a fresh MDN fixture in tests/fixtures/pages, update textkit skipRule and text indexing for the new DOM, and add regression tests.

## Definition of Done

Fresh live MDN fixture highlights cleanly in textkit without reading skip links or code examples, with regression tests passing.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~6m (p75 11m)

## Actual

- **Start:** 2026-12-07 13:03 UTC
- **End:** 2026-12-07 13:32 UTC
- **Effort:** 29m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-07 13:32 UTC
- **Note:** Took 29m against an estimate of 6m (4.8x) — measured since `todo start`.

### 2026-12-07 13:32 UTC

- **Progress:** Completed

### 2026-12-07 13:32 UTC
- **Delivered:** PR #63 (fix: handle display:contents containers and MDN code blocks in textkit)

### 2026-12-07 13:21 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-07 13:21 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-07 13:21 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-07 13:21 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-07 13:21 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-07 13:21 UTC
- **Progress:** Root cause: live MDN sets display:contents on `<main class="layout__content">`, so checkVisibility() returned false and skipped the entire article, forcing content.js onto document.body.innerText (reading skip links/code) with an empty article textIndex. Fixed isHidden() for display:contents, skipped `<mdn-code-example>` and syntax-highlighted `<pre>`, captured mdn-guide.html fixture, and verified unit + real-Chrome/Firefox E2E + live MDN.

### 2026-12-07 13:03 UTC

- **Progress:** Started work

### 2026-12-06 22:10 UTC

- **Note:** Item created
