# Skip image captions and Wikipedia stub boxes during extraction

**Type:** 🐛 Bug
**Status:** 📋 Backlog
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
- **Effort:**

## Actual

- **Start:**
- **End:**
- **Effort:**

## Requirements

- [ ] Skip FIGCAPTION (and legacy MediaWiki .thumbcaption) in textkit skipRule
- [ ] Add asbox to WIKI_MBOX_CLASS in textkit.js so Wikipedia stub notices and orphan References headings above them are skipped
- [ ] Add regression tests in tests/textkit.test.js and tests/pages.test.js

## Checklist

- [ ] Reproduced
- [ ] Root cause identified
- [ ] Fix implemented
- [ ] Fix verified — bug no longer reproduces
- [ ] Regression tested

## Log

### 2026-12-13 17:47 UTC

- **Note:** Item created
