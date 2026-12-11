# Kuzgun Mobile

Offline-first Flutter reader app (Android, iOS, macOS) that runs Kokoro v1.0 INT8 (`kokoro-int8-multi-lang-v1_0`, ~126 MB one-time download) on-device using `sherpa_onnx` + `piper_phonemize` inside a background Dart `Isolate`.

## Features (vertical slice — `000094`)

- On-demand download and streaming extraction of `kokoro-int8-multi-lang-v1_0.tar.bz2` into app support storage
- On-device Kokoro INT8 synthesis at `1.0x` inside a dedicated background `Isolate` with `piper_phonemize` G2P (`espeak-ng-data/`)
- 2-sentence lookahead synthesis and per-session WAV caching
- Pitch-preserved playback via `just_audio` (`0.5x`–`3.0x`) with tap-to-jump sentence navigation and voice picker
- Pure-Dart URL fetching, article extraction, sentence splitting, and spoken-form normalization (plus a **Paste text** dialog)

## Development

```bash
cd mobile
flutter pub get
flutter analyze
flutter test
flutter run
```
