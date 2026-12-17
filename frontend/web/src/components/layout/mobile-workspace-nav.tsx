import { MessageSquare, Settings, Star } from 'lucide-react';

export type MobileWorkspaceTab = 'messages' | 'favorites' | 'settings';

export function MobileWorkspaceNav({
  activeTab,
  locked,
  onSelectTab,
}: {
  activeTab: MobileWorkspaceTab;
  locked: boolean;
  onSelectTab: (tab: MobileWorkspaceTab) => void;
}) {
  return (
    <nav className="mobile-workspace-nav" aria-label="主导航">
      <button
        type="button"
        aria-current={activeTab === 'messages' ? 'page' : undefined}
        disabled={locked}
        onClick={() => onSelectTab('messages')}
      >
        <MessageSquare size={21} aria-hidden="true" />
        <span>消息</span>
      </button>
      <button
        type="button"
        aria-current={activeTab === 'favorites' ? 'page' : undefined}
        disabled={locked}
        onClick={() => onSelectTab('favorites')}
      >
        <Star size={21} aria-hidden="true" />
        <span>收藏</span>
      </button>
      <button
        type="button"
        aria-current={activeTab === 'settings' ? 'page' : undefined}
        disabled={locked}
        onClick={() => onSelectTab('settings')}
      >
        <Settings size={21} aria-hidden="true" />
        <span>设置</span>
      </button>
    </nav>
  );
}
