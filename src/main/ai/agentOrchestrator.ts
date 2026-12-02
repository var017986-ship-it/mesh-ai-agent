import crypto from 'node:crypto';
import type {
  AgentEvent,
  AgentRunState,
  AgentStep,
  AutomationRule,
  ChatMessage,
  MeshSnapshot,
  MessageAttachment,
} from '../../shared/types';
import { redactSecrets, sanitizeUrlForLog } from '../../shared/redact';
import type { LocalDatabase } from '../persistence/database';
import type { SecretsService } from '../secrets/secretsService';
import type { BrowserManager } from '../browser/browserManager';
import {
  PlusVibeApiError,
  PlusVibeClient,
  type OpenAiMessage,
  type OpenAiToolDefinition,
} from './plusVibeClient';
import { runBrowserSubagent } from './browserSubagent';
import { computeNextRunAt, parseAutomationCommand } from '../automations/scheduleParser';
import { isBlockedRawApiUrl } from '../mesh/meshApiClient';
import type { NotificationService } from '../notifications/notificationService';
import type { ChatStreamDelta } from '../../shared/ipc';

const COORDINATOR_TOOLS: OpenAiToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'get_mesh_diary_data',
      description:
        'Получить структурированные данные дневника МЭШ из официального API (расписание уроков, оценки, домашние задания и ЦДЗ) без открытия браузера.',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['all', 'schedule', 'tasks', 'grades'],
            description: 'Какой срез данных вернуть (по умолчанию all).',
          },
          refresh: {
            type: 'boolean',
            description: 'Если true — принудительно обновить данные с серверов МЭШ перед ответом.',
          },
        },
        required: ['scope'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'invoke_browser_subagent',
      description:
        'Запустить изолированного браузерного субагента во встроенном Chromium с общей авторизованной сессией МЭШ. Субагент сам открывает страницы, читает DOM, заполняет ответы, прокручивает и делает скриншоты.',
      parameters: {
        type: 'object',
        properties: {
          goal: {
            type: 'string',
            description:
              'Чёткое задание для субагента: какую страницу/ЦДЗ открыть, какие вопросы прочитать или заполнить и на каком шаге остановиться.',
          },
          startUrl: {
            type: 'string',
            description: 'Необязательный стартовый URL (например https://school.mos.ru или ссылка на тест).',
          },
          launchTaskId: {
            type: 'string',
            description:
              'ID задания из get_mesh_diary_data (tasks[].id), если нужно запустить интерактивное ЦДЗ напрямую через защищённый лаунчер МЭШ.',
          },
        },
        required: ['goal'],
      },
    },
  },
];

export interface OrchestratorEvents {
  onStateChange: (state: AgentRunState) => void;
  onChatStream: (delta: ChatStreamDelta) => void;
  onChatUpdated: (chatId: string) => void;
  onAutomationsUpdated: (rules: AutomationRule[]) => void;
  onMeshUpdated?: (snapshot: MeshSnapshot) => void;
}

export class AgentOrchestrator {
  private readonly db: LocalDatabase;
  private readonly secrets: SecretsService;
  private readonly client: PlusVibeClient;
  private readonly browser: BrowserManager;
  private readonly notifications: NotificationService;
  private readonly listeners: OrchestratorEvents;

  private activeController: AbortController | null = null;
  private pauseResolver: (() => void) | null = null;
  private isPaused = false;

  private state: AgentRunState = this.createIdleState();

  constructor(deps: {
    db: LocalDatabase;
    secrets: SecretsService;
    client: PlusVibeClient;
    browser: BrowserManager;
    notifications: NotificationService;
    listeners: OrchestratorEvents;
  }) {
    this.db = deps.db;
    this.secrets = deps.secrets;
    this.client = deps.client;
    this.browser = deps.browser;
    this.notifications = deps.notifications;
    this.listeners = deps.listeners;
  }

  private createIdleState(): AgentRunState {
    return {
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
      activeSubagent: null,
      startedAt: null,
      updatedAt: null,
    };
  }

  getState(): AgentRunState {
    return structuredClone(this.state);
  }

