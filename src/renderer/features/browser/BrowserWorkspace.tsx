import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  GraduationCap,
  LayoutDashboard,
  Loader2,
  Lock,
  Pause,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { AgentRunState, BrowserTabInfo } from '../../../shared/types';

interface BrowserWorkspaceProps {
  tabs: BrowserTabInfo[];
  agentState: AgentRunState;
  modalOpen: boolean;
  syncingMesh: boolean;
  onSyncMesh: () => void;
  compact?: boolean;
  onCloseSplit?: () => void;
}

const BOOKMARKS: Array<{ label: string; compactLabel: string; url: string; icon: React.ReactNode }> = [
  { label: 'Дневник', compactLabel: 'Дневник', url: 'https://school.mos.ru/diary/schedules/day', icon: <LayoutDashboard size={12} /> },
  { label: 'Расписание недели', compactLabel: 'Неделя', url: 'https://school.mos.ru/diary/schedules/week', icon: <Calendar size={12} /> },
  { label: 'Задания и ЦДЗ', compactLabel: 'ЦДЗ', url: 'https://school.mos.ru/diary/homeworks', icon: <CheckSquare size={12} /> },
  { label: 'Оценки', compactLabel: 'Оценки', url: 'https://school.mos.ru/diary/marks', icon: <GraduationCap size={12} /> },
  { label: 'Библиотека МЭШ', compactLabel: 'Библиотека', url: 'https://uchebnik.mos.ru', icon: <BookOpen size={12} /> },
];

