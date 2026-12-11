# Kuzgun Mobile app for share-to-listen offline audio

**Type:** 👑 Epic
**Status:** 📋 Backlog
**Priority:** 🟢 LOW
**Tracked In:** local
**Created:** 2026-12-06 21:41 UTC

## Description

Flutter mobile app for iOS and Android where users share any web article via the OS share sheet, extract clean prose, synthesize locally on-device with Kokoro INT8 via sherpa-onnx, and listen offline with lock-screen controls. Evaluate privacy-preserving monetization (freemium Pro unlock or paid app rather than ad SDKs).

## Definition of Done

Initial spike and MVP shipped for iOS and Android supporting share-sheet capture, local Kokoro synthesis, and background audio playback.

## Items

- #000094 ✨ Scaffold Flutter app with on-device Kokoro INT8 playback
- #000095 ✨ Add OS Share Sheet capture and offline article library
- #000096 ✨ Port full textkit extraction and spoken-form rules to Dart
- #000097 ✨ Add companion bridges for iOS Safari and Firefox Android

## Progress
█████░░░░░░░░░░░░░░░ 25% (1/4)

- ✅ #000094 Scaffold Flutter app with on-device Kokoro INT8 playback
- 📋 #000095 Add OS Share Sheet capture and offline article library
- 📋 #000096 Port full textkit extraction and spoken-form rules to Dart
- 📋 #000097 Add companion bridges for iOS Safari and Firefox Android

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

- [ ] All child features identified and created
- [ ] Requirements reviewed
- [ ] All child features completed
- [ ] Integration tested end-to-end
- [ ] Documentation updated

## Log

### 2026-12-10 14:56 UTC
- **Note:** Added #000097 Add companion bridges for iOS Safari and Firefox Android to Items

### 2026-12-10 14:56 UTC
- **Note:** Added #000096 Port full textkit extraction and spoken-form rules to Dart to Items

### 2026-12-10 14:56 UTC
- **Note:** Added #000095 Add OS Share Sheet capture and offline article library to Items

### 2026-12-10 14:56 UTC
- **Note:** Added #000094 Scaffold Flutter app with on-device Kokoro INT8 playback to Items

### 2026-12-10 08:42 UTC
- **Note:** Spike 000084 (spikes/safari-web-extension/README.md) confirmed standalone iOS Safari WebGPU fp32 hits 2.1-2.77 GiB WebContent RSS (Jetsam OOM). When building Kuzgun Mobile on iOS/macOS, the native Swift app can also act as the required Safari Web Extension host app, serving INT8 Kokoro (~88 MiB) and AVAudioEngine playback over sendNativeMessage.

### 2026-12-08 19:43 UTC
- **Note:** Companion server opportunity from spike 000085: on Android, Kuzgun Mobile can also run an optional Foreground Service exposing the same http://127.0.0.1:7860 Kokoro HTTP API (with kuzgun://start-server wake-up and idle auto-stop) so Firefox for Android can use native sherpa-onnx INT8 Kokoro for live in-page word highlighting without browser WebGPU or GeckoView OOM.

### 2026-12-06 21:41 UTC

- **Note:** Item created
