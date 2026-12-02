import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Send, Shield, Square, Zap } from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  type AgentRunState,
  type ApiKeyStatus,
  type AppSettings,
  type AutomationRule,
  type BrowserTabInfo,
  type ChatMessage,
  type ChatThread,
  type MeshScheduleItem,
  type MeshSnapshot,
  type MeshTaskItem,
  type ModelInfo,
  type NavSection,
} from '../../shared/types';
import { TopBar } from '../components/TopBar';
import { ChatSidebar } from '../components/ChatSidebar';
import { ActivityPanel } from '../components/ActivityPanel';
import { ModelPickerModal } from '../components/ModelPickerModal';
import { BrowserWorkspace } from '../features/browser/BrowserWorkspace';
import { ChatWorkspace } from '../features/chats/ChatWorkspace';
import { MeshViews } from '../features/dashboard/MeshViews';
import { AutomationsView } from '../features/automations/AutomationsView';
import { SettingsView } from '../features/settings/SettingsView';
import { audioAlertController } from '../utils/audioPlayer';

const INITIAL_MESH: MeshSnapshot = {
  connected: false,
  accountName: null,
  lastSyncedAt: null,
  sourceUrl: null,
  syncError: null,
  schedule: [],
  grades: [],
  tasks: [],
  textbooks: [],
};

const INITIAL_AGENT: AgentRunState = {
  runId: null,
  chatId: null,
  automationId: null,
  status: 'idle',
  goal: '',
  currentStepText: 'Готов к работе',
  activeSite: null,
  steps: [],
  events: [],
  latestScreenshot: null,
  waitingReason: null,
  errorMessage: null,
  startedAt: null,
  updatedAt: null,
};

const INITIAL_API_STATUS: ApiKeyStatus = {
  hasKey: false,
  maskedHint: null,
  connected: false,
  balanceRub: null,
  lastCheckedAt: null,
  lastError: null,
};

