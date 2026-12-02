import React from 'react';
import {
  BookOpen,
  Calendar,
  CheckSquare,
  Clock,
  Columns2,
  Globe,
  GraduationCap,
  LayoutDashboard,
  OctagonX,
  PanelRight,
  Power,
  Settings,
  Shield,
  Zap,
} from 'lucide-react';
import type { AgentRunState, ApiKeyStatus, AppSettings, MeshSnapshot, NavSection } from '../../shared/types';

interface TopBarProps {
  activeSection: NavSection | 'chat';
  onSelectSection: (section: NavSection) => void;
  settings: AppSettings;
  apiStatus: ApiKeyStatus;
  mesh: MeshSnapshot;
  agentState: AgentRunState;
  browserSplitOpen: boolean;
  onToggleBrowserSplit: () => void;
  activityOpen: boolean;
  onToggleActivity: () => void;
  onEmergencyStop: () => void;
  onQuit: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
  { id: 'diary', label: 'Дневник', icon: <LayoutDashboard size={15} /> },
  { id: 'schedule', label: 'Расписание', icon: <Calendar size={15} /> },
  { id: 'grades', label: 'Оценки', icon: <GraduationCap size={15} /> },
  { id: 'tasks', label: 'Задания', icon: <CheckSquare size={15} /> },
  { id: 'textbooks', label: 'Учебники', icon: <BookOpen size={15} /> },
  { id: 'browser', label: 'Браузер', icon: <Globe size={15} /> },
  { id: 'automations', label: 'Автоматизации', icon: <Clock size={15} /> },
  { id: 'settings', label: 'Настройки', icon: <Settings size={15} /> },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeSection,
  onSelectSection,
  settings,
  apiStatus,
  mesh,
  agentState,
  browserSplitOpen,
  onToggleBrowserSplit,
  activityOpen,
  onToggleActivity,
  onEmergencyStop,
  onQuit,
}) => {
  const isAgentActive =
    agentState.status === 'running' ||
    agentState.status === 'planning' ||
    agentState.status === 'paused' ||
    agentState.status === 'waiting-user';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-mark" title="МЭШ AI Agent">
          <div className="brand-logo">М</div>
          <span>МЭШ AI</span>
        </div>

        <nav className="top-nav" aria-label="Основные разделы">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`top-nav-btn ${activeSection === item.id ? 'active' : ''}`}
              onClick={() => onSelectSection(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className={`status-pill ${mesh.connected ? 'ok' : 'warn'}`}
          onClick={() => onSelectSection('browser')}
          title={mesh.connected ? `МЭШ подключён (${mesh.accountName ?? 'аккаунт'})` : 'Войти в МЭШ во встроенном браузере'}
        >
          <span className="status-dot" />
          <span>{mesh.connected ? (mesh.accountName ? `МЭШ · ${mesh.accountName}` : 'МЭШ подключён') : 'Вход в МЭШ'}</span>
        </button>

        <button
          type="button"
          className={`status-pill ${apiStatus.connected ? 'ok' : apiStatus.hasKey ? 'warn' : 'danger'}`}
          onClick={() => onSelectSection('settings')}
          title={apiStatus.lastError ?? 'Настройки PlusVibeAPI'}
        >
          <span className="status-dot" />
          <span>
            {apiStatus.connected
              ? apiStatus.balanceRub !== null
                ? `API · ${apiStatus.balanceRub.toFixed(0)}₽`
                : 'API готов'
              : apiStatus.hasKey
                ? 'API не проверен'
                : 'Нет API ключа'}
          </span>
        </button>

        <button
          type="button"
          className={`status-pill ${settings.mode === 'safe' ? 'warn' : 'danger'}`}
          onClick={() => onSelectSection('settings')}
          title="Переключить режим безопасности в Настройках"
        >
          {settings.mode === 'safe' ? <Shield size={13} /> : <Zap size={13} />}
          <span>{settings.mode === 'safe' ? 'Безопасный' : 'Автономный'}</span>
        </button>

        <button
          type="button"
          className={`btn-stop-ai ${isAgentActive ? 'pulsing' : ''}`}
          onClick={onEmergencyStop}
          title="Мгновенно остановить все действия ИИ"
        >
          <OctagonX size={14} />
          <span>Остановить ИИ</span>
        </button>

        <button
          type="button"
          className={`icon-btn ${browserSplitOpen ? 'active' : ''}`}
          onClick={onToggleBrowserSplit}
          title={browserSplitOpen ? 'Скрыть боковую панель браузера' : 'Открыть браузер рядом с чатом'}
          aria-label="Браузер рядом"
        >
          <Columns2 size={16} />
        </button>

        <button
          type="button"
          className={`icon-btn ${activityOpen ? 'active' : ''}`}
          onClick={onToggleActivity}
          title={activityOpen ? 'Свернуть панель активности ИИ' : 'Показать панель активности ИИ'}
          aria-label="Панель активности ИИ"
        >
          <PanelRight size={17} />
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onQuit}
          title="Полностью выйти из приложения и остановить фоновые задачи"
          aria-label="Выйти из приложения"
        >
          <Power size={16} />
        </button>
      </div>
    </header>
  );
};
