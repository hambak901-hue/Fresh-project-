/**
 * @file src/components/private-ai/StudioSidebar.tsx
 * Collapsible dark navigation drawer/rail for HAMBAK Private AI & LLM Development Studio.
 */

import React from 'react';
import {
  Activity,
  BookOpen,
  Bot,
  Bug,
  Code2,
  Cpu,
  Database,
  FileSearch,
  FolderTree,
  MessageSquare,
  Plus,
  Rocket,
  Server,
  Settings,
  Smartphone,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { StudioConversationSummary, StudioViewSection } from './types';

interface StudioSidebarProps {
  open: boolean;
  onClose: () => void;
  activeSection: StudioViewSection;
  onSelectSection: (section: StudioViewSection) => void;
  conversations: StudioConversationSummary[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  runtimeLabel: string;
  onlineNodes: number;
  pendingApprovals: number;
}

interface NavGroup {
  label: string;
  items: Array<{
    id: StudioViewSection;
    title: string;
    icon: React.FC<{ className?: string }>;
    counter?: number;
  }>;
}

export const StudioSidebar: React.FC<StudioSidebarProps> = ({
  open,
  onClose,
  activeSection,
  onSelectSection,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  runtimeLabel,
  onlineNodes,
  pendingApprovals,
}) => {
  const groups: NavGroup[] = [
    {
      label: 'Workspace',
      items: [
        { id: 'coding', title: 'Coding assistant', icon: Code2 },
        { id: 'explorer', title: 'Project explorer', icon: FolderTree },
        { id: 'editor', title: 'Code editor', icon: Code2, counter: pendingApprovals || undefined },
        { id: 'file_analysis', title: 'File analysis', icon: FileSearch },
        { id: 'database', title: 'Database assistant', icon: Database },
        { id: 'api_dev', title: 'API development', icon: Server },
        { id: 'debugging', title: 'Debugging centre', icon: Bug },
        { id: 'terminal', title: 'Terminal & testing', icon: Terminal },
      ],
    },
    {
      label: 'Manage',
      items: [
        { id: 'devices', title: 'Devices & runtimes', icon: Smartphone },
        { id: 'models', title: 'Model management', icon: Cpu },
        { id: 'env_deploy', title: 'Deploy & .env', icon: Rocket },
        { id: 'hacos_bridge', title: 'HACOS bridge', icon: Bot },
        { id: 'knowledge', title: 'Knowledge base', icon: BookOpen },
        { id: 'logs', title: 'AI usage & logs', icon: Activity },
        { id: 'settings', title: 'System settings', icon: Settings },
      ],
    },
  ];

  const handleNav = (section: StudioViewSection) => {
    onSelectSection(section);
    onClose();
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-[2px] md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 z-50 w-[272px] shrink-0 bg-[#1A1B1D] border-r border-white/[0.08] flex flex-col transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
        aria-label="Private AI Studio navigation"
      >
        {/* Top brand bar */}
        <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#2A2B2E] border border-white/[0.1] flex items-center justify-center shrink-0">
              <Cpu className="w-3.5 h-3.5 text-[#E3E3E3]" />
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#E3E3E3] truncate tracking-tight">
                HAMBAK AI Studio
              </p>
              <p className="text-[10px] text-[#9AA0A6] truncate">Private LLM Workspace</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="md:hidden w-9 h-9 flex items-center justify-center rounded-lg text-[#9AA0A6] hover:text-white hover:bg-white/[0.06] transition"
            aria-label="Close studio menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* New conversation CTA */}
        <div className="p-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              onClose();
            }}
            className="w-full min-h-[42px] px-3.5 rounded-full bg-[#2A2B2E] hover:bg-[#333538] border border-white/[0.08] text-[13px] font-medium text-[#E3E3E3] flex items-center gap-2.5 transition"
          >
            <Plus className="w-4 h-4 text-[#C4C7C5]" />
            <span>New conversation</span>
          </button>
        </div>

        {/* Scrollable nav & history */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-5">
          {groups.map((group) => (
            <div key={group.label} className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#7D8287]">
                {group.label}
              </p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNav(item.id)}
                    className={`w-full min-h-[40px] px-3 rounded-lg text-[13px] flex items-center justify-between gap-2 transition ${
                      isActive
                        ? 'bg-[#2E3033] text-white font-medium'
                        : 'text-[#C4C7C5] hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 text-[#9AA0A6]" />
                      <span className="truncate">{item.title}</span>
                    </span>
                    {item.counter ? (
                      <span className="text-[11px] font-mono text-amber-300">{item.counter}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}

          {/* Recent conversations */}
          <div className="space-y-1 pt-1 border-t border-white/[0.06]">
            <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#7D8287]">
              History
            </p>
            {conversations.length === 0 ? (
              <p className="px-3 py-2 text-[12px] text-[#7D8287]">No saved conversations yet.</p>
            ) : (
              conversations.slice(0, 20).map((conv) => {
                const isCurrent = activeSection === 'chat' && activeConversationId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1 rounded-lg px-2 transition ${
                      isCurrent ? 'bg-[#2E3033]' : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onClose();
                      }}
                      className="flex-1 min-w-0 min-h-[38px] px-1 flex items-center gap-2 text-left text-[12px] text-[#C4C7C5] group-hover:text-white"
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[#7D8287]" />
                      <span className="truncate">{conv.title || 'Untitled conversation'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteConversation(conv.id);
                      }}
                      className="p-1.5 rounded text-[#7D8287] hover:text-red-400 opacity-70 md:opacity-0 md:group-hover:opacity-100 transition"
                      aria-label={`Delete conversation ${conv.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer runtime disclosure */}
        <div className="p-3.5 border-t border-white/[0.08] bg-[#161719] shrink-0">
          <p className="text-[11px] font-medium text-[#E3E3E3] truncate">{runtimeLabel}</p>
          <p className="text-[11px] text-[#8E918F] mt-0.5 tabular-nums">
            {onlineNodes > 0 ? `${onlineNodes} runtime node${onlineNodes === 1 ? '' : 's'} online` : '0 runtime nodes connected'} · Super Admin
          </p>
        </div>
      </aside>
    </>
  );
};
