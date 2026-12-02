import React, { useState } from 'react';
import { Clock, Pause, Play, Plus, Trash2, Zap } from 'lucide-react';
import type { AgentMode, AutomationRule } from '../../../shared/types';

interface AutomationsViewProps {
  rules: AutomationRule[];
  mode: AgentMode;
  onCreateByCommand: (command: string) => void;
  onTogglePause: (id: string) => void;
  onRunNow: (id: string) => void;
  onDelete: (id: string) => void;
}

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  rules,
  mode,
  onCreateByCommand,
  onTogglePause,
  onRunNow,
  onDelete,
}) => {
  const [command, setCommand] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = command.trim();
    if (!cleaned) return;
    onCreateByCommand(cleaned);
    setCommand('');
  };

  return (
    <div className="workspace-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Автоматизации по расписанию</h1>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
            Правила создаются обычной командой и сразу активируются локально. Текущий режим:{' '}
            <strong style={{ color: mode === 'safe' ? '#fcd34d' : '#fca5a5' }}>
              {mode === 'safe' ? 'Безопасный (без автосдачи)' : 'Автономный'}
            </strong>
          </div>
        </div>
        <span className="badge badge-blue">{rules.filter((r) => r.status === 'active').length} активных</span>
      </div>

      {/* Quick NL creation */}
      <form className="card" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 600, fontSize: 13 }}>Создать автоматизацию командой</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="input-field"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="Например: Каждый будний день в 18:00 проверяй новые ЦДЗ в МЭШ и выполняй их"
          />
          <button type="submit" className="btn btn-primary" disabled={!command.trim()}>
            <Plus size={14} />
            <span>Создать</span>
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {[
            'Каждый день в 18:00 проверяй новые задания в МЭШ и сообщай мне',
            'По будням в 17:00 открывай ЦДЗ по математике и выполняй их',
            'Каждое воскресенье в 19:00 проверяй расписание на следующую неделю',
          ].map((preset) => (
            <button
              key={preset}
              type="button"
              className="badge"
              style={{ cursor: 'pointer', padding: '4px 10px' }}
              onClick={() => setCommand(preset)}
            >
              {preset}
            </button>
          ))}
        </div>
      </form>

      {/* Rules list */}
      {rules.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)' }}>
          <Clock size={26} style={{ marginBottom: 8, opacity: 0.6 }} />
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Автоматизаций пока нет</div>
          <div style={{ fontSize: 12.5, marginTop: 4 }}>
            Напишите команду выше или в любом чате — правило сразу сохранится и включится.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rules.map((rule) => (
            <div key={rule.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: 14.5 }}>{rule.name}</span>
                  <span
                    className={`badge ${
                      rule.status === 'active'
                        ? 'badge-green'
                        : rule.status === 'paused'
                          ? 'badge-amber'
                          : rule.status === 'error'
                            ? 'badge-red'
                            : 'badge'
                    }`}
                  >
                    {rule.status === 'active'
                      ? 'Активна'
                      : rule.status === 'paused'
                        ? 'На паузе'
                        : rule.status === 'error'
                          ? 'Ошибка'
                          : 'Завершена'}
                  </span>
                  <span className="badge badge-blue">{rule.schedule.humanLabel}</span>
                  {rule.subjectFilter && <span className="badge">{rule.subjectFilter}</span>}
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn" onClick={() => onRunNow(rule.id)}>
                    <Zap size={13} />
                    <span>Запустить сейчас</span>
                  </button>
                  <button type="button" className="btn" onClick={() => onTogglePause(rule.id)}>
                    {rule.status === 'paused' ? <Play size={13} /> : <Pause size={13} />}
                    <span>{rule.status === 'paused' ? 'Возобновить' : 'Пауза'}</span>
                  </button>
                  <button type="button" className="btn btn-danger" onClick={() => onDelete(rule.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{rule.command}</div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 11.5, color: 'var(--text-muted)' }}>
                <span>Сайт: <strong className="mono">{rule.targetSite}</strong></span>
                <span>
                  Следующий запуск:{' '}
                  {rule.nextRunAt ? new Date(rule.nextRunAt).toLocaleString('ru-RU') : '—'}
                </span>
                <span>
                  Последний запуск:{' '}
                  {rule.lastRunAt ? new Date(rule.lastRunAt).toLocaleString('ru-RU') : 'ещё не было'}
                </span>
              </div>

              {rule.lastError && (
                <div style={{ fontSize: 12, color: '#fca5a5' }}>Последняя ошибка: {rule.lastError}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