export const BrowserWorkspace: React.FC<BrowserWorkspaceProps> = ({
  tabs,
  agentState,
  modalOpen,
  syncingMesh,
  onSyncMesh,
  compact = false,
  onCloseSplit,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const activeTab = tabs.find((t) => t.active) ?? tabs[0];
  const [urlInput, setUrlInput] = useState(activeTab?.url ?? 'https://school.mos.ru');
  const [navError, setNavError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [findResult, setFindResult] = useState<{ activeMatchOrdinal: number; matches: number }>({
    activeMatchOrdinal: 0,
    matches: 0,
  });

  useEffect(() => {
    if (activeTab?.url && document.activeElement !== urlInputRef.current) {
      setUrlInput(activeTab.url);
    }
  }, [activeTab?.url, activeTab?.id]);

  useEffect(() => {
    const unsubFind = window.meshApi.onBrowserFindResult((res) => setFindResult(res));
    const unsubShortcut = window.meshApi.onBrowserShortcut((action) => {
      if (action === 'focus-url') {
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      } else if (action === 'toggle-find') {
        setFindOpen(true);
        setTimeout(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        }, 20);
      }
    });
    return () => {
      unsubFind();
      unsubShortcut();
    };
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    let rafId = 0;
    const pushBounds = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (modalOpen) {
          void window.meshApi.setBrowserVisible(false);
          return;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width > 20 && rect.height > 20) {
          void window.meshApi.setBrowserBounds({
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
          void window.meshApi.setBrowserVisible(true);
        }
      });
    };

    pushBounds();
    const observer = new ResizeObserver(pushBounds);
    observer.observe(el);
    window.addEventListener('resize', pushBounds);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', pushBounds);
      void window.meshApi.setBrowserVisible(false);
    };
  }, [modalOpen, agentState.status, findOpen, Boolean(activeTab?.errorText), Boolean(navError)]);

  const handleNavigate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNavError(null);
    const res = await window.meshApi.navigateBrowser(urlInput);
    if (!res.ok) {
      setNavError(res.error ?? 'Не удалось перейти по адресу');
    }
  };

  const handleCopyUrl = async () => {
    const target = activeTab?.url || urlInput;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const zoomPercent = Math.round((activeTab?.zoomFactor ?? 1) * 100);
  const activeSubagent = agentState.activeSubagent ?? null;
  const isAgentDriving = agentState.status === 'running' || agentState.status === 'planning' || Boolean(activeSubagent);

  return (
    <div className={`browser-workspace ${activeSubagent ? 'subagent-active' : ''}`}>
      {/* Antigravity-style Tab Strip */}
      <div className="browser-tabs-bar" role="tablist" aria-label="Вкладки браузера">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`browser-tab ${tab.active ? 'active' : ''}`}
            title={`${tab.title || tab.url}\n${tab.url}`}
            onClick={() => void window.meshApi.switchBrowserTab(tab.id)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                void window.meshApi.closeBrowserTab(tab.id);
              }
            }}
            role="tab"
            aria-selected={tab.active}
          >
            {tab.loading ? (
              <Loader2 size={13} color="#60a5fa" className="spin" style={{ flexShrink: 0 }} />
            ) : tab.favicon ? (
              <img src={tab.favicon} alt="" className="browser-tab-favicon" />
            ) : tab.isMesh ? (
              <ShieldCheck size={13} color="#10b981" style={{ flexShrink: 0 }} />
            ) : (
              <Globe size={13} color="#68738a" style={{ flexShrink: 0 }} />
            )}
            <span className="browser-tab-title">{tab.title || tab.url}</span>
            <button
              type="button"
              className="chat-item-mini-btn"
              style={{ width: 18, height: 18, flexShrink: 0 }}
              aria-label="Закрыть вкладку"
              onClick={(e) => {
                e.stopPropagation();
                void window.meshApi.closeBrowserTab(tab.id);
              }}
            >
              <X size={11} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="icon-btn"
          style={{ width: 28, height: 28, flexShrink: 0 }}
          title="Новая вкладка (Ctrl+T)"
          onClick={() => void window.meshApi.newBrowserTab('https://school.mos.ru')}
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Main Toolbar */}
      <div className={`browser-toolbar ${compact ? 'compact' : ''}`}>
        <button
          type="button"
          className="icon-btn"
          style={{ flexShrink: 0, width: compact ? 28 : 32, height: compact ? 28 : 32 }}
          disabled={!activeTab?.canGoBack}
          title="Назад (Alt+Left)"
          onClick={() => void window.meshApi.browserBack()}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          style={{ flexShrink: 0, width: compact ? 28 : 32, height: compact ? 28 : 32 }}
          disabled={!activeTab?.canGoForward}
          title="Вперёд (Alt+Right)"
          onClick={() => void window.meshApi.browserForward()}
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          style={{ flexShrink: 0, width: compact ? 28 : 32, height: compact ? 28 : 32 }}
          title="Обновить страницу (Ctrl+R)"
          onClick={() => void window.meshApi.browserReload()}
        >
          <RotateCw size={14} className={activeTab?.loading ? 'spin' : ''} />
        </button>

        <form className="browser-url-form" onSubmit={(e) => void handleNavigate(e)}>
          <Lock size={13} color={activeTab?.isMesh ? '#10b981' : '#68738a'} style={{ flexShrink: 0 }} />
          {!compact && activeTab?.isMesh && (
            <span className="badge badge-green" style={{ padding: '1px 6px', fontSize: 10, flexShrink: 0 }}>
              МЭШ
            </span>
          )}
          <input
            ref={urlInputRef}
            className="browser-url-input"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            placeholder="Введите адрес сайта или поисковый запрос (Ctrl+L)"
            aria-label="Адресная строка встроенного браузера"
          />
          <button
            type="button"
            className="chat-item-mini-btn"
            title="Скопировать ссылку"
            onClick={() => void handleCopyUrl()}
          >
            {copiedUrl ? <Check size={12} color="#10b981" /> : <Copy size={12} />}
          </button>
        </form>

        {!compact && (
          <div className="browser-zoom-group" title="Масштаб страницы (Ctrl+/- / Ctrl+0)">
            <button
              type="button"
              className="browser-zoom-btn"
              onClick={() => void window.meshApi.setBrowserZoom(Math.max(0.5, (activeTab?.zoomFactor ?? 1) - 0.1))}
            >
              −
            </button>
            <button
              type="button"
              className="browser-zoom-btn mono"
              onClick={() => void window.meshApi.setBrowserZoom(1)}
              title="Сбросить масштаб 100%"
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              className="browser-zoom-btn"
              onClick={() => void window.meshApi.setBrowserZoom(Math.min(2.0, (activeTab?.zoomFactor ?? 1) + 0.1))}
            >
              +
            </button>
          </div>
        )}

        <button
          type="button"
          className={`icon-btn ${findOpen ? 'active' : ''}`}
          style={{ flexShrink: 0, width: compact ? 28 : 32, height: compact ? 28 : 32 }}
          title="Поиск на странице (Ctrl+F)"
          onClick={() => {
            if (findOpen) {
              setFindOpen(false);
              void window.meshApi.stopFindInPage();
            } else {
              setFindOpen(true);
              setTimeout(() => findInputRef.current?.focus(), 20);
            }
          }}
        >
          <Search size={14} />
        </button>

        {!compact && (
          <button
            type="button"
            className="icon-btn"
            style={{ flexShrink: 0 }}
            title="Открыть текущую страницу в обычном браузере"
            onClick={() => void window.meshApi.openExternalUrl(activeTab?.url)}
          >
            <ExternalLink size={14} />
          </button>
        )}

        <button
          type="button"
          className="btn btn-primary"
          style={{
            flexShrink: 0,
            padding: compact ? '5px 8px' : undefined,
            fontSize: compact ? 12 : undefined,
          }}
          disabled={syncingMesh}
          onClick={onSyncMesh}
          title="Загрузить расписание, оценки и ЦДЗ из МЭШ через текущую сессию"
        >
          <RefreshCw size={13} className={syncingMesh ? 'spin' : ''} />
          <span>{syncingMesh ? '...' : compact ? 'МЭШ' : 'Синхронизировать МЭШ'}</span>
        </button>

        {onCloseSplit && (
          <button
            type="button"
            className="icon-btn"
            style={{ flexShrink: 0, width: 28, height: 28 }}
            title="Закрыть боковую панель браузера"
            aria-label="Закрыть боковую панель браузера"
            onClick={onCloseSplit}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* Quick MESH Bookmarks Strip */}
      <div className="browser-bookmarks-bar">
        {BOOKMARKS.map((bm) => (
          <button
            key={bm.url}
            type="button"
            className="browser-bookmark-pill"
            onClick={() => void window.meshApi.navigateBrowser(bm.url)}
          >
            {bm.icon}
            <span>{compact ? bm.compactLabel : bm.label}</span>
          </button>
        ))}
      </div>

      {/* Find-in-page bar */}
      {findOpen && (
        <div className="browser-find-bar">
          <Search size={13} color="#68738a" />
          <input
            ref={findInputRef}
            className="input-field"
            style={{ maxWidth: 280, padding: '4px 9px', fontSize: 12.5 }}
            value={findText}
            onChange={(e) => {
              const next = e.target.value;
              setFindText(next);
              void window.meshApi.findInPage(next, true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void window.meshApi.findInPage(findText, !e.shiftKey);
              } else if (e.key === 'Escape') {
                setFindOpen(false);
                void window.meshApi.stopFindInPage();
              }
            }}
            placeholder="Найти на странице..."
          />
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            {findText.trim() ? `${findResult.activeMatchOrdinal}/${findResult.matches}` : ''}
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 26, height: 26 }}
            title="Предыдущее совпадение"
            onClick={() => void window.meshApi.findInPage(findText, false)}
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 26, height: 26 }}
            title="Следующее совпадение"
            onClick={() => void window.meshApi.findInPage(findText, true)}
          >
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 26, height: 26 }}
            title="Закрыть поиск"
            onClick={() => {
              setFindOpen(false);
              void window.meshApi.stopFindInPage();
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {(navError || activeTab?.errorText) && (
        <div
          style={{
            padding: '7px 12px',
            background: 'rgba(239, 68, 68, 0.14)',
            borderBottom: '1px solid rgba(239, 68, 68, 0.3)',
            color: '#fca5a5',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <AlertTriangle size={14} />
            <span>{navError || `Ошибка загрузки: ${activeTab?.errorText}`}</span>
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn" style={{ padding: '3px 9px', fontSize: 11.5 }} onClick={() => void window.meshApi.browserReload()}>
              Повторить
            </button>
            <button type="button" className="btn" style={{ padding: '3px 9px', fontSize: 11.5 }} onClick={() => void window.meshApi.openExternalUrl(activeTab?.url)}>
              Внешний браузер
            </button>
          </div>
        </div>
      )}

      {/* Live Agent / Browser Subagent Status Strip above WebContentsView */}
      {isAgentDriving && (
        <div className="subagent-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
            <Sparkles size={14} color="#60a5fa" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {activeSubagent
                  ? `Браузерный субагент (шаг ${activeSubagent.stepCount}): ${activeSubagent.currentAction}`
                  : `ИИ работает: ${agentState.currentStepText}`}
              </div>
              {activeSubagent && activeSubagent.visitedDomains.length > 0 && (
                <div style={{ fontSize: 11, color: '#93c5fd', marginTop: 1 }}>
                  Домены: {activeSubagent.visitedDomains.join(', ')}
                </div>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn"
              style={{ padding: '3px 8px', fontSize: 11.5 }}
              onClick={() => void window.meshApi.pauseAgent()}
              title="Поставить субагента на паузу"
            >
              <Pause size={11} />
              <span>Пауза</span>
            </button>
            <button
              type="button"
              className="btn btn-danger"
              style={{ padding: '3px 8px', fontSize: 11.5 }}
              onClick={() => void window.meshApi.emergencyStopAgent()}
              title="Немедленно остановить субагента"
            >
              <Square size={11} />
              <span>Стоп</span>
            </button>
          </div>
        </div>
      )}

      {/* Native Chromium WebContentsView mounts precisely over this measured rect */}
      <div ref={viewportRef} className="browser-viewport-slot">
        {modalOpen && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              color: 'var(--text-muted)',
              fontSize: 13,
            }}
          >
            Встроенный браузер временно скрыт поверх диалогового окна
          </div>
        )}
      </div>
    </div>
  );
};
