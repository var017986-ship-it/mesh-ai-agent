import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe,
  OctagonX,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { AgentRunState, AgentStatus } from '../../shared/types';

interface ActivityPanelProps {
  agentState: AgentRunState;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onOpenBrowser: () => void;
}

const STATUS_META: Record<AgentStatus, { label: string; badgeClass: string }> = {
  idle: { label: 'Ожидание', badgeClass: 'badge' },
  planning: { label: 'Планирование', badgeClass: 'badge badge-blue' },
  running: { label: 'Работает', badgeClass: 'badge badge-blue' },
  paused: { label: 'Пауза', badgeClass: 'badge badge-amber' },
  'waiting-user': { label: 'Ждёт вас', badgeClass: 'badge badge-amber' },
  error: { label: 'Ошибка', badgeClass: 'badge badge-red' },
  completed: { label: 'Завершено', badgeClass: 'badge badge-green' },
};

export const ActivityPanel: React.FC<ActivityPanelProps> = ({
  agentState,
  onPause,
  onResume,
  onStop,
  onOpenBrowser,
}) => {
  const meta = STATUS_META[agentState.status] ?? STATUS_META.idle;
  const isWorking = agentState.status === 'running' || agentState.status === 'planning';
  const isPausedOrWaiting = agentState.status === 'paused' || agentState.status === 'waiting-user';

  return (
    <aside className="activity-panel" aria-label="Активность ИИ">
      <div className="activity-header">
        <div className="activity-title">
          <Activity size={15} color="#3b82f6" />
          <span>Активность ИИ</span>
        </div>
        <span className={meta.badgeClass}>{meta.label}</span>
      </div>

      <div className="activity-body">
        {/* Current Task Card */}
        <div className="card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Текущая задача
          </div>
          <div style={{ fontWeight: 600, fontSize: 13 }}>
            {agentState.goal || 'Агент свободен'}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            {agentState.currentStepText}
          </div>

          {agentState.activeSite && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#93c5fd' }}>
              <Globe size={13} />
              <span className="mono">{agentState.activeSite}</span>
            </div>
          )}

          {(isWorking || isPausedOrWaiting) && (
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              {isWorking && (
                <button type="button" className="btn" style={{ flex: 1 }} onClick={onPause}>
                  <Pause size={13} />
                  <span>Пауза</span>
                </button>
              )}
              {isPausedOrWaiting && (
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={onResume}>
                  <Play size={13} />
                  <span>Продолжить</span>
                </button>
              )}
              <button type="button" className="btn btn-danger" onClick={onStop}>
                <OctagonX size={13} />
                <span>Стоп</span>
              </button>
            </div>
          )}
        </div>

        {/* Waiting User Alert */}
        {agentState.status === 'waiting-user' && agentState.waitingReason && (
          <div
            className="card-elevated"
            style={{
              borderColor: 'rgba(245, 158, 11, 0.45)',
              background: 'rgba(245, 158, 11, 0.09)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fcd34d', fontWeight: 600 }}>
              <AlertTriangle size={15} />
              <span>Нужно ваше участие</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>{agentState.waitingReason}</div>
            <button type="button" className="btn btn-amber" onClick={onOpenBrowser}>
              <Globe size={14} />
              <span>Открыть встроенный браузер</span>
            </button>
          </div>
        )}

        {/* Step Plan */}
        {agentState.steps.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              План действий
            </div>
            {agentState.steps.map((step) => (
              <div
                key={step.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '7px 9px',
                  borderRadius: 8,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                {step.status === 'done' ? (
                  <CheckCircle2 size={14} color="#10b981" style={{ marginTop: 2, flexShrink: 0 }} />
                ) : step.status === 'waiting' ? (
                  <AlertTriangle size={14} color="#f59e0b" style={{ marginTop: 2, flexShrink: 0 }} />
                ) : step.status === 'active' ? (
                  <Sparkles size={14} color="#3b82f6" style={{ marginTop: 2, flexShrink: 0 }} />
                ) : (
                  <Clock size={14} color="#68738a" style={{ marginTop: 2, flexShrink: 0 }} />
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: step.status === 'active' ? 600 : 400 }}>
                    {step.title}
                  </div>
                  {step.detail && (
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>{step.detail}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Latest Screenshot */}
        {agentState.latestScreenshot && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Последний скриншот
            </div>
            <img
              src={agentState.latestScreenshot}
              alt="Скриншот страницы браузера"
              style={{
                width: '100%',
                maxHeight: 168,
                objectFit: 'contain',
                background: '#0b0e14',
                borderRadius: 8,
                border: '1px solid var(--border-strong)',
                cursor: 'pointer',
              }}
              onClick={onOpenBrowser}
            />
          </div>
        )}

        {/* Action Log */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Журнал запуска
          </div>
          {agentState.events.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Здесь в реальном времени отображаются все шаги и вызовы инструментов браузерного агента.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {[...agentState.events].reverse().map((evt) => (
                <div
                  key={evt.id}
                  style={{
                    padding: '7px 9px',
                    borderRadius: 8,
                    background: evt.kind === 'policy-block' ? 'rgba(245, 158, 11, 0.08)' : 'var(--bg-input)',
                    border: `1px solid ${
                      evt.kind === 'policy-block'
                        ? 'rgba(245, 158, 11, 0.3)'
                        : evt.kind === 'error'
                          ? 'rgba(239, 68, 68, 0.3)'
                          : 'var(--border-subtle)'
                    }`,
                    fontSize: 11.5,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 2 }}>
                    <span className="mono" style={{ color: evt.kind === 'policy-block' ? '#fcd34d' : '#93c5fd', fontSize: 11 }}>
                      {evt.kind === 'policy-block' ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <ShieldAlert size={11} /> policy-block
                        </span>
                      ) : (
                        evt.tool || evt.kind
                      )}
                    </span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
                      {new Date(evt.timestamp).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                  <div style={{ color: 'var(--text-secondary)', wordBreak: 'break-word' }}>{evt.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
