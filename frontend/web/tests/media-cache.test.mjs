import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MediaCache } from '../src/lib/media-cache.ts';

test('media cache coalesces concurrent requests, enforces byte budget, and revokes on release/clear', async () => {
  let fetches = 0;
  let seq = 0;
  const revoked = [];
  const cache = new MediaCache({
    maxBytes: 10,
    origin: () => 'https://sync.example.com',
    fetcher: async (_token, path) => {
      fetches += 1;
      await new Promise((r) => setTimeout(r, 10));
      return new Blob([path.endsWith('/a') ? '123456' : '789012']);
    },
    createObjectURL: () => `blob:test-${++seq}`,
    revokeObjectURL: (url) => revoked.push(url),
  });

  const [h1, h2] = await Promise.all([
    cache.acquire('tok1', '/messages/1/a'),
    cache.acquire('tok1', '/messages/1/a'),
  ]);
  assert.equal(fetches, 1);
  assert.equal(h1.url, h2.url);
  assert.equal(cache.bytes, 6);

  // Acquiring /b (6 bytes) exceeds 10 byte budget and evicts /a, but /a stays unrevoked until refs hit 0!
  const hb = await cache.acquire('tok1', '/messages/2/b');
  assert.equal(cache.size, 1);
  assert.equal(cache.bytes, 6);
  assert.deepEqual(revoked, []);

  h1.release();
  assert.deepEqual(revoked, []);
  h2.release();
  assert.deepEqual(revoked, [h1.url]);

  // Token isolation: different token does not hit tok1's cache.
  const hb2 = await cache.acquire('tok2', '/messages/2/b');
  assert.notEqual(hb2.url, hb.url);
  assert.equal(fetches, 3);

  hb.release();
  hb2.release();
  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(cache.bytes, 0);
  assert.ok(revoked.includes(hb.url));
  assert.ok(revoked.includes(hb2.url));
});

test('invalidatePath and invalidateMessage abort in-flight fetches and block stale cache write-back', async () => {
  let seq = 0;
  const resolvers = new Map();
  const signals = new Map();
  const cache = new MediaCache({
    maxBytes: 1024,
    origin: () => 'https://sync.example.com',
    fetcher: (_token, path, signal) => {
      signals.set(path, signal);
      return new Promise((resolve) => {
        resolvers.set(path, resolve);
      });
    },
    createObjectURL: () => `blob:test-${++seq}`,
    revokeObjectURL: () => {},
  });

  // Start two in-flight fetches: message 1 (target) and message 10 (unrelated, tests prefix boundary).
  const p1 = cache.acquire('tok1', '/messages/1/attachments/a1/preview');
  const p10 = cache.acquire('tok1', '/messages/10/attachments/a2/preview');

  // Invalidate message 1 while both are in-flight.
  cache.invalidateMessage('1');

  assert.equal(signals.get('/messages/1/attachments/a1/preview').aborted, true);
  assert.equal(signals.get('/messages/10/attachments/a2/preview').aborted, false);

  // Even if the underlying fetcher ignores AbortSignal and resolves with stale data,
  // message 1 must reject and NOT populate the cache.
  resolvers.get('/messages/1/attachments/a1/preview')(new Blob(['stale-data']));
  resolvers.get('/messages/10/attachments/a2/preview')(new Blob(['fresh-data']));

  await assert.rejects(p1, (err) => err?.name === 'AbortError');
  const h10 = await p10;
  assert.equal(cache.size, 1);
  assert.equal(cache.bytes, 10);
  h10.release();

  // Also test invalidatePath on an exact attachment path.
  const pExact = cache.acquire('tok1', '/messages/2/image');
  cache.invalidatePath('/messages/2/image');
  assert.equal(signals.get('/messages/2/image').aborted, true);
  resolvers.get('/messages/2/image')(new Blob(['stale-img']));
  await assert.rejects(pExact, (err) => err?.name === 'AbortError');
  assert.equal(cache.size, 1);
});
