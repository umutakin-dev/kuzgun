import 'dart:io';
import 'dart:isolate';

import 'package:archive/archive_io.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

/// Resolved file paths for an installed Kokoro INT8 model bundle (000094).
class KokoroModelPaths {
  const KokoroModelPaths({
    required this.rootDir,
    required this.model,
    required this.voices,
    required this.tokens,
    required this.lexicon,
    this.espeakDataDir = '',
  });

  final String rootDir;
  final String model;
  final String voices;
  final String tokens;
  final String lexicon;
  final String espeakDataDir;
}

enum ModelProgressStage { downloading, extracting }

class ModelProgress {
  const ModelProgress({
    required this.stage,
    required this.fraction,
    required this.label,
  });

  final ModelProgressStage stage;
  final double? fraction;
  final String label;
}

/// Manages one-time download and extraction of the official sherpa-onnx
/// `kokoro-int8-multi-lang-v1_0` bundle (~126 MiB) into app support storage.
class ModelManager {
  ModelManager({this.client, this.baseDirProvider});

  static const String modelName = 'kokoro-int8-multi-lang-v1_0';
  static const String archiveUrl =
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/$modelName.tar.bz2';

  final http.Client? client;
  final Future<Directory> Function()? baseDirProvider;

  Future<Directory> _modelsRoot() async {
    final base = baseDirProvider != null
        ? await baseDirProvider!()
        : await getApplicationSupportDirectory();
    final dir = Directory(p.join(base.path, 'models'));
    if (!await dir.exists()) await dir.create(recursive: true);
    return dir;
  }

  /// Returns the installed model paths if the bundle is completely extracted.
  Future<KokoroModelPaths?> installedPaths() async {
    final root = await _modelsRoot();
    final dir = Directory(p.join(root.path, modelName));
    final readyMarker = File(p.join(dir.path, '.ready'));
    if (!await readyMarker.exists()) return null;
    return _resolveBundlePaths(dir.path);
  }

  KokoroModelPaths? _resolveBundlePaths(String dirPath) {
    final modelFile = File(p.join(dirPath, 'model.int8.onnx')).existsSync()
        ? p.join(dirPath, 'model.int8.onnx')
        : p.join(dirPath, 'model.onnx');
    final voicesFile = p.join(dirPath, 'voices.bin');
    final tokensFile = p.join(dirPath, 'tokens.txt');
    if (!File(modelFile).existsSync() ||
        !File(voicesFile).existsSync() ||
        !File(tokensFile).existsSync()) {
      return null;
    }

    // sherpa-onnx 2.x uses lexicon files (espeak-ng dataDir is deprecated/ignored).
    final lexicons = <String>[];
    for (final name in const ['lexicon-us-en.txt', 'lexicon-gb-en.txt', 'lexicon-zh.txt']) {
      final candidate = p.join(dirPath, name);
      if (File(candidate).existsSync()) lexicons.add(candidate);
    }

    final espeakDir = p.join(dirPath, 'espeak-ng-data');

    return KokoroModelPaths(
      rootDir: dirPath,
      model: modelFile,
      voices: voicesFile,
      tokens: tokensFile,
      lexicon: lexicons.join(','),
      espeakDataDir: Directory(espeakDir).existsSync() ? espeakDir : '',
    );
  }

  /// Downloads and extracts the Kokoro INT8 model bundle once.
  Future<KokoroModelPaths> ensureInstalled({
    void Function(ModelProgress progress)? onProgress,
  }) async {
    final existing = await installedPaths();
    if (existing != null) return existing;

    final root = await _modelsRoot();
    final archivePart = File(p.join(root.path, '$modelName.tar.bz2.part'));
    final archiveFile = File(p.join(root.path, '$modelName.tar.bz2'));
    final targetDir = Directory(p.join(root.path, modelName));
    if (await targetDir.exists()) {
      await targetDir.delete(recursive: true);
    }

    final httpClient = client ?? http.Client();
    try {
      final request = http.Request('GET', Uri.parse(archiveUrl));
      final response = await httpClient.send(request);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('Model download failed (HTTP ${response.statusCode})');
      }
      final totalBytes = response.contentLength ?? 0;
      var received = 0;
      final sink = archivePart.openWrite();
      try {
        await for (final chunk in response.stream) {
          sink.add(chunk);
          received += chunk.length;
          final fraction = totalBytes > 0 ? received / totalBytes : null;
          final mb = (received / (1024 * 1024)).toStringAsFixed(1);
          final totalMb = totalBytes > 0
              ? ' / ${(totalBytes / (1024 * 1024)).toStringAsFixed(0)} MB'
              : '';
          onProgress?.call(
            ModelProgress(
              stage: ModelProgressStage.downloading,
              fraction: fraction,
              label: 'Downloading Kokoro INT8 ($mb$totalMb)...',
            ),
          );
        }
      } finally {
        await sink.close();
      }
    } finally {
      if (client == null) httpClient.close();
    }

    if (await archiveFile.exists()) await archiveFile.delete();
    await archivePart.rename(archiveFile.path);

    onProgress?.call(
      const ModelProgress(
        stage: ModelProgressStage.extracting,
        fraction: null,
        label: 'Extracting voice model...',
      ),
    );

    final archivePath = archiveFile.path;
    final destRoot = root.path;
    await Isolate.run(() => _extractTarBz2(archivePath, destRoot));

    if (await archiveFile.exists()) {
      await archiveFile.delete();
    }

    final paths = _resolveBundlePaths(targetDir.path);
    if (paths == null) {
      throw Exception('Extracted archive did not contain expected Kokoro model files.');
    }
    await File(p.join(targetDir.path, '.ready')).writeAsString('ok');
    return paths;
  }

  static Future<void> _extractTarBz2(String archivePath, String destRoot) async {
    await extractFileToDisk(archivePath, destRoot);
  }
}
