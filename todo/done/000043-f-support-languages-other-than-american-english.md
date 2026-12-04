# Support languages other than American English

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟢 LOW
**Tracked In:** local
**Created:** 2026-08-03

**Parent:** 000037

## Description

Kokoro ships voices for several languages, and the server exposes English only — `VOICE_CATALOG` lists 21 voices, all `en-us` or `en-gb`, and the pipeline is hardcoded to American English. For a general audience that is a large fraction of potential users who cannot use this at all.

#000032 does the structural half of the work: deriving language from the voice and holding a pipeline per language rather than one global. Once that exists, adding a language is largely extending the catalogue, plus whatever G2P dependency it needs — several of Kokoro's languages want an extra package, which is a real install cost and interacts with #000026.

The genuinely new part is detection. Reading a French page with an English voice produces nonsense, so language should follow the document rather than a setting the user has to remember to change: `<html lang>` where present, falling back to detection from the extracted text. With a manual override, since `lang` attributes are wrong often enough to be untrustworthy.

Also worth handling: a page that is mostly one language with quotes in another. Probably out of scope for a first pass — per-document language is the useful step, per-paragraph is a refinement.


## Definition of Done

Server voice catalog extended to all 9 Kokoro v1.0 languages with optional ja/zh G2P extras documented in pyproject.toml and README Page language detected from `<html lang>` with text-based fallback in textkit.js, with manual override setting in popup Popup groups voices by language (`<optgroup>`) and previews voices with per-language sample sentences Sentence splitting and spokenForm() respect non-English and non-Latin languages without stripping target-script text or injecting English words Verified with Python, Node unit, and real-Chrome E2E tests

## Estimation

- **Start:**
- **End:**
- **Effort:** ~7m (p75 19m)

## Actual

- **Start:** 2026-12-04 10:02 UTC
- **End:** 2026-12-04 10:08 UTC
- **Effort:** 6m

## Requirements

- [x] Voice catalogue extended beyond English
- [x] Language picked from `<html lang>`, falling back to detection
- [x] Manual override for when detection is wrong
- [x] Popup groups voices by language
- [x] Per-language G2P dependencies documented, and packaged per #000026
- [x] Depends on the per-language pipelines from #000032

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-04 10:08 UTC

- **Progress:** Completed

### 2026-12-04 10:08 UTC
- **Progress:** Extended server voice catalog to all 9 Kokoro v1.0 languages with optional ja/zh G2P extras in server/pyproject.toml and README.md. Added detectLanguage() (`<html lang>` + script/stopword fallback), Unicode sentence splitting (。！？।, \p{L}\p{N}), and language-scoped spokenForm() in textkit.js. Wired auto page-language voice selection + manual Language override + grouped popup optgroups + per-language preview samples + browser-engine English-only guard. Verified across 479/479 Node tests, 18/18 Chrome E2E tests, and 87/87 Python tests.

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Requirements): Depends on the per-language pipelines from #000032

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Requirements): Per-language G2P dependencies documented, and packaged per #000026

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Requirements): Popup groups voices by language

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Requirements): Manual override for when detection is wrong

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Requirements): Language picked from `<html lang>`, falling back to detection

### 2026-12-04 10:08 UTC
- **Progress:** ☑ Checked (Requirements): Voice catalogue extended beyond English

### 2026-12-04 10:02 UTC

- **Progress:** Started work

### 2026-08-03

- **Note:** Item created
