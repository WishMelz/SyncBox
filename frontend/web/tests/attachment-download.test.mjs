import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AttachmentDownloadManager } from '../src/lib/attachment-download.ts';

test('attachment download survives subscriber unmount, coalesces duplicates, and delays revoke', async () => {
  let fetches = 0;
  let resolveFetch;
  const triggered = [];
  const revoked = [];
  const manager = new AttachmentDownloadManager({
    fetcher: () => {
      fetches += 1;
      return new Promise((resolve) => {
        resolveFetch = resolve;
      });
    },
    createObjectURL: () => 'blob:download-1',
    revokeObjectURL: (url) => revoked.push(url),
    triggerDownload: (url, filename) => triggered.push({ url, filename }),
    revokeDelayMs: 30,
  });

  const events = [];
  const unsubscribe = manager.subscribe('tok1', '/messages/m1/attachments/f1', () => {
    events.push(manager.isDownloading('tok1', '/messages/m1/attachments/f1'));
  });

  const first = manager.download('tok1', '/messages/m1/attachments/f1', 'report.pdf');
  const second = manager.download('tok1', '/messages/m1/attachments/f1', 'report.pdf');
  assert.equal(first, second);
  assert.equal(fetches, 1);
  assert.equal(manager.isDownloading('tok1', '/messages/m1/attachments/f1'), true);

  // Simulate virtual list unmounting AttachmentItem while download is in progress.
  unsubscribe();

  resolveFetch(new Blob(['pdf-bytes']));
  await first;

  assert.equal(manager.isDownloading('tok1', '/messages/m1/attachments/f1'), false);
  assert.deepEqual(triggered, [{ url: 'blob:download-1', filename: 'report.pdf' }]);
  assert.deepEqual(revoked, [], 'Blob URL must not be revoked synchronously');
  assert.deepEqual(events, [true], 'unsubscribed component must not receive post-unmount updates');

  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(revoked, ['blob:download-1']);
});
