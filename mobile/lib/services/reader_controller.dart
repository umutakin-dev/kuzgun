import 'dart:async';
import 'dart:io';

import 'package:audio_session/audio_session.dart';
import 'package:flutter/foundation.dart';
import 'package:just_audio/just_audio.dart';

import '../models/voice_catalog.dart';
import 'kokoro_engine.dart';
import 'model_manager.dart';
import 'text_extractor.dart';

enum ModelState { checking, notDownloaded, downloading, extracting, loading, ready, error }

/// Minimal audio player interface so unit/widget tests run without native audio plugins.
abstract class SentenceAudioPlayer {
  Stream<bool> get completedStream;
  Future<void> setFilePath(String path);
  Future<void> setSpeed(double speed);
  Future<void> play();
  Future<void> pause();
  Future<void> stop();
  Future<void> dispose();
}

class JustAudioSentencePlayer implements SentenceAudioPlayer {
  JustAudioSentencePlayer() {
    _sub = _player.playerStateStream.listen((state) {
      // just_audio can emit multiple consecutive ProcessingState.completed
      // events (e.g. playing=true then playing=false, or during setSpeed).
      // Only fire once per armed playback on the rising edge into completed.
      if (state.processingState == ProcessingState.completed) {
        if (_armed && !_wasCompleted) {
          _armed = false;
          _wasCompleted = true;
          _completedController.add(true);
        }
      } else {
        _wasCompleted = false;
      }
    });
  }

  final AudioPlayer _player = AudioPlayer();
  final StreamController<bool> _completedController = StreamController<bool>.broadcast();
  late final StreamSubscription<PlayerState> _sub;
  bool _armed = false;
  bool _wasCompleted = false;

  @override
  Stream<bool> get completedStream => _completedController.stream;

  @override
  Future<void> setFilePath(String path) async {
    _armed = false;
    _wasCompleted = false;
    await _player.setFilePath(path);
  }

  @override
  Future<void> setSpeed(double speed) => _player.setSpeed(speed);

  @override
  Future<void> play() {
    _armed = true;
    return _player.play();
  }

  @override
  Future<void> pause() => _player.pause();

  @override
  Future<void> stop() {
    _armed = false;
    return _player.stop();
  }

  @override
  Future<void> dispose() async {
    await _sub.cancel();
    await _completedController.close();
    await _player.dispose();
  }
}

/// Coordinates model lifecycle, article extraction, 2-sentence lookahead
/// synthesis, and pitch-preserved sentence playback (000094).
class ReaderController extends ChangeNotifier {
  ReaderController({
    ModelManager? modelManager,
    SpeechEngine? engine,
    SentenceAudioPlayer? player,
    Future<void> Function()? configureAudioSession,
  })  : _modelManager = modelManager ?? ModelManager(),
        _engine = engine ?? KokoroIsolateEngine(),
        _player = player ?? JustAudioSentencePlayer(),
        _configureAudioSession = configureAudioSession ?? _defaultConfigureAudioSession {
    _completedSub = _player.completedStream.listen((_) => _onSentenceCompleted());
  }

  static const int lookaheadCount = 2;

  static const String sampleArticleText = '''
Kuzgun Mobile reads web articles aloud completely offline using Kokoro neural speech synthesis right on your device.

Instead of uploading what you read to a cloud server, every sentence is synthesized locally with an 8-bit quantized neural voice model. A 23 MW power station generating 36 GWh a year, or a 60 cm blade, is normalized into natural spoken words before synthesis.

You can adjust playback speed up to 3x without shifting pitch, tap any sentence to jump straight there, and keep listening with zero internet connection once the voice model is downloaded.
''';

  final ModelManager _modelManager;
  final SpeechEngine _engine;
  final SentenceAudioPlayer _player;
  final Future<void> Function() _configureAudioSession;
  late final StreamSubscription<bool> _completedSub;

  ModelState modelState = ModelState.checking;
  double? downloadFraction;
  String modelStatusText = 'Checking voice model...';
  String? errorMessage;

  ExtractedArticle? article;
  bool loadingArticle = false;
  int currentIndex = 0;
  bool isPlaying = false;
  bool isSynthesizingCurrent = false;
  int selectedSid = VoiceCatalog.defaultSid;
  double speed = 1.0;

