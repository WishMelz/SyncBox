import 'dart:collection';
import 'dart:typed_data';

const int defaultMediaCacheMaxBytes = 50 * 1024 * 1024;

class _InFlightEntry {
  _InFlightEntry(this.epoch);
  final int epoch;
  late final Future<Uint8List> future;
  bool invalidated = false;
}

/// In-memory LRU byte cache for images and attachment previews.
/// Never writes decrypted media bytes to disk.
class MemoryMediaCache {
  MemoryMediaCache({this.maxBytes = defaultMediaCacheMaxBytes});

  final int maxBytes;
  final LinkedHashMap<String, Uint8List> _entries =
      LinkedHashMap<String, Uint8List>();
  final Map<String, _InFlightEntry> _inFlight = <String, _InFlightEntry>{};
  int _totalBytes = 0;
  int _epoch = 0;

  int get bytes => _totalBytes;
  int get length => _entries.length;

  static String keyFor(Uri server, String? token, String path) =>
      '${server.scheme}://${server.authority}|${token ?? ''}|$path';

  static bool _matchesPathPrefix(String key, String pathPrefix) {
    final sep = key.lastIndexOf('|');
    final path = sep >= 0 ? key.substring(sep + 1) : '';
    return path.startsWith(pathPrefix);
  }

  Future<Uint8List> getOrFetch(
    Uri server,
    String? token,
    String path,
    Future<Uint8List> Function() fetch,
  ) {
    final key = keyFor(server, token, path);
    final cached = _entries.remove(key);
    if (cached != null) {
      _entries[key] = cached;
      return Future<Uint8List>.value(cached);
    }
    final pending = _inFlight[key];
    if (pending != null) return pending.future;

    final entry = _InFlightEntry(_epoch);
    final future = Future<Uint8List>.sync(fetch)
        .then((data) {
          if (!entry.invalidated &&
              entry.epoch == _epoch &&
              identical(_inFlight[key], entry) &&
              data.length <= maxBytes) {
            final previous = _entries.remove(key);
            if (previous != null) _totalBytes -= previous.length;
            _entries[key] = data;
            _totalBytes += data.length;
            _evict();
          }
          return data;
        })
        .whenComplete(() {
          if (identical(_inFlight[key], entry)) {
            _inFlight.remove(key);
          }
        });

    entry.future = future;
    _inFlight[key] = entry;
    return future;
  }

  void _evict() {
    while (_totalBytes > maxBytes && _entries.isNotEmpty) {
      final oldestKey = _entries.keys.first;
      final removed = _entries.remove(oldestKey);
      if (removed != null) _totalBytes -= removed.length;
    }
  }

  void invalidateMessage(String messageId) {
    final prefix = '/messages/$messageId';
    invalidatePath(prefix);
  }

  void invalidatePath(String pathPrefix) {
    final keysToRemove = <String>[];
    for (final key in _entries.keys) {
      if (_matchesPathPrefix(key, pathPrefix)) {
        keysToRemove.add(key);
      }
    }
    for (final key in keysToRemove) {
      final removed = _entries.remove(key);
      if (removed != null) _totalBytes -= removed.length;
    }
    final inFlightToInvalidate = <String>[];
    for (final key in _inFlight.keys) {
      if (_matchesPathPrefix(key, pathPrefix)) {
        inFlightToInvalidate.add(key);
      }
    }
    for (final key in inFlightToInvalidate) {
      final removed = _inFlight.remove(key);
      if (removed != null) removed.invalidated = true;
    }
  }

  void clear() {
    _epoch++;
    for (final entry in _inFlight.values) {
      entry.invalidated = true;
    }
    _entries.clear();
    _inFlight.clear();
    _totalBytes = 0;
  }
}
