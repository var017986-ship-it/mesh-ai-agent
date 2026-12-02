import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Clock,
  Copy,
  Globe,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react';
import type { AgentRunState, ChatMessage, ChatThread } from '../../../shared/types';

function renderInlineMarkdown(
  line: string,
  onOpenLink: (url: string) => void
): React.ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/[^\s<>"')]+)/g;
  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(line.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`b_${key++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={`c_${key++}`} className="msg-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token);
      if (m) {
        const [, label, href] = m;
        nodes.push(
          <a
            key={`a_${key++}`}
            href={href}
            className="msg-link"
            onClick={(e) => {
              e.preventDefault();
              onOpenLink(href);
            }}
          >
            {label}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(
        <a
          key={`u_${key++}`}
          href={token}
          className="msg-link"
          onClick={(e) => {
            e.preventDefault();
            onOpenLink(token);
          }}
        >
          {token}
        </a>
      );
    }
    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < line.length) {
    nodes.push(line.slice(lastIdx));
  }
  return nodes;
}

function renderMarkdownContent(
  raw: string,
  onOpenLink: (url: string) => void
): React.ReactNode {
  const parts = raw.split(/(```[\s\S]*?```)/g);
  return parts.map((part, pIdx) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const inner = part.slice(3, -3).replace(/^[a-z0-9_-]+\n/i, '');
      return (
        <pre key={`pre_${pIdx}`} className="msg-pre">
          <code>{inner}</code>
        </pre>
      );
    }

    const lines = part.split('\n');
    return (
      <div key={`blk_${pIdx}`} className="msg-md-block">
        {lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (!trimmed) {
            return <div key={`sp_${lIdx}`} style={{ height: 6 }} />;
          }
          if (/^#{1,4}\s+/.test(trimmed)) {
            return (
              <div key={`h_${lIdx}`} className="msg-md-heading">
                {renderInlineMarkdown(trimmed.replace(/^#{1,4}\s+/, ''), onOpenLink)}
              </div>
            );
          }
          if (/^[-*•]\s+/.test(trimmed)) {
            return (
              <div key={`li_${lIdx}`} className="msg-md-list-item">
                <span>•</span>
                <div>{renderInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ''), onOpenLink)}</div>
              </div>
            );
          }
          return (
            <div key={`p_${lIdx}`} className="msg-md-line">
              {renderInlineMarkdown(line, onOpenLink)}
            </div>
          );
        })}
      </div>
    );
  });
}

interface ChatWorkspaceProps {
  chat: ChatThread | null;
  messages: ChatMessage[];
  streamingMap: Record<string, string>;
  agentState: AgentRunState;
  onQuickPrompt: (prompt: string) => void;
  onOpenBrowser: () => void;
  onOpenAutomations: () => void;
}

const STARTER_PROMPTS = [
  'Открой school.mos.ru и проверь, какие задания у меня на сегодня',
  'Открой uchebnik.mos.ru, найди незавершённые ЦДЗ по математике и объясни решение',
  'Каждый будний день в 18:00 проверяй новые задания в МЭШ и сообщай мне',
  'Покажи все автоматизации',
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  chat,
  messages,
  streamingMap,
  agentState,
  onQuickPrompt,
  onOpenBrowser,
  onOpenAutomations,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const handleOpenChatUrl = (url: string) => {
    void window.meshApi.navigateBrowser(url);
    onOpenBrowser();
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      setTimeout(() => setCopiedMsgId((prev) => (prev === msgId ? null : prev)), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingMap]);

  return (
    <div className="chat-messages">
      {messages.length === 0 ? (
        <div
          style={{
            margin: 'auto',
            maxWidth: 640,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
            padding: '24px 12px',
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              background: 'var(--accent-blue-soft)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              display: 'grid',
              placeItems: 'center',
              color: '#60a5fa',
            }}
          >
            <Sparkles size={24} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>
              {chat?.title || 'Диалог с ИИ-агентом'}
            </h2>
            <p style={{ margin: '6px 0 0', color: 'var(--text-secondary)', fontSize: 13.5 }}>
              Пишите задания обычным языком. ИИ умеет открывать сайты во встроенном браузере, читать МЭШ,
              решать и объяснять ЦДЗ, а также создавать локальные автоматизации по расписанию.
            </p>
          </div>

          <div className="grid-2" style={{ width: '100%', textAlign: 'left', marginTop: 6 }}>
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="card-elevated"
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  transition: 'border-color 120ms ease',
                }}
                onClick={() => onQuickPrompt(prompt)}
              >
                <div style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>{prompt}</div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        messages.map((msg) => {
          const liveContent = streamingMap[msg.id] ?? msg.content;
          const isUser = msg.role === 'user';
          return (
            <div key={msg.id} className={`msg-row ${isUser ? 'user' : 'assistant'}`}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                  color: 'var(--text-muted)',
                  padding: '0 4px',
                }}
              >
                {isUser ? <User size={12} /> : <Bot size={12} color="#60a5fa" />}
                <span>{isUser ? 'Вы' : 'МЭШ AI'}</span>
                <span>
                  {new Date(msg.createdAt).toLocaleTimeString('ru-RU', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                {!isUser && liveContent.trim().length > 0 && (
                  <button
                    type="button"
                    className="chat-item-mini-btn"
                    style={{ width: 20, height: 20, marginLeft: 2 }}
                    title="Копировать ответ"
                    onClick={() => void handleCopyMessage(msg.id, liveContent)}
                  >
                    {copiedMsgId === msg.id ? <Check size={11} color="#10b981" /> : <Copy size={11} />}
                  </button>
                )}
              </div>

              <div className="msg-bubble">
                {liveContent
                  ? renderMarkdownContent(liveContent, handleOpenChatUrl)
                  : agentState.status === 'running' || agentState.status === 'planning'
                    ? 'Думаю и выполняю действия...'
                    : ''}
              </div>

              {/* Attachments: automation cards, policy blocks, waiting-user handoff, screenshots */}
              {msg.attachments && msg.attachments.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
                  {msg.attachments.map((att, idx) => {
                    if (att.type === 'automation-card' && att.automationRule) {
                      const rule = att.automationRule;
                      return (
                        <div
                          key={idx}
                          className="card-elevated"
                          style={{
                            borderColor: 'rgba(16, 185, 129, 0.35)',
                            background: 'rgba(16, 185, 129, 0.07)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 12,
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: '#6ee7b7' }}>
                              <Clock size={14} />
                              <span>{rule.name}</span>
                              <span className="badge badge-green">Активна</span>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                              {rule.schedule.humanLabel} · {rule.targetSite}
                            </div>
                          </div>
                          <button type="button" className="btn" onClick={onOpenAutomations}>
                            Открыть правила
                          </button>
                        </div>
                      );
                    }

                    if (att.type === 'policy-block') {
                      return (
                        <div
                          key={idx}
                          className="card-elevated"
                          style={{
                            borderColor: 'rgba(245, 158, 11, 0.4)',
                            background: 'rgba(245, 158, 11, 0.08)',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 10,
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fcd34d', fontWeight: 600 }}>
                              <ShieldAlert size={14} />
                              <span>{att.title || 'Заблокировано политикой безопасности'}</span>
                            </div>
                            <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginTop: 3 }}>
                              {att.reason}
                            </div>
                          </div>
                          <button type="button" className="btn btn-amber" onClick={onOpenBrowser}>
                            <Globe size={13} />
                            <span>Браузер</span>
                          </button>
                        </div>
                      );
                    }

                    if (att.type === 'waiting-user') {
                      return (
                        <div
                          key={idx}
                          className="card-elevated"
                          style={{
                            borderColor: 'rgba(245, 158, 11, 0.45)',
                            background: 'rgba(245, 158, 11, 0.1)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fcd34d', fontWeight: 600 }}>
                              <AlertTriangle size={14} />
                              <span>{att.title || 'Требуется ручная проверка'}</span>
                            </div>
                            <div style={{ fontSize: 12.5, marginTop: 3 }}>{att.reason}</div>
                          </div>
                          <button type="button" className="btn btn-amber" onClick={onOpenBrowser}>
                            Перейти в браузер
                          </button>
                        </div>
                      );
                    }

                    if (att.type === 'browser-subagent') {
                      const facts = att.hostFacts;
                      return (
                        <div
                          key={idx}
                          className="card-elevated"
                          style={{
                            borderColor: 'rgba(59, 130, 246, 0.38)',
                            background: 'rgba(59, 130, 246, 0.08)',
                            maxWidth: 520,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#93c5fd', fontWeight: 600 }}>
                              <Sparkles size={14} />
                              <span>{att.title || 'Отчёт браузерного субагента'}</span>
                              {facts && (
                                <span className="badge badge-blue">
                                  {facts.stepsCount} шаг.
                                </span>
                              )}
                            </div>
                            <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 12 }} onClick={onOpenBrowser}>
                              <Globe size={12} />
                              <span>Браузер</span>
                            </button>
                          </div>

                          {facts && facts.visitedDomains.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                              {facts.visitedDomains.map((dom) => (
                                <span key={dom} className="badge badge-green" style={{ fontSize: 11 }}>
                                  Проверено хостом: {dom}
                                </span>
                              ))}
                            </div>
                          )}

                          {att.outcome && (
                            <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginTop: 6, lineHeight: 1.45 }}>
                              {att.outcome}
                            </div>
                          )}

                          {facts && facts.blockedByPolicy.length > 0 && (
                            <div style={{ fontSize: 11.5, color: '#fcd34d', marginTop: 6 }}>
                              Ограничения политики: {facts.blockedByPolicy.join('; ')}
                            </div>
                          )}

                          {att.dataUrl && (
                            <img
                              src={att.dataUrl}
                              alt={att.title || 'Снимок субагента'}
                              style={{
                                width: '100%',
                                borderRadius: 8,
                                border: '1px solid var(--border-subtle)',
                                marginTop: 8,
                              }}
                            />
                          )}
                        </div>
                      );
                    }

                    if (att.type === 'screenshot' && att.dataUrl) {
                      return (
                        <div key={idx} className="card-elevated" style={{ maxWidth: 420 }}>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 6 }}>
                            {att.title || 'Скриншот браузера'}
                          </div>
                          <img
                            src={att.dataUrl}
                            alt={att.title || 'Скриншот'}
                            style={{ width: '100%', borderRadius: 8, cursor: 'pointer' }}
                            onClick={onOpenBrowser}
                          />
                        </div>
                      );
                    }

                    return null;
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
      <div ref={bottomRef} />
    </div>
  );
};
