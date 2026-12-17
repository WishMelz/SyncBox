import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitMessageLinks,
  startsMessageDate,
  messageDateLabel,
  analyzeMessageContent,
} from '../src/lib/message-presentation.ts';

test('links preserve all original text and exclude sentence punctuation', () => {
  const text = '文档 https://example.com/a(b)。以及 (http://192.168.1.2:3000/path).';
  const parts = splitMessageLinks(text);
  assert.equal(parts.map((p) => p.text).join(''), text);
  assert.deepEqual(parts.filter((p) => p.href).map((p) => p.href), [
    'https://example.com/a(b)', 'http://192.168.1.2:3000/path',
  ]);
});

test('only HTTP(S) links are interactive and HTML stays plain text', () => {
  const text = '<script>alert(1)</script> javascript:alert(1) data:text/html,hi ftp://host https://example.com?q=<img>';
  const parts = splitMessageLinks(text);
  assert.equal(parts.map((p) => p.text).join(''), text);
  assert.deepEqual(parts.filter((p) => p.href).map((p) => p.href), ['https://example.com?q=']);
});

test('date sections change on local midnight, not message gaps', () => {
  assert.equal(startsMessageDate('2026-11-09T23:59:00', '2026-11-09T01:00:00'), false);
  assert.equal(startsMessageDate('2026-11-10T00:01:00', '2026-11-09T23:59:00'), true);
  assert.equal(startsMessageDate('2026-11-10T00:01:00'), true);
  assert.equal(messageDateLabel('2026-11-09T15:00:00', new Date('2026-11-09T16:00:00')), '今天');
  assert.equal(messageDateLabel('2026-11-08T15:00:00', new Date('2026-11-09T16:00:00')), '昨天');
});

test('analyzeMessageContent detects API keys, tokens, PEM blocks, JWTs, and high-entropy secrets', () => {
  const samples = [
    'sk-proj-1234567890abcdef',
    'ghp_1234567890abcdef123456',
    'gho_abcdef1234567890',
    'AKIAIOSFODNN7EXAMPLE',
    'AIzaSyD-1234567890abcdef',
    'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdef1234567890',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nabcdef123456\n-----END OPENSSH PRIVATE KEY-----',
    'x9K2mP7qL4vN8wR1tY5z',
    'a3f9c2e1b8d470659a1b2c3d4e5f6071',
    'dGhpcyBpcyBhIHNlY3JldCBrZXk=',
    'token: super_secret_987654',
    '密钥：abc-123-xyz-999',
    'password: MyStrongPassword!23',
  ];
  for (const sample of samples) {
    const result = analyzeMessageContent(sample);
    assert.equal(result.kind, 'secret', `expected secret for: ${sample}`);
    assert.equal(result.defaultMasked, true, `expected defaultMasked=true for: ${sample}`);
  }
});

test('analyzeMessageContent treats numeric codes and verification code messages as plain text', () => {
  for (const sample of [
    '482910',
    '1234',
    '5173',
    '99887766',
    '验证码：482910',
    '验证码 123456',
    '您的登录验证码是 739201，5分钟内有效',
    'OTP: 482910',
  ]) {
    const result = analyzeMessageContent(sample);
    assert.equal(result.kind, 'text', `expected text for: ${sample}`);
    assert.equal(result.defaultMasked, false, `expected defaultMasked=false for: ${sample}`);
  }
});

test('analyzeMessageContent avoids false positives on URLs, release tags, and ordinary prose', () => {
  const longUrl = 'https://github.com/org/repo/commit/a1b2c3d4e5f67890abcdef1234567890';
  const urlResult = analyzeMessageContent(longUrl);
  assert.equal(urlResult.kind, 'text');
  assert.deepEqual(urlResult.urls, [longUrl]);

  const mixed = '参考 https://example.com/a1b2c3d4e5f6 和 https://example.com/a1b2c3d4e5f6 以及 javascript:alert(1)';
  const mixedResult = analyzeMessageContent(mixed);
  assert.equal(mixedResult.kind, 'text');
  assert.deepEqual(mixedResult.urls, ['https://example.com/a1b2c3d4e5f6']);

  // Ordinary non-secret identifiers, release tags, and prose stay text.
  for (const plain of [
    'release-2026-v1.0.3',
    'syncbox-build-202612',
    'MyProjectRelease2026',
    '密码：明天问财务',
    'key: local-dev',
    'syncbox-web-client-v1',
    'user12345@example.com',
    '2026-12-17T10:21:22Z',
    '这是一段普通的同步文案，用来测试多端粘贴效果。',
  ]) {
    const result = analyzeMessageContent(plain);
    assert.equal(result.kind, 'text', `expected text for: ${plain}`);
    assert.equal(result.defaultMasked, false, `expected defaultMasked=false for: ${plain}`);
  }
});

test('analyzeMessageContent detects markdown code blocks, JSON, YAML, and shell snippets', () => {
  const fenced = '```ts\nconst greeting = "hello";\n```';
  assert.equal(analyzeMessageContent(fenced).kind, 'code');

  const json = '{\n  "host": "127.0.0.1",\n  "port": 3000,\n  "tls": true\n}';
  assert.equal(analyzeMessageContent(json).kind, 'code');

  const yaml = 'services:\n  web:\n    image: nginx:alpine\n    restart: always';
  assert.equal(analyzeMessageContent(yaml).kind, 'code');

  const shell = 'git fetch origin\ngit checkout main\nnpm run build';
  assert.equal(analyzeMessageContent(shell).kind, 'code');

  const normalMultiline = '第一行备忘录\n第二行记得买牛奶\n第三行晚上开会';
  assert.equal(analyzeMessageContent(normalMultiline).kind, 'text');
});

test('analyzeMessageContent computes lineCount, charCount, and isLongText thresholds', () => {
  const tenLines = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行`).join('\n');
  const elevenLines = Array.from({ length: 11 }, (_, i) => `第 ${i + 1} 行`).join('\n');

  const r10 = analyzeMessageContent(tenLines);
  assert.equal(r10.lineCount, 10);
  assert.equal(r10.isLongText, false);

  const r11 = analyzeMessageContent(elevenLines);
  assert.equal(r11.lineCount, 11);
  assert.equal(r11.isLongText, true);

  const chars600 = '中'.repeat(600);
  const chars601 = '中'.repeat(601);
  assert.equal(analyzeMessageContent(chars600).charCount, 600);
  assert.equal(analyzeMessageContent(chars600).isLongText, false);
  assert.equal(analyzeMessageContent(chars601).charCount, 601);
  assert.equal(analyzeMessageContent(chars601).isLongText, true);
});
