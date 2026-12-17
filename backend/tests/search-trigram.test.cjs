const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NestFactory } = require('@nestjs/core');
const { ExpressAdapter } = require('@nestjs/platform-express');
const { DataSource } = require('typeorm');
const request = require('supertest');

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/app.setup');
const {
  InitialMessaging1794000000000,
} = require('../dist/database/migrations/1794000000000-initial-messaging');
const { Devices1794000000001 } = require('../dist/database/migrations/1794000000001-devices');
const {
  Conversations1794000000002,
} = require('../dist/database/migrations/1794000000002-conversations');
const {
  SingleUser1794000000003,
} = require('../dist/database/migrations/1794000000003-single-user');
const { Images1794000000004 } = require('../dist/database/migrations/1794000000004-images');
const {
  Attachments1794000000005,
} = require('../dist/database/migrations/1794000000005-attachments');
const { Settings1794000000006 } = require('../dist/database/migrations/1794000000006-settings');
const { Pinned1794000000007 } = require('../dist/database/migrations/1794000000007-pinned');
const {
  Annotations1794000000008,
} = require('../dist/database/migrations/1794000000008-annotations');
const {
  DeviceIdentity1794000000009,
} = require('../dist/database/migrations/1794000000009-device-identity');
const {
  BrowserFingerprint1794000000010,
} = require('../dist/database/migrations/1794000000010-browser-fingerprint');
const {
  MessageIdempotency1794000000011,
} = require('../dist/database/migrations/1794000000011-message-idempotency');
const {
  MessageSearch1794000000012,
} = require('../dist/database/migrations/1794000000012-message-search');
const {
  UnreadPartialIndex1794000000013,
} = require('../dist/database/migrations/1794000000013-unread-partial-index');
const {
  MessageSearchTrigram1794000000014,
} = require('../dist/database/migrations/1794000000014-message-search-trigram');

test('Chinese single-char, 2-char and 3+ char non-initial substrings match across all search endpoints', async (t) => {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), { logger: false });
  t.after(() => app.close());
  configureApp(app);
  await app.init();

  const api = request(app.getHttpServer());
  const session = (
    await api
      .post('/api/v1/auth/setup')
      .send({ username: 'search-cjk', password: 'Search-Password-2026' })
      .expect(201)
  ).body;
  const auth = { Authorization: `Bearer ${session.accessToken}` };

  const conv = (
    await api.post('/api/v1/conversations').set(auth).send({ title: '工作空间' }).expect(201)
  ).body;
  const msg = (
    await api
      .post(`/api/v1/conversations/${conv.id}/attachments`)
      .set(auth)
      .field('content', '手机发送的文案')
      .field('names', JSON.stringify(['年度预算方案.pdf']))
      .attach('files', Buffer.from('pdf-data'), 'upload')
      .expect(201)
  ).body;
  await api
    .patch(`/api/v1/messages/${msg.id}`)
    .set(auth)
    .send({ annotation: '重要审批意见', isStarred: true })
    .expect(200);

  // Add an unrelated message to verify queries don't match everything.
  await api
    .post(`/api/v1/conversations/${conv.id}/messages`)
    .set(auth)
    .send({ content: '无关内容xyz' })
    .expect(201);

  const endpoints = [
    '/api/v1/messages',
    `/api/v1/conversations/${conv.id}/messages`,
    '/api/v1/conversations',
    '/api/v1/messages/starred',
  ];

  // 1-char, 2-char non-initial, 3+ char non-initial, multi-term 3+ char, annotation and attachment substrings.
  const matchingQueries = [
    '文',
    '案',
    '文案',
    '发送',
    '发送的',
    '发送的文案',
    '手机发 的文案',
    '批',
    '意见',
    '审批意见',
    '算',
    '预算',
    '预算方案',
  ];

  for (const q of matchingQueries) {
    for (const endpoint of endpoints) {
      const res = await api.get(endpoint).set(auth).query({ q }).expect(200);
      assert.equal(res.body.total, 1, `expected total=1 for q="${q}" at ${endpoint}`);
    }
  }

  const nonMatching = await api
    .get('/api/v1/messages')
    .set(auth)
    .query({ q: '不存在的词' })
    .expect(200);
  assert.equal(nonMatching.body.total, 0);
});

test('migration 014 rebuilds existing unicode61 message_search table into trigram index', async (t) => {
  const db = new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    migrations: [
      InitialMessaging1794000000000,
      Devices1794000000001,
      Conversations1794000000002,
      SingleUser1794000000003,
      Images1794000000004,
      Attachments1794000000005,
      Settings1794000000006,
      Pinned1794000000007,
      Annotations1794000000008,
      DeviceIdentity1794000000009,
      BrowserFingerprint1794000000010,
      MessageIdempotency1794000000011,
      MessageSearch1794000000012,
      UnreadPartialIndex1794000000013,
    ],
  });
  await db.initialize();
  t.after(() => db.destroy());
  await db.runMigrations();

  await db.query(
    'INSERT INTO users (id,email,name,password_hash,created_at,username) VALUES (?,?,?,?,?,?)',
    ['u1', 'u1', 'u1', 'hash', '2026-01-01T00:00:00.000Z', 'u1'],
  );
  await db.query(
    'INSERT INTO conversations (id,user_id,title,created_at,updated_at) VALUES (?,?,?,?,?)',
    ['c1', 'u1', '会话', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
  );
  await db.query(
    'INSERT INTO messages (id,user_id,title,content,source,created_at,updated_at,conversation_id) VALUES (?,?,?,?,?,?,?,?)',
    [
      'm1',
      'u1',
      '标题',
      '手机发送的文案',
      'manual',
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
      'c1',
    ],
  );

  // Under unicode61, non-initial Chinese substring "发送的" does not match.
  const before = await db.query(
    'SELECT message_id FROM message_search WHERE message_search MATCH ?',
    ['"发送的"'],
  );
  assert.equal(before.length, 0);

  const runner = db.createQueryRunner();
  await new MessageSearchTrigram1794000000014().up(runner);
  await runner.release();

  // After migration 014, existing rows are indexed with trigram and match non-initial substrings.
  const after = await db.query(
    'SELECT message_id FROM message_search WHERE message_search MATCH ?',
    ['"发送的"'],
  );
  assert.deepEqual(after, [{ message_id: 'm1' }]);
});
