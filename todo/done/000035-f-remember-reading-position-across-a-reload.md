# Remember reading position across a reload

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟢 LOW
**Tracked In:** local
**Created:** 2026-08-03

**Parent:** 000028

## Description

Reading state lives entirely in the content script, so it dies with the page. Reload, navigate away and back, or restart the browser, and a 219-paragraph article starts again from paragraph one with no way back except pressing Next a hundred times.

Long documents are exactly what this tool is for, which makes losing your place in one worse than it sounds.

**Approach:** keep the position per URL in `chrome.storage.local` — paragraph index plus a short text fingerprint of that paragraph. When a session starts on a URL with a saved position, offer to resume rather than jumping there silently; a reader who deliberately went back to the top should not be dragged forward.

The fingerprint matters because pages change. If the saved paragraph text no longer appears, the position is stale and should be discarded rather than trusted to still mean the same place. Entries should also expire, so storage does not accumulate one for every page ever read.


## Definition of Done

Reading position (chunk, paragraph, text fingerprint, savedAt) is saved per URL in chrome.storage.local as reading progresses past the start Reopening a page with a matching saved position offers a Resume button in the toolbar without forcing a jump Stale positions whose fingerprint no longer matches the page are discarded quietly Expired entries (>30 days) and overflow (>200 URLs) are pruned automatically Finishing a document clears its saved position; verified with unit tests and real-Chrome Playwright E2E tests

## Estimation

- **Start:**
- **End:**
- **Effort:** ~11m (p75 57m)

## Actual

- **Start:** 2026-12-04 09:32 UTC
- **End:** 2026-12-04 09:37 UTC
- **Effort:** 5m

## Requirements

- [x] Position saved per URL as reading progresses
- [x] Resume is offered, not forced
- [x] Stale positions detected by fingerprint and discarded
- [x] Old entries expire rather than accumulating
- [x] Finishing a document clears its position

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-04 09:37 UTC
- **Note:** Took 5m against an estimate of 11m (0.5x) — measured since `todo start`.

### 2026-12-04 09:37 UTC

- **Progress:** Completed

### 2026-12-04 09:37 UTC
- **Progress:** Implemented per-URL reading position persistence in chrome.storage.local with 80-char chunk fingerprint matching, 30-day TTL + 200-entry LRU pruning, clear-on-finish, and an unobtrusive toolbar Resume pill (offered, never forced). Retired 000042 and 000036 as superseded by 000053. Verified with 3 unit test groups in tests/content.test.js (465/465 Node) and a real-Chrome reload + Resume E2E test in tests/e2e/extension.e2e.test.mjs (17/17 Chrome E2E).

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Requirements): Finishing a document clears its position

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Requirements): Old entries expire rather than accumulating

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Requirements): Stale positions detected by fingerprint and discarded

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Requirements): Resume is offered, not forced

### 2026-12-04 09:37 UTC
- **Progress:** ☑ Checked (Requirements): Position saved per URL as reading progresses

### 2026-12-04 09:32 UTC

- **Progress:** Started work

### 2026-08-03

- **Note:** Item created
