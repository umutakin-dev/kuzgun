# Reduce inter-sentence audio transition pauses in Firefox and browser engine

**Type:** 🐛 Bug
**Status:** 🔨 In Progress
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
- **Effort:** ~10m (p75 24m)

## Actual

- **Start:** 2026-12-11 10:14 UTC
- **End:**
- **Effort:**

## Requirements

- [ ]

## Checklist

- [x] Reproduced
- [x] Root cause identified
- [x] Fix implemented
- [ ] Fix verified — bug no longer reproduces
- [ ] Regression tested

## Log

### 2026-12-11 10:26 UTC
- **Progress:** ☑ Checked (Checklist): Fix implemented

### 2026-12-11 10:26 UTC
- **Progress:** ☑ Checked (Checklist): Root cause identified

### 2026-12-11 10:26 UTC
- **Progress:** ☑ Checked (Checklist): Reproduced

### 2026-12-11 10:26 UTC
- **Progress:** Benchmarked Chrome and Firefox sentence handoff: separate `<audio>` per sentence added ~200ms in Chrome and ~90-650ms in Firefox; reusing one `<audio>` routed through AudioContext.createMediaElementSource dropped overhead to ~0ms in both browsers while preserving pitch. Added trimSilence (20ms lead / 50ms tail) in engine/speechkit.mjs. Verified: npm test 547/547, test:e2e:chrome 19/19 (3-sentence tests ~730ms faster), test:e2e:firefox 7/7.

### 2026-12-11 10:14 UTC

- **Progress:** Started work

### 2026-12-11 09:58 UTC
- **Note:** Dedup check: ran todo similar; candidates 000097/000086/000095/000024/000070/000080/000088 do not cover Firefox inter-sentence audio transition pauses.

### 2026-12-11 09:57 UTC

- **Note:** Item created
