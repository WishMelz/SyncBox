import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'features/connection/connection_controller.dart';
import 'features/connection/connection_page.dart';
import 'features/workspace/workspace_page.dart';
import 'platform/windows_tray.dart';

class SyncBoxApp extends StatefulWidget {
  const SyncBoxApp({super.key, required this.connection});
  final ConnectionController connection;

  @override
  State<SyncBoxApp> createState() => _SyncBoxAppState();
}

class _SyncBoxAppState extends State<SyncBoxApp> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.detached) {
      WindowsTrayController.disposeIfInitialized();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    WindowsTrayController.disposeIfInitialized();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'SyncBox',
    debugShowCheckedModeBanner: false,
    locale: const Locale('zh', 'CN'),
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    supportedLocales: const [Locale('zh', 'CN'), Locale('en')],
    theme: ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xff1678ae)),
      scaffoldBackgroundColor: const Color(0xffe7eef3),
      inputDecorationTheme: const InputDecorationTheme(
        border: OutlineInputBorder(),
      ),
    ),
    home: ListenableBuilder(
      listenable: widget.connection,
      builder: (context, _) =>
          widget.connection.stage == ConnectionStage.workspace &&
              widget.connection.api != null
          ? WorkspacePage(
              key: ValueKey(widget.connection.api),
              connection: widget.connection,
            )
          : ConnectionPage(
              key: ValueKey(
                '${widget.connection.stage}:${widget.connection.serverText}',
              ),
              connection: widget.connection,
            ),
    ),
  );
}
