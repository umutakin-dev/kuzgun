import 'package:flutter/material.dart';

import 'services/reader_controller.dart';
import 'ui/reader_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const KuzgunApp());
}

class KuzgunApp extends StatefulWidget {
  const KuzgunApp({super.key, this.controller});

  final ReaderController? controller;

  @override
  State<KuzgunApp> createState() => _KuzgunAppState();
}

class _KuzgunAppState extends State<KuzgunApp> {
  late final ReaderController _controller;
  late final bool _ownsController;

  @override
  void initState() {
    super.initState();
    _ownsController = widget.controller == null;
    _controller = widget.controller ?? ReaderController();
    _controller.init();
  }

  @override
  void dispose() {
    if (_ownsController) {
      _controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    const scheme = ColorScheme.dark(
      primary: Color(0xFF89B4FA),
      onPrimary: Color(0xFF1E1E2E),
      secondary: Color(0xFFA6E3A1),
      surface: Color(0xFF1E1E2E),
      onSurface: Color(0xFFCDD6F4),
      error: Color(0xFFF38BA8),
    );

    return MaterialApp(
      title: 'Kuzgun',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: scheme,
        scaffoldBackgroundColor: const Color(0xFF1E1E2E),
        appBarTheme: const AppBarTheme(
          backgroundColor: Color(0xFF181825),
          foregroundColor: Color(0xFFCDD6F4),
          elevation: 0,
        ),
      ),
      home: ReaderScreen(controller: _controller),
    );
  }
}
