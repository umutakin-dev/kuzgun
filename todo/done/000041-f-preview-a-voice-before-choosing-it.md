# Preview a voice before choosing it

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟢 LOW
**Tracked In:** local
**Created:** 2026-08-03

**Parent:** 000037

## Description

The popup lists 21 voices by name and gender — Alloy, Aoede, Bella, Heart, Jessica, Kore — which say nothing about how any of them sounds. Choosing means saving, starting a reading, listening, and going back if it was wrong. Nobody will work through 21 voices that way, so most users will hear one voice forever and never learn they had a choice.

A play button beside the selector, synthesizing a fixed sample sentence. The server already does everything needed; this is a `/api/tts` call and an `<audio>` element in the popup.

Two details worth getting right. The sample should be long enough to judge — a single word is not enough to tell voices apart — and it should preview at the user's chosen speed, since a voice that is pleasant at 1x can be unusable at 2x. Caching samples avoids re-synthesizing the same sentence every time the popup opens.

Depends on #000032: previewing a British voice that is pronounced with American phonemes would be actively misleading, since the accent is exactly what is being judged.


## Definition of Done

Play/Stop preview button sits beside the popup voice selector Preview speaks a sample sentence long enough to judge voice and accent at the currently selected speed (synthesized at 1.0x, played via audio.playbackRate) Preview samples are cached in memory and chrome.storage.session so reopening the popup does not re-synthesize Degrades cleanly when no Kokoro engine is available Verified with unit tests in tests/popup.test.js and real-Chrome E2E tests

## Estimation

- **Start:**
- **End:**
- **Effort:** ~11m (p75 19m)

## Actual

- **Start:** 2026-12-04 09:50 UTC
- **End:** 2026-12-04 09:57 UTC
- **Effort:** 7m

## Requirements

- [x] Play button beside the voice selector
- [x] Sample long enough to judge a voice by
- [x] Preview uses the currently selected speed
- [x] Samples cached rather than re-synthesized each time
- [x] Degrades sensibly when the server is unavailable
- [x] Preview reflects the voice's real accent, per #000032

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-04 09:57 UTC

- **Progress:** Completed

### 2026-12-04 09:57 UTC
- **Progress:** Added Play/Stop voice preview button beside the popup voice selector (popup.html, popup.css, popup.js). Synthesizes a sample sentence at 1.0x via TTS_REQUEST (using the active server or browser engine with each voice's real accent), plays at the selected speed via audio.playbackRate (updating live as the speed slider moves), caches samples in memory and chrome.storage.session across popup opens, and degrades cleanly when no Kokoro engine is available. Verified with unit tests in tests/popup.test.js and real-Chrome E2E tests.

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Requirements): Preview reflects the voice's real accent, per #000032

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Requirements): Degrades sensibly when the server is unavailable

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Requirements): Samples cached rather than re-synthesized each time

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Requirements): Preview uses the currently selected speed

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Requirements): Sample long enough to judge a voice by

### 2026-12-04 09:57 UTC
- **Progress:** ☑ Checked (Requirements): Play button beside the voice selector

### 2026-12-04 09:50 UTC

- **Progress:** Started work

### 2026-08-03

- **Note:** Item created
