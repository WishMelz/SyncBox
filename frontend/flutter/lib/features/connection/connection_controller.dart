import 'package:flutter/foundation.dart';

import '../../core/network/api_client.dart';
import '../../core/storage/session_store.dart';

enum ConnectionStage { server, credentials, workspace }

class ConnectionController extends ChangeNotifier {
  ConnectionController({
    required this.store,
    required this.platform,
    ApiClient Function(Uri)? factory,
  }) : _factory = factory ?? ApiClient.new;
  final SessionStore store;
  final String platform;
  final ApiClient Function(Uri) _factory;
  ConnectionStage stage = ConnectionStage.server;
  bool busy = false, initialized = true, allowHttp = false;
  bool requiresTwoFactor = false;
  String? error;
  String serverText = '', username = '', deviceName = '';
  String? _deviceId;
  String? get deviceId => _deviceId;
  bool _pendingSessionSync = false;
  bool _syncingSession = false;
  bool get pendingSessionSync => _pendingSessionSync;
  bool get hasSavedToken => (api?.token ?? '').isNotEmpty;
  ApiClient? api;

  Future<void> restore() => _run(() async {
    final saved = await store.read();
    if (saved == null) return;
    final savedServer = saved['server'];
    if (savedServer is! String || savedServer.isEmpty) return;
    serverText = savedServer;
    allowHttp = saved['allowHttp'] == true;
    deviceName = saved['deviceName'] as String? ?? '';
    _deviceId = saved['deviceId'] as String?;
    username = saved['username'] as String? ?? '';
    final uri = normalizeServer(serverText);
    if (uri.scheme == 'http' && !allowHttp) {
      throw const ApiException('请确认是否允许连接不加密的 HTTP 服务');
    }
    final rawToken = saved['token'] as String?;
    final savedToken =
        rawToken != null && rawToken.isNotEmpty ? rawToken : null;
    api?.close();
    api = _factory(uri)..token = savedToken;
    if (savedToken != null) {
      await _restoreAuthenticatedSession(enterWorkspaceOnOffline: true);
      return;
    }
    await _status();
  });

  Future<void> _restoreAuthenticatedSession({
    required bool enterWorkspaceOnOffline,
  }) async {
    final Map<String, dynamic> user;
    try {
      user = await api!.request('/auth/me') as Map<String, dynamic>;
    } on ApiException catch (e) {
      if (e.status == 401) {
        api!.token = null;
        _pendingSessionSync = false;
        await _persist();
        await _status();
        return;
      }
      if (enterWorkspaceOnOffline) {
        // Keep the saved token and authenticated client when the server is
        // briefly unreachable at launch so workspace SSE/polling can reconnect
        // and finish /auth/me + device registration automatically.
        _pendingSessionSync = true;
        stage = ConnectionStage.workspace;
        return;
      }
      rethrow;
    }
    username = user['username'] as String;
    _deviceId = user['deviceId'] as String? ?? _deviceId;
    try {
      await _registerDevice();
    } on ApiException catch (e) {
      if (e.status == 401) {
        api!.token = null;
        _pendingSessionSync = false;
        await _persist();
        await _status();
        return;
      }
      if (enterWorkspaceOnOffline && e.status == null) {
        // Keep the saved token and enter the workspace when device registration
        // hits a transient transport error at launch; syncPendingSession() will
        // complete registration once the connection recovers.
        _pendingSessionSync = true;
        stage = ConnectionStage.workspace;
        return;
      }
      rethrow;
    }
    _pendingSessionSync = false;
    await _persist();
    stage = ConnectionStage.workspace;
  }

  Future<void> syncPendingSession() async {
    if (!_pendingSessionSync ||
        _syncingSession ||
        stage != ConnectionStage.workspace) {
      return;
    }
    final client = api;
    if (client == null || client.token == null) return;
    _syncingSession = true;
    try {
      final user = await client.request('/auth/me') as Map<String, dynamic>;
      if (!identical(api, client)) return;
      username = user['username'] as String;
      _deviceId = user['deviceId'] as String? ?? _deviceId;
      await _registerDevice();
      if (!identical(api, client)) return;
      _pendingSessionSync = false;
      await _persist();
      notifyListeners();
    } on ApiException catch (e) {
      if (!identical(api, client)) return;
      if (e.status == 401) {
        await expire();
      }
    } catch (_) {
      // Leave _pendingSessionSync enabled so a later sync retries registration.
    } finally {
      _syncingSession = false;
    }
  }