  SynthesizedSentence? lastMetrics;

  // Per-session WAV cache keyed by "$sid:$sentenceIndex" so rewind/jump replays instantly.
  final Map<String, SynthesizedSentence> _cache = {};
  final Map<String, Future<SynthesizedSentence>> _inFlight = {};
  int _playbackGeneration = 0;
  bool _audioSessionConfigured = false;

  static Future<void> _defaultConfigureAudioSession() async {
    try {
      final session = await AudioSession.instance;
      await session.configure(const AudioSessionConfiguration.speech());
    } catch (_) {
      // Optional in desktop/test environments without audio session support.
    }
  }

  Future<void> init() async {
    article ??= TextExtractor.extractPlainText(
      sampleArticleText,
      title: 'Welcome to Kuzgun Mobile',
    );
    notifyListeners();

    try {
      final paths = await _modelManager.installedPaths();
      if (paths == null) {
        modelState = ModelState.notDownloaded;
        modelStatusText = 'Voice model not downloaded yet (~126 MB one-time download).';
        notifyListeners();
        return;
      }
      await _loadEngine(paths);
    } catch (e) {
      modelState = ModelState.error;
      modelStatusText = 'Failed to check model: $e';
      notifyListeners();
    }
  }

  Future<void> downloadAndLoadModel() async {
    if (modelState == ModelState.downloading ||
        modelState == ModelState.extracting ||
        modelState == ModelState.loading) {
      return;
    }
    errorMessage = null;
    modelState = ModelState.downloading;
    downloadFraction = 0;
    modelStatusText = 'Starting download...';
    notifyListeners();

    try {
      final paths = await _modelManager.ensureInstalled(
        onProgress: (progress) {
          modelState = progress.stage == ModelProgressStage.downloading
              ? ModelState.downloading
              : ModelState.extracting;
          downloadFraction = progress.fraction;
          modelStatusText = progress.label;
          notifyListeners();
        },
      );
      await _loadEngine(paths);
    } catch (e) {
      modelState = ModelState.error;
      modelStatusText = 'Download failed: $e';
      notifyListeners();
    }
  }

  Future<void> _loadEngine(KokoroModelPaths paths) async {
    modelState = ModelState.loading;
    downloadFraction = null;
    modelStatusText = 'Loading Kokoro INT8 voice engine...';
    notifyListeners();

    await _engine.initialize(paths);
    modelState = ModelState.ready;
    modelStatusText = 'Kokoro INT8 ready (offline)';
    notifyListeners();
  }

  Future<void> loadUrl(String url) async {
    final trimmed = url.trim();
    if (trimmed.isEmpty) return;
    await stop();
    loadingArticle = true;
    errorMessage = null;
    notifyListeners();

    try {
      final extracted = await TextExtractor.fetchAndExtract(trimmed);
      if (extracted.sentences.isEmpty) {
        throw Exception('No readable article text found on that page.');
      }
      _replaceArticle(extracted);
    } catch (e) {
      errorMessage = e.toString().replaceFirst('Exception: ', '');
    } finally {
      loadingArticle = false;
      notifyListeners();
    }
  }

  Future<void> loadPastedText(String text, {String title = 'Pasted text'}) async {
    final trimmed = text.trim();
    if (trimmed.isEmpty) return;
    await stop();
    errorMessage = null;
    final extracted = TextExtractor.extractPlainText(trimmed, title: title);
    if (extracted.sentences.isEmpty) {
      errorMessage = 'No readable sentences found.';
      notifyListeners();
      return;
    }
    _replaceArticle(extracted);
    notifyListeners();
  }

  void _replaceArticle(ExtractedArticle next) {
    _clearWavCache();
    article = next;
    currentIndex = 0;
    lastMetrics = null;
  }

  Future<void> setVoice(int sid) async {
    if (sid == selectedSid) return;
    final wasPlaying = isPlaying;
    selectedSid = sid;
    notifyListeners();
    if (wasPlaying) {
      await playFrom(currentIndex);
    }
  }

  Future<void> setSpeed(double nextSpeed) async {
    speed = nextSpeed.clamp(0.5, 3.0);
    await _player.setSpeed(speed);
    notifyListeners();
  }

