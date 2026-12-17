import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:syncbox/core/crypto/sha256.dart';

void main() {
  test('computes FIPS 180-4 SHA-256 digests', () {
    expect(
      sha256Hex(Uint8List(0)),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(
      sha256Hex(Uint8List.fromList(utf8.encode('abc'))),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(
      sha256Hex(
        Uint8List.fromList(
          utf8.encode(
            'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
          ),
        ),
      ),
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  test('streams arbitrary chunk sizes and computes asynchronously', () async {
    final payload = Uint8List.fromList(
      List<int>.generate(2048 + 57, (i) => (i * 31 + 7) & 0xff),
    );
    final expected = sha256Hex(payload);

    for (final step in [1, 7, 55, 56, 63, 64, 65, 130]) {
      final hasher = Sha256Hasher();
      for (var i = 0; i < payload.length; i += step) {
        final end = i + step > payload.length ? payload.length : i + step;
        hasher.add(payload, i, end);
      }
      expect(hasher.finish(), expected);
    }

    expect(await sha256HexAsync(payload), expected);
    expect(
      await sha256HexAsync(Uint8List(0)),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
}
