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
  AuthService,
  SESSION_SECONDS,
  SESSION_RENEW_INTERVAL_MS,
  tokenDigest,
} = require('../dist/modules/auth/auth.service');

test('sessions last 365 days with throttled sliding renewal while keeping immediate revocation', async (t) => {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), { logger: false });
  t.after(() => app.close());
  configureApp(app);
  await app.init();

  const api = request(app.getHttpServer());
  const db = app.get(DataSource);
  const authService = app.get(AuthService);

  const creds = { username: 'persist-owner', password: 'Persist-Password-2026' };
  const setup = (await api.post('/api/v1/auth/setup').send(creds).expect(201)).body;
  assert.equal(setup.expiresIn, 365 * 24 * 60 * 60);
  assert.equal(setup.expiresIn, SESSION_SECONDS);

  const login = (await api.post('/api/v1/auth/login').send(creds).expect(200)).body;
  assert.equal(login.expiresIn, SESSION_SECONDS);

  const token = login.accessToken;
  const hash = tokenDigest(token);
  const auth = { Authorization: `Bearer ${token}` };

  // Simulate an active session whose expires_at is more than 6 hours below a fresh 365-day window.
  const baseNow = Date.now();
  const backdated = baseNow + 10 * 24 * 60 * 60 * 1000;
  await db.query('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [backdated, hash]);

  await api.get('/api/v1/auth/me').set(auth).expect(200);
  const [afterFirstRenew] = await db.query('SELECT expires_at FROM sessions WHERE token_hash = ?', [
    hash,
  ]);
  assert.ok(
    afterFirstRenew.expires_at >= baseNow + SESSION_SECONDS * 1000 - 5_000,
    'validateSession should extend expires_at toward a full 365-day window',
  );

  // Within the 6-hour throttle window, subsequent requests must not rewrite expires_at.
  const backdatedAgain = baseNow + 20 * 24 * 60 * 60 * 1000;
  await db.query('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [backdatedAgain, hash]);
  await api.get('/api/v1/auth/me').set(auth).expect(200);
  const [throttled] = await db.query('SELECT expires_at FROM sessions WHERE token_hash = ?', [
    hash,
  ]);
  assert.equal(throttled.expires_at, backdatedAgain);

  // Once 6 hours elapse, sliding renewal writes the extended expiry again.
  const futureNow = Date.now() + SESSION_RENEW_INTERVAL_MS + 1_000;
  await authService.validateSession(token, false, futureNow);
  const [afterSecondRenew] = await db.query(
    'SELECT expires_at FROM sessions WHERE token_hash = ?',
    [hash],
  );
  assert.equal(afterSecondRenew.expires_at, futureNow + SESSION_SECONDS * 1000);

  // An already-expired session must be rejected and never renewed.
  const expiredAt = Date.now() - 1_000;
  await db.query('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [expiredAt, hash]);
  await api.get('/api/v1/auth/me').set(auth).expect(401);
  const [stillExpired] = await db.query('SELECT expires_at FROM sessions WHERE token_hash = ?', [
    hash,
  ]);
  assert.equal(stillExpired.expires_at, expiredAt);

  // Explicit logout immediately invalidates a renewed session.
  const setupAuth = { Authorization: `Bearer ${setup.accessToken}` };
  await api.get('/api/v1/auth/me').set(setupAuth).expect(200);
  await api.post('/api/v1/auth/logout').set(setupAuth).expect(204);
  await api.get('/api/v1/auth/me').set(setupAuth).expect(401);
});
