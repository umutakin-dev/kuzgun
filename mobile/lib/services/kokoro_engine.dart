import 'dart:async';
import 'dart:io';
import 'dart:isolate';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:piper_phonemize/piper_phonemize.dart' as piper;
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa_onnx;

import '../models/voice_catalog.dart';
import 'model_manager.dart';

/// Output of one synthesized sentence on-device (000094).
class SynthesizedSentence {
  const SynthesizedSentence({
    required this.wavPath,
    required this.audioDurationSec,
    required this.synthMs,
  });

  final String wavPath;
  final double audioDurationSec;
  final int synthMs;

  /// Real-time factor (synthTime / audioDuration). Below 1.0 means faster than real-time.
  double get rtf => audioDurationSec > 0 ? (synthMs / 1000.0) / audioDurationSec : 0;

  /// Speed multiplier (audioDuration / synthTime), e.g. 3.5x realtime.
  double get realtimeMultiple => synthMs > 0 ? audioDurationSec / (synthMs / 1000.0) : 0;
}

/// Abstract synthesis engine so unit/widget tests can inject a fast fake.
abstract class SpeechEngine {
  bool get isLoaded;
  Future<void> initialize(KokoroModelPaths paths);
  Future<SynthesizedSentence> synthesize({required String text, required int sid});
  Future<void> dispose();
}

/// Runs sherpa_onnx Kokoro INT8 inside a dedicated background Dart Isolate so
/// native ONNX inference never blocks the Flutter UI thread (000094).
///
/// Audio is always synthesized at 1.0x; playback speed is applied by the audio
/// player (`setSpeed`) to preserve natural pitch and avoid compounding speeds.
class KokoroIsolateEngine implements SpeechEngine {
  Isolate? _isolate;
  SendPort? _workerPort;
  ReceivePort? _responsePort;
  StreamSubscription<dynamic>? _responseSub;
  final Map<int, Completer<Map<String, Object?>>> _pending = {};
  int _nextId = 1;
  bool _loaded = false;
  String? _cacheDir;

  @override
  bool get isLoaded => _loaded;

  @override
  Future<void> initialize(KokoroModelPaths paths) async {
    if (_loaded) return;
    final tmp = await getTemporaryDirectory();
    final audioDir = Directory(p.join(tmp.path, 'kuzgun_wavs'));
    if (!await audioDir.exists()) await audioDir.create(recursive: true);
    _cacheDir = audioDir.path;

    final readyPort = ReceivePort();
    _isolate = await Isolate.spawn(_workerMain, readyPort.sendPort);
    _workerPort = await readyPort.first as SendPort;
    readyPort.close();

    _responsePort = ReceivePort();
    _responseSub = _responsePort!.listen((message) {
      if (message is Map<String, Object?>) {
        final id = message['id'] as int?;
        if (id != null) {
          final completer = _pending.remove(id);
          completer?.complete(message);
        }
      }
    });

    final reply = await _call({
      'cmd': 'init',
      'model': paths.model,
      'voices': paths.voices,
      'tokens': paths.tokens,
      'lexicon': paths.lexicon,
      'espeakDataDir': paths.espeakDataDir,
      'numThreads': _recommendedThreads(),
    });
    if (reply['ok'] != true) {
      throw Exception(reply['error'] ?? 'Failed to initialize Kokoro engine');
    }
    _loaded = true;
  }

  int _recommendedThreads() {
    final cores = Platform.numberOfProcessors;
    if (cores >= 6) return 4;
    if (cores >= 4) return 2;
    return 1;
  }

  @override
  Future<SynthesizedSentence> synthesize({
    required String text,
    required int sid,
  }) async {
    if (!_loaded || _cacheDir == null) {
      throw StateError('Kokoro engine is not initialized');
    }
    final outPath = p.join(
      _cacheDir!,
      's_${DateTime.now().microsecondsSinceEpoch}_$_nextId.wav',
    );
    final voice = VoiceCatalog.bySid(sid);
    final reply = await _call({
      'cmd': 'synth',
      'text': text,
      'sid': sid,
      'espeakVoice': voice.espeakVoice,
      'outPath': outPath,
    });
    if (reply['ok'] != true) {
      throw Exception(reply['error'] ?? 'Synthesis failed');
    }
    return SynthesizedSentence(
      wavPath: reply['wavPath'] as String,
      audioDurationSec: (reply['duration'] as num).toDouble(),
      synthMs: reply['synthMs'] as int,
    );
  }

