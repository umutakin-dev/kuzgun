# Avoid browser-engine fallback during server cold-start synthesis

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
- **Progress:** Fixed server cold-start health timeout race in background.js (in-flight tracking + refresh serverSeen on success) and offloaded sync synthesis in main.py with _synth_lock; added regression tests

### 2026-12-18

- **Progress:** Started work

### 2026-12-18

- **Note:** Item created