export const App: React.FC = () => {
  const [activeView, setActiveView] = useState<NavSection | 'chat'>('diary');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [apiStatus, setApiStatus] = useState<ApiKeyStatus>(INITIAL_API_STATUS);
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streamingMap, setStreamingMap] = useState<Record<string, string>>({});
  const [browserTabs, setBrowserTabs] = useState<BrowserTabInfo[]>([]);
  const [mesh, setMesh] = useState<MeshSnapshot>(INITIAL_MESH);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [agentState, setAgentState] = useState<AgentRunState>(INITIAL_AGENT);
  const [activityOpen, setActivityOpen] = useState(true);
  const [browserSplitOpen, setBrowserSplitOpen] = useState(false);
  const [commandInput, setCommandInput] = useState('');
  const [sending, setSending] = useState(false);
  const [syncingMesh, setSyncingMesh] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const autoSyncedSectionsRef = React.useRef<Set<string>>(new Set());
  const lastAutoOpenedRunIdRef = React.useRef<string | null>(null);

  const loadChatsAndMessages = useCallback(async (preferredChatId?: string | null) => {
    const list = await window.meshApi.listChats();
    setChats(list);
    const nextId =
      preferredChatId && list.some((c) => c.id === preferredChatId) ? preferredChatId : list[0]?.id ?? null;
    setActiveChatId(nextId);
    if (nextId) {
      setMessages(await window.meshApi.listMessages(nextId));
    } else {
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const [s, keySt, ver, tabs, snap, rules, ag] = await Promise.all([
        window.meshApi.getSettings(),
        window.meshApi.getApiKeyStatus(),
        window.meshApi.getAppVersion(),
        window.meshApi.getBrowserTabs(),
        window.meshApi.getMeshSnapshot(),
        window.meshApi.listAutomations(),
        window.meshApi.getAgentState(),
      ]);
      setSettings(s);
      setApiStatus(keySt);
      setAppVersion(ver);
      setBrowserTabs(tabs);
      setMesh(snap);
      setAutomations(rules);
      setAgentState(ag);
      await loadChatsAndMessages();

      if (keySt.hasKey && !keySt.connected) {
        const verified = await window.meshApi.testApiKey();
        setApiStatus(verified);
        if (verified.connected) {
          setModels(await window.meshApi.listModels());
        }
      } else if (keySt.connected) {
        setModels(await window.meshApi.listModels());
      }
    })();
  }, [loadChatsAndMessages]);

  useEffect(() => {
    const unsubs = [
      window.meshApi.onAgentState((st) => setAgentState(st)),
      window.meshApi.onBrowserTabs((tabs) => setBrowserTabs(tabs)),
      window.meshApi.onMeshUpdated((snap) => setMesh(snap)),
      window.meshApi.onAutomationsUpdated((rules) => setAutomations(rules)),
      window.meshApi.onSettingsUpdated((next) => setSettings(next)),
      window.meshApi.onNavigateSection((section) => setActiveView(section)),
      window.meshApi.onSoundAlert((payload) => audioAlertController.handleAlert(payload)),
      window.meshApi.onChatStream((delta) => {
        setStreamingMap((prev) => {
          if (delta.done) {
            const copy = { ...prev };
            delete copy[delta.messageId];
            return copy;
          }
          return {
            ...prev,
            [delta.messageId]: (prev[delta.messageId] ?? '') + delta.delta,
          };
        });
      }),
      window.meshApi.onChatUpdated((chatId) => {
        void window.meshApi.listChats().then(setChats);
        if (chatId === activeChatId) {
          void window.meshApi.listMessages(chatId).then(setMessages);
        }
      }),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeChatId]);

  // Hide embedded Chromium whenever user is not on the Browser tab,
  // Keep native WebContentsView hidden outside Browser & Split views,
  // auto-open Split Browser once when a Browser Subagent begins working in Chat,
  // and auto-sync MESH section once if user is logged in and section cache is empty.
  const showSplitBrowser = browserSplitOpen && activeView !== 'browser' && activeView !== 'settings';
  const showAnyBrowser = activeView === 'browser' || showSplitBrowser;

  useEffect(() => {
    if (
      agentState.activeSubagent &&
      agentState.runId &&
      lastAutoOpenedRunIdRef.current !== agentState.runId &&
      activeView === 'chat'
    ) {
      lastAutoOpenedRunIdRef.current = agentState.runId;
      setBrowserSplitOpen(true);
    }
  }, [agentState.activeSubagent, agentState.runId, activeView]);

  useEffect(() => {
    if (!showAnyBrowser) {
      void window.meshApi.setBrowserVisible(false);
    }
    if (
      mesh.connected &&
      !syncingMesh &&
      !autoSyncedSectionsRef.current.has(activeView) &&
      ((activeView === 'schedule' && mesh.schedule.length === 0) ||
        (activeView === 'grades' && mesh.grades.length === 0) ||
        (activeView === 'tasks' && mesh.tasks.length === 0) ||
        (activeView === 'textbooks' && mesh.textbooks.length === 0))
    ) {
      autoSyncedSectionsRef.current.add(activeView);
      void handleSyncMesh(activeView);
    }
  }, [activeView, showAnyBrowser, mesh.connected, mesh.schedule.length, mesh.grades.length, mesh.tasks.length, mesh.textbooks.length, syncingMesh]);

  const handleSelectChat = async (chatId: string) => {
    setActiveChatId(chatId);
    setActiveView('chat');
    setMessages(await window.meshApi.listMessages(chatId));
  };

  const handleCreateChat = async () => {
    const created = await window.meshApi.createChat();
    await loadChatsAndMessages(created.id);
    setActiveView('chat');
  };

  const handleRenameChat = async (chatId: string, title: string) => {
    await window.meshApi.renameChat(chatId, title);
    setChats(await window.meshApi.listChats());
  };

  const handleTogglePin = async (chatId: string) => {
    await window.meshApi.togglePinChat(chatId);
    setChats(await window.meshApi.listChats());
  };

  const handleDeleteChat = async (chatId: string) => {
    await window.meshApi.deleteChat(chatId);
    await loadChatsAndMessages(activeChatId === chatId ? null : activeChatId);
  };

  const dispatchCommand = async (rawText: string, overrideChatId?: string, forceReplace = false) => {
    const text = rawText.trim();
    if (!text || (sending && !forceReplace)) return;

    let targetChatId = overrideChatId ?? activeChatId;
    if (!targetChatId) {
      const created = await window.meshApi.createChat();
      targetChatId = created.id;
      setActiveChatId(created.id);
    }

    setSending(true);
    setCommandInput('');
    setActiveView('chat');
    try {
      await window.meshApi.sendCommand(targetChatId, text);
      setMessages(await window.meshApi.listMessages(targetChatId));
      setChats(await window.meshApi.listChats());
    } finally {
      setSending(false);
    }
  };

  const handleSyncMesh = async (targetSection?: NavSection) => {
    setSyncingMesh(true);
    try {
      const updated = await window.meshApi.syncMeshNow(targetSection);
      setMesh(updated);
    } finally {
      setSyncingMesh(false);
    }
  };

  const handleOpenBrowserUrl = async (url: string) => {
    setActiveView('browser');
    await window.meshApi.navigateBrowser(url);
  };

  const handleLaunchTask = async (task: MeshTaskItem) => {
    setActiveView('browser');
    const isRawCms =
      /\/cms\//i.test(task.sourceUrl) &&
      !/\/cms\/materials\/[^/?#]+\/launch(\/|\?|$)/i.test(task.sourceUrl);
    const safeFallback = isRawCms
      ? 'https://school.mos.ru/diary/homeworks'
      : task.sourceUrl;
    if (task.homeworkEntryId && task.materialUuid) {
      await window.meshApi.launchMeshMaterial({
        homeworkEntryId: task.homeworkEntryId,
        materialUuid: task.materialUuid,
        selectedMode: task.selectedMode,
        fallbackUrl: safeFallback,
      });
      return;
    }
    await window.meshApi.navigateBrowser(safeFallback);
  };

  const handleSolveTask = async (task: MeshTaskItem) => {
    const created = await window.meshApi.createChat();
    await window.meshApi.renameChat(created.id, `ЦДЗ: ${task.subject}`);
    setActiveChatId(created.id);
    setMessages([]);
    setChats(await window.meshApi.listChats());
    setActiveView('chat');
    setBrowserSplitOpen(true);

    const solvePrompt = task.isCdz
      ? `Открой и автоматически реши ЦДЗ (id: ${task.id}) по предмету «${task.subject}»: «${task.title}» (${task.dueDate}). Запусти браузерного субагента с launchTaskId="${task.id}" (без startUrl), открой тест через МЭШ API и кликами/вводом выполни все задания.`
      : `Разбери и помоги выполнить задание по предмету «${task.subject}»: «${task.title}». Условие: ${task.description || task.title}`;
    await dispatchCommand(solvePrompt, created.id);
  };

  const handleAutoSolveLesson = async (lesson: MeshScheduleItem, matchedTask?: MeshTaskItem) => {
    const created = await window.meshApi.createChat();
    await window.meshApi.renameChat(created.id, `Авто ЦДЗ: ${lesson.subject}`);
    setActiveChatId(created.id);
    setMessages([]);
    setChats(await window.meshApi.listChats());
    setActiveView('chat');
    setBrowserSplitOpen(true);

    const prompt = matchedTask
      ? `Автоматически реши ЦДЗ по предмету «${lesson.subject}» (дата ${lesson.date}, задание «${matchedTask.title}»). Запусти браузерного субагента через invoke_browser_subagent с launchTaskId="${matchedTask.id}" (без ручного startUrl), открой страницу теста в МЭШ, прокликай и выполни все вопросы/задания на сайте до конца.`
      : `Автоматически найди и реши ЦДЗ / ЦУ ДЗ по уроку «${lesson.subject}» на ${lesson.date} (ДЗ: ${lesson.homeworkSummary || 'см. дневник'}). Сначала проверь get_mesh_diary_data(scope="tasks"), найди нужное ЦДЗ (если есть launchTaskId — передай его), затем запусти invoke_browser_subagent и реши задания прямо на сайте до завершения.`;

    await dispatchCommand(prompt, created.id);
  };

  const handleAutoSolveDayCdz = async (
    entries: Array<{ lesson: MeshScheduleItem; matchedTask?: MeshTaskItem }>
  ) => {
    if (entries.length === 0) return;
    const created = await window.meshApi.createChat();
    await window.meshApi.renameChat(created.id, `Авто ЦДЗ дня (${entries.length})`);
    setActiveChatId(created.id);
    setMessages([]);
    setChats(await window.meshApi.listChats());
    setActiveView('chat');
    setBrowserSplitOpen(true);

    const listText = entries
      .map(
        ({ lesson, matchedTask }, i) =>
          `${i + 1}. ${lesson.subject} (${lesson.date})${
            matchedTask ? ` — launchTaskId="${matchedTask.id}", «${matchedTask.title}»` : ` — ${lesson.homeworkSummary}`
          }`
      )
      .join('\n');

    const prompt = `Автоматически открой и реши все ЦДЗ из расписания по очереди через invoke_browser_subagent (кликай и вводи ответы прямо на сайте до завершения каждого ЦДЗ):\n${listText}`;
    await dispatchCommand(prompt, created.id);
  };

  const handleUpdateSettings = async (next: AppSettings) => {
    const saved = await window.meshApi.updateSettings(next);
    setSettings(saved);
  };

  const refreshModels = async () => {
    setLoadingModels(true);
    try {
      setModels(await window.meshApi.listModels());
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSelectModel = async (
    modelId: string,
    reasoningEffort?: AppSettings['api']['reasoningEffort']
  ) => {
    const prevRecent = settings.api.recentModels ?? [];
    const nextRecent = [modelId, ...prevRecent.filter((id) => id !== modelId)].slice(0, 6);
    await handleUpdateSettings({
      ...settings,
      api: {
        ...settings.api,
        model: modelId,
        reasoningEffort: reasoningEffort ?? settings.api.reasoningEffort,
        recentModels: nextRecent,
      },
    });
  };

  const handleToggleFavoriteModel = async (modelId: string) => {
    const prevFavs = settings.api.favoriteModels ?? [];
    const exists = prevFavs.includes(modelId);
    const nextFavs = exists ? prevFavs.filter((id) => id !== modelId) : [modelId, ...prevFavs];
    await handleUpdateSettings({
      ...settings,
      api: {
        ...settings.api,
        favoriteModels: nextFavs,
      },
    });
  };

  const isAgentWorking =
    agentState.status === 'running' ||
    agentState.status === 'planning' ||
    agentState.status === 'paused';

  const activeChat = chats.find((c) => c.id === activeChatId) ?? null;

  return (
    <div className="app-shell">
      <TopBar
        activeSection={activeView}
        onSelectSection={(sec) => setActiveView(sec)}
        settings={settings}
        apiStatus={apiStatus}
        mesh={mesh}
        agentState={agentState}
        browserSplitOpen={showSplitBrowser}
        onToggleBrowserSplit={() => {
          if (activeView === 'browser') {
            setActiveView('chat');
            setBrowserSplitOpen(true);
          } else {
            setBrowserSplitOpen((v) => !v);
          }
        }}
        activityOpen={activityOpen}
        onToggleActivity={() => setActivityOpen((v) => !v)}
        onEmergencyStop={() => void window.meshApi.emergencyStopAgent()}
        onQuit={() => void window.meshApi.quitApp()}
      />

      <div className="workspace-body">
        <ChatSidebar
          chats={chats}
          activeChatId={activeChatId}
          chatViewActive={activeView === 'chat'}
          onSelectChat={(id) => void handleSelectChat(id)}
          onCreateChat={() => void handleCreateChat()}
          onRenameChat={(id, title) => void handleRenameChat(id, title)}
          onTogglePin={(id) => void handleTogglePin(id)}
          onDeleteChat={(id) => void handleDeleteChat(id)}
        />

        <main className="center-pane">
          <div className="center-split">
            <div className="center-primary">
              {activeView === 'chat' && (
                <ChatWorkspace
                  chat={activeChat}
                  messages={messages}
                  streamingMap={streamingMap}
                  agentState={agentState}
                  onQuickPrompt={(p) => void dispatchCommand(p)}
                  onOpenBrowser={() => setActiveView('browser')}
                  onOpenAutomations={() => setActiveView('automations')}
                />
              )}

              {activeView === 'browser' && (
                <BrowserWorkspace
                  tabs={browserTabs}
                  agentState={agentState}
                  modalOpen={modalOpen || modelPickerOpen}
                  syncingMesh={syncingMesh}
                  onSyncMesh={() => void handleSyncMesh()}
                />
              )}

              {(activeView === 'diary' ||
                activeView === 'schedule' ||
                activeView === 'grades' ||
                activeView === 'tasks' ||
                activeView === 'textbooks') && (
                <MeshViews
                  section={activeView}
                  mode={settings.mode}
                  mesh={mesh}
                  syncing={syncingMesh}
                  onSyncNow={() => void handleSyncMesh(activeView)}
                  onOpenBrowserUrl={(url) => void handleOpenBrowserUrl(url)}
                  onLaunchTask={(task) => void handleLaunchTask(task)}
                  onSolveTask={(task) => void handleSolveTask(task)}
                  onAutoSolveLesson={(lesson, task) => void handleAutoSolveLesson(lesson, task)}
                  onAutoSolveDayCdz={(entries) => void handleAutoSolveDayCdz(entries)}
                  onAskAgent={(cmd) => void dispatchCommand(cmd)}
                />
              )}

              {activeView === 'automations' && (
                <AutomationsView
                  rules={automations}
                  mode={settings.mode}
                  onCreateByCommand={(cmd) => void dispatchCommand(cmd)}
                  onTogglePause={(id) => void window.meshApi.togglePauseAutomation(id)}
                  onRunNow={(id) => void window.meshApi.runAutomationNow(id)}
                  onDelete={(id) => void window.meshApi.deleteAutomation(id)}
                />
              )}

              {activeView === 'settings' && (
                <SettingsView
                  settings={settings}
                  apiStatus={apiStatus}
                  appVersion={appVersion}
                  onUpdateSettings={handleUpdateSettings}
                  onApiStatusChanged={setApiStatus}
                  onModalVisibilityChange={setModalOpen}
                />
              )}
            </div>

            {showSplitBrowser && (
              <div className="browser-split-pane">
                <BrowserWorkspace
                  tabs={browserTabs}
                  agentState={agentState}
                  modalOpen={modalOpen || modelPickerOpen}
                  syncingMesh={syncingMesh}
                  onSyncMesh={() => void handleSyncMesh()}
                  compact
                  onCloseSplit={() => setBrowserSplitOpen(false)}
                />
              </div>
            )}
          </div>

          {/* Persistent Bottom OpenCode-style Composer Dock */}
          <div className="command-dock">
            <form
              className="composer-box"
              onSubmit={(e) => {
                e.preventDefault();
                const text = commandInput.trim();
                if (!text) {
                  if (isAgentWorking) {
                    void window.meshApi.emergencyStopAgent();
                  }
                  return;
                }
                if (isAgentWorking) {
                  void (async () => {
                    await window.meshApi.emergencyStopAgent();
                    await new Promise((r) => setTimeout(r, 150));
                    await dispatchCommand(text, undefined, true);
                  })();
                } else {
                  void dispatchCommand(text);
                }
              }}
            >
              <input
                className="command-input"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onMouseDown={(e) => e.currentTarget.focus()}
                placeholder={
                  isAgentWorking
                    ? 'Введите новую команду (прервёт текущую при отправке) или нажмите «Стоп»...'
                    : 'Дайте задание ИИ: «Проверь новые задания и покажи, что нужно сделать сегодня» или «Каждый день в 18:00 выполняй ЦДЗ»'
                }
                aria-label="Команда для ИИ-агента"
              />
              <div className="composer-toolbar">
                <div className="composer-toolbar-left">
                  <button
                    type="button"
                    className="composer-pill"
                    onClick={() => setActiveView('settings')}
                    title="Переключить режим работы ИИ в Настройках"
                  >
                    {settings.mode === 'safe' ? (
                      <Shield size={13} color="#f59e0b" />
                    ) : (
                      <Zap size={13} color="#ef4444" />
                    )}
                    <span>{settings.mode === 'safe' ? 'Безопасный' : 'Автономный'}</span>
                    <ChevronDown size={13} />
                  </button>

                  <button
                    type="button"
                    className="composer-pill"
                    onClick={() => {
                      if (apiStatus.hasKey && models.length === 0) {
                        void refreshModels();
                      }
                      setModelPickerOpen(true);
                    }}
                    title="Выбрать модель ИИ и уровень рассуждений"
                  >
                    <span style={{ color: 'var(--text-muted)' }}>PlusVibeAPI /</span>
                    <strong>{settings.api.model}</strong>
                    {settings.api.reasoningEffort !== 'none' && (
                      <span className="badge" style={{ padding: '1px 6px', fontSize: 10.5 }}>
                        {settings.api.reasoningEffort}
                      </span>
                    )}
                    <ChevronDown size={13} />
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {isAgentWorking && (
                    <button
                      type="button"
                      className="composer-send-btn stop"
                      title="Остановить ИИ"
                      aria-label="Остановить ИИ"
                      onClick={() => void window.meshApi.emergencyStopAgent()}
                    >
                      <Square size={12} fill="currentColor" />
                    </button>
                  )}
                  <button
                    type="submit"
                    className="composer-send-btn"
                    disabled={!commandInput.trim()}
                    title={isAgentWorking ? 'Остановить текущую и отправить новую команду' : 'Отправить команду ИИ'}
                    aria-label="Отправить"
                  >
                    <Send size={14} />
                  </button>
                </div>
              </div>
            </form>
          </div>
        </main>

        {activityOpen && (
          <ActivityPanel
            agentState={agentState}
            onPause={() => void window.meshApi.pauseAgent()}
            onResume={() => void window.meshApi.resumeAgent()}
            onStop={() => void window.meshApi.emergencyStopAgent()}
            onOpenBrowser={() => setActiveView('browser')}
          />
        )}
      </div>
      {modelPickerOpen && (
        <ModelPickerModal
          open={modelPickerOpen}
          settings={settings}
          apiStatus={apiStatus}
          models={models}
          loadingModels={loadingModels}
          onRefreshModels={() => void refreshModels()}
          onSelectModel={(id, effort) => void handleSelectModel(id, effort)}
          onToggleFavorite={(id) => void handleToggleFavoriteModel(id)}
          onOpenApiSettings={() => setActiveView('settings')}
          onClose={() => setModelPickerOpen(false)}
        />
      )}
    </div>
  );
};
