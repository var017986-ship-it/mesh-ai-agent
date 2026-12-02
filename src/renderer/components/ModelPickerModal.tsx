import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Star,
  X,
} from 'lucide-react';
import type { ApiKeyStatus, AppSettings, ModelInfo } from '../../shared/types';

interface ModelPickerModalProps {
  open: boolean;
  settings: AppSettings;
  apiStatus: ApiKeyStatus;
  models: ModelInfo[];
  loadingModels: boolean;
  onRefreshModels: () => void;
  onSelectModel: (modelId: string, reasoningEffort?: AppSettings['api']['reasoningEffort']) => void;
  onToggleFavorite: (modelId: string) => void;
  onOpenApiSettings: () => void;
  onClose: () => void;
}

const REASONING_LEVELS: Array<{ value: AppSettings['api']['reasoningEffort']; label: string }> = [
  { value: 'none', label: 'По Умолчанию' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'XHigh' },
];

const DEFAULT_POPULAR_MODELS: ModelInfo[] = [
  { id: 'gpt-5.4-mini', ownedBy: 'OpenAI' },
  { id: 'gpt-5.4', ownedBy: 'OpenAI' },
  { id: 'gpt-6.1-sol', ownedBy: 'OpenAI' },
  { id: 'claude-sonnet-4.5', ownedBy: 'Anthropic' },
  { id: 'claude-opus-5.5', ownedBy: 'Anthropic' },
  { id: 'gemini-3-flash', ownedBy: 'Google' },
  { id: 'deepseek-v3.2', ownedBy: 'DeepSeek' },
  { id: 'qwen-3-max', ownedBy: 'Qwen' },
];

function detectFamily(model: ModelInfo): string {
  const id = model.id.toLowerCase();
  if (/gpt|o1|o3|o4|codex/.test(id)) return 'OpenAI';
  if (/claude/.test(id)) return 'Anthropic';
  if (/gemini/.test(id)) return 'Google';
  if (/deepseek/.test(id)) return 'DeepSeek';
  if (/qwen/.test(id)) return 'Qwen';
  if (/grok/.test(id)) return 'xAI';
  if (/kimi|glm|minimax/.test(id)) return 'Другие модели';
  return model.ownedBy || 'PlusVibeAPI';
}

