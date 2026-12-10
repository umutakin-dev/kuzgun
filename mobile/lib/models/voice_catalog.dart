/// Authoritative Kokoro v1.0 speaker ID table matching sherpa-onnx's
/// `kokoro-int8-multi-lang-v1_0` (`voices.bin`, 000094).
class KokoroVoice {
  const KokoroVoice({
    required this.sid,
    required this.id,
    required this.name,
    required this.language,
    required this.gender,
    this.espeakVoice,
  });

  final int sid;
  final String id;
  final String name;
  final String language;
  final String gender;

  /// espeak-ng voice id passed to piper_phonemize (null = use sherpa-onnx lexicon, e.g. Mandarin).
  final String? espeakVoice;

  String get displayLabel => '$name ($language · $gender)';
}

class VoiceCatalog {
  const VoiceCatalog._();

  static const int defaultSid = 3; // af_heart

  static const List<KokoroVoice> curated = [
    KokoroVoice(sid: 3, id: 'af_heart', name: 'Heart', language: 'US English', gender: 'F', espeakVoice: 'en-us'),
    KokoroVoice(sid: 2, id: 'af_bella', name: 'Bella', language: 'US English', gender: 'F', espeakVoice: 'en-us'),
    KokoroVoice(sid: 7, id: 'af_nova', name: 'Nova', language: 'US English', gender: 'F', espeakVoice: 'en-us'),
    KokoroVoice(sid: 9, id: 'af_sarah', name: 'Sarah', language: 'US English', gender: 'F', espeakVoice: 'en-us'),
    KokoroVoice(sid: 10, id: 'af_sky', name: 'Sky', language: 'US English', gender: 'F', espeakVoice: 'en-us'),
    KokoroVoice(sid: 11, id: 'am_adam', name: 'Adam', language: 'US English', gender: 'M', espeakVoice: 'en-us'),
    KokoroVoice(sid: 14, id: 'am_fenrir', name: 'Fenrir', language: 'US English', gender: 'M', espeakVoice: 'en-us'),
    KokoroVoice(sid: 16, id: 'am_michael', name: 'Michael', language: 'US English', gender: 'M', espeakVoice: 'en-us'),
    KokoroVoice(sid: 21, id: 'bf_emma', name: 'Emma', language: 'UK English', gender: 'F', espeakVoice: 'en-gb'),
    KokoroVoice(sid: 26, id: 'bm_george', name: 'George', language: 'UK English', gender: 'M', espeakVoice: 'en-gb'),
    KokoroVoice(sid: 24, id: 'bm_daniel', name: 'Daniel', language: 'UK English', gender: 'M', espeakVoice: 'en-gb'),
    KokoroVoice(sid: 28, id: 'ef_dora', name: 'Dora', language: 'Spanish', gender: 'F', espeakVoice: 'es'),
    KokoroVoice(sid: 30, id: 'ff_siwis', name: 'Siwis', language: 'French', gender: 'F', espeakVoice: 'fr-fr'),
    KokoroVoice(sid: 35, id: 'if_sara', name: 'Sara', language: 'Italian', gender: 'F', espeakVoice: 'it'),
    KokoroVoice(sid: 47, id: 'zf_xiaoxiao', name: 'Xiaoxiao', language: 'Mandarin', gender: 'F'),
  ];

  static KokoroVoice bySid(int sid) =>
      curated.firstWhere((v) => v.sid == sid, orElse: () => curated.first);
}
