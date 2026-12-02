import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type AgentRunState,
  type BrowserElementMeta,
  type ChatMessage,
  type MeshSnapshot,
  type PageInspection,
} from '../../src/shared/types';
import { runBrowserSubagent } from '../../src/main/ai/browserSubagent';
import { AgentOrchestrator } from '../../src/main/ai/agentOrchestrator';
import type { BrowserManager } from '../../src/main/browser/browserManager';
import type { ChatCompletionOptions, PlusVibeClient } from '../../src/main/ai/plusVibeClient';
import type { LocalDatabase } from '../../src/main/persistence/database';
import type { SecretsService } from '../../src/main/secrets/secretsService';
import type { NotificationService } from '../../src/main/notifications/notificationService';

function createMockInspection(overrides?: Partial<PageInspection>): PageInspection {
  return {
    url: 'https://uchebnik.mos.ru/exam/challenge/10000001',
    domain: 'uchebnik.mos.ru',
    title: 'ЦДЗ по алгебре',
    visibleText: 'Решите уравнение: x + 2 = 5',
    elements: [
      {
        index: 0,
        tag: 'input',
        type: 'text',
        text: '',
        placeholder: 'Ответ',
        ariaLabel: 'Поле ответа',
        name: 'answer',
        href: '',
        selector: '#answer-0',
        isSubmitLike: false,
        isPasswordLike: false,
        disabled: false,
      },
      {
        index: 1,
        tag: 'button',
        type: 'submit',
        text: 'Отправить',
        placeholder: '',
        ariaLabel: 'Отправить ответ',
        name: 'submit',
        href: '',
        selector: '#submit-btn',
        isSubmitLike: true,
        isPasswordLike: false,
        disabled: false,
      },
    ],
    hasCaptcha: false,
    hasAuthWall: false,
    hasSmsOr2FA: false,
    isAssessmentPage: true,
    ...overrides,
  };
}

function createMockBrowser(initialInspection: PageInspection): BrowserManager {
  let currentInspection = initialInspection;
  return {
    navigate: vi.fn(async (url: string) => {
      const parsed = new URL(url);
      currentInspection = {
        ...currentInspection,
        url,
        domain: parsed.hostname,
      };
      return { ok: true };
    }),
    inspectPage: vi.fn(async () => currentInspection),
    getElementMeta: vi.fn(async (idx?: number): Promise<BrowserElementMeta | undefined> =>
      currentInspection.elements.find((el) => el.index === idx)
    ),
    clickElement: vi.fn(async () => ({ ok: true, detail: 'Нажато' })),
    typeText: vi.fn(async (text: string) => ({ ok: true, detail: `Введено: ${text}` })),
    scrollPage: vi.fn(async () => ({ ok: true, detail: 'Прокручено' })),
    captureScreenshot: vi.fn(async () => ({
      url: currentInspection.url,
      dataUrl: 'data:image/png;base64,ZmFrZQ==',
    })),
    getTabs: vi.fn(() => [{ id: 'tab_1', title: currentInspection.title, url: currentInspection.url, active: true, loading: false, isMesh: true }]),
    switchTab: vi.fn(() => true),
    createTab: vi.fn((url?: string) => ({ id: 'tab_2', title: '', url: url ?? 'https://school.mos.ru', active: true, loading: false, isMesh: true })),
    closeTab: vi.fn(),
    goBack: vi.fn(async () => {}),
    goForward: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    clearAiOverlay: vi.fn(async () => {}),
    syncMeshSnapshot: vi.fn(async (prev: MeshSnapshot) => ({
      ...prev,
      connected: true,
      accountName: 'Иван Петров',
      className: '9-А',
      schoolName: 'ГБОУ Школа № 100',
      lastSyncedAt: '2026-12-03T08:00:00.000Z',
      schedule: [
        {
          id: 'sched_1',
          date: '2026-12-03',
          lessonNumber: 1,
          startTime: '08:30',
          endTime: '09:15',
          subject: 'Алгебра',
          room: '304',
          teacher: 'Соколова Е.',
          topic: 'Уравнения',
          homeworkSummary: '№ 261',
          sourceUrl: 'https://school.mos.ru/diary/schedules/day',
        },
      ],
    })),
    launchMaterial: vi.fn(async () => ({
      ok: true,
      url: 'https://uchebnik.mos.ru/exam/challenge/10000001',
    })),
  } as unknown as BrowserManager;
}