export const ModelPickerModal: React.FC<ModelPickerModalProps> = ({
  open,
  settings,
  apiStatus,
  models,
  loadingModels,
  onRefreshModels,
  onSelectModel,
  onToggleFavorite,
  onOpenApiSettings,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [hoveredModel, setHoveredModel] = useState<string | null>(settings.api.model);
  const [customModelOpen, setCustomModelOpen] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState('');

  useEffect(() => {
    if (open) {
      setQuery('');
      setHoveredModel(settings.api.model);
      setCustomModelOpen(false);
    }
  }, [open, settings.api.model]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const catalog = useMemo(() => {
    const base = models.length > 0 ? models : DEFAULT_POPULAR_MODELS;
    const map = new Map<string, ModelInfo>();
    for (const m of base) {
      map.set(m.id, m);
    }
    if (settings.api.model && !map.has(settings.api.model)) {
      map.set(settings.api.model, { id: settings.api.model, ownedBy: 'PlusVibeAPI' });
    }
    return Array.from(map.values());
  }, [models, settings.api.model]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (m) => m.id.toLowerCase().includes(q) || detectFamily(m).toLowerCase().includes(q)
    );
  }, [catalog, query]);

  const recentList = useMemo(() => {
    const recents = settings.api.recentModels ?? [];
    return filtered.filter((m) => recents.includes(m.id));
  }, [filtered, settings.api.recentModels]);

  const favoriteList = useMemo(() => {
    const favs = settings.api.favoriteModels ?? [];
    return filtered.filter((m) => favs.includes(m.id));
  }, [filtered, settings.api.favoriteModels]);

  const grouped = useMemo(() => {
    const groups = new Map<string, ModelInfo[]>();
    for (const m of filtered) {
      const fam = detectFamily(m);
      const arr = groups.get(fam) ?? [];
      arr.push(m);
      groups.set(fam, arr);
    }
    return Array.from(groups.entries());
  }, [filtered]);

  if (!open) return null;

  const activeEffortLabel =
    REASONING_LEVELS.find((l) => l.value === settings.api.reasoningEffort)?.label ?? 'По Умолчанию';
  const inspectedModelId = hoveredModel ?? settings.api.model;
  const inspectedModel = catalog.find((m) => m.id === inspectedModelId);
  const isInspectedFavorite = (settings.api.favoriteModels ?? []).includes(inspectedModelId);

  const renderRow = (m: ModelInfo, showFamilyBadge = true) => {
    const selected = m.id === settings.api.model;
    const isFav = (settings.api.favoriteModels ?? []).includes(m.id);
    const isFree = /:free\b|free/i.test(m.id);
    return (
      <div
        key={m.id}
        className={`model-picker-row ${selected ? 'selected' : ''} ${inspectedModelId === m.id ? 'focused' : ''}`}
        onMouseEnter={() => setHoveredModel(m.id)}
        onClick={() => {
          onSelectModel(m.id);
          onClose();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            onSelectModel(m.id);
            onClose();
          }
        }}
      >
        <div className="model-picker-row-left">
          <span className="model-picker-check">{selected ? <Check size={14} /> : null}</span>
          <span className="model-picker-name">{m.id}</span>
          {showFamilyBadge && <span className="model-picker-provider">{detectFamily(m)}</span>}
          {isFree && <span className="model-picker-free">Бесплатно</span>}
          {isFav && <Star size={12} color="#f59e0b" fill="#f59e0b" />}
        </div>
        <div className="model-picker-row-right">
          {selected && <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{activeEffortLabel}</span>}
          <ChevronRight size={14} color="var(--text-muted)" />
        </div>
      </div>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="model-picker-shell" onClick={(e) => e.stopPropagation()}>
        {/* Left Main Search + Models List */}
        <div className="model-picker-main">
          <div className="model-picker-searchbar">
            <Search size={15} color="var(--text-muted)" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск моделей..."
              aria-label="Поиск моделей"
            />
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              title="Добавить модель вручную по ID"
              onClick={() => setCustomModelOpen((v) => !v)}
            >
              <Plus size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              title="Обновить список моделей из PlusVibeAPI"
              disabled={loadingModels || !apiStatus.hasKey}
              onClick={onRefreshModels}
            >
              <RefreshCw size={14} className={loadingModels ? 'spin' : ''} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              title="Настройки PlusVibeAPI и ключа"
              onClick={() => {
                onClose();
                onOpenApiSettings();
              }}
            >
              <Settings size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              title="Закрыть"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>

          {customModelOpen && (
            <form
              style={{
                display: 'flex',
                gap: 6,
                padding: '8px 12px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
              }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!customModelDraft.trim()) return;
                onSelectModel(customModelDraft.trim());
                onClose();
              }}
            >
              <input
                className="input-field mono"
                style={{ padding: '5px 9px', fontSize: 12.5 }}
                value={customModelDraft}
                onChange={(e) => setCustomModelDraft(e.target.value)}
                placeholder="Например: gpt-6.1-sol или claude-opus-5.5:network"
              />
              <button type="submit" className="btn btn-primary">
                Выбрать
              </button>
            </form>
          )}

          {!apiStatus.hasKey && (
            <div
              style={{
                padding: '8px 14px',
                background: 'rgba(245, 158, 11, 0.08)',
                borderBottom: '1px solid rgba(245, 158, 11, 0.25)',
                fontSize: 12,
                color: '#fcd34d',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>API-ключ не задан — показаны базовые модели.</span>
              <button
                type="button"
                className="btn btn-amber"
                style={{ padding: '3px 9px', fontSize: 11.5 }}
                onClick={() => {
                  onClose();
                  onOpenApiSettings();
                }}
              >
                Ввести ключ
              </button>
            </div>
          )}

          <div className="model-picker-list">
            {favoriteList.length > 0 && (
              <div className="model-picker-group">
                <div className="model-picker-group-title">Избранное</div>
                {favoriteList.map((m) => renderRow(m))}
              </div>
            )}

            {recentList.length > 0 && (
              <div className="model-picker-group">
                <div className="model-picker-group-title">Недавние</div>
                {recentList.map((m) => renderRow(m))}
              </div>
            )}

            {grouped.map(([family, items]) => (
              <div key={family} className="model-picker-group">
                <div className="model-picker-group-title">{family}</div>
                {items.map((m) => renderRow(m, false))}
              </div>
            ))}

            {filtered.length === 0 && (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                Ничего не найдено. Нажмите «+» сверху, чтобы указать ID модели вручную.
              </div>
            )}
          </div>
        </div>

        {/* Right Side Inspector: Reasoning Effort + Favorites + Capabilities */}
        <div className="model-picker-side">
          <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '6px 10px 4px', fontWeight: 600 }}>
            Рассуждения (Thinking)
          </div>
          {REASONING_LEVELS.map((lvl) => {
            const active =
              inspectedModelId === settings.api.model && settings.api.reasoningEffort === lvl.value;
            return (
              <button
                key={lvl.value}
                type="button"
                className={`model-picker-side-btn ${active ? 'active' : ''}`}
                onClick={() => {
                  onSelectModel(inspectedModelId, lvl.value);
                  onClose();
                }}
              >
                <span>{lvl.label}</span>
                {active && <Check size={13} />}
              </button>
            );
          })}

          <div style={{ height: 1, background: 'var(--border-subtle)', margin: '6px 0' }} />

          <button
            type="button"
            className="model-picker-side-btn"
            onClick={() => onToggleFavorite(inspectedModelId)}
          >
            <span>{isInspectedFavorite ? 'Убрать из избранного' : 'В избранное'}</span>
            <Star size={13} color={isInspectedFavorite ? '#f59e0b' : 'currentColor'} fill={isInspectedFavorite ? '#f59e0b' : 'none'} />
          </button>

          <div style={{ marginTop: 'auto', padding: '10px', fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
            <div style={{ color: 'var(--text-secondary)', fontWeight: 600, marginBottom: 3 }}>
              {inspectedModel ? detectFamily(inspectedModel) : 'PlusVibeAPI'}
            </div>
            <div>Шлюз: PlusVibeAPI</div>
            <div>Текст · Скриншоты · Браузер</div>
          </div>
        </div>
      </div>
    </div>
  );
};
