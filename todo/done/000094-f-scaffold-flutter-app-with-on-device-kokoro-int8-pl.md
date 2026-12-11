# Scaffold Flutter app with on-device Kokoro INT8 playback

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-10 14:56 UTC

**Parent:** 000086

## Description

Create mobile/ Flutter app (Android, iOS, macOS) integrating sherpa_onnx with Kokoro v1.0 INT8 (kokoro-int8-multi-lang-v1_0) in a background Isolate, on-demand model download with progress, pure-Dart URL/HTML article extraction and sentence splitting, pitch-preserved just_audio playback (0.5x-3.0x) with 2-sentence lookahead, and a reader UI.

## Definition of Done

mobile/ builds and passes flutter test, downloads kokoro-int8-multi-lang-v1_0 once into app storage, synthesizes and plays a fetched web article sentence-by-sentence on-device with measured RTF on a real emulator/device, and stays cleanly isolated from desktop extension builds.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~6m (p75 19m)

## Actual

- **Start:** 2026-12-10 14:56 UTC
- **End:** 2026-12-10 16:04 UTC
- **Effort:** 1h08

## Requirements

- [ ]

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-10 16:04 UTC
- **Note:** Took 1h08 against an estimate of 6m (11.3x) — measured since `todo start`.

### 2026-12-10 16:04 UTC

- **Progress:** Completed

### 2026-12-10 16:04 UTC
- **Delivered:** PR #74 (feat: scaffold Flutter mobile app with on-device Kokoro INT8 playback)

### 2026-12-10 16:02 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-10 16:02 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-10 16:02 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-10 16:02 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-10 16:02 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-10 16:01 UTC
- **Progress:** Scaffolded mobile/ Flutter app (Android, iOS, macOS) with sherpa_onnx Kokoro INT8, piper_phonemize G2P (espeak-ng-data), streaming tar.bz2 download, pure-Dart HTML extraction/spoken forms, 2-sentence lookahead, and pitch-preserved just_audio playback. Verified on Pixel_API35 Android emulator: 1.7x RT synthesis, ~666 MB native heap / ~939 MB PSS total, zero skipped sentences or OOV drops, and Paste text dialog fixed with regression test (flutter analyze 0 issues, flutter test 7/7, npm test 536/536).

### 2026-12-10 14:56 UTC

- **Progress:** Started work

### 2026-12-10 14:56 UTC
- **Note:** Dedup check: ran todo similar; 000086 is the parent epic with no existing child items.

### 2026-12-10 14:56 UTC

- **Note:** Item created
