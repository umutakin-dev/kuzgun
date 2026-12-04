# Jumping back to an evicted sentence hangs playback

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-04 06:24 UTC

**Parent:** 000028

## Description

On a long page (Wikipedia "Katana", Umut, 2026-12-04, `read-aloud-log-20261204-0552.txt`), background synthesis filled the 64MB `record` cap (`RECORD_CAP_BYTES`) and evicted chunks `0..10` while keeping far-ahead chunks `11..133`.

When the reader jumped back to chunk `10` (and later chunk `11` after it was also evicted), playback hung silently.

Why: in `extension/lib/record.js`, `evictBehind()` only ever drops entries with `k < cursor`, and `next()` only considers there to be room if `used < capBytes || [...audio.keys()].some((k) => k < cursor)`. Once every entry behind `cursor` has been evicted, jumping back to an evicted chunk leaves `used >= capBytes` and zero keys `< cursor`, so `next()` returns `-1` and refuses to synthesize the sentence the reader is waiting on.

**Fix:** When `used >= capBytes` and nothing behind `cursor` can be evicted, allow `record.js` to evict furthest-ahead cached entries (`k > i`) so a backward jump can always synthesize `cursor` and what immediately follows it, while stopping once no cached entry lies further ahead than `i` (no thrashing).

## Definition of Done

- Jumping back to an evicted sentence when `used >= capBytes` synthesizes it instead of returning `-1` from `record.next()`
- Eviction drops behind `cursor` first, then furthest-ahead (`k > i`) when needed, and stops once nothing further ahead exists so the record never thrashes
- Unit tests in `tests/record.test.js` (and `tests/content.test.js` if helpful) fail on the old code and pass with the fix

## Estimation

- **Start:**
- **End:**
- **Effort:** ~13m (p75 1h12)

## Actual

- **Start:** 2026-12-04 06:31 UTC
- **End:** 2026-12-04 07:09 UTC
- **Effort:** 38m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-04 07:09 UTC
- **Note:** Took 38m against an estimate of 13m (2.9x) — measured since `todo start`.

### 2026-12-04 07:09 UTC

- **Progress:** Completed

### 2026-12-04 07:09 UTC
- **Delivered:** PR #37 (fix: evict furthest-ahead cached audio when jumping back into evicted sentences)

### 2026-12-04 07:09 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-04 06:34 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-04 06:34 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-04 06:34 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-04 06:34 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-04 06:33 UTC
- **Progress:** Fixed record.js next() and evict() to drop furthest-ahead cached entries (k > i) when jumping back into evicted audio while at capBytes; added 3 regression tests in tests/record.test.js

### 2026-12-04 06:31 UTC

- **Progress:** Started work

### 2026-12-04 06:24 UTC

- **Note:** Item created
