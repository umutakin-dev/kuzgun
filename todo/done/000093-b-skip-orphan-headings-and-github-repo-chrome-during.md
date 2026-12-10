# Skip orphan headings and GitHub repo chrome during extraction

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-10 14:31 UTC

**Parent:** 000037

## Description

On Wikipedia (Raven, Kuzgun Dam), headings like See also whose bullets were all link-list items are still read as orphan headings. On GitHub repository pages (e.g. facebookresearch/universal-brain), screen-reader-only navigation headings (Repository navigation, Folders and files, Repository files navigation), repo file-tree chrome (Latest commit, History), and sidebar orphan headings (Resources, Code of conduct, Stars, Watchers, Forks, Languages) leak into extracted text. Drop orphan headings whose section has no readable body, skip sr-only/visually-hidden interface headings and GitHub repo chrome around the README article, and add real page fixtures under tests/fixtures/pages/.

## Definition of Done

Orphan headings with no readable content before the next heading or end of document are dropped, visually-hidden/sr-only chrome and GitHub repo navigation/sidebar around the README are skipped, extraction and buildTextIndex stay in exact sync via skipRule, and Wikipedia + GitHub fixtures/tests cover both.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~11m (p75 29m)

## Actual

- **Start:** 2026-12-10 14:31 UTC
- **End:** 2026-12-10 14:40 UTC
- **Effort:** 9m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-10 14:40 UTC

- **Progress:** Completed

### 2026-12-10 14:40 UTC
- **Delivered:** PR #73 (fix: drop orphan headings and skip GitHub repo chrome and code blocks)

### 2026-12-10 14:38 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-10 14:38 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-10 14:38 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-10 14:38 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-10 14:38 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-10 14:38 UTC
- **Progress:** Dropped orphan headings with no readable body (Wikipedia See also, sidebar headings), narrowed `<main>` to a single dominant `<article>` when it contains the page `<h1>` (GitHub repo READMEs), skipped sr-only/visually-hidden elements (utility classes + 1x1 CSS clip boxes), and skipped .highlight/.codehilite/.sourceCode-wrapped `<pre>` code blocks. Added github-repo.html fixture plus pages.test.js and textkit.test.js coverage; 536/536 tests pass.

### 2026-12-10 14:31 UTC

- **Progress:** Started work

### 2026-12-10 14:31 UTC
- **Note:** Dedup check: ran todo similar; open items 000088, 000024, 000070, and 000080 do not cover text extraction, orphan headings, or GitHub repo page chrome.

### 2026-12-10 14:31 UTC

- **Note:** Item created
