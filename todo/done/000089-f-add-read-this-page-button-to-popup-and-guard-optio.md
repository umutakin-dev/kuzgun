# Add Read this page button to popup and guard optional browser APIs

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-08 19:43 UTC

**Parent:** 000037

## Description

Add a primary Read this page / Stop reading button to popup.html so users can start reading directly from the toolbar popup (immediately helpful on Microsoft Edge where Ctrl+Shift+U is reserved by built-in Read Aloud, and required for future Firefox for Android support), and guard chrome.contextMenus and chrome.commands calls in background.js so unsupported platforms do not throw on startup.

## Definition of Done

Popup shows a primary Read this page / Stop reading button that toggles reading on the active tab via background.js, background.js safely guards optional chrome.contextMenus and chrome.commands listeners so browsers without them load without throwing, and unit/E2E tests cover both.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~6m (p75 19m)

## Actual

- **Start:** 2026-12-10 13:15 UTC
- **End:** 2026-12-10 13:23 UTC
- **Effort:** 8m

## Requirements

- [ ]

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-10 13:23 UTC

- **Progress:** Completed

### 2026-12-10 13:23 UTC
- **Delivered:** PR #72 (feat: add Read this page button to popup and guard optional browser APIs)

### 2026-12-10 13:22 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-10 13:22 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-10 13:22 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-10 13:22 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-10 13:22 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-10 13:22 UTC
- **Progress:** Added primary Read this page / Stop reading button to popup (popup.html, popup.css, popup.js), GET_TAB_STATE / TOGGLE_ACTIVE_TAB in background.js, GET_READING_STATE in content.js, and guarded optional contextMenus/commands/action/tabs listeners for platforms like Firefox for Android. Verified 530/530 unit+integration tests, Chrome/Edge/Brave/Firefox E2E (19/19, 19/19, 19/19, 7/7), and signed macOS Safari build.

### 2026-12-10 13:15 UTC

- **Progress:** Started work

### 2026-12-10 13:15 UTC
- **Note:** Parent set to #000037 (Make Read Aloud pleasant to use)

### 2026-12-08 19:43 UTC

- **Note:** Item created
