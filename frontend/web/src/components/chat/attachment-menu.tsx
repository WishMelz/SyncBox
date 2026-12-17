import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { FolderOpen, ImagePlus, Paperclip } from 'lucide-react';

export function AttachmentMenu({
  disabled,
  onFiles,
  onImages,
}: {
  disabled: boolean;
  onFiles: () => void;
  onImages: () => void;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="composer-attach-subtle"
          aria-label="添加图片或文件"
          title="添加图片或文件（支持拖拽或 Ctrl+V 粘贴图片）"
          disabled={disabled}
        >
          <Paperclip size={15} aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="conversation-context-menu attachment-menu"
          side="top"
          align="start"
          sideOffset={10}
          collisionPadding={12}
        >
          <DropdownMenu.Item onSelect={onImages}>
            <ImagePlus size={18} />
            图片
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onFiles}>
            <FolderOpen size={18} />
            文件
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <p className="attachment-menu-hint">最多 5 个文件，合计 20 MB</p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
