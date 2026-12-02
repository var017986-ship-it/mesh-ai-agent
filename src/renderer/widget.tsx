import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { ExternalLink, Globe, OctagonX, Pause, Play, Sparkles } from 'lucide-react';
import type { AgentRunState } from '../shared/types';
import './styles/tokens.css';

const WidgetApp: React.FC = () => {
  const [state, setState] = useState<AgentRunState | null>(null);

  useEffect(() => {
    void window.meshApi.getAgentState().then(setState);
    const unsub = window.meshApi.onAgentState(setState);
    return unsub;
  }, []);

  const isWaiting = state?.status === 'waiting-user';
  const isPaused = state?.status === 'paused';

  return (
    <div className="widget-shell">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 12.5 }}>
          <Sparkles size={14} color={isWaiting ? '#f59e0b' : '#3b82f6'} />
          <span>МЭШ AI · Фон</span>
        </div>
        <span className={`badge ${isWaiting || isPaused ? 'badge-amber' : 'badge-blue'}`}>
          {isWaiting ? 'Ждёт вас' : isPaused ? 'Пауза' : 'Работает'}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 600,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {state?.currentStepText || 'Выполняю фоновую задачу...'}
        </div>
        {state?.activeSite && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#93c5fd' }}>
            <Globe size={11} />
            <span className="mono">{state.activeSite}</span>
          </div>
        )}
      </div>

      <div className="widget-controls">
        {isPaused || isWaiting ? (
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1, padding: '5px 8px', fontSize: 11.5 }}
            onClick={() => void window.meshApi.resumeAgent()}
          >
            <Play size={12} />
            <span>Продолжить</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            style={{ flex: 1, padding: '5px 8px', fontSize: 11.5 }}
            onClick={() => void window.meshApi.pauseAgent()}
          >
            <Pause size={12} />
            <span>Пауза</span>
          </button>
        )}

        <button
          type="button"
          className="btn btn-danger"
          style={{ padding: '5px 8px', fontSize: 11.5 }}
          onClick={() => void window.meshApi.emergencyStopAgent()}
        >
          <OctagonX size={12} />
          <span>Стоп</span>
        </button>

        <button
          type="button"
          className="btn"
          style={{ padding: '5px 8px', fontSize: 11.5 }}
          onClick={() => void window.meshApi.focusMainWindow(isWaiting ? 'browser' : undefined)}
        >
          <ExternalLink size={12} />
          <span>Открыть</span>
        </button>
      </div>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('widget-root')!).render(
  <React.StrictMode>
    <WidgetApp />
  </React.StrictMode>
);
