const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { NestFactory } = require('@nestjs/core');
const { ExpressAdapter } = require('@nestjs/platform-express');
const { DataSource } = require('typeorm');
const request = require('supertest');
const sharp = require('sharp');

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/app.setup');

function sendChunkedMultipart(url, token, parts, extraPreambleBytes = 0) {
  return new Promise((resolve, reject) => {
    const boundary = '----SyncBoxChunkedBoundary2026';
    const parsed = new URL(url);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Transfer-Encoding': 'chunked',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', (err) => {
      // If server responds 413 and closes socket early while writing huge payload, let response win if already started.
      reject(err);
    });

    const chunkSize = 256 * 1024;
    const buffers = [];
    if (extraPreambleBytes > 0) {
      buffers.push(Buffer.alloc(extraPreambleBytes, 0x20));
    }
    for (const part of parts) {
      const header = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${part.field}"; filename="${part.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      );
      buffers.push(header, part.data, Buffer.from('\r\n'));
    }
    buffers.push(Buffer.from(`--${boundary}--\r\n`));

    const writeAll = async () => {
      for (const buf of buffers) {
        for (let offset = 0; offset < buf.length; offset += chunkSize) {
          if (req.destroyed) return;
          const slice = buf.subarray(offset, Math.min(offset + chunkSize, buf.length));
          if (!req.write(slice)) {
            await new Promise((r) => req.once('drain', r));
          }
        }
      }
      if (!req.destroyed) req.end();
    };
    void writeAll();
  });
}

test('single attachment and single image deletion update content, preserve captions and enforce auth', async (t) => {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), { logger: false });
  t.after(() => app.close());
  configureApp(app);
  await app.init();

  const api = request(app.getHttpServer());
  const session = (
    await api
      .post('/api/v1/auth/setup')
      .send({ username: 'media-delete', password: 'Media-Password-2026' })
      .expect(201)
  ).body;
  const auth = { Authorization: `Bearer ${session.accessToken}` };
  const conv = (
    await api.post('/api/v1/conversations').set(auth).send({ title: 'Media' }).expect(201)
  ).body;

  // 1) Multi-attachment message with auto-generated content: deleting one updates list, deleting last marks deleted.
  const multi = (
    await api
      .post(`/api/v1/conversations/${conv.id}/attachments`)
      .set(auth)
      .field('names', JSON.stringify(['alpha.txt', 'beta.txt']))
      .attach('files', Buffer.from('alpha-data'), 'upload')
      .attach('files', Buffer.from('beta-data'), 'upload')
      .expect(201)
  ).body;
  assert.equal(multi.content, '[附件] alpha.txt、beta.txt');
  const [attA, attB] = multi.attachments;

  await api.delete(`/api/v1/messages/${multi.id}/attachments/${attA.id}`).expect(401);
  await api.delete(`/api/v1/messages/${multi.id}/attachments/${attA.id}`).set(auth).expect(204);
  await api.delete(`/api/v1/messages/${multi.id}/attachments/${attA.id}`).set(auth).expect(404);
  await api.get(`/api/v1/messages/${multi.id}/attachments/${attA.id}`).set(auth).expect(404);
  await api.get(`/api/v1/messages/${multi.id}/attachments/${attB.id}`).set(auth).expect(200);

  const afterFirstDelete = (await api.get(`/api/v1/messages/${multi.id}`).set(auth).expect(200))
    .body;
  assert.equal(afterFirstDelete.attachments.length, 1);
  assert.equal(afterFirstDelete.attachments[0].id, attB.id);
  assert.equal(afterFirstDelete.content, '[附件] beta.txt');

  await api.delete(`/api/v1/messages/${multi.id}/attachments/${attB.id}`).set(auth).expect(204);
  const afterSecondDelete = (await api.get(`/api/v1/messages/${multi.id}`).set(auth).expect(200))
    .body;
  assert.deepEqual(afterSecondDelete.attachments, []);
  assert.equal(afterSecondDelete.content, '[附件已删除]');

  // 2) Attachment message with custom caption preserves caption after attachment deletion.
  const captionedAtt = (
    await api
      .post(`/api/v1/conversations/${conv.id}/attachments`)
      .set(auth)
      .field('content', '自定义说明')
      .attach('files', Buffer.from('doc'), 'doc.txt')
      .expect(201)
  ).body;
  await api
    .delete(`/api/v1/messages/${captionedAtt.id}/attachments/${captionedAtt.attachments[0].id}`)
    .set(auth)
    .expect(204);
  assert.equal(
    (await api.get(`/api/v1/messages/${captionedAtt.id}`).set(auth).expect(200)).body.content,
    '自定义说明',
  );

  // 3) Single image deletion updates [图片] -> [图片已删除] and preserves custom caption.
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();
  const imgNoCaption = (
    await api
      .post(`/api/v1/conversations/${conv.id}/images`)
      .set(auth)
      .attach('image', png, 'pic.png')
      .expect(201)
  ).body;
  assert.equal(imgNoCaption.content, '[图片]');

  await api.delete(`/api/v1/messages/${imgNoCaption.id}/image`).expect(401);
  await api.delete(`/api/v1/messages/${imgNoCaption.id}/image`).set(auth).expect(204);
  await api.delete(`/api/v1/messages/${imgNoCaption.id}/image`).set(auth).expect(404);
  await api.get(`/api/v1/messages/${imgNoCaption.id}/image`).set(auth).expect(404);
  const imgDetail = (await api.get(`/api/v1/messages/${imgNoCaption.id}`).set(auth).expect(200))
    .body;
  assert.equal(imgDetail.image, null);
  assert.equal(imgDetail.content, '[图片已删除]');

  const imgCaptioned = (
    await api
      .post(`/api/v1/conversations/${conv.id}/images`)
      .set(auth)
      .field('content', '截图备注')
      .attach('image', png, 'pic2.png')
      .expect(201)
  ).body;
  await api.delete(`/api/v1/messages/${imgCaptioned.id}/image`).set(auth).expect(204);
  assert.equal(
    (await api.get(`/api/v1/messages/${imgCaptioned.id}`).set(auth).expect(200)).body.content,
    '截图备注',
  );
});

