import 'package:flutter/material.dart';

import '../models/voice_catalog.dart';
import '../services/reader_controller.dart';

class ReaderScreen extends StatefulWidget {
  const ReaderScreen({super.key, required this.controller});

  final ReaderController controller;

  @override
  State<ReaderScreen> createState() => _ReaderScreenState();
}

class _ReaderScreenState extends State<ReaderScreen> {
  final TextEditingController _urlController = TextEditingController();

  @override
  void dispose() {
    _urlController.dispose();
    super.dispose();
  }

  Future<void> _showPasteTextDialog() async {
    final pasted = await showDialog<String>(
      context: context,
      builder: (_) => const _PasteTextDialog(),
    );
    if (!mounted) return;
    if (pasted != null && pasted.trim().isNotEmpty) {
      await widget.controller.loadPastedText(pasted);
    }
  }

  Future<void> _showVoicePicker() async {
    final c = widget.controller;
    final picked = await showModalBottomSheet<int>(
      context: context,
      backgroundColor: const Color(0xFF1E1E2E),
      builder: (context) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 16, 16, 8),
              child: Text(
                'Kokoro Voice',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
              ),
            ),
            for (final voice in VoiceCatalog.curated)
              ListTile(
                title: Text(voice.name),
                subtitle: Text('${voice.language} · ${voice.gender} (${voice.id})'),
                trailing: voice.sid == c.selectedSid
                    ? const Icon(Icons.check, color: Color(0xFF89B4FA))
                    : null,
                onTap: () => Navigator.of(context).pop(voice.sid),
              ),
          ],
        ),
      ),
    );
    if (!mounted) return;
    if (picked != null) {
      await c.setVoice(picked);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) {
        final voice = VoiceCatalog.bySid(c.selectedSid);
        final sentences = c.article?.sentences ?? const <String>[];
        final metrics = c.lastMetrics;
        return Scaffold(
          appBar: AppBar(
            title: const Text('Kuzgun'),
            actions: [
              TextButton.icon(
                onPressed: _showVoicePicker,
                icon: const Icon(Icons.record_voice_over, size: 18),
                label: Text(voice.name),
              ),
              IconButton(
                tooltip: 'Paste text',
                icon: const Icon(Icons.notes),
                onPressed: _showPasteTextDialog,
              ),
            ],
          ),
          body: Column(
            children: [
              _buildUrlBar(c),
              _buildModelBanner(c, metrics),
              if (c.errorMessage != null)
                Container(
                  width: double.infinity,
                  color: const Color(0x33F38BA8),
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                  child: Text(
                    c.errorMessage!,
                    style: const TextStyle(color: Color(0xFFF38BA8), fontSize: 13),
                  ),
                ),
              Expanded(
                child: c.loadingArticle
                    ? const Center(child: CircularProgressIndicator())
                    : ListView.builder(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
                        itemCount: sentences.length + 1,
                        itemBuilder: (context, i) {
                          if (i == 0) {
                            return Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    c.article?.title ?? 'No article loaded',
                                    style: const TextStyle(
                                      fontSize: 20,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  if (c.article?.sourceUrl != null)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 4),
                                      child: Text(
                                        c.article!.sourceUrl!,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF9399B2),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            );
                          }
                          final idx = i - 1;
                          final active = idx == c.currentIndex;
                          return InkWell(
                            borderRadius: BorderRadius.circular(8),
                            onTap: () => c.playFrom(idx),
                            child: Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              decoration: BoxDecoration(
                                color: active
                                    ? const Color(0xFF313244)
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(8),
                                border: active
                                    ? Border.all(color: const Color(0xFF89B4FA), width: 1)
                                    : null,
                              ),
                              child: Text(
                                sentences[idx],
                                style: TextStyle(
                                  fontSize: 16,
                                  height: 1.5,
                                  color: active
                                      ? const Color(0xFFCDD6F4)
                                      : const Color(0xFFA6ADC8),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
              ),
              _buildPlayerBar(c, sentences.length),
            ],
          ),
        );
      },
    );
  }

  Widget _buildUrlBar(ReaderController c) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
      child: Row(
        children: [
          Expanded(
            child: TextField(
              key: const Key('url-input'),
              controller: _urlController,
              keyboardType: TextInputType.url,
              textInputAction: TextInputAction.go,
              onSubmitted: c.loadUrl,
              decoration: InputDecoration(
                hintText: 'Enter article URL (e.g. en.wikipedia.org/wiki/Kuzgun_Dam)',
                isDense: true,
                filled: true,
                fillColor: const Color(0xFF313244),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(8),
                  borderSide: BorderSide.none,
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          FilledButton(
            key: const Key('btn-load-url'),
            onPressed: c.loadingArticle ? null : () => c.loadUrl(_urlController.text),
            child: const Text('Load'),
          ),
        ],
      ),
    );
  }

  Widget _buildModelBanner(ReaderController c, dynamic metrics) {
    if (c.modelState == ModelState.ready) {
      final rt = metrics != null && metrics.realtimeMultiple > 0
          ? ' · ${metrics.realtimeMultiple.toStringAsFixed(1)}x RT (${metrics.synthMs}ms)'
          : '';
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        color: const Color(0xFF181825),
        child: Row(
          children: [
            const Icon(Icons.circle, size: 8, color: Color(0xFFA6E3A1)),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Kokoro INT8 · offline$rt',
                style: const TextStyle(fontSize: 12, color: Color(0xFFA6ADC8)),
              ),
            ),
          ],
        ),
      );
    }

    final busy = c.modelState == ModelState.downloading ||
        c.modelState == ModelState.extracting ||
        c.modelState == ModelState.loading;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      color: const Color(0xFF181825),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  c.modelStatusText,
                  style: const TextStyle(fontSize: 13, color: Color(0xFFCDD6F4)),
                ),
              ),
              if (!busy)
                FilledButton.tonal(
                  key: const Key('btn-download-model'),
                  onPressed: c.downloadAndLoadModel,
                  child: const Text('Download'),
                ),
            ],
          ),
          if (busy)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: LinearProgressIndicator(value: c.downloadFraction),
            ),
        ],
      ),
    );
  }

  Widget _buildPlayerBar(ReaderController c, int total) {
    return Container(
      decoration: const BoxDecoration(
        color: Color(0xFF181825),
        border: Border(top: BorderSide(color: Color(0xFF313244))),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  IconButton(
                    key: const Key('btn-prev'),
                    tooltip: 'Previous sentence',
                    icon: const Icon(Icons.skip_previous),
                    onPressed: c.currentIndex > 0 ? c.prevSentence : null,
                  ),
                  const SizedBox(width: 4),
                  FilledButton(
                    key: const Key('btn-play'),
                    onPressed: total > 0 ? c.togglePlayPause : null,
                    style: FilledButton.styleFrom(
                      shape: const CircleBorder(),
                      padding: const EdgeInsets.all(14),
                    ),
                    child: c.isSynthesizingCurrent
                        ? const SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(
                              strokeWidth: 2.5,
                              color: Color(0xFF1E1E2E),
                            ),
                          )
                        : Icon(c.isPlaying ? Icons.pause : Icons.play_arrow, size: 24),
                  ),
                  const SizedBox(width: 4),
                  IconButton(
                    key: const Key('btn-next'),
                    tooltip: 'Next sentence',
                    icon: const Icon(Icons.skip_next),
                    onPressed: c.currentIndex + 1 < total ? c.nextSentence : null,
                  ),
                  const Spacer(),
                  Text(
                    total > 0 ? '${c.currentIndex + 1} / $total' : '0 / 0',
                    style: const TextStyle(fontSize: 13, color: Color(0xFFA6ADC8)),
                  ),
                ],
              ),
              Row(
                children: [
                  SizedBox(
                    width: 42,
                    child: Text(
                      '${c.speed.toStringAsFixed(1)}x',
                      key: const Key('speed-label'),
                      style: const TextStyle(fontSize: 13, color: Color(0xFFCDD6F4)),
                    ),
                  ),
                  Expanded(
                    child: Slider(
                      key: const Key('speed-slider'),
                      min: 0.5,
                      max: 3.0,
                      divisions: 25,
                      value: c.speed,
                      onChanged: c.setSpeed,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PasteTextDialog extends StatefulWidget {
  const _PasteTextDialog();

  @override
  State<_PasteTextDialog> createState() => _PasteTextDialogState();
}

class _PasteTextDialogState extends State<_PasteTextDialog> {
  final TextEditingController _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: const Color(0xFF1E1E2E),
      title: const Text('Paste text to read'),
      content: TextField(
        controller: _controller,
        maxLines: 8,
        autofocus: true,
        decoration: const InputDecoration(
          hintText: 'Paste an article or paragraph...',
          border: OutlineInputBorder(),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(_controller.text),
          child: const Text('Load'),
        ),
      ],
    );
  }
}
