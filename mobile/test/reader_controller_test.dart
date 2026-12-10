import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:kuzgun_mobile/services/kokoro_engine.dart';
import 'package:kuzgun_mobile/services/model_manager.dart';
import 'package:kuzgun_mobile/services/reader_controller.dart';

class FakeModelManager extends ModelManager {
  FakeModelManager({this.preinstalled = true});

  final bool preinstalled;
  bool downloaded = false;

  static const _paths = KokoroModelPaths(
    rootDir: '/tmp/fake-kokoro',
    model: '/tmp/fake-kokoro/model.int8.onnx',
    voices: '/tmp/fake-kokoro/voices.bin',
    tokens: '/tmp/fake-kokoro/tokens.txt',
    lexicon: '/tmp/fake-kokoro/lexicon-us-en.txt',
  );

  @override
  Future<KokoroModelPaths?> installedPaths() async =>
      preinstalled || downloaded ? _paths : null;

  @override
  Future<KokoroModelPaths> ensureInstalled({
    void Function(ModelProgress progress)? onProgress,
  }) async {
    onProgress?.call(const ModelProgress(
      stage: ModelProgressStage.downloading,
      fraction: 0.5,
      label: 'Downloading...',
    ));
    downloaded = true;
    return _paths;
  }
}

class FakeSpeechEngine implements SpeechEngine {
  @override
  bool isLoaded = false;

  final List<({String text, int sid})> requests = [];

  @override
  Future<void> initialize(KokoroModelPaths paths) async {
    isLoaded = true;
  }

  @override
  Future<SynthesizedSentence> synthesize({required String text, required int sid}) async {
    requests.add((text: text, sid: sid));
    return SynthesizedSentence(
      wavPath: '/tmp/fake_${requests.length}.wav',
      audioDurationSec: 2.0,
      synthMs: 250,
    );
  }

  @override
  Future<void> dispose() async {
    isLoaded = false;
  }
}

class FakeAudioPlayer implements SentenceAudioPlayer {
  final StreamController<bool> _completed = StreamController<bool>.broadcast();
  final List<String> playedPaths = [];
  double lastSpeed = 1.0;
  bool playing = false;

  @override
  Stream<bool> get completedStream => _completed.stream;

  void finishCurrent() {
    playing = false;
    _completed.add(true);
  }

  @override
  Future<void> setFilePath(String path) async {
    playedPaths.add(path);
  }

  @override
  Future<void> setSpeed(double speed) async {
    lastSpeed = speed;
  }

  @override
  Future<void> play() async {
    playing = true;
  }

  @override
  Future<void> pause() async {
    playing = false;
  }

  @override
  Future<void> stop() async {
    playing = false;
  }

  @override
  Future<void> dispose() async {
    await _completed.close();
  }
}

void main() {
  test('ReaderController prefetches ahead, advances on sentence end, and caches WAVs', () async {
    final modelManager = FakeModelManager(preinstalled: true);
    final engine = FakeSpeechEngine();
    final player = FakeAudioPlayer();
    final controller = ReaderController(
      modelManager: modelManager,
      engine: engine,
      player: player,
      configureAudioSession: () async {},
    );

    await controller.init();
    expect(controller.modelState, ModelState.ready);
    await controller.loadPastedText(
      'First sentence with 23 MW output. Second sentence follows cleanly. Third sentence ends.',
    );

    await controller.setSpeed(1.5);
    await controller.togglePlayPause();
    await Future<void>.delayed(Duration.zero);

    expect(controller.isPlaying, true);
    expect(controller.currentIndex, 0);
    expect(player.lastSpeed, 1.5);
    expect(player.playedPaths.length, 1);
    // Synthesizes sentence 0 plus 2 lookahead sentences (all 3), applying spokenForm.
    expect(engine.requests.length, 3);
    expect(engine.requests.first.text, 'First sentence with 23 megawatts output.');

    // Finishing sentence 0 advances to sentence 1 using the cached synthesis.
    // A duplicate completed event arriving while sentence 1 is loading must NOT skip it.
    player.finishCurrent();
    player.finishCurrent();
    await Future<void>.delayed(Duration.zero);
    expect(controller.currentIndex, 1);
    expect(engine.requests.length, 3, reason: 'sentence 1 came from prefetch cache');
    expect(player.playedPaths.length, 2);

    // Pause stops playback cleanly.
    await controller.togglePlayPause();
    expect(controller.isPlaying, false);
    expect(player.playing, false);

    // Ensure Fake WAV paths don't cause issues on dispose even when absent.
    expect(File('/tmp/fake_1.wav').existsSync(), false);
    controller.dispose();
  });

  test('ReaderController downloads model on demand when not yet installed', () async {
    final modelManager = FakeModelManager(preinstalled: false);
    final engine = FakeSpeechEngine();
    final player = FakeAudioPlayer();
    final controller = ReaderController(
      modelManager: modelManager,
      engine: engine,
      player: player,
      configureAudioSession: () async {},
    );

    await controller.init();
    expect(controller.modelState, ModelState.notDownloaded);

    await controller.downloadAndLoadModel();
    expect(modelManager.downloaded, true);
    expect(controller.modelState, ModelState.ready);
    expect(engine.isLoaded, true);

    controller.dispose();
  });
}
