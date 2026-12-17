import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Image as ImageIcon, LoaderCircle } from 'lucide-react';
import { MessageImage } from './message-image';
import { AttachmentGalleryViewer } from './attachment-gallery-viewer';
import { formatBytes } from '@/lib/attachments';
import { attachmentDownloads } from '@/lib/attachment-download';
import type { Attachment } from '@/services/messages';
import { HighlightText } from '@/components/ui/highlight-text';

export function MessageAttachments({
  messageId,
  files,
  token,
  onError,
  searchQuery,
}: {
  messageId: string;
  files: Attachment[];
  token: string;
  onError: (error: unknown) => void;
  searchQuery?: string;
}) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const imageFiles = files.filter(
    (file) => !file.deletedAt && file.hasPreview && file.width && file.height,
  );
  const isAlbum = imageFiles.length > 1;
  const regularFiles = isAlbum ? files.filter((file) => !imageFiles.includes(file)) : files;
  const previewIndex = imageFiles.findIndex((file) => file.id === previewId);
  return (
    <div className="message-attachments">
      {isAlbum && (
        <div
          className={`message-image-grid count-${imageFiles.length}`}
          aria-label={`${imageFiles.length} 张图片`}
        >
          {imageFiles.map((file) => (
            <AttachmentItem
              key={file.id}
              messageId={messageId}
              file={file}
              token={token}
              onError={onError}
              searchQuery={searchQuery}
              compactImage
              onPreview={() => setPreviewId(file.id)}
            />
          ))}
        </div>
      )}
      {regularFiles.map((file) => (
        <AttachmentItem
          key={file.id}
          messageId={messageId}
          file={file}
          token={token}
          onError={onError}
          searchQuery={searchQuery}
        />
      ))}
      {previewIndex >= 0 && (
        <AttachmentGalleryViewer
          messageId={messageId}
          files={imageFiles}
          token={token}
          index={previewIndex}
          onChange={(index) => setPreviewId(imageFiles[index].id)}
          onClose={() => setPreviewId(null)}
          onError={onError}
        />
      )}
    </div>
  );
}
function AttachmentItem({
  messageId,
  file,
  token,
  onError,
  searchQuery,
  compactImage = false,
  onPreview,
}: {
  messageId: string;
  file: Attachment;
  token: string;
  onError: (error: unknown) => void;
  searchQuery?: string;
  compactImage?: boolean;
  onPreview?: () => void;
}) {
  const path = `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(file.id)}`;
  const [busy, setBusy] = useState(() => attachmentDownloads.isDownloading(token, path));
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    setBusy(attachmentDownloads.isDownloading(token, path));
    const unsubscribe = attachmentDownloads.subscribe(token, path, () => {
      if (mounted.current) {
        setBusy(attachmentDownloads.isDownloading(token, path));
      }
    });
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [token, path]);
  async function download() {
    if (attachmentDownloads.isDownloading(token, path)) return;
    setBusy(true);
    setError('');
    try {
      await attachmentDownloads.download(token, path, file.name);
    } catch (downloadError) {
      if (mounted.current) {
        setError('下载失败，请再次点击下载。');
      }
      onError(downloadError);
    }
  }
  if (compactImage) {
    return (
      <figure className="attachment-image-tile">
        <div className="attachment-image-frame">
          <MessageImage
            id={messageId}
            token={token}
            info={{
              mimeType: 'image/webp',
              width: file.width!,
              height: file.height!,
              size: file.size,
            }}
            previewPath={`${path}/preview`}
            hideDownload
            thumbnail
            alt={file.name}
            onOpen={onPreview}
          />
          <button
            type="button"
            className="attachment-image-download"
            onClick={() => void download()}
            disabled={busy}
            aria-label={`下载 ${file.name}`}
            title={busy ? '下载中…' : '下载原图'}
          >
            {busy ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}
          </button>
        </div>
        <figcaption>
          <strong title={file.name}>
            <HighlightText text={file.name} query={searchQuery} />
          </strong>
          <small>{formatBytes(file.size)}</small>
        </figcaption>
        {error && (
          <p role="alert" className="error-note">
            {error}
          </p>
        )}
      </figure>
    );
  }
  return (
    <section className="attachment-item">
      {!file.deletedAt && file.hasPreview && file.width && file.height ? (
        <MessageImage
          id={messageId}
          token={token}
          info={{ mimeType: 'image/webp', width: file.width, height: file.height, size: file.size }}
          previewPath={`${path}/preview`}
          hideDownload
        />
      ) : null}
      <div className="attachment-file-row">
        {file.hasPreview ? <ImageIcon size={24} /> : <FileText size={24} />}
        <div className="attachment-file-info">
          <strong title={file.name}>
            <HighlightText text={file.name} query={searchQuery} />
          </strong>
          <small>
            {file.deletedAt ? '文件已按闲置清理规则删除' : `${formatBytes(file.size)} · 原始文件`}
          </small>
        </div>
        <button
          type="button"
          className="attachment-download"
          onClick={() => void download()}
          disabled={busy || !!file.deletedAt}
          aria-label={`下载 ${file.name}`}
        >
          {busy ? <LoaderCircle size={17} className="spin" /> : <Download size={17} />}
          <span>{file.deletedAt ? '已清理' : busy ? '下载中…' : '下载'}</span>
        </button>
      </div>
      {error && (
        <p role="alert" className="error-note">
          {error}
        </p>
      )}
    </section>
  );
}
