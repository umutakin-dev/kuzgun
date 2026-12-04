# Skip non-Latin characters read as Japanese letter in English

**Type:** 🐛 Bug
**Status:** 📋 Backlog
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

### 2026-12-04 06:24 UTC

- **Note:** Item created