test('chunked oversized uploads return 413 without Content-Length and clientId retries short-circuit before sharp', async (t) => {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), { logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  t.after(async () => {
    app.getHttpServer().closeAllConnections();
    await app.close();
  });

  const baseUrl = await app.getUrl();
  const api = request(app.getHttpServer());
  const db = app.get(DataSource);
  const session = (
    await api
      .post('/api/v1/auth/setup')
      .send({ username: 'chunked-test', password: 'Chunked-Password-2026' })
      .expect(201)
  ).body;
  const token = session.accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const conv = (
    await api.post('/api/v1/conversations').set(auth).send({ title: 'Chunked' }).expect(201)
  ).body;

  // Chunked multi-file upload totaling 21 MiB (> 20 MiB limit) with NO Content-Length header.
  const multiOversized = await sendChunkedMultipart(
    `${baseUrl}/api/v1/conversations/${conv.id}/attachments`,
    token,
    [
      { field: 'files', filename: 'a.bin', data: Buffer.alloc(11 * 1024 * 1024) },
      { field: 'files', filename: 'b.bin', data: Buffer.alloc(10 * 1024 * 1024) },
    ],
  );
  assert.equal(multiOversized.status, 413);

  // Chunked non-file multipart preamble exceeding raw body limit (20 MiB + 512 KiB).
  const rawOversized = await sendChunkedMultipart(
    `${baseUrl}/api/v1/conversations/${conv.id}/attachments`,
    token,
    [{ field: 'files', filename: 'small.txt', data: Buffer.from('ok') }],
    21 * 1024 * 1024,
  );
  assert.equal(rawOversized.status, 413);

  // Chunked oversized image upload (> 8 MiB limit) with NO Content-Length header.
  const imageOversized = await sendChunkedMultipart(
    `${baseUrl}/api/v1/conversations/${conv.id}/images`,
    token,
    [{ field: 'image', filename: 'big.png', data: Buffer.alloc(9 * 1024 * 1024) }],
  );
  assert.equal(imageOversized.status, 413);

  assert.equal((await db.query('SELECT COUNT(*) AS n FROM messages'))[0].n, 0);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM message_attachments'))[0].n, 0);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM message_images'))[0].n, 0);

  // clientId idempotency retry must short-circuit BEFORE sharp decoding / attachment preparation.
  const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#22aa66' } })
    .png()
    .toBuffer();
  const imgClientId = randomUUID();
  const firstImg = (
    await api
      .post(`/api/v1/conversations/${conv.id}/images`)
      .set(auth)
      .field('clientId', imgClientId)
      .attach('image', png, 'ok.png')
      .expect(201)
  ).body;
  // Retry with an undecodable buffer (sharp would fail with 400 if invoked).
  const retryImg = (
    await api
      .post(`/api/v1/conversations/${conv.id}/images`)
      .set(auth)
      .field('clientId', imgClientId)
      .attach('image', Buffer.from('not-a-valid-image'), 'corrupt.png')
      .expect(201)
  ).body;
  assert.equal(retryImg.id, firstImg.id);

  const attClientId = randomUUID();
  const firstAtt = (
    await api
      .post(`/api/v1/conversations/${conv.id}/attachments`)
      .set(auth)
      .field('clientId', attClientId)
      .attach('files', png, 'ok.png')
      .expect(201)
  ).body;
  // Retry with invalid names manifest (prepareAttachments would fail with 400 if invoked).
  const retryAtt = (
    await api
      .post(`/api/v1/conversations/${conv.id}/attachments`)
      .set(auth)
      .field('clientId', attClientId)
      .field('names', 'invalid-json')
      .attach('files', Buffer.from('x'), 'x.txt')
      .expect(201)
  ).body;
  assert.equal(retryAtt.id, firstAtt.id);
});
