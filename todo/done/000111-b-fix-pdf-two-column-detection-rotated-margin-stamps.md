# Fix PDF two-column detection, rotated margin stamps, and figure text interleaving

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-18

## Description



## Estimation

- **Start:**
- **End:**
- **Effort:**

## Actual

- **Start:** 2026-12-18
- **End:** 2026-12-20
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

### 2026-12-20

- **Progress:** Completed

### 2026-12-18
- **Progress:** Detected bottom-of-column footnotes (leading superscript + smaller font in lower page zone) and deferred them to end of page so left-column prose flows directly into the right column

### 2026-12-18
- **Progress:** Filtered raised superscript author-affiliation and footnote markers in pdfkit.js assembleLines while preserving math exponents like 10−55

### 2026-12-18
- **Progress:** Fixed pdfkit 2-column valley gutter detection, rotated margin/axis text skipping, spanning line grouping, and raised superscript attachment; verified against arXiv 2612.29450 and added unit tests

### 2026-12-18

- **Progress:** Started work

### 2026-12-18

- **Note:** Item created
