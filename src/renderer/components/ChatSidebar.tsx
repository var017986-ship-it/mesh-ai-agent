import React, { useMemo, useState } from 'react';
import { MessageSquare, Pencil, Pin, Plus, Search, Trash2 } from 'lucide-react';
import type { ChatThread } from '../../shared/types';

interface ChatSidebarProps {
  chats: ChatThread[];
  activeChatId: string | null;
  chatViewActive: boolean;
  onSelectChat: (chatId: string) => void;
  onCreateChat: () => void;
  onRenameChat: (chatId: string, title: string) => void;
  onTogglePin: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  } catch {
    return '';
  }
}

export const ChatSidebar: React.FC<ChatSidebarProps> = ({
  chats,
  activeChatId,
  chatViewActive,
  onSelectChat,
  onCreateChat,
  onRenameChat,
  onTogglePin,
  onDeleteChat,
}) => {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.lastTaskSummary ?? '').toLowerCase().includes(q)
    );
  }, [chats, query]);

  const startRename = (chat: ChatThread, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(chat.id);
    setDraftTitle(chat.title);
  };

  const commitRename = (chatId: string) => {
    const cleaned = draftTitle.trim();
    if (cleaned) {
      onRenameChat(chatId, cleaned);
    }
    setEditingId(null);
  };

  return (
    <aside className="chat-sidebar" aria-label="Диалоги с ИИ">
      <button type="button" className="btn-new-chat" onClick={onCreateChat}>
        <Plus size={16} />
        <span>Новый диалог</span>
      </button>

      <div className="sidebar-search">
        <Search size={14} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск диалогов..."
          aria-label="Поиск диалогов"
        />
      </div>

      <div className="chat-list">
        {filtered.map((chat) => {
          const isSelected = chat.id === activeChatId && chatViewActive;
          return (
            <div
              key={chat.id}
              className={`chat-item ${isSelected ? 'active' : ''}`}
              onClick={() => onSelectChat(chat.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectChat(chat.id);
                }
              }}
            >
              <div className="chat-item-top">
                {editingId === chat.id ? (
                  <input
                    className="input-field"
                    style={{ padding: '3px 6px', fontSize: 12.5 }}
                    value={draftTitle}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onBlur={() => commitRename(chat.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename(chat.id);
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                  />
                ) : (
                  <span className="chat-item-title">
                    {chat.pinned ? '📌 ' : ''}
                    {chat.title}
                  </span>
                )}

                <div className="chat-item-actions">
                  <button
                    type="button"
                    className="chat-item-mini-btn"
                    title={chat.pinned ? 'Открепить' : 'Закрепить'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(chat.id);
                    }}
                  >
                    <Pin size={12} />
                  </button>
                  <button
                    type="button"
                    className="chat-item-mini-btn"
                    title="Переименовать"
                    onClick={(e) => startRename(chat, e)}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    className="chat-item-mini-btn"
                    title="Удалить диалог"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteChat(chat.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              <div className="chat-item-meta">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                  {chat.lastTaskSummary || 'Диалог с ИИ'}
                </span>
                <span>{formatShortTime(chat.lastActivityAt)}</span>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div style={{ padding: '20px 10px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
            <MessageSquare size={20} style={{ marginBottom: 6, opacity: 0.6 }} />
            <div>Диалоги не найдены</div>
          </div>
        )}
      </div>
    </aside>
  );
};