  Future<void> togglePlayPause() async {
    if (article == null || article!.sentences.isEmpty) return;
    if (modelState != ModelState.ready) {
      await downloadAndLoadModel();
      if (modelState != ModelState.ready) return;
    }
    if (isPlaying) {
      isPlaying = false;
      await _player.pause();
      notifyListeners();
      return;
    }
    await playFrom(currentIndex);
  }

  Future<void> playFrom(int index) async {
    final sentences = article?.sentences ?? const [];
    if (sentences.isEmpty) return;
    if (modelState != ModelState.ready) {
      await downloadAndLoadModel();
      if (modelState != ModelState.ready) return;
    }

    final target = index.clamp(0, sentences.length - 1);
    final gen = ++_playbackGeneration;
    currentIndex = target;
    isPlaying = true;
    errorMessage = null;
    isSynthesizingCurrent = true;
    notifyListeners();

    if (!_audioSessionConfigured) {
      await _configureAudioSession();
      _audioSessionConfigured = true;
    }

    try {
      await _player.stop();
      final result = await _getOrSynthesize(target, selectedSid);
      if (gen != _playbackGeneration || !isPlaying) return;

      lastMetrics = result;
      isSynthesizingCurrent = false;
      notifyListeners();

      // Pre-synthesize the next 2 sentences in the background while this plays.
      _prefetchAhead(target, selectedSid);

      await _player.setFilePath(result.wavPath);
      await _player.setSpeed(speed);
      if (gen != _playbackGeneration || !isPlaying) return;
      await _player.play();
    } catch (e) {
      if (gen != _playbackGeneration) return;
      isPlaying = false;
      isSynthesizingCurrent = false;
      errorMessage = 'Playback error: $e';
      notifyListeners();
    }
  }

  Future<void> nextSentence() async {
    final len = article?.sentences.length ?? 0;
    if (len == 0 || currentIndex + 1 >= len) return;
    if (isPlaying) {
      await playFrom(currentIndex + 1);
    } else {
      currentIndex++;
      notifyListeners();
    }
  }

  Future<void> prevSentence() async {
    if (currentIndex <= 0) return;
    if (isPlaying) {
      await playFrom(currentIndex - 1);
    } else {
      currentIndex--;
      notifyListeners();
    }
  }

  Future<void> stop() async {
    _playbackGeneration++;
    isPlaying = false;
    isSynthesizingCurrent = false;
    await _player.stop();
    notifyListeners();
  }

  void _onSentenceCompleted() {
    if (!isPlaying || isSynthesizingCurrent) return;
    final len = article?.sentences.length ?? 0;
    if (currentIndex + 1 < len) {
      playFrom(currentIndex + 1);
    } else {
      isPlaying = false;
      notifyListeners();
    }
  }

  void _prefetchAhead(int fromIndex, int sid) {
    final len = article?.sentences.length ?? 0;
    for (var offset = 1; offset <= lookaheadCount; offset++) {
      final idx = fromIndex + offset;
      if (idx < len) {
        _getOrSynthesize(idx, sid).catchError((_) => const SynthesizedSentence(
              wavPath: '',
              audioDurationSec: 0,
              synthMs: 0,
            ));
      }
    }
  }

  Future<SynthesizedSentence> _getOrSynthesize(int index, int sid) {
    final key = '$sid:$index';
    final cached = _cache[key];
    if (cached != null) return Future.value(cached);
    final inflight = _inFlight[key];
    if (inflight != null) return inflight;

    final rawText = article!.sentences[index];
    final spoken = TextExtractor.spokenForm(rawText);
    final future = _engine.synthesize(text: spoken, sid: sid).then((res) {
      _cache[key] = res;
      _inFlight.remove(key);
      return res;
    }).catchError((Object e) {
      _inFlight.remove(key);
      throw e;
    });
    _inFlight[key] = future;
    return future;
  }

  void _clearWavCache() {
    for (final entry in _cache.values) {
      if (entry.wavPath.isNotEmpty) {
        try {
          File(entry.wavPath).deleteSync();
        } catch (_) {}
      }
    }
    _cache.clear();
    _inFlight.clear();
  }

  @override
  void dispose() {
    _completedSub.cancel();
    _clearWavCache();
    _player.dispose();
    _engine.dispose();
    super.dispose();
  }
}
