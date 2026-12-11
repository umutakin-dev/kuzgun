# Fix parenthesized acronyms, title abbreviations, Wikipedia banners, and popup cutoff

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-11 09:57 UTC

## Description

Fix browser-engine pronunciation of parenthesized/isolated acronyms like (IDF), (AWS), (FAQ), add missing military/title abbreviations like Maj. and Brig. to splitIntoSentences, skip Wikipedia ambox editorial banners, and compact the popup layout so Save Settings fits within Firefox's 600px cap without scrolling.

## Definition of Done

Parenthesized initialisms speak letter-by-letter on browser engine without breaking word acronyms like NATO/NASA, Maj. Gen. no longer splits sentences, Wikipedia ambox boxes are skipped, popup Save Settings sits above 600px, and npm test + E2E pass.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~9m (p75 29m)

## Actual

- **Start:** 2026-12-11 09:58 UTC
- **End:** 2026-12-11 10:08 UTC
- **Effort:** 10m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [ ] Regression tested

## Log

### 2026-12-11 10:08 UTC

- **Progress:** Completed

### 2026-12-11 10:08 UTC
- **Delivered:** PR #75 (fix: preserve parenthesized acronyms, title abbreviations, and popup height)

### 2026-12-11 10:07 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-11 10:07 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-11 10:07 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-11 10:07 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-11 10:07 UTC
- **Progress:** Added engine/phonemizer.mjs wrapper bundled via scripts/build-engine.mjs to preserve English initialisms ((IDF), (AWS), (FAQ), (NGO)) and 2-3 letter possessives (IDF's, MIT's, UK's) in espeak-ng, added missing military/academic abbreviations (Maj., Brig., Adm., etc.), skipped MediaWiki mbox editorial banners (ambox/ombox/xambox), lowercased possessive word acronyms (RAM's), and collapsed popup advanced settings into a `<details>` section so Save Settings stays under Firefox's 600px cap. Verified: npm test 544/544, npm run test:e2e:chrome 19/19.

### 2026-12-11 09:58 UTC

- **Progress:** Started work

### 2026-12-11 09:58 UTC
- **Note:** Dedup check: ran todo similar; only candidate 000096 is mobile Dart port, none covers desktop extension fixes.

### 2026-12-11 09:57 UTC

- **Note:** Item created