  private emitState(patch: Partial<AgentRunState>): void {
    this.state = {
      ...this.state,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.listeners.onStateChange(this.getState());
  }

  private recordEvent(
    runId: string,
    kind: AgentEvent['kind'],
    summary: string,
    opts?: { tool?: string; site?: string; sensitive?: boolean }
  ): void {
    const event: AgentEvent = {
      id: `evt_${crypto.randomUUID().slice(0, 10)}`,
      runId,
      timestamp: new Date().toISOString(),
      kind,
      tool: opts?.tool,
      site: opts?.site,
      summary: opts?.sensitive ? '[Скрыто политикой безопасности]' : redactSecrets(summary),
      sensitive: Boolean(opts?.sensitive),
    };
    this.db.addAgentEvent(event);
    this.emitState({
      events: [...this.state.events.slice(-49), event],
    });
  }

  pause(): void {
    if (this.state.status === 'running' || this.state.status === 'planning') {
      this.isPaused = true;
      this.emitState({ status: 'paused', currentStepText: 'Задача поставлена на паузу' });
      if (this.state.runId) {
        this.db.updateAgentRun(this.state.runId, { status: 'paused' });
      }
    }
  }

  resume(): void {
    if (this.state.status === 'paused' || this.state.status === 'waiting-user') {
      this.isPaused = false;
      this.emitState({
        status: 'running',
        waitingReason: null,
        currentStepText: 'Продолжаю выполнение...',
      });
      if (this.state.runId) {
        this.db.updateAgentRun(this.state.runId, { status: 'running', waitingReason: null });
      }
      if (this.pauseResolver) {
        const r = this.pauseResolver;
        this.pauseResolver = null;
        r();
      }
    }
  }

  emergencyStop(): void {
    this.isPaused = false;
    if (this.pauseResolver) {
      const r = this.pauseResolver;
      this.pauseResolver = null;
      r();
    }
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
    if (this.state.runId) {
      this.recordEvent(this.state.runId, 'error', 'Экстренная остановка ИИ пользователем');
      this.db.updateAgentRun(this.state.runId, {
        status: 'error',
        errorMessage: 'Остановлено пользователем',
        finishedAt: new Date().toISOString(),
      });
    }
    this.emitState({
      status: 'idle',
      currentStepText: 'Остановлено пользователем',
      waitingReason: null,
      errorMessage: null,
      activeSubagent: null,
    });
  }

  private async waitIfPaused(signal: AbortSignal): Promise<void> {
    while (this.isPaused) {
      if (signal.aborted) {
        throw new PlusVibeApiError('ABORTED', 'Операция остановлена пользователем.');
      }
      await new Promise<void>((resolve) => {
        this.pauseResolver = resolve;
      });
    }
  }

  async runAutomationRule(rule: AutomationRule): Promise<void> {
    const chats = this.db.listChats();
    let targetChat = chats.find((c) => c.title === `Автоматизация: ${rule.name}`);
    if (!targetChat) {
      targetChat = this.db.createChat(`chat_${crypto.randomUUID().slice(0, 8)}`, `Автоматизация: ${rule.name}`);
    }
    this.notifications.notify({
      title: 'Автоматизация запущена',
      body: `${rule.name}: ${rule.command}`,
      importance: 'normal',
      navigateSection: 'automations',
    });

    await this.handleUserCommand(targetChat.id, rule.command, {
      automationId: rule.id,
      skipAutomationParser: true,
    });
  }

  async handleUserCommand(
    chatId: string,
    rawText: string,
    options?: { automationId?: string; skipAutomationParser?: boolean }
  ): Promise<{ ok: boolean; error?: string }> {
    const text = rawText.trim();
    if (!text) return { ok: false, error: 'Пустая команда' };

    if (this.activeController) {
      return { ok: false, error: 'Агент уже выполняет задачу. Дождитесь завершения или нажмите «Остановить ИИ».' };
    }

    // Save user message
    const userMsg: ChatMessage = {
      id: `msg_${crypto.randomUUID().slice(0, 10)}`,
      chatId,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    this.db.addMessage(userMsg);

    // Rename default chat title on first message
    const existingMessages = this.db.listMessages(chatId);
    const chat = this.db.getChat(chatId);
    if (chat && existingMessages.length <= 1 && /^Новый диалог/i.test(chat.title)) {
      this.db.renameChat(chatId, text.length > 44 ? `${text.slice(0, 41)}...` : text);
    }
    this.listeners.onChatUpdated(chatId);

    // 1. Check natural-language automation command first (creates immediately without confirmation per spec!)
    if (!options?.skipAutomationParser) {
      const handled = this.tryHandleAutomationIntent(chatId, text);
      if (handled) {
        return { ok: true };
      }
    }

    // 2. Verify PlusVibeAPI key
    const apiKey = this.secrets.getApiKey();
    if (!apiKey) {
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content:
          'API-ключ PlusVibeAPI ещё не настроен. Откройте раздел **Настройки → PlusVibeAPI**, введите свой ключ (`sk-pv-...`) и нажмите «Сохранить и проверить».',
        createdAt: new Date().toISOString(),
      });
      this.listeners.onChatUpdated(chatId);
      return { ok: false, error: 'Не задан API-ключ PlusVibeAPI' };
    }

    // 3. Start AI Agent run
    const runId = `run_${crypto.randomUUID().slice(0, 10)}`;
    const controller = new AbortController();
    this.activeController = controller;
    this.isPaused = false;

    const initialSteps: AgentStep[] = [
      { id: 'plan', title: 'Анализ команды и выбор стратегии', status: 'active' },
      { id: 'act', title: 'Выполнение действий в браузере', status: 'pending' },
      { id: 'report', title: 'Подготовка ответа пользователю', status: 'pending' },
    ];

    const startedAt = new Date().toISOString();
    this.db.createAgentRun({
      id: runId,
      chatId,
      automationId: options?.automationId ?? null,
      goal: text,
      status: 'planning',
      startedAt,
    });

    this.emitState({
      runId,
      chatId,
      automationId: options?.automationId ?? null,
      status: 'planning',
      goal: text,
      currentStepText: 'Анализирую команду...',
      activeSite: null,
      steps: initialSteps,
      events: [],
      latestScreenshot: null,
      waitingReason: null,
      errorMessage: null,
      activeSubagent: null,
      startedAt,
    });
    this.recordEvent(runId, 'plan', `Запуск команды: ${text}`);

    const assistantMsgId = `msg_${crypto.randomUUID().slice(0, 10)}`;
    this.db.addMessage({
      id: assistantMsgId,
      chatId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    });
    this.listeners.onChatUpdated(chatId);

    const attachments: MessageAttachment[] = [];
    let finalAssistantText = '';

    try {
      const settings = this.db.getSettings();
      const meshSnapshot = this.db.getMeshSnapshot();
      const modeDesc =
        settings.mode === 'safe'
          ? 'БЕЗОПАСНЫЙ РЕЖИМ: чтение, объяснение, решение и заполнение полей разрешены; нажатие «Сдать», «Отправить», «Завершить» ЗАПРЕЩЕНО.'
          : `АВТОНОМНЫЙ РЕЖИМ: автосдача=${settings.autonomousPermissions.allowAutoSubmit ? 'разрешена' : 'выключена'}, подтверждать контрольные=${settings.autonomousPermissions.confirmAssessments ? 'да' : 'нет'}.`;

      const meshContextLines: string[] = [];
      if (meshSnapshot.connected && meshSnapshot.lastSyncedAt) {
        meshContextLines.push(
          `Кэш МЭШ (${meshSnapshot.accountName ?? 'ученик'}, обновлено ${meshSnapshot.lastSyncedAt}): уроков=${meshSnapshot.schedule.length}, оценок=${meshSnapshot.grades.length}, заданий=${meshSnapshot.tasks.length}.`
        );
        if (meshSnapshot.schedule.length > 0) {
          const sampleSchedule = meshSnapshot.schedule
            .slice(0, 18)
            .map(
              (s) =>
                `- ${s.date} · ${s.lessonNumber} ур. (${s.startTime || '—'}) ${s.subject}${
                  s.room ? ` [каб. ${s.room}]` : ''
                }${s.homeworkSummary ? ` — ДЗ: ${s.homeworkSummary.slice(0, 140)}` : ''}`
            )
            .join('\n');
          meshContextLines.push(`Ближайшие уроки из МЭШ:\n${sampleSchedule}`);
        }
        if (meshSnapshot.tasks.length > 0) {
          const sampleTasks = meshSnapshot.tasks
            .filter((t) => t.status !== 'completed')
            .slice(0, 15)
            .map(
              (t) =>
                `- ${t.dueDate} · ${t.subject}${t.isCdz ? ' [ЦДЗ]' : ''}: ${t.title.slice(0, 140)}`
            )
            .join('\n');
          if (sampleTasks) {
            meshContextLines.push(`Невыполненные задания из МЭШ:\n${sampleTasks}`);
          }
        }
      } else {
        meshContextLines.push('Кэш МЭШ пока не синхронизирован (пользователь может войти во вкладке «Браузер»).');
      }

      const systemPrompt = [
        'Ты — главный ИИ-координатор учебного приложения МЭШ AI Agent (архитектура как в Antigravity).',
        'Отвечай на русском языке чётко, понятно и по делу.',
        `Текущий режим безопасности: ${modeDesc}`,
        'Разделение ролей:',
        '1. Для расписания уроков, оценок, домашних заданий и списка ЦДЗ используй инструмент get_mesh_diary_data — он читает точные данные из REST API МЭШ без лишнего открытия страниц.',
        '2. Ты сам НЕ кликаешь по сайтам напрямую. Для работы с веб-страницами, запуска интерактивных ЦДЗ, чтения текста упражнений, заполнения ответов или визуального осмотра запускай изолированного браузерного субагента через invoke_browser_subagent(goal, startUrl?, launchTaskId?).',
        '3. Браузерный субагент работает в том же встроенном Chromium с авторизованной сессией МЭШ пользователя, но не имеет доступа к секретам и файлам на ПК. Он автоматически останавливается на CAPTCHA, SMS/2FA и форме входа, а система прикладывает к результату верифицированные факты хоста (HOST_FACTS: реально посещённые домены и последний скриншот).',
        '4. Если пользователь просит решить конкретное ЦДЗ из списка — сначала при необходимости получи список через get_mesh_diary_data, найди нужный id задания и передай launchTaskId (или startUrl) в invoke_browser_subagent.',
        '5. Никогда не выдумывай оценки, расписание, ответы на задания или посещённые сайты — опирайся только на факты из инструментов и HOST_FACTS.',
        ...meshContextLines,
      ].join('\n');

      // Build conversation history (last 12 messages)
      const history = this.db
        .listMessages(chatId)
        .filter((m) => m.id !== assistantMsgId && m.content.trim().length > 0)
        .slice(-12)
        .map<OpenAiMessage>((m) => ({
          role: m.role,
          content: m.content,
        }));

      const conversation: OpenAiMessage[] = [{ role: 'system', content: systemPrompt }, ...history];

      for (let step = 0; ; step++) {
        await this.waitIfPaused(controller.signal);
        if (controller.signal.aborted) {
          throw new PlusVibeApiError('ABORTED', 'Операция остановлена пользователем.');
        }

        let streamedBuffer = '';
        const result = await this.client.chatCompletion({
          baseUrl: settings.api.baseUrl,
          apiKey,
          model: settings.api.model,
          reasoningEffort: settings.api.reasoningEffort,
          messages: conversation,
          tools: COORDINATOR_TOOLS,
          signal: controller.signal,
          onToken: (delta) => {
            streamedBuffer += delta;
            this.listeners.onChatStream({
              chatId,
              messageId: assistantMsgId,
              delta,
              done: false,
            });
          },
        });

        if (result.toolCalls.length === 0) {
          finalAssistantText = result.content || streamedBuffer || 'Готово.';
          break;
        }

        this.emitState({
          status: 'running',
          steps: [
            { id: 'plan', title: 'Анализ команды и выбор стратегии', status: 'done' },
            {
              id: 'act',
              title: `Координация и делегирование (шаг ${step + 1})`,
              status: 'active',
            },
            { id: 'report', title: 'Подготовка ответа пользователю', status: 'pending' },
          ],
        });

        conversation.push({
          role: 'assistant',
          content: result.content || null,
          tool_calls: result.toolCalls,
        });

        let shouldStopLoopForUser = false;
        const turnScreenshots: Array<{ url?: string; dataUrl: string }> = [];

        for (const tc of result.toolCalls) {
          await this.waitIfPaused(controller.signal);
          const toolName = tc.function.name;
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch {
            parsedArgs = {};
          }

          if (toolName === 'get_mesh_diary_data') {
            const scope =
              parsedArgs.scope === 'schedule' || parsedArgs.scope === 'tasks' || parsedArgs.scope === 'grades'
                ? parsedArgs.scope
                : 'all';
            const forceRefresh = Boolean(parsedArgs.refresh);
            this.emitState({ currentStepText: 'Читаю данные дневника МЭШ через API...' });
            this.recordEvent(runId, 'tool-start', `Запрос данных МЭШ (${scope})`, { tool: toolName });

            let snapshot = this.db.getMeshSnapshot();
            if (forceRefresh || !snapshot.connected || !snapshot.lastSyncedAt) {
              const synced = await this.browser.syncMeshSnapshot(snapshot);
              snapshot = this.db.saveMeshSnapshot(synced);
              this.listeners.onMeshUpdated?.(snapshot);
            }

            const payload: Record<string, unknown> = {
              connected: snapshot.connected,
              accountName: snapshot.accountName,
              className: snapshot.className,
              schoolName: snapshot.schoolName,
              lastSyncedAt: snapshot.lastSyncedAt,
            };
            if (scope === 'all' || scope === 'schedule') {
              payload.schedule = snapshot.schedule.slice(0, 60);
            }
            if (scope === 'all' || scope === 'tasks') {
              payload.tasks = snapshot.tasks.slice(0, 60).map((t) => ({
                ...t,
                sourceUrl: isBlockedRawApiUrl(t.sourceUrl)
                  ? 'https://school.mos.ru/diary/homeworks'
                  : t.sourceUrl,
                canDirectLaunch: Boolean(t.homeworkEntryId && t.materialUuid),
              }));
            }
            if (scope === 'all' || scope === 'grades') {
              payload.grades = snapshot.grades.slice(0, 80);
            }

            this.recordEvent(
              runId,
              'tool-result',
              snapshot.connected
                ? `Данные МЭШ получены: уроков=${snapshot.schedule.length}, заданий=${snapshot.tasks.length}, оценок=${snapshot.grades.length}`
                : 'Аккаунт МЭШ пока не синхронизирован (нужен вход во встроенном браузере)',
              { tool: toolName }
            );

            conversation.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: toolName,
              content: JSON.stringify(payload),
            });
            continue;
          }

          if (toolName === 'invoke_browser_subagent') {
            let goal = typeof parsedArgs.goal === 'string' && parsedArgs.goal.trim() ? parsedArgs.goal.trim() : text;
            let startUrl =
              typeof parsedArgs.startUrl === 'string' && parsedArgs.startUrl.trim()
                ? parsedArgs.startUrl.trim()
                : undefined;
            const launchTaskId =
              typeof parsedArgs.launchTaskId === 'string' && parsedArgs.launchTaskId.trim()
                ? parsedArgs.launchTaskId.trim()
                : undefined;

            const snapshot = this.db.getMeshSnapshot();
            let matchedTask = launchTaskId ? snapshot.tasks.find((t) => t.id === launchTaskId) : undefined;
            if (
              !matchedTask &&
              startUrl &&
              (isBlockedRawApiUrl(startUrl) || /\/cms\/materials\/[^/?#]+\/launch/i.test(startUrl))
            ) {
              matchedTask = snapshot.tasks.find(
                (t) =>
                  t.sourceUrl === startUrl ||
                  (t.materialUuid && startUrl!.toLowerCase().includes(t.materialUuid.toLowerCase()))
              );
            }

            if (matchedTask) {
              this.emitState({
                currentStepText: `Получаю ссылку запуска ЦДЗ: ${matchedTask.subject}...`,
              });
              const launchRes = await this.browser.launchMaterial(
                {
                  homeworkEntryId: matchedTask.homeworkEntryId,
                  materialUuid: matchedTask.materialUuid,
                  selectedMode: matchedTask.selectedMode,
                  fallbackUrl: matchedTask.sourceUrl,
                },
                {
                  profileId: snapshot.profileId,
                  profileRole: snapshot.profileRole,
                  studentId: snapshot.studentId,
                }
              );
              // launchMaterial already navigated either to the signed ЦДЗ URL or fell back to diary/homeworks
              startUrl = undefined;
              if (launchRes.ok) {
                await new Promise((r) => setTimeout(r, 1200));
              } else {
                this.recordEvent(
                  runId,
                  'error',
                  launchRes.error ?? 'Прямой запуск ЦДЗ через API не удался',
                  { tool: 'launchMaterial' }
                );
                goal = `${goal}\nПримечание хоста: прямой запуск ЦДЗ через API не прошёл (${launchRes.error ?? 'ошибка'}), открыта страница дневника Задания (https://school.mos.ru/diary/homeworks). Найди задание «${matchedTask.title}» (${matchedTask.subject}, ${matchedTask.dueDate}), нажми кнопку прохождения/запуска и реши тест.`;
              }
            }

            if (startUrl && isBlockedRawApiUrl(startUrl)) {
              startUrl = 'https://school.mos.ru/diary/homeworks';
            }

            this.emitState({
              currentStepText: `Браузерный субагент: ${goal.slice(0, 90)}`,
              activeSubagent: {
                goal,
                currentAction: 'Инициализация браузерного субагента...',
                visitedDomains: [],
                stepCount: 0,
              },
            });
            this.recordEvent(runId, 'tool-start', `Запуск браузерного субагента: ${goal.slice(0, 120)}`, {
              tool: 'invoke_browser_subagent',
            });

            const subagentRes = await runBrowserSubagent({
              goal,
              startUrl,
              client: this.client,
              browser: this.browser,
              apiKey,
              getSettings: () => this.db.getSettings(),
              waitIfPaused: (sig) => this.waitIfPaused(sig),
              signal: controller.signal,
              onProgress: (subState) => {
                this.emitState({
                  activeSubagent: subState,
                  currentStepText: `Субагент (${subState.stepCount}): ${subState.currentAction}`,
                });
              },
              onEvent: (kind, summary, meta) => {
                this.recordEvent(runId, kind, summary, meta);
              },
              onPolicyBlocked: (reason, url, requiresUserAction) => {
                attachments.push({
                  type: 'policy-block',
                  title: 'Остановлено политикой безопасности',
                  reason,
                  url,
                });
                if (requiresUserAction) {
                  this.notifications.notify({
                    title: 'Требуется ваше подтверждение',
                    body: reason,
                    importance: 'urgent',
                    navigateSection: 'browser',
                  });
                }
              },
              onScreenshot: (dataUrl) => {
                this.emitState({ latestScreenshot: dataUrl });
              },
              onActiveSite: (domain) => {
                this.emitState({ activeSite: domain });
              },
            });

            this.emitState({ activeSubagent: null });

            if (subagentRes.hostFacts.latestScreenshot) {
              turnScreenshots.push({
                url: subagentRes.hostFacts.visitedUrls[subagentRes.hostFacts.visitedUrls.length - 1],
                dataUrl: subagentRes.hostFacts.latestScreenshot,
              });
            }

            if (subagentRes.stoppedForUser && subagentRes.hostFacts.waitingUserReason) {
              const waitReason = subagentRes.hostFacts.waitingUserReason;
              const waitSite = subagentRes.hostFacts.visitedDomains[0] ?? null;
              this.recordEvent(runId, 'waiting-user', waitReason, {
                site: waitSite ?? undefined,
              });
              this.db.updateAgentRun(runId, {
                status: 'waiting-user',
                waitingReason: waitReason,
                activeSite: waitSite,
              });
              this.emitState({
                status: 'waiting-user',
                waitingReason: waitReason,
                currentStepText: waitReason,
                activeSubagent: null,
                steps: [
                  { id: 'plan', title: 'Анализ команды и выбор стратегии', status: 'done' },
                  { id: 'act', title: 'Ожидание ручной проверки пользователя', status: 'waiting', detail: waitReason },
                  { id: 'report', title: 'Подготовка ответа пользователю', status: 'pending' },
                ],
              });
              attachments.push({
                type: 'waiting-user',
                title: 'Требуется ручное действие',
                reason: waitReason,
                url: subagentRes.hostFacts.visitedUrls[0],
              });
              this.notifications.notify({
                title: 'ИИ ждёт вашего участия',
                body: waitReason,
                importance: 'urgent',
                navigateSection: 'browser',
              });
              finalAssistantText = `${waitReason}\n\nОткройте вкладку **Браузер** (или панель браузера справа), пройдите проверку и продолжите диалог.`;
              shouldStopLoopForUser = true;
              break;
            }

            attachments.push({
              type: 'browser-subagent',
              title: 'Отчёт браузерного субагента',
              outcome: subagentRes.outcome,
              hostFacts: subagentRes.hostFacts,
              dataUrl: subagentRes.hostFacts.latestScreenshot ?? undefined,
              url: subagentRes.hostFacts.visitedUrls[0],
            });

            this.recordEvent(
              runId,
              'tool-result',
              `Субагент завершил работу (шагов: ${subagentRes.hostFacts.stepsCount}, домены: ${
                subagentRes.hostFacts.visitedDomains.join(', ') || 'нет'
              })`,
              {
                tool: 'invoke_browser_subagent',
                site: subagentRes.hostFacts.visitedDomains[0],
              }
            );

            conversation.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: toolName,
              content: JSON.stringify({
                ok: true,
                outcome: subagentRes.outcome,
                HOST_FACTS: {
                  visitedDomains: subagentRes.hostFacts.visitedDomains,
                  visitedUrls: subagentRes.hostFacts.visitedUrls,
                  hasScreenshot: Boolean(subagentRes.hostFacts.latestScreenshot),
                  blockedByPolicy: subagentRes.hostFacts.blockedByPolicy,
                  stepsCount: subagentRes.hostFacts.stepsCount,
                },
              }),
            });
            continue;
          }

          conversation.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({ ok: false, error: `Неизвестный инструмент координатора: ${toolName}` }),
          });
        }

        if (!shouldStopLoopForUser && turnScreenshots.length > 0) {
          const latestShot = turnScreenshots[turnScreenshots.length - 1];
          conversation.push({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Вот последний скриншот, полученный от браузерного субагента${
                  latestShot.url ? ` (${sanitizeUrlForLog(latestShot.url)})` : ''
                }. Используй его вместе с HOST_FACTS для точного ответа пользователю.`,
              },
              {
                type: 'image_url',
                image_url: { url: latestShot.dataUrl, detail: 'high' },
              },
            ],
          });
        }

        if (shouldStopLoopForUser) {
          break;
        }
      }

      if (!finalAssistantText) {
        finalAssistantText = 'Готово.';
      }

      this.db.updateMessage(assistantMsgId, finalAssistantText, attachments.length > 0 ? attachments : undefined);
      this.listeners.onChatStream({
        chatId,
        messageId: assistantMsgId,
        delta: '',
        done: true,
      });
      this.listeners.onChatUpdated(chatId);

      if (this.state.status !== 'waiting-user') {
        this.recordEvent(runId, 'complete', 'Задача завершена');
        this.db.updateAgentRun(runId, {
          status: 'completed',
          finishedAt: new Date().toISOString(),
        });
        this.emitState({
          status: 'completed',
          currentStepText: 'Задача выполнена',
          activeSubagent: null,
          steps: [
            { id: 'plan', title: 'Анализ команды и выбор стратегии', status: 'done' },
            { id: 'act', title: 'Выполнение действий в браузере', status: 'done' },
            { id: 'report', title: 'Ответ подготовлен', status: 'done' },
          ],
        });
        if (options?.automationId) {
          this.notifications.notify({
            title: 'Автоматизация завершена',
            body: finalAssistantText.slice(0, 140),
            importance: 'normal',
            navigateSection: 'automations',
          });
        }
      }

      return { ok: true };
    } catch (err) {
      const apiErr = err instanceof PlusVibeApiError ? err : null;
      const errMsg = err instanceof Error ? err.message : String(err);
      const safeErr = redactSecrets(errMsg);

      this.db.updateMessage(
        assistantMsgId,
        apiErr?.code === 'ABORTED'
          ? 'Выполнение остановлено пользователем.'
          : `Не удалось выполнить задачу: ${safeErr}`,
        attachments.length > 0 ? attachments : undefined
      );
      this.listeners.onChatStream({ chatId, messageId: assistantMsgId, delta: '', done: true });
      this.listeners.onChatUpdated(chatId);

      this.recordEvent(runId, 'error', safeErr);
      this.db.updateAgentRun(runId, {
        status: 'error',
        errorMessage: safeErr,
        finishedAt: new Date().toISOString(),
      });
      this.emitState({
        status: apiErr?.code === 'ABORTED' ? 'idle' : 'error',
        errorMessage: apiErr?.code === 'ABORTED' ? null : safeErr,
        currentStepText: apiErr?.code === 'ABORTED' ? 'Остановлено пользователем' : 'Ошибка выполнения',
        activeSubagent: null,
      });

      if (apiErr?.code === 'INSUFFICIENT_BALANCE' || apiErr?.code === 'UNAUTHORIZED') {
        this.notifications.notify({
          title: 'Проблема с PlusVibeAPI',
          body: safeErr,
          importance: 'urgent',
          navigateSection: 'settings',
        });
      }

      return { ok: false, error: safeErr };
    } finally {
      this.activeController = null;
    }
  }

  private tryHandleAutomationIntent(chatId: string, text: string): boolean {
    const parsed = parseAutomationCommand(text);
    if (parsed.kind === 'none') return false;

    const now = new Date();
    const nowIso = now.toISOString();

    if (parsed.kind === 'ambiguous') {
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: parsed.reason,
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    if (parsed.kind === 'list') {
      const rules = this.db.listAutomations();
      const summary =
        rules.length === 0
          ? 'У вас пока нет созданных автоматизаций. Напишите, например: «Каждый день в 18:00 проверяй новые задания в МЭШ».'
          : `Активные и сохранённые автоматизации (${rules.length}):\n` +
            rules
              .map(
                (r, idx) =>
                  `${idx + 1}. **${r.name}** — ${r.schedule.humanLabel} · статус: \`${r.status}\``
              )
              .join('\n');
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: summary,
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    if (parsed.kind === 'create') {
      const nextRunAt = computeNextRunAt(parsed.schedule, now);
      const rule: AutomationRule = {
        id: `aut_${crypto.randomUUID().slice(0, 8)}`,
        name: parsed.name,
        command: parsed.command,
        schedule: parsed.schedule,
        targetSite: parsed.targetSite,
        subjectFilter: parsed.subjectFilter,
        status: 'active',
        lastRunAt: null,
        nextRunAt,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.db.upsertAutomation(rule);
      const allRules = this.db.listAutomations();
      this.listeners.onAutomationsUpdated(allRules);

      const mode = this.db.getSettings().mode;
      const modeHint =
        mode === 'safe'
          ? 'Сейчас включён **Безопасный режим**: автоматизация подготовит ответы, но остановится перед отправкой.'
          : 'Сейчас включён **Автономный режим**: автоматизация будет действовать согласно вашим разрешениям в Настройках.';

      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: `Автоматизация создана и сразу включена: **${rule.name}** (${rule.schedule.humanLabel}).\n\n${modeHint}`,
        attachments: [
          {
            type: 'automation-card',
            title: rule.name,
            automationId: rule.id,
            automationRule: rule,
          },
        ],
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);

      this.notifications.notify({
        title: 'Создана автоматизация',
        body: `${rule.name} — ${rule.schedule.humanLabel}`,
        importance: 'normal',
        navigateSection: 'automations',
      });
      return true;
    }

    // Pause / Resume / Cancel / Reschedule matching rule
    const rules = this.db.listAutomations();
    const target = this.findMatchingAutomation(rules, parsed.query);
    if (!target) {
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: 'Не найдено подходящей автоматизации. Откройте раздел **Автоматизации** или напишите «Покажи все автоматизации».',
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    if (parsed.kind === 'pause') {
      this.db.upsertAutomation({ ...target, status: 'paused', updatedAt: nowIso });
      this.listeners.onAutomationsUpdated(this.db.listAutomations());
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: `Автоматизация **${target.name}** поставлена на паузу.`,
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    if (parsed.kind === 'resume') {
      const nextRunAt = computeNextRunAt(target.schedule, now);
      this.db.upsertAutomation({ ...target, status: 'active', nextRunAt, updatedAt: nowIso });
      this.listeners.onAutomationsUpdated(this.db.listAutomations());
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: `Автоматизация **${target.name}** возобновлена.`,
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    if (parsed.kind === 'cancel') {
      this.db.deleteAutomation(target.id);
      this.listeners.onAutomationsUpdated(this.db.listAutomations());
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: `Автоматизация **${target.name}** отменена и удалена.`,
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    if (parsed.kind === 'reschedule') {
      const nextSchedule = {
        ...target.schedule,
        time: parsed.newTime,
        humanLabel: target.schedule.humanLabel.replace(/\d{2}:\d{2}/, parsed.newTime),
      };
      const nextRunAt = computeNextRunAt(nextSchedule, now);
      const updated = {
        ...target,
        schedule: nextSchedule,
        nextRunAt,
        updatedAt: nowIso,
      };
      this.db.upsertAutomation(updated);
      this.listeners.onAutomationsUpdated(this.db.listAutomations());
      this.db.addMessage({
        id: `msg_${crypto.randomUUID().slice(0, 10)}`,
        chatId,
        role: 'assistant',
        content: `Время автоматизации **${updated.name}** перенесено на **${parsed.newTime}**.`,
        attachments: [{ type: 'automation-card', automationId: updated.id, automationRule: updated }],
        createdAt: nowIso,
      });
      this.listeners.onChatUpdated(chatId);
      return true;
    }

    return false;
  }

  private findMatchingAutomation(rules: AutomationRule[], query: string): AutomationRule | null {
    if (rules.length === 0) return null;
    const q = query.toLowerCase();
    const matched = rules.find(
      (r) =>
        q.includes(r.name.toLowerCase()) ||
        (r.subjectFilter && q.includes(r.subjectFilter.toLowerCase())) ||
        (/цдз/i.test(q) && /цдз/i.test(r.name + ' ' + r.command)) ||
        (/задан/i.test(q) && /задан/i.test(r.name + ' ' + r.command)) ||
        (/расписан/i.test(q) && /расписан/i.test(r.name + ' ' + r.command))
    );
    return matched ?? rules[0];
  }
}
