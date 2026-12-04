# Skip non-Latin characters read as Japanese letter in English

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-04 06:24 UTC

**Parent:** 000037

## Description

On English Wikipedia pages with inline foreign-script glosses — e.g. Godzilla (`(グジラ)`, `(ゴジラ)`, `(ゴリラ, "gorilla")`, `(鯨, "whale")`) and Katana (`(刀, かたな; lit. 'one-sided blade')`, `(打刀, うちがたな; lit. 'striking sword')`, `(刀)`) — Kokoro's English espeak-ng phonemizer reads every non-Latin character aloud as "Japanese letter, Japanese letter, Japanese letter" (or "Chinese letter").

Umut hit this repeatedly in Firefox and Chrome (2026-12-02 and 2026-12-04).

Handle non-Latin script runs in `spokenForm()` inside `extension/lib/textkit.js` (along with any leftover empty parentheses or leading punctuation like `(刀)` -> `""` and `(刀, かたな; lit. 'one-sided blade')` -> `(lit. 'one-sided blade')`) so `spansToPage()` keeps word highlighting aligned on the original page text. Keep in mind `000043` if multi-language voices are added later — this rule should apply when speaking in a Latin-script voice.

## Definition of Done

- Non-Latin script runs (Japanese/CJK/etc.) in English reading are stripped in `spokenForm()` instead of spoken as "Japanese letter"
- Leftover empty parentheses and punctuation around stripped glosses clean up naturally
- Highlighting stays aligned via `spansToPage()`
- Cases added to `tests/manual/speech-cases.html` and `tests/textkit.test.js`

## Estimation

- **Start:**
- **End:**
- **Effort:** ~11m (p75 57m)

## Actual

- **Start:** 2026-12-04 08:17 UTC
- **End:** 2026-12-04 08:20 UTC
- **Effort:** 3m

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [x] Fix verified — bug no longer reproduces
- [x] Regression tested

## Log

### 2026-12-04 08:20 UTC
- **Note:** Took 3m against an estimate of 11m (0.3x) — measured since `todo start`.

### 2026-12-04 08:20 UTC

- **Progress:** Completed

### 2026-12-04 08:20 UTC
- **Progress:** Added nonLatinRuns() to spokenForm() in textkit.js: strips non-Latin script runs (CJK, Kana, Hangul, Cyrillic, Arabic, Hebrew, Indic, 2+ letter Greek words, and CJK marks like ー/々), cleans up leftover empty parentheses/language labels/separators, preserves Latin diacritics, IPA marks, and lone Greek symbols, and keeps word highlighting aligned via spansToPage(). Added cases to tests/manual/speech-cases.html and tests/textkit.test.js; 451/451 Node tests and 15/15 real-Chrome E2E tests pass.

### 2026-12-04 08:20 UTC
- **Progress:** ☑ Checked (Checklist): Regression tested

### 2026-12-04 08:20 UTC
- **Progress:** ☑ Checked (Checklist): Fix verified — bug no longer reproduces

### 2026-12-04 08:20 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-04 08:20 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-04 08:20 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-04 08:17 UTC

- **Progress:** Started work

### 2026-12-04 06:24 UTC

- **Note:** Item created
