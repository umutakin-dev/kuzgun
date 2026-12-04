# Short prose list items are skipped by MIN_PARAGRAPH_CHARS

**Type:** 🐛 Bug
**Status:** 📋 Backlog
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
- **Effort:**

## Actual

- **Start:**
- **End:**
- **Effort:**

## Requirements

- [ ]

## Checklist

- [ ] Reproduced
- [ ] Root cause identified
- [ ] Fix implemented
- [ ] Fix verified — bug no longer reproduces
- [ ] Regression tested

## Log

### 2026-12-03 09:15 UTC

- **Note:** Item created
