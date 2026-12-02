import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
  FolderOpen,
  KeyRound,
  Laptop,
  RefreshCw,
  Shield,
  Trash2,
  Volume2,
  Zap,
} from 'lucide-react';
import type { ApiKeyStatus, AppSettings, ModelInfo } from '../../../shared/types';

interface SettingsViewProps {
  settings: AppSettings;
  apiStatus: ApiKeyStatus;
  appVersion: string;
  onUpdateSettings: (next: AppSettings) => Promise<void>;
  onApiStatusChanged: (status: ApiKeyStatus) => void;
  onModalVisibilityChange: (open: boolean) => void;
}

type SettingsTab = 'api' | 'mode' | 'notifications' | 'system';

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  apiStatus,
  appVersion,
  onUpdateSettings,
  onApiStatusChanged,
  onModalVisibilityChange,
}) => {
  const [tab, setTab] = useState<SettingsTab>('api');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [sitesDraft, setSitesDraft] = useState(settings.autonomousPermissions.allowedSites.join(', '));
  const [subjectsDraft, setSubjectsDraft] = useState(settings.autonomousPermissions.allowedSubjects.join(', '));
  const [showAutonomousModal, setShowAutonomousModal] = useState(false);
  const [showWipeModal, setShowWipeModal] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setSitesDraft(settings.autonomousPermissions.allowedSites.join(', '));
    setSubjectsDraft(settings.autonomousPermissions.allowedSubjects.join(', '));
  }, [settings]);

  useEffect(() => {
    onModalVisibilityChange(showAutonomousModal || showWipeModal);
    return () => onModalVisibilityChange(false);
  }, [showAutonomousModal, showWipeModal, onModalVisibilityChange]);

  const loadModels = async () => {
    setLoadingModels(true);
    try {
      const list = await window.meshApi.listModels();
      setModels(list);
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (apiStatus.hasKey && models.length === 0) {
      void loadModels();
    }
  }, [apiStatus.hasKey]);

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyInput.trim()) return;
    setSavingKey(true);
    setFeedback(null);
    try {
      const st = await window.meshApi.saveApiKey(apiKeyInput.trim());
      onApiStatusChanged(st);
      setApiKeyInput('');
      setFeedback(st.connected ? 'Ключ сохранён в защищённом хранилище Windows и проверен.' : st.lastError);
      if (st.connected) {
        void loadModels();
      }
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestKey = async () => {
    setSavingKey(true);
    try {
      const st = await window.meshApi.testApiKey();
      onApiStatusChanged(st);
      setFeedback(st.connected ? 'Подключение к PlusVibeAPI успешно!' : st.lastError);
      if (st.connected) void loadModels();
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteKey = async () => {
    const st = await window.meshApi.deleteApiKey();
    onApiStatusChanged(st);
    setModels([]);
    setFeedback('API-ключ удалён из защищённого хранилища Windows.');
  };

  const requestEnableAutonomous = () => {
    if (settings.mode === 'autonomous') return;
    setShowAutonomousModal(true);
  };

  const confirmEnableAutonomous = async () => {
    setShowAutonomousModal(false);
    await onUpdateSettings({
      ...settings,
      mode: 'autonomous',
      autonomousWarningAccepted: true,
    });
  };

  const saveAutonomousFilters = async () => {
    const allowedSites = sitesDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const allowedSubjects = subjectsDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await onUpdateSettings({
      ...settings,
      autonomousPermissions: {
        ...settings.autonomousPermissions,
        allowedSites,
        allowedSubjects,
      },
    });
    setFeedback('Ограничения автономного режима сохранены.');
  };

  const pickSound = async (kind: 'normal' | 'urgent') => {
    const res = await window.meshApi.pickAudioFile();
    if (!res.path) return;
    await onUpdateSettings({
      ...settings,
      notifications: {
        ...settings.notifications,
        normalSoundPath: kind === 'normal' ? res.path : settings.notifications.normalSoundPath,
        urgentSoundPath: kind === 'urgent' ? res.path : settings.notifications.urgentSoundPath,
      },
    });
  };

  const handleExportDiagnostics = async () => {
    const res = await window.meshApi.exportDiagnostics();
    if (res.savedPath) {
      setFeedback(`Диагностика без секретов сохранена: ${res.savedPath}`);
    }
  };

  const handleWipeAll = async () => {
    setShowWipeModal(false);
    await window.meshApi.wipeAllData();
    const st = await window.meshApi.getApiKeyStatus();
    onApiStatusChanged(st);
    setFeedback('Все локальные данные, ключ API, сессия МЭШ и автоматизации удалены.');
  };

  return (
    <div className="workspace-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Настройки приложения</h1>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
            Все данные и сессия МЭШ хранятся локально на вашем ПК. Ключ PlusVibeAPI шифруется через Windows DPAPI.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          {[
            { id: 'api' as const, label: 'PlusVibeAPI', icon: <KeyRound size={14} /> },
            { id: 'mode' as const, label: 'Режим ИИ', icon: <Shield size={14} /> },
            { id: 'notifications' as const, label: 'Уведомления и звуки', icon: <Bell size={14} /> },
            { id: 'system' as const, label: 'Система и данные', icon: <Laptop size={14} /> },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              className={`top-nav-btn ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className="card-elevated"
          style={{
            borderColor: 'rgba(59, 130, 246, 0.4)',
            background: 'rgba(59, 130, 246, 0.08)',
            fontSize: 12.5,
          }}
        >
          {feedback}
        </div>
      )}

      {/* TAB 1: PlusVibeAPI */}
      {tab === 'api' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontWeight: 600 }}>Ваш API-ключ PlusVibeAPI</div>
              <span className={`badge ${apiStatus.connected ? 'badge-green' : apiStatus.hasKey ? 'badge-amber' : 'badge-red'}`}>
                {apiStatus.connected
                  ? `Подключено${apiStatus.balanceRub !== null ? ` · ${apiStatus.balanceRub.toFixed(2)} ₽` : ''}`
                  : apiStatus.hasKey
                    ? `Сохранён (${apiStatus.maskedHint})`
                    : 'Не задан'}
              </span>
            </div>

            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Каждый пользователь использует собственный ключ (<span className="mono">sk-pv-...</span>). Ключ шифруется Windows DPAPI и никогда не передаётся в интерфейс или логи.
            </div>

            <form onSubmit={(e) => void handleSaveKey(e)} style={{ display: 'flex', gap: 8 }}>
              <input
                type="password"
                className="input-field mono"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={apiStatus.hasKey ? `Текущий ключ: ${apiStatus.maskedHint} (введите новый для замены)` : 'sk-pv-...'}
                autoComplete="off"
              />
              <button type="submit" className="btn btn-primary" disabled={savingKey || !apiKeyInput.trim()}>
                {savingKey ? 'Проверка...' : 'Сохранить'}
              </button>
            </form>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn" disabled={savingKey || !apiStatus.hasKey} onClick={() => void handleTestKey()}>
                <RefreshCw size={13} />
                <span>Проверить ключ и баланс</span>
              </button>
              <button type="button" className="btn btn-danger" disabled={!apiStatus.hasKey} onClick={() => void handleDeleteKey()}>
                <Trash2 size={13} />
                <span>Удалить ключ</span>
              </button>
            </div>

            {apiStatus.lastError && (
              <div style={{ fontSize: 12.5, color: '#fca5a5' }}>{apiStatus.lastError}</div>
            )}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 600 }}>Модель и шлюз PlusVibeAPI</div>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Base URL (по умолчанию для РФ: https://plusvibeapi.ru/v1)
              </label>
              <select
                className="select-field mono"
                value={settings.api.baseUrl}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    api: { ...settings.api, baseUrl: e.target.value },
                  })
                }
              >
                <option value="https://plusvibeapi.ru/v1">https://plusvibeapi.ru/v1 (Россия — основной)</option>
                <option value="https://gw.plusvibeapi.ru/v1">https://gw.plusvibeapi.ru/v1 (Зарубежный шлюз)</option>
              </select>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Модель ИИ</label>
                <button type="button" className="badge" onClick={() => void loadModels()} disabled={loadingModels || !apiStatus.hasKey}>
                  {loadingModels ? 'Загрузка...' : `Обновить список (${models.length})`}
                </button>
              </div>
              {models.length > 0 ? (
                <select
                  className="select-field mono"
                  value={settings.api.model}
                  onChange={(e) =>
                    void onUpdateSettings({
                      ...settings,
                      api: { ...settings.api, model: e.target.value },
                    })
                  }
                >
                  {!models.some((m) => m.id === settings.api.model) && (
                    <option value={settings.api.model}>{settings.api.model}</option>
                  )}
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="input-field mono"
                  value={settings.api.model}
                  onChange={(e) =>
                    void onUpdateSettings({
                      ...settings,
                      api: { ...settings.api, model: e.target.value },
                    })
                  }
                  placeholder="gpt-5.4-mini"
                />
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Уровень рассуждений (reasoning_effort)
              </label>
              <select
                className="select-field"
                value={settings.api.reasoningEffort}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    api: {
                      ...settings.api,
                      reasoningEffort: e.target.value as AppSettings['api']['reasoningEffort'],
                    },
                  })
                }
              >
                <option value="none">Выключено (быстрее и дешевле)</option>
                <option value="minimal">Минимальный</option>
                <option value="low">Низкий</option>
                <option value="medium">Средний</option>
                <option value="high">Высокий</option>
                <option value="xhigh">Максимальный (XHigh)</option>
              </select>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Прозрачность данных: в PlusVibeAPI отправляются только текст вашей команды и выбранный фрагмент открытой страницы. Cookies, пароли и токены МЭШ никогда не передаются модели.
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Safe vs Autonomous Mode */}
      {tab === 'mode' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 780 }}>
          <div className="grid-2">
            <div
              className="card"
              style={{
                borderColor: settings.mode === 'safe' ? 'rgba(245, 158, 11, 0.55)' : 'var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, color: '#fcd34d' }}>
                  <Shield size={16} />
                  <span>Безопасный режим</span>
                </div>
                {settings.mode === 'safe' && <span className="badge badge-amber">Активен</span>}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                ИИ читает страницы, решает задания, объясняет материал и может заполнять поля, но <strong>не нажимает «Сдать», «Отправить» или «Завершить»</strong>.
              </div>
              <button
                type="button"
                className={`btn ${settings.mode === 'safe' ? 'btn-amber' : ''}`}
                disabled={settings.mode === 'safe'}
                onClick={() => void onUpdateSettings({ ...settings, mode: 'safe' })}
              >
                <CheckCircle2 size={14} />
                <span>{settings.mode === 'safe' ? 'Включён по умолчанию' : 'Переключить в Безопасный'}</span>
              </button>
            </div>

            <div
              className="card"
              style={{
                borderColor: settings.mode === 'autonomous' ? 'rgba(239, 68, 68, 0.55)' : 'var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, color: '#fca5a5' }}>
                  <Zap size={16} />
                  <span>Автономный режим</span>
                </div>
                {settings.mode === 'autonomous' && <span className="badge badge-red">Активен</span>}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                ИИ получает право самостоятельно нажимать «Ответить» / «Сдать» и выполнять ЦДЗ в рамках заданных ограничений. CAPTCHA, SMS и 2FA всегда остаются ручными.
              </div>
              <button
                type="button"
                className="btn btn-danger"
                disabled={settings.mode === 'autonomous'}
                onClick={requestEnableAutonomous}
              >
                <Zap size={14} />
                <span>{settings.mode === 'autonomous' ? 'Автономный режим активен' : 'Включить Автономный режим'}</span>
              </button>
            </div>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 600 }}>Ограничения и разрешения Автономного режима</div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.autonomousPermissions.allowAutoSubmit}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    autonomousPermissions: {
                      ...settings.autonomousPermissions,
                      allowAutoSubmit: e.target.checked,
                    },
                  })
                }
              />
              <span>Разрешить автоматическую сдачу («Отправить», «Ответить», «Сдать»)</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.autonomousPermissions.confirmAssessments}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    autonomousPermissions: {
                      ...settings.autonomousPermissions,
                      confirmAssessments: e.target.checked,
                    },
                  })
                }
              />
              <span>Всегда спрашивать подтверждение для контрольных, проверочных и итоговых работ</span>
            </label>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Разрешённые сайты для автосдачи (через запятую; пусто = любые сайты)
              </label>
              <input
                className="input-field mono"
                value={sitesDraft}
                onChange={(e) => setSitesDraft(e.target.value)}
                placeholder="school.mos.ru, uchebnik.mos.ru"
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Разрешённые предметы (через запятую; пусто = все предметы)
              </label>
              <input
                className="input-field"
                value={subjectsDraft}
                onChange={(e) => setSubjectsDraft(e.target.value)}
                placeholder="Математика, Английский язык, Информатика"
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={settings.autonomousPermissions.allowedHoursEnabled}
                  onChange={(e) =>
                    void onUpdateSettings({
                      ...settings,
                      autonomousPermissions: {
                        ...settings.autonomousPermissions,
                        allowedHoursEnabled: e.target.checked,
                      },
                    })
                  }
                />
                <span>Работать только в указанные часы:</span>
              </label>
              <input
                type="time"
                className="input-field"
                style={{ width: 110 }}
                value={settings.autonomousPermissions.allowedHoursStart}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    autonomousPermissions: {
                      ...settings.autonomousPermissions,
                      allowedHoursStart: e.target.value,
                    },
                  })
                }
              />
              <span>—</span>
              <input
                type="time"
                className="input-field"
                style={{ width: 110 }}
                value={settings.autonomousPermissions.allowedHoursEnd}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    autonomousPermissions: {
                      ...settings.autonomousPermissions,
                      allowedHoursEnd: e.target.value,
                    },
                  })
                }
              />
            </div>

            <div>
              <button type="button" className="btn btn-primary" onClick={() => void saveAutonomousFilters()}>
                Сохранить ограничения
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Notifications & Custom Audio */}
      {tab === 'notifications' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 }}>
          <div style={{ fontWeight: 600 }}>Уведомления Windows и звуковые сигналы</div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="checkbox"
              checked={settings.notifications.windowsToastEnabled}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, windowsToastEnabled: e.target.checked },
                })
              }
            />
            <span>Показывать уведомления Windows (Toast)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="checkbox"
              checked={settings.notifications.soundEnabled}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, soundEnabled: e.target.checked },
                })
              }
            />
            <span>Включить звуковые сигналы</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="checkbox"
              checked={settings.notifications.onlyImportantEvents}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, onlyImportantEvents: e.target.checked },
                })
              }
            />
            <span>Режим «Только критические события» (CAPTCHA, SMS, ошибки, баланс API)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="checkbox"
              checked={settings.notifications.repeatUrgentUntilFocused}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, repeatUrgentUntilFocused: e.target.checked },
                })
              }
            />
            <span>Повторять срочный сигнал (CAPTCHA / SMS), пока вы не откроете приложение</span>
          </label>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
              <span>Громкость звука</span>
              <span className="mono">{Math.round(settings.notifications.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              style={{ width: '100%' }}
              value={settings.notifications.volume}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, volume: Number(e.target.value) },
                })
              }
            />
          </div>

          <div className="grid-2">
            <div className="card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>Обычный звук (завершение / новое ДЗ)</div>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                {settings.notifications.normalSoundPath || 'Встроенный системный сигнал'}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => void pickSound('normal')}>
                  <FolderOpen size={13} />
                  <span>Выбрать .wav/.mp3</span>
                </button>
                <button type="button" className="btn" onClick={() => void window.meshApi.testSound('normal')}>
                  <Volume2 size={13} />
                  <span>Тест</span>
                </button>
                {settings.notifications.normalSoundPath && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      void onUpdateSettings({
                        ...settings,
                        notifications: { ...settings.notifications, normalSoundPath: null },
                      })
                    }
                  >
                    Сбросить
                  </button>
                )}
              </div>
            </div>

            <div className="card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5, color: '#fcd34d' }}>Срочный звук (CAPTCHA / SMS / ошибка)</div>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                {settings.notifications.urgentSoundPath || 'Встроенный срочный сигнал'}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => void pickSound('urgent')}>
                  <FolderOpen size={13} />
                  <span>Выбрать .wav/.mp3</span>
                </button>
                <button type="button" className="btn btn-amber" onClick={() => void window.meshApi.testSound('urgent')}>
                  <Volume2 size={13} />
                  <span>Тест</span>
                </button>
                {settings.notifications.urgentSoundPath && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      void onUpdateSettings({
                        ...settings,
                        notifications: { ...settings.notifications, urgentSoundPath: null },
                      })
                    }
                  >
                    Сбросить
                  </button>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={settings.notifications.quietHoursEnabled}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    notifications: { ...settings.notifications, quietHoursEnabled: e.target.checked },
                  })
                }
              />
              <span>Тихие часы («Не беспокоить» без звука):</span>
            </label>
            <input
              type="time"
              className="input-field"
              style={{ width: 110 }}
              value={settings.notifications.quietHoursStart}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, quietHoursStart: e.target.value },
                })
              }
            />
            <span>—</span>
            <input
              type="time"
              className="input-field"
              style={{ width: 110 }}
              value={settings.notifications.quietHoursEnd}
              onChange={(e) =>
                void onUpdateSettings({
                  ...settings,
                  notifications: { ...settings.notifications, quietHoursEnd: e.target.value },
                })
              }
            />
          </div>
        </div>
      )}

      {/* TAB 4: System & Data */}
      {tab === 'system' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 600 }}>Работа в Windows и фоне</div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="checkbox"
                checked={settings.system.launchOnLogin}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    system: { ...settings.system, launchOnLogin: e.target.checked },
                  })
                }
              />
              <span>Запускать вместе с Windows (свёрнутым в трей)</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="checkbox"
                checked={settings.system.minimizeToTray}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    system: { ...settings.system, minimizeToTray: e.target.checked },
                  })
                }
              />
              <span>При закрытии окна сворачивать в трей и продолжать фоновые автоматизации</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="checkbox"
                checked={settings.system.showFloatingWidget}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    system: { ...settings.system, showFloatingWidget: e.target.checked },
                  })
                }
              />
              <span>Показывать мини-окно активности поверх окон Windows во время фоновой работы ИИ</span>
            </label>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 600 }}>Приватность, сессия и диагностика</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={() => void handleExportDiagnostics()}>
                <Download size={14} />
                <span>Экспорт диагностики (без секретов)</span>
              </button>
              <button
                type="button"
                className="btn btn-amber"
                onClick={async () => {
                  await window.meshApi.clearMeshSession();
                  setFeedback('Браузерная сессия МЭШ удалена.');
                }}
              >
                Выйти из МЭШ и очистить cookies
              </button>
              <button type="button" className="btn btn-danger" onClick={() => setShowWipeModal(true)}>
                <Trash2 size={14} />
                <span>Удалить все локальные данные</span>
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Версия приложения: <span className="mono">{appVersion}</span> · Все чаты, расписание, оценки и автоматизации хранятся исключительно на вашем компьютере.
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Autonomous Mode */}
      {showAutonomousModal && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fca5a5', fontWeight: 700, fontSize: 16 }}>
              <AlertTriangle size={20} />
              <span>Включить Автономный режим?</span>
            </div>
            <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
              Автономный ИИ сможет самостоятельно открывать сайты, вводить ответы и отправлять задания от вашего имени (при включённой опции автосдачи).
              <br />
              <br />
              Вы всегда можете остановить агента кнопкой <strong>«Остановить ИИ»</strong>. CAPTCHA, SMS-коды и вход в аккаунт по-прежнему выполняются только вручную.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setShowAutonomousModal(false)}>
                Отмена
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void confirmEnableAutonomous()}>
                Подтвердить и включить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Wipe All Data */}
      {showWipeModal && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fca5a5', fontWeight: 700, fontSize: 16 }}>
              <Trash2 size={18} />
              <span>Удалить все данные приложения?</span>
            </div>
            <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
              Будут безвозвратно удалены: локальная база диалогов, кэш расписания и оценок, все автоматизации, журнал действий, API-ключ PlusVibeAPI и браузерная сессия МЭШ.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setShowWipeModal(false)}>
                Отмена
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void handleWipeAll()}>
                Удалить всё
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