  Future<void> connect(String address, {bool allowInsecure = false}) =>
      _run(() async {
        final uri = normalizeServer(address);
        if (uri.scheme == 'http' && !allowInsecure) {
          throw const ApiException('HTTP 不加密，请勾选仅在受信任局域网使用');
        }
        final targetServer = uri.toString();
        final saved = await store.read();
        final savedServer = saved?['server'] as String?;
        final rawSavedToken = saved?['token'] as String?;
        final savedToken =
            rawSavedToken != null && rawSavedToken.isNotEmpty
                ? rawSavedToken
                : null;
        final sameServer =
            (serverText.isNotEmpty && serverText == targetServer) ||
            (savedServer != null && savedServer == targetServer);
        final inMemoryToken =
            (serverText == targetServer && (api?.token ?? '').isNotEmpty)
                ? api!.token
                : null;
        final preservedToken = sameServer
            ? (inMemoryToken ??
                  (savedServer == targetServer ? savedToken : null))
            : null;

        allowHttp = allowInsecure;
        api?.close();
        // Credentials and device IDs must never follow a server change.
        if (!sameServer) {
          _deviceId = null;
          username = '';
          _pendingSessionSync = false;
        } else if (savedServer == targetServer && saved != null) {
          _deviceId ??= saved['deviceId'] as String?;
          if (deviceName.isEmpty) {
            deviceName = saved['deviceName'] as String? ?? '';
          }
          if (username.isEmpty) {
            username = saved['username'] as String? ?? '';
          }
        }
        serverText = targetServer;
        api = _factory(uri)..token = preservedToken;
        if (preservedToken != null) {
          await _restoreAuthenticatedSession(enterWorkspaceOnOffline: false);
          return;
        }
        await _status();
        await _persist();
      });
  Future<void> _status() async {
    final status = await api!.request('/auth/status');
    initialized = status['initialized'] as bool;
    requiresTwoFactor = false;
    stage = ConnectionStage.credentials;
  }

  Future<void> authenticate(
    String name,
    String password,
    String label, {
    String code = '',
  }) => _run(() async {
    try {
      final session = await api!.request(
        initialized ? '/auth/login' : '/auth/setup',
        method: 'POST',
        body: {
          'username': name.trim(),
          'password': password,
          if (initialized && code.trim().isNotEmpty) 'code': code.trim(),
        },
      );
      initialized = true;
      requiresTwoFactor = false;
      api!.token = session['accessToken'] as String;
      username = session['user']['username'] as String;
      deviceName = label.trim();
      try {
        await _registerDevice();
        _pendingSessionSync = false;
        await _persist();
        stage = ConnectionStage.workspace;
      } catch (_) {
        try {
          await api!.request('/auth/logout', method: 'POST');
        } catch (_) {}
        api!.token = null;
        rethrow;
      }
    } on ApiException catch (e) {
      if (e.status == 409) initialized = true;
      if (e.code == 'TWO_FACTOR_REQUIRED') {
        requiresTwoFactor = true;
        error = '密码已验证，请输入验证器动态码或恢复码';
      }
      rethrow;
    }
  });
  Future<void> _registerDevice() async {
    final identity = await store.installationId();
    final body = <String, dynamic>{
      'name': deviceName.isEmpty ? 'SyncBox $platform' : deviceName,
      'platform': platform,
      'installationId': identity,
      if (_deviceId != null) 'id': _deviceId,
    };
    dynamic device;
    try {
      device = await api!.request('/devices', method: 'POST', body: body);
    } on ApiException catch (e) {
      if (e.status != 404 && e.status != 409) rethrow;
      body.remove('id');
      device = await api!.request('/devices', method: 'POST', body: body);
    }
    _deviceId = device['id'] as String;
    deviceName = device['name'] as String? ?? deviceName;
  }

  Future<void> renameDevice(String value) async {
    final name = value.trim();
    if (name.isEmpty || name.length > 80 || _deviceId == null) {
      throw const ApiException('设备名称需要为 1–80 个字符');
    }
    final result = await api!.request(
      '/devices/$_deviceId',
      method: 'PATCH',
      body: {'name': name},
    );
    deviceName = result['name'];
    await _persist();
    notifyListeners();
  }

  Future<void> logout() => _run(() async {
    try {
      await api?.request('/auth/logout', method: 'POST');
    } on ApiException catch (e) {
      if (e.status != 401) rethrow;
    }
    api?.token = null;
    _pendingSessionSync = false;
    await _persist();
    stage = ConnectionStage.credentials;
  });
  Future<void> resetLocalSession() async {
    api?.token = null;
    _deviceId = null;
    username = '';
    initialized = false;
    requiresTwoFactor = false;
    _pendingSessionSync = false;
    error = null;
    await _persist();
    stage = ConnectionStage.credentials;
    notifyListeners();
  }

  Future<void> expire() => _run(() async {
    api?.token = null;
    _pendingSessionSync = false;
    await _persist();
    initialized = true;
    stage = ConnectionStage.credentials;
    error = '登录已失效，请重新登录';
  });
  void editServer() {
    api?.close();
    api = null;
    _pendingSessionSync = false;
    stage = ConnectionStage.server;
    error = null;
    notifyListeners();
  }

  Future<void> _persist() => store.save({
    'server': serverText,
    'allowHttp': allowHttp,
    'token': api?.token,
    'deviceId': _deviceId,
    'deviceName': deviceName,
    if (username.isNotEmpty) 'username': username,
  });
  Future<void> _run(Future<void> Function() work) async {
    if (busy) return;
    busy = true;
    error = null;
    notifyListeners();
    try {
      await work();
    } catch (e) {
      error = e is ApiException ? e.message : '操作失败，请检查网络或设备安全存储后重试';
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  @override
  void dispose() {
    api?.close();
    super.dispose();
  }
}