  Future<Map<String, Object?>> _call(Map<String, Object?> payload) {
    final id = _nextId++;
    final completer = Completer<Map<String, Object?>>();
    _pending[id] = completer;
    _workerPort!.send({
      ...payload,
      'id': id,
      'replyTo': _responsePort!.sendPort,
    });
    return completer.future;
  }

  @override
  Future<void> dispose() async {
    _loaded = false;
    if (_workerPort != null && _responsePort != null) {
      try {
        await _call({'cmd': 'dispose'}).timeout(const Duration(seconds: 2));
      } catch (_) {
        // Ignore shutdown timeout.
      }
    }
    await _responseSub?.cancel();
    _responsePort?.close();
    _isolate?.kill(priority: Isolate.immediate);
    _isolate = null;
    _workerPort = null;
  }
}

void _workerMain(SendPort handshakePort) {
  final inbox = ReceivePort();
  handshakePort.send(inbox.sendPort);

  sherpa_onnx.OfflineTts? tts;
  var piperReady = false;

  inbox.listen((raw) async {
    if (raw is! Map<String, Object?>) return;
    final id = raw['id'] as int;
    final replyTo = raw['replyTo'] as SendPort;
    final cmd = raw['cmd'] as String;

    try {
      if (cmd == 'init') {
        await sherpa_onnx.initBindingsAsync();
        final espeakDataDir = raw['espeakDataDir'] as String? ?? '';
        if (espeakDataDir.isNotEmpty) {
          try {
            await piper.initBindingsAsync();
            piperReady = piper.PiperPhonemize.initialize(espeakDataDir) >= 0;
          } catch (_) {
            piperReady = false;
          }
        }
        tts?.free();
        final config = sherpa_onnx.OfflineTtsConfig(
          model: sherpa_onnx.OfflineTtsModelConfig(
            kokoro: sherpa_onnx.OfflineTtsKokoroModelConfig(
              model: raw['model'] as String,
              voices: raw['voices'] as String,
              tokens: raw['tokens'] as String,
              lexicon: raw['lexicon'] as String,
            ),
            numThreads: raw['numThreads'] as int,
            debug: false,
            provider: 'cpu',
          ),
          maxNumSentences: 1,
        );
        tts = sherpa_onnx.OfflineTts(config);
        replyTo.send({'id': id, 'ok': true, 'sampleRate': tts!.sampleRate});
      } else if (cmd == 'synth') {
        if (tts == null) {
          replyTo.send({'id': id, 'ok': false, 'error': 'Engine not loaded'});
          return;
        }
        final sw = Stopwatch()..start();
        final text = raw['text'] as String;
        final espeakVoice = raw['espeakVoice'] as String?;
        List<List<int>>? codepoints;
        if (piperReady && espeakVoice != null && espeakVoice.isNotEmpty) {
          final sentences = piper.PiperPhonemize.phonemize(text, voice: espeakVoice)
              .where((s) => s.isNotEmpty)
              .toList();
          if (sentences.isNotEmpty) {
            codepoints = sentences;
          }
        }
        final genConfig = sherpa_onnx.OfflineTtsGenerationConfig(
          sid: raw['sid'] as int,
          speed: 1.0,
          silenceScale: 0.2,
          phonemeCodepoints: codepoints,
        );
        final audio = tts!.generateWithConfig(
          text: codepoints != null ? '' : text,
          config: genConfig,
        );
        sw.stop();
        if (audio.samples.isEmpty || audio.sampleRate <= 0) {
          replyTo.send({'id': id, 'ok': false, 'error': 'Empty audio generated'});
          return;
        }
        final outPath = raw['outPath'] as String;
        final wrote = sherpa_onnx.writeWave(
          filename: outPath,
          samples: audio.samples,
          sampleRate: audio.sampleRate,
        );
        if (!wrote) {
          replyTo.send({'id': id, 'ok': false, 'error': 'Could not write WAV file'});
          return;
        }
        final duration = audio.samples.length / audio.sampleRate;
        replyTo.send({
          'id': id,
          'ok': true,
          'wavPath': outPath,
          'duration': duration,
          'synthMs': sw.elapsedMilliseconds,
        });
      } else if (cmd == 'dispose') {
        tts?.free();
        tts = null;
        replyTo.send({'id': id, 'ok': true});
        inbox.close();
      }
    } catch (e) {
      replyTo.send({'id': id, 'ok': false, 'error': e.toString()});
    }
  });
}