describe('BrowserSubagent & Coordinator', () => {
  it('enforces safe-mode submit block and collects verified HOST_FACTS in runBrowserSubagent', async () => {
    const inspection = createMockInspection();
    const browser = createMockBrowser(inspection);
    const blockedReasons: string[] = [];

    let turn = 0;
    const client = {
      chatCompletion: vi.fn(async (_opts: ChatCompletionOptions) => {
        turn++;
        if (turn === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'call_1', type: 'function' as const, function: { name: 'inspectPage', arguments: '{}' } }],
          };
        }
        if (turn === 2) {
          return {
            content: '',
            toolCalls: [
              { id: 'call_2', type: 'function' as const, function: { name: 'type', arguments: JSON.stringify({ elementIndex: 0, text: '3' }) } },
              { id: 'call_3', type: 'function' as const, function: { name: 'click', arguments: JSON.stringify({ elementIndex: 1, description: 'Отправить' }) } },
            ],
          };
        }
        return {
          content: 'Ответ x = 3 введён в поле, отправка остановлена в Безопасном режиме.',
          toolCalls: [],
        };
      }),
    } as unknown as PlusVibeClient;

    const controller = new AbortController();
    const res = await runBrowserSubagent({
      goal: 'Впиши ответ 3 и отправь',
      client,
      browser,
      apiKey: 'sk-pv-test',
      getSettings: () => ({ ...DEFAULT_SETTINGS, mode: 'safe' }),
      waitIfPaused: async () => {},
      signal: controller.signal,
      onProgress: () => {},
      onEvent: () => {},
      onPolicyBlocked: (reason) => blockedReasons.push(reason),
      onScreenshot: () => {},
      onActiveSite: () => {},
    });

    expect(res.stoppedForUser).toBe(false);
    expect(res.hostFacts.visitedDomains).toEqual(['uchebnik.mos.ru']);
    expect(res.hostFacts.blockedByPolicy.length).toBeGreaterThan(0);
    expect(blockedReasons.length).toBe(res.hostFacts.blockedByPolicy.length);
    expect(browser.typeText).toHaveBeenCalledTimes(1);
    expect(browser.clickElement).not.toHaveBeenCalled();
  });

  it('stops immediately with waitingUserReason when page shows auth wall or CAPTCHA', async () => {
    const browser = createMockBrowser(
      createMockInspection({
        url: 'https://login.mos.ru/sps/login/methods/password',
        domain: 'login.mos.ru',
        hasAuthWall: true,
      })
    );

    const client = {
      chatCompletion: vi.fn(async () => ({ content: 'should not run', toolCalls: [] })),
    } as unknown as PlusVibeClient;

    const res = await runBrowserSubagent({
      goal: 'Открой дневник МЭШ',
      startUrl: 'https://login.mos.ru/sps/login/methods/password',
      client,
      browser,
      apiKey: 'sk-pv-test',
      getSettings: () => DEFAULT_SETTINGS,
      waitIfPaused: async () => {},
      signal: new AbortController().signal,
      onProgress: () => {},
      onEvent: () => {},
      onPolicyBlocked: () => {},
      onScreenshot: () => {},
      onActiveSite: () => {},
    });

    expect(res.stoppedForUser).toBe(true);
    expect(res.hostFacts.waitingUserReason).toContain('вход');
    expect(res.hostFacts.visitedDomains).toEqual(['login.mos.ru']);
    expect(client.chatCompletion).not.toHaveBeenCalled();
  });

  it('delegates browser task from AgentOrchestrator to invoke_browser_subagent and records browser-subagent attachment', async () => {
    const messages: ChatMessage[] = [];
    let snapshot: MeshSnapshot = {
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
    const db = {
      getSettings: () => DEFAULT_SETTINGS,
      getMeshSnapshot: () => snapshot,
      saveMeshSnapshot: (next: MeshSnapshot) => {
        snapshot = next;
        return snapshot;
      },
      listAutomations: () => [],
      getChat: (id: string) => ({
        id,
        title: 'Тестовый чат',
        pinned: false,
        lastActivityAt: '2026-12-03T08:00:00.000Z',
        createdAt: '2026-12-03T08:00:00.000Z',
      }),
      renameChat: () => {},
      addMessage: (msg: ChatMessage) => {
        messages.push(msg);
      },
      updateMessage: (id: string, content: string, attachments?: ChatMessage['attachments']) => {
        const target = messages.find((m) => m.id === id);
        if (target) {
          target.content = content;
          target.attachments = attachments;
        }
      },
      listMessages: () => messages,
      createAgentRun: () => {},
      updateAgentRun: () => {},
      addAgentEvent: () => {},
    } as unknown as LocalDatabase;

    const browser = createMockBrowser(createMockInspection());
    const states: AgentRunState[] = [];

    let coordinatorTurn = 0;
    let subagentTurn = 0;
    const client = {
      chatCompletion: vi.fn(async (opts: ChatCompletionOptions) => {
        const isSubagent = (opts.tools ?? []).some((t) => t.function.name === 'inspectPage');
        if (!isSubagent) {
          coordinatorTurn++;
          if (coordinatorTurn === 1) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'coord_1',
                  type: 'function' as const,
                  function: {
                    name: 'get_mesh_diary_data',
                    arguments: JSON.stringify({ scope: 'schedule', refresh: true }),
                  },
                },
              ],
            };
          }
          if (coordinatorTurn === 2) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'coord_2',
                  type: 'function' as const,
                  function: {
                    name: 'invoke_browser_subagent',
                    arguments: JSON.stringify({
                      goal: 'Открой страницу и сделай скриншот',
                      startUrl: 'https://uchebnik.mos.ru/exam/challenge/10000001',
                    }),
                  },
                },
              ],
            };
          }
          return {
            content: 'Расписание загружено и браузерный субагент проверил ЦДЗ по алгебре.',
            toolCalls: [],
          };
        }

        subagentTurn++;
        if (subagentTurn === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'sub_1', type: 'function' as const, function: { name: 'screenshot', arguments: '{}' } }],
          };
        }
        return {
          content: 'Страница ЦДЗ открыта, скриншот выполнен.',
          toolCalls: [],
        };
      }),
    } as unknown as PlusVibeClient;

    const orchestrator = new AgentOrchestrator({
      db,
      secrets: { getApiKey: () => 'sk-pv-test' } as unknown as SecretsService,
      client,
      browser,
      notifications: { notify: vi.fn() } as unknown as NotificationService,
      listeners: {
        onStateChange: (s) => states.push(s),
        onChatStream: () => {},
        onChatUpdated: () => {},
        onAutomationsUpdated: () => {},
      },
    });

    const result = await orchestrator.handleUserCommand('chat_1', 'Обнови расписание и проверь ЦДЗ в браузере');
    expect(result.ok).toBe(true);
    expect(states.some((s) => Boolean(s.activeSubagent))).toBe(true);
    expect(states[states.length - 1]?.activeSubagent).toBeNull();
    expect(states[states.length - 1]?.status).toBe('completed');

    const assistantMsg = messages.find((m) => m.role === 'assistant');
    expect(assistantMsg?.content).toContain('браузерный субагент');
    const subAttachment = assistantMsg?.attachments?.find((a) => a.type === 'browser-subagent');
    expect(subAttachment).toBeDefined();
    expect(subAttachment?.hostFacts?.visitedDomains).toContain('uchebnik.mos.ru');
    expect(subAttachment?.dataUrl).toBe('data:image/png;base64,ZmFrZQ==');
  });

  it('runs beyond 14 steps without arbitrary limit and handles unavailable screenshot gracefully', async () => {
    const browser = createMockBrowser(createMockInspection());
    (browser.captureScreenshot as ReturnType<typeof vi.fn>).mockResolvedValue({
      dataUrl: '',
      url: 'https://uchebnik.mos.ru/exam/challenge/10000001',
      unavailableReason: 'Встроенный браузер сейчас скрыт или свёрнут.',
    });

    let turn = 0;
    const client = {
      chatCompletion: vi.fn(async () => {
        turn++;
        if (turn === 1) {
          return {
            content: '',
            toolCalls: [{ id: 's_1', type: 'function' as const, function: { name: 'screenshot', arguments: '{}' } }],
          };
        }
        if (turn <= 17) {
          return {
            content: '',
            toolCalls: [{ id: `s_${turn}`, type: 'function' as const, function: { name: 'inspectPage', arguments: '{}' } }],
          };
        }
        return {
          content: 'Все 17 шагов выполнены полностью без лимита.',
          toolCalls: [],
        };
      }),
    } as unknown as PlusVibeClient;

    const res = await runBrowserSubagent({
      goal: 'Длинный тест без лимита шагов',
      client,
      browser,
      apiKey: 'sk-pv-test',
      getSettings: () => DEFAULT_SETTINGS,
      waitIfPaused: async () => {},
      signal: new AbortController().signal,
      onProgress: () => {},
      onEvent: () => {},
      onPolicyBlocked: () => {},
      onScreenshot: () => {},
      onActiveSite: () => {},
    });

    expect(res.hostFacts.stepsCount).toBe(18);
    expect(res.outcome).toContain('без лимита');
    expect(browser.clearAiOverlay).toHaveBeenCalled();
  });

  it('catches single browser tool exceptions and lets subagent recover without crashing', async () => {
    const browser = createMockBrowser(createMockInspection());
    (browser.typeText as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('Script failed to execute, this normally means an error was thrown.')
    );

    const seenToolResults: string[] = [];
    let turn = 0;
    const client = {
      chatCompletion: vi.fn(async (opts: ChatCompletionOptions) => {
        turn++;
        const lastMsg = opts.messages[opts.messages.length - 1];
        if (lastMsg?.role === 'tool' && typeof lastMsg.content === 'string') {
          seenToolResults.push(lastMsg.content);
        }
        if (turn === 1) {
          return {
            content: '',
            toolCalls: [
              { id: 't_1', type: 'function' as const, function: { name: 'type', arguments: JSON.stringify({ elementIndex: 0, text: '0.2' }) } },
            ],
          };
        }
        return {
          content: 'Повторный шаг после ошибки инструмента выполнен.',
          toolCalls: [],
        };
      }),
    } as unknown as PlusVibeClient;

    const res = await runBrowserSubagent({
      goal: 'Ввести 0.2 и восстановиться при ошибке',
      client,
      browser,
      apiKey: 'sk-pv-test',
      getSettings: () => DEFAULT_SETTINGS,
      waitIfPaused: async () => {},
      signal: new AbortController().signal,
      onProgress: () => {},
      onEvent: () => {},
      onPolicyBlocked: () => {},
      onScreenshot: () => {},
      onActiveSite: () => {},
    });

    expect(seenToolResults.some((c) => c.includes('"ok":false') && c.includes('Script failed to execute'))).toBe(true);
    expect(res.outcome).toContain('Повторный шаг');
  });
});
