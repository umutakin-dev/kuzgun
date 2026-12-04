# Short prose list items are skipped by MIN_PARAGRAPH_CHARS

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-03 09:15 UTC

**Parent:** 000028

## Description

On `https://adam.ci/train/goals-do-not-work/` (Umut, 2026-12-03, `read-aloud-log-20261203-0025.txt`), two bullet items in a prose list were silently skipped:

- `work/career;` (12 chars)
- `traveling;` (10 chars)

The other items in the same list (`blogging, "public relations";`, `lifestyle (...);`, `socializing and human connections.`) were read because they exceeded `MIN_PARAGRAPH_CHARS` (20) or ended with a period.

Why: `worthReading()` in `extension/lib/textkit.js` drops any non-heading, non-quote block with `<= 20` characters unless it ends in `.`, `!`, `?`, or `…`. Short prose `<li>` items often have neither >20 characters nor terminal sentence punctuation (or end with `;`).

Watch out for UI/navigation lists: link menus are already filtered by `MAX_LINK_SHARE` and `NAV`/`menu` rules, so check any rule change against all saved fixtures in `tests/fixtures/pages/` to make sure page furniture does not leak in.

## Definition of Done

- Short prose list items (`<li>`) like `work/career;` and `traveling;` are read aloud instead of dropped
- Existing page fixtures in `tests/fixtures/pages/` stay free of navigation/UI list noise
- Regression test added in `tests/textkit.test.js` (and fixture if helpful)

## Estimation

- **Start:**
- **End:**
- **Effort:** ~13m (p75 57m)

## Actual

- **Start:** 2026-12-04 08:04 UTC
- **End:** 2026-12-04 08:06 UTC
- **Effort:** 2m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-04 08:06 UTC
- **Note:** Took 2m against an estimate of 13m (0.2x) — measured since `todo start`.

### 2026-12-04 08:06 UTC

- **Progress:** Completed

### 2026-12-04 08:06 UTC
- **Progress:** Exempted prose list items (direct `<li>` text and direct `<p>` children) from MIN_PARAGRAPH_CHARS in textkit.js while filtering link-heavy lists (menus, pagination, breadcrumbs) via isLinkList() and keeping nested metadata divs excluded. Added 5 regression tests in tests/textkit.test.js; 446/446 Node tests (all 5 saved fixtures unchanged) and 15/15 real-Chrome E2E tests pass.

### 2026-12-04 08:06 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-04 08:06 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-04 08:06 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-04 08:06 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-04 08:06 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-04 08:04 UTC

- **Progress:** Started work

### 2026-12-03 09:15 UTC

- **Note:** Item created
