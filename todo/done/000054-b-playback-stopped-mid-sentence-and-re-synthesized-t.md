# Playback stopped mid-sentence and re-synthesized the chunk on the browser engine

**Type:** 🐛 Bug
**Status:** ✅ Retired
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-11-23 12:52 UTC

**Parent:** 000028

## Description

Seen by Umut in Firefox on the Mac, reading z.ai/blog/glm-5.4 at 2x on the browser engine: playback stopped mid-sentence in paragraph 14 and the chunk was synthesized again. That is the playChunkWithServer catch path: a playback error, a health check, Retrying, a full re-synthesis. What threw is unknown. Ruled out from Firefox 160's source: idle suspension of the background page, since every event and API call resets its idle timer.

## Estimation

- **Start:**
- **End:**
- **Effort:**

## Actual

- **Start:**
- **End:** 2026-12-04 10:25 UTC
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

### 2026-12-04 10:25 UTC
- **Decision:** RETIRED — Not reproduced since 000053/000059 (per-page sentence record and player self-advance); file a fresh bug with a debug log if ever seen again

### 2026-12-04 08:57 UTC
- **Decision:** PARKED — reopen when a fresh debug log reproduces mid-sentence stop and re-synthesis after 000053/000059

### 2026-12-04 08:56 UTC
- **Decision:** PARKED — reopen when --until a fresh debug log reproduces mid-sentence stop and re-synthesis after 000053/000059

### 2026-11-23 22:34 UTC
- **Note:** Possible cause, from 000059 (2026-11-24): Firefox throttles a hidden tab, and every sentence boundary goes through the tab. A stall there that hits the retry path would look like this stop and re-synthesis. Check tab.stall hidden=true in the next log of this.

### 2026-11-23 12:52 UTC
- **Note:** Waiting on 000052: catch the next occurrence in the debug log, then find the cause.

### 2026-11-23 12:52 UTC

- **Note:** Item created
