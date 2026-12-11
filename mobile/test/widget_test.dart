import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kuzgun_mobile/main.dart';
import 'package:kuzgun_mobile/services/reader_controller.dart';

import 'reader_controller_test.dart';

void main() {
  testWidgets('KuzgunApp renders sample article, model banner, and playback controls', (tester) async {
    final controller = ReaderController(
      modelManager: FakeModelManager(preinstalled: false),
      engine: FakeSpeechEngine(),
      player: FakeAudioPlayer(),
      configureAudioSession: () async {},
    );

    await tester.pumpWidget(KuzgunApp(controller: controller));
    await tester.pumpAndSettle();

    expect(find.text('Kuzgun'), findsOneWidget);
    expect(find.text('Welcome to Kuzgun Mobile'), findsOneWidget);
    expect(find.byKey(const Key('btn-download-model')), findsOneWidget);
    expect(find.byKey(const Key('btn-play')), findsOneWidget);
    expect(find.byKey(const Key('speed-label')), findsOneWidget);

    await tester.tap(find.byKey(const Key('btn-download-model')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Kokoro INT8 · offline'), findsOneWidget);

    controller.dispose();
  });

  testWidgets('Paste text dialog opens, cancels, and loads text without disposal errors',
      (tester) async {
    final controller = ReaderController(
      modelManager: FakeModelManager(preinstalled: true),
      engine: FakeSpeechEngine(),
      player: FakeAudioPlayer(),
      configureAudioSession: () async {},
    );

    await tester.pumpWidget(KuzgunApp(controller: controller));
    await tester.pumpAndSettle();

    // Open and cancel
    await tester.tap(find.byTooltip('Paste text'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();

    // Open, type text, and load
    await tester.tap(find.byTooltip('Paste text'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)),
      'First pasted sentence. Second pasted sentence.',
    );
    await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Load')));
    await tester.pumpAndSettle();

    expect(find.text('First pasted sentence.'), findsOneWidget);
    expect(find.text('Second pasted sentence.'), findsOneWidget);

    controller.dispose();
  });
}
