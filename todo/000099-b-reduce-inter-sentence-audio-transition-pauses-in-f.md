# Reduce inter-sentence audio transition pauses in Firefox and browser engine

**Type:** 🐛 Bug
**Status:** 📋 Backlog
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-11 09:57 UTC

## Description

Debug logs show Firefox adds ~650ms of dead time per sentence transition at 2.0x speed (vs ~200ms in Chrome) due to per-sentence HTMLAudioElement sink spin-up and ONNX leading/trailing silence padding. Trim dead silence in speechkit and investigate single-element or low-latency playback handoff in Firefox.

## Definition of Done

Measured wall-clock sentence transition overhead in Firefox drops significantly without clipping speech or breaking word highlight timing, verified by unit tests and a live Firefox debug log.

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

### 2026-12-11 09:58 UTC
- **Note:** Dedup check: ran todo similar; candidates 000097/000086/000095/000024/000070/000080/000088 do not cover Firefox inter-sentence audio transition pauses.

### 2026-12-11 09:57 UTC

- **Note:** Item created
