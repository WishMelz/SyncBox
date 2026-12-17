import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:syncbox/core/network/api_client.dart';
import 'package:syncbox/features/connection/connection_controller.dart';

import 'support.dart';

void main() {
  test('setup, device registration, secure persistence and logout', () async {
    final store = MemoryStore();
    final requests = <http.Request>[];
    final c = ConnectionController(
      store: store,
      platform: 'windows',
      factory: (uri) => ApiClient(
        uri,
        client: MockClient((r) async {
          requests.add(r);
          if (r.url.path.endsWith('status')) {
            return http.Response('{"initialized":false}', 200);
          }
          if (r.url.path.endsWith('setup')) {
            return http.Response(
              '{"accessToken":"secret","user":{"username":"owner"}}',
              201,
            );
          }
          if (r.url.path.endsWith('devices')) {
            expect(jsonDecode(r.body)['platform'], 'windows');
            return http.Response('{"id":"device-one"}', 201);
          }
          return http.Response('', 204);
        }),
      ),
    );
    await c.connect('https://one.example');
    expect(c.initialized, false);
    await c.authenticate('owner', 'six123', 'Windows');
    expect(c.stage, ConnectionStage.workspace);
    expect(store.value!['token'], 'secret');
    expect(store.value!.containsKey('password'), false);
    await c.logout();
    expect(c.stage, ConnectionStage.credentials);
    expect(store.value!['token'], isNull);
    c.editServer();
    await c.connect('https://two.example');
    expect(requests.last.headers.containsKey('Authorization'), false);
    expect(store.value!['deviceId'], isNull);
    c.dispose();
  });
  test('restored expired token is cleared and returns to login', () async {
    final store = MemoryStore()
      ..value = {'server': 'https://one.example', 'token': 'expired'};
    final c = ConnectionController(
      store: store,
      platform: 'android',
      factory: (uri) => ApiClient(
        uri,
        client: MockClient(
          (r) async => r.url.path.endsWith('/me')
              ? http.Response('{"message":"expired"}', 401)
              : http.Response('{"initialized":true}', 200),
        ),
      ),
    );
    await c.restore();
    expect(c.stage, ConnectionStage.credentials);
    expect(c.api!.token, isNull);
    expect(store.value!['token'], isNull);
    c.dispose();
  });
  test('setup race switches client to login rather than offering registration again', () async {
    final c = ConnectionController(
      store: MemoryStore(),
      platform: 'android',
      factory: (uri) => ApiClient(
        uri,
        client: MockClient(
          (r) async => r.url.path.endsWith('status')
              ? http.Response('{"initialized":false}', 200)
              : http.Response('{"message":"Already initialized"}', 409),
        ),
      ),
    );
    await c.connect('https://one.example');
    await c.authenticate('owner', 'six123', 'phone');
    expect(c.initialized, true);
    expect(c.stage, ConnectionStage.credentials);
    expect(c.error, 'Already initialized');
    c.dispose();
  });

  test(
    'reconnecting to the same server preserves saved token and enters workspace',
    () async {
      final store = MemoryStore()
        ..value = {
          'server': 'https://one.example',
          'token': 'saved-secret',
          'deviceId': 'dev-1',
          'deviceName': 'Windows',
        };
      final authHeaders = <String?>[];
      final c = ConnectionController(
        store: store,
        platform: 'windows',
        factory: (uri) => ApiClient(
          uri,
          client: MockClient((r) async {
            authHeaders.add(r.headers['Authorization']);
            if (r.url.path.endsWith('/me')) {
              return http.Response(
                '{"username":"owner","deviceId":"dev-1"}',
                200,
              );
            }
            if (r.url.path.endsWith('/devices')) {
              return http.Response('{"id":"dev-1","name":"Windows"}', 200);
            }
            return http.Response('{"initialized":true}', 200);
          }),
        ),
      );
      await c.connect('https://one.example/');
      expect(c.stage, ConnectionStage.workspace);
      expect(c.error, isNull);
      expect(c.api!.token, 'saved-secret');
      expect(store.value!['token'], 'saved-secret');
      expect(authHeaders, everyElement('Bearer saved-secret'));

      // Going back to editServer and reconnecting to the same server keeps token.
      c.editServer();
      await c.connect('https://one.example');
      expect(c.stage, ConnectionStage.workspace);
      expect(store.value!['token'], 'saved-secret');
      c.dispose();
    },
  );

  test(
    'same-server reconnect keeps token on network error and clears only on 401',
    () async {
      final store = MemoryStore()
        ..value = {
          'server': 'https://one.example',
          'token': 'saved-secret',
          'deviceId': 'dev-1',
        };
      var mode = 'offline';
      final c = ConnectionController(
        store: store,
        platform: 'android',
        factory: (uri) => ApiClient(
          uri,
          client: MockClient((r) async {
            if (r.url.path.endsWith('/me')) {
              if (mode == 'offline') {
                throw const SocketException('network unreachable');
              }
              return http.Response('{"message":"unauthorized"}', 401);
            }
            return http.Response('{"initialized":true}', 200);
          }),
        ),
      );
      await c.connect('https://one.example');
      expect(c.error, isNotNull);
      expect(c.api!.token, 'saved-secret');
      expect(store.value!['token'], 'saved-secret');

      mode = 'expired';
      await c.connect('https://one.example');
      expect(c.stage, ConnectionStage.credentials);
      expect(c.api!.token, isNull);
      expect(store.value!['token'], isNull);
      c.dispose();
    },
  );

  test(
    'offline restore preserves token, enters workspace, and registers device on recovery',
    () async {
      final store = MemoryStore()
        ..value = {
          'server': 'https://one.example',
          'token': 'saved-secret',
          'deviceId': 'dev-old',
          'deviceName': 'My Phone',
          'username': 'owner',
        };
      var online = false;
      var registered = 0;
      final c = ConnectionController(
        store: store,
        platform: 'android',
        factory: (uri) => ApiClient(
          uri,
          client: MockClient((r) async {
            if (!online) {
              throw const SocketException('offline');
            }
            if (r.url.path.endsWith('/me')) {
              return http.Response(
                '{"username":"owner","deviceId":"dev-old"}',
                200,
              );
            }
            if (r.url.path.endsWith('/devices')) {
              registered++;
              return http.Response('{"id":"dev-bound","name":"My Phone"}', 200);
            }
            return http.Response('{"initialized":true}', 200);
          }),
        ),
      );
      await c.restore();
      expect(c.stage, ConnectionStage.workspace);
      expect(c.error, isNull);
      expect(c.api!.token, 'saved-secret');
      expect(store.value!['token'], 'saved-secret');
      expect(c.pendingSessionSync, true);
      expect(c.username, 'owner');
      expect(registered, 0);

      online = true;
      await c.syncPendingSession();
      expect(c.pendingSessionSync, false);
      expect(registered, 1);
      expect(c.deviceId, 'dev-bound');
      expect(store.value!['deviceId'], 'dev-bound');
      expect(store.value!['token'], 'saved-secret');
      c.dispose();
    },
  );

  test(
    'restore enters workspace and defers device registration on transient network error after /auth/me',
    () async {
      final store = MemoryStore()
        ..value = {
          'server': 'https://one.example',
          'token': 'saved-secret',
          'deviceId': 'dev-old',
          'deviceName': 'My Phone',
        };
      var deviceOnline = false;
      var registered = 0;
      final c = ConnectionController(
        store: store,
        platform: 'android',
        factory: (uri) => ApiClient(
          uri,
          client: MockClient((r) async {
            if (r.url.path.endsWith('/me')) {
              return http.Response(
                '{"username":"owner","deviceId":"dev-old"}',
                200,
              );
            }
            if (r.url.path.endsWith('/devices')) {
              if (!deviceOnline) {
                throw const SocketException('network dropped');
              }
              registered++;
              return http.Response('{"id":"dev-bound","name":"My Phone"}', 200);
            }
            return http.Response('{"initialized":true}', 200);
          }),
        ),
      );
      await c.restore();
      expect(c.stage, ConnectionStage.workspace);
      expect(c.error, isNull);
      expect(c.api!.token, 'saved-secret');
      expect(store.value!['token'], 'saved-secret');
      expect(c.pendingSessionSync, true);
      expect(c.username, 'owner');
      expect(registered, 0);

      deviceOnline = true;
      await c.syncPendingSession();
      expect(c.pendingSessionSync, false);
      expect(registered, 1);
      expect(c.deviceId, 'dev-bound');
      expect(store.value!['deviceId'], 'dev-bound');
      expect(store.value!['token'], 'saved-secret');
      c.dispose();
    },
  );

  test(
    'logout clears local token and returns to credentials when server returns 401',
    () async {
      final store = MemoryStore()
        ..value = {
          'server': 'https://one.example',
          'token': 'revoked-token',
          'deviceId': 'dev-1',
        };
      final c = ConnectionController(
        store: store,
        platform: 'windows',
        factory: (uri) => ApiClient(
          uri,
          client: MockClient(
            (r) async => http.Response('{"message":"unauthorized"}', 401),
          ),
        ),
      );
      c.serverText = 'https://one.example';
      c.api = ApiClient(
        Uri.parse('https://one.example'),
        client: MockClient(
          (r) async => http.Response('{"message":"unauthorized"}', 401),
        ),
      )..token = 'revoked-token';
      c.stage = ConnectionStage.workspace;

      await c.logout();
      expect(c.error, isNull);
      expect(c.stage, ConnectionStage.credentials);
      expect(c.api!.token, isNull);
      expect(store.value!['token'], isNull);
      c.dispose();
    },
  );
}
