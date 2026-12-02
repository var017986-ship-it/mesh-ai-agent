import type {
  ActiveSubagentState,
  AgentEventKind,
  AppSettings,
  BrowserSubagentHostFacts,
  PageInspection,
} from '../../shared/types';
import { browserToolCallSchema } from '../../shared/schemas';
import { sanitizeUrlForLog } from '../../shared/redact';
import type { BrowserManager } from '../browser/browserManager';
import { isBlockedRawApiUrl, isMeshIntermediateLaunchUrl } from '../mesh/meshApiClient';
import { evaluatePolicy } from '../policy/policyEngine';
import {
  PlusVibeApiError,
  PlusVibeClient,
  type OpenAiMessage,
  type OpenAiToolDefinition,
} from './plusVibeClient';

export const BROWSER_SUBAGENT_TOOLS: OpenAiToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'navigate',
      description: 'Открыть веб-страницу по URL во встроенном браузере (например school.mos.ru или uchebnik.mos.ru).',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Полный URL сайта (https://...)' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspectPage',
      description: 'Прочитать видимый текст, заголовок и список интерактивных элементов (с elementIndex) текущей страницы.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'click',
      description: 'Нажать элемент на текущей странице по elementIndex из последнего inspectPage.',
      parameters: {
        type: 'object',
        properties: {
          elementIndex: { type: 'integer', description: 'Индекс элемента из inspectPage' },
          description: { type: 'string', description: 'Краткое описание кнопки/ссылки' },
        },
        required: ['elementIndex'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'type',
      description: 'Ввести текст в текстовое поле по elementIndex из inspectPage.',
      parameters: {
        type: 'object',
        properties: {
          elementIndex: { type: 'integer', description: 'Индекс поля ввода из inspectPage' },
          text: { type: 'string', description: 'Текст для ввода' },
          clearFirst: { type: 'boolean', description: 'Очистить поле перед вводом (по умолчанию true)' },
        },
        required: ['elementIndex', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scroll',
      description: 'Прокрутить страницу вверх, вниз, в начало или в конец.',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] },
          amount: { type: 'integer' },
        },
        required: ['direction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'screenshot',
      description: 'Сделать скриншот текущей страницы браузера для визуального анализа.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listTabs',
      description: 'Получить список открытых вкладок встроенного браузера.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'switchTab',
      description: 'Переключиться на вкладку по tabId.',
      parameters: {
        type: 'object',
        properties: { tabId: { type: 'string' } },
        required: ['tabId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'newTab',
      description: 'Открыть новую вкладку с указанным URL.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'back',
      description: 'Перейти на предыдущую страницу в истории вкладки.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reload',
      description: 'Перезагрузить текущую страницу.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'wait',
      description: 'Подождать загрузку динамического контента (от 200 до 10000 мс).',
      parameters: {
        type: 'object',
        properties: { ms: { type: 'integer' } },
        required: ['ms'],
      },
    },
  },
];

export interface BrowserSubagentInput {
  goal: string;
  startUrl?: string;
  client: PlusVibeClient;
  browser: BrowserManager;
  apiKey: string;
  getSettings: () => AppSettings;
  waitIfPaused: (signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  onProgress: (state: ActiveSubagentState) => void;
  onEvent: (kind: AgentEventKind, summary: string, meta?: { tool?: string; site?: string }) => void;
  onPolicyBlocked: (reason: string, url?: string, requiresUserAction?: boolean) => void;
  onScreenshot: (dataUrl: string, url?: string) => void;
  onActiveSite: (domain: string | null) => void;
}

export interface BrowserSubagentResult {
  outcome: string;
  hostFacts: BrowserSubagentHostFacts;
  stoppedForUser: boolean;
}

export function describeBrowserToolCall(call: ReturnType<typeof browserToolCallSchema.parse>): string {
  switch (call.tool) {
    case 'navigate':
      return `Открываю ${sanitizeUrlForLog(call.url)}`;
    case 'inspectPage':
      return 'Изучаю элементы и текст текущей страницы';
    case 'click':
      return call.description ? `Нажимаю: ${call.description}` : `Нажимаю элемент #${call.elementIndex ?? '?'}`;
    case 'type':
      return `Ввожу текст в поле #${call.elementIndex ?? '?'}`;
    case 'scroll':
      return `Прокручиваю страницу (${call.direction})`;
    case 'screenshot':
      return 'Делаю снимок страницы';
    case 'listTabs':
      return 'Проверяю открытые вкладки';
    case 'switchTab':
      return `Переключаюсь на вкладку ${call.tabId}`;
    case 'newTab':
      return `Открываю новую вкладку ${call.url ? sanitizeUrlForLog(call.url) : ''}`.trim();
    case 'closeTab':
      return `Закрываю вкладку ${call.tabId}`;
    case 'back':
      return 'Возвращаюсь назад';
    case 'forward':
      return 'Перехожу вперёд';
    case 'reload':
      return 'Обновляю страницу';
    case 'wait':
      return `Ожидаю загрузку (${call.ms} мс)`;
  }
}

function detectApiErrorHint(inspection: PageInspection): string | undefined {
  const txt = (inspection.visibleText || '').trim();
  const hasExplicitError =
    /authentication_error|"not authorized"|"status"\s*:\s*401|access denied|данный материал недоступен/i.test(txt) ||
    (txt.length < 220 && /^unauthorized$/i.test(txt)) ||
    isBlockedRawApiUrl(inspection.url);
  if (hasExplicitError) {
    return 'Страница вернула ошибку доступа (401/403 или служебный API). Если в дневнике есть кнопка «Перейти» на карточке задания — вернись на school.mos.ru/diary/homeworks и запусти тест оттуда, либо дождись загрузки. Если ошибка повторяется, честно сообщи пользователю.';
  }
  if (isMeshIntermediateLaunchUrl(inspection.url)) {
    return 'Страница сейчас проходит автоматический редирект авторизации МЭШ (launcher/OAuth/CMS). Вызови wait(3000) и снова inspectPage — скоро откроется сам тест.';
  }
  return undefined;
}

function formatSafePageLocation(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return sanitizeUrlForLog(rawUrl);
  }
}

async function executeSingleBrowserTool(
  browser: BrowserManager,
  call: ReturnType<typeof browserToolCallSchema.parse>
): Promise<{
  summary: string;
  payload: unknown;
  inspection?: PageInspection;
  screenshotDataUrl?: string;
}> {
  switch (call.tool) {
    case 'navigate': {
      if (isBlockedRawApiUrl(call.url)) {
        return {
          summary: 'Пропущен прямой переход на служебный CMS/API URL (нужен запуск через school.mos.ru)',
          payload: {
            ok: false,
            error:
              'Прямое открытие служебного CMS/API URL вызывает 401 Not authorized. Откройте https://school.mos.ru/diary/homeworks и нажмите кнопку запуска задания («Перейти» / «Выполнить») в дневнике.',
          },
        };
      }
      const res = await browser.navigate(call.url);
      await new Promise((r) => setTimeout(r, 800));
      const inspection = await browser.inspectPage();
      const apiErrorHint = detectApiErrorHint(inspection);
      return {
        summary: res.ok ? `Открыта страница ${inspection.domain}` : res.error ?? 'Ошибка перехода',
        payload: {
          ok: res.ok,
          url: inspection.url,
          title: inspection.title,
          hasCaptcha: inspection.hasCaptcha,
          hasAuthWall: inspection.hasAuthWall,
          hasSmsOr2FA: inspection.hasSmsOr2FA,
          apiErrorHint,
          previewText: inspection.visibleText.slice(0, 1400),
        },
        inspection,
      };
    }
    case 'inspectPage': {
      const inspection = await browser.inspectPage();
      const apiErrorHint = detectApiErrorHint(inspection);
      return {
        summary: `Прочитана страница ${inspection.domain} (${inspection.elements.length} элементов)`,
        payload: {
          url: inspection.url,
          title: inspection.title,
          domain: inspection.domain,
          hasCaptcha: inspection.hasCaptcha,
          hasAuthWall: inspection.hasAuthWall,
          hasSmsOr2FA: inspection.hasSmsOr2FA,
          isAssessmentPage: inspection.isAssessmentPage,
          apiErrorHint,
          visibleText: inspection.visibleText.slice(0, 5000),
          elements: inspection.elements.slice(0, 60).map((e) => ({
            index: e.index,
            tag: e.tag,
            type: e.type,
            text: e.text,
            placeholder: e.placeholder,
            ariaLabel: e.ariaLabel,
            isSubmitLike: e.isSubmitLike,
          })),
        },
        inspection,
      };
    }
    case 'click': {
      const res = await browser.clickElement(call.elementIndex, call.selector);
      await new Promise((r) => setTimeout(r, 900));
      return { summary: res.detail, payload: res };
    }
    case 'type': {
      const res = await browser.typeText(call.text, call.elementIndex, call.selector, call.clearFirst ?? true);
      return { summary: res.detail, payload: res };
    }
    case 'scroll': {
      const res = await browser.scrollPage(call.direction, call.amount);
      return { summary: res.detail, payload: res };
    }
    case 'screenshot': {
      const shot = await browser.captureScreenshot();
      if (!shot.dataUrl) {
        return {
          summary: shot.unavailableReason ?? 'Скриншот недоступен при скрытом окне браузера',
          payload: {
            ok: false,
            url: shot.url,
            captured: false,
            error: shot.unavailableReason ?? 'Скриншот недоступен — прочитай страницу через inspectPage.',
          },
        };
      }
      return {
        summary: `Скриншот получен (${sanitizeUrlForLog(shot.url)})`,
        payload: { ok: true, url: shot.url, captured: true },
        screenshotDataUrl: shot.dataUrl,
      };
    }
    case 'listTabs': {
      const tabs = browser.getTabs();
      return {
        summary: `Вкладок открыто: ${tabs.length}`,
        payload: { tabs },
      };
    }
    case 'switchTab': {
      const ok = browser.switchTab(call.tabId);
      return { summary: ok ? 'Вкладка переключена' : 'Вкладка не найдена', payload: { ok } };
    }
    case 'newTab': {
      const tab = browser.createTab(call.url, true);
      return { summary: `Открыта вкладка ${tab.url}`, payload: { tab } };
    }
    case 'closeTab': {
      browser.closeTab(call.tabId);
      return { summary: 'Вкладка закрыта', payload: { ok: true } };
    }
    case 'back': {
      await browser.goBack();
      return { summary: 'Переход назад', payload: { ok: true } };
    }
    case 'forward': {
      await browser.goForward();
      return { summary: 'Переход вперёд', payload: { ok: true } };
    }
    case 'reload': {
      await browser.reload();
      return { summary: 'Страница обновлена', payload: { ok: true } };
    }
    case 'wait': {
      await new Promise((r) => setTimeout(r, call.ms));
      return { summary: `Ожидание ${call.ms} мс завершено`, payload: { ok: true } };
    }
  }
}

export async function runBrowserSubagent(input: BrowserSubagentInput): Promise<BrowserSubagentResult> {
  const settings = input.getSettings();
  const visitedDomains = new Set<string>();
  const visitedUrls = new Set<string>();
  const blockedByPolicy: string[] = [];
  let latestScreenshot: string | null = null;
  let waitingUserReason: string | null = null;
  let latestInspection: PageInspection | undefined;
  let stepsCount = 0;

  const updateProgress = (currentAction: string) => {
    input.onProgress({
      goal: input.goal,
      currentAction,
      visitedDomains: Array.from(visitedDomains),
      stepCount: stepsCount,
    });
  };

  if (input.startUrl) {
    updateProgress(`Открываю стартовый адрес ${sanitizeUrlForLog(input.startUrl)}`);
    const navRes = await input.browser.navigate(input.startUrl);
    await new Promise((r) => setTimeout(r, 800));
    latestInspection = await input.browser.inspectPage();
    if (latestInspection.domain) {
      visitedDomains.add(latestInspection.domain);
      input.onActiveSite(latestInspection.domain);
    }
    if (latestInspection.url) {
      visitedUrls.add(sanitizeUrlForLog(latestInspection.url));
    }
    input.onEvent('tool-result', navRes.ok ? `Субагент открыл ${latestInspection.domain || input.startUrl}` : navRes.error ?? 'Ошибка перехода', {
      tool: 'navigate',
      site: latestInspection.domain,
    });
    if (latestInspection.hasCaptcha || latestInspection.hasSmsOr2FA || latestInspection.hasAuthWall) {
      waitingUserReason = latestInspection.hasCaptcha
        ? 'На странице появилась CAPTCHA. Пройдите её вручную во встроенном браузере.'
        : latestInspection.hasSmsOr2FA
          ? 'Требуется ввод SMS-кода или 2FA. Выполните подтверждение вручную во встроенном браузере.'
          : 'Требуется вход в аккаунт. Авторизуйтесь вручную во встроенном браузере.';
      return {
        outcome: waitingUserReason,
        stoppedForUser: true,
        hostFacts: {
          visitedDomains: Array.from(visitedDomains),
          visitedUrls: Array.from(visitedUrls),
          latestScreenshot,
          blockedByPolicy,
          waitingUserReason,
          stepsCount: 0,
        },
      };
    }
  } else {
    latestInspection = await input.browser.inspectPage();
    if (latestInspection.domain) {
      visitedDomains.add(latestInspection.domain);
    }
    if (latestInspection.url) {
      visitedUrls.add(sanitizeUrlForLog(latestInspection.url));
    }
  }

  const modeLabel =
    settings.mode === 'safe'
      ? 'Проверка (безопасный режим: НЕ нажимать Отправить / Завершить / Сдать)'
      : settings.autonomousPermissions.allowAutoSubmit
        ? 'Автономный (автоотправка разрешена)'
        : 'Автономный (без автоотправки)';

  const subagentSystemPrompt = [
    'Ты — изолированный браузерный субагент в приложении MESH AI Agent.',
    'У тебя нет доступа к терминалу, файлам на ПК или секретам пользователя — ты работаешь ТОЛЬКО со встроенным браузером через свои инструменты.',
    `Текущий режим безопасности: ${modeLabel}.`,
    'Правила работы:',
    '1. Перед кликами и вводом текста обязательно вызови inspectPage, чтобы увидеть актуальный DOM и elementIndex.',
    '2. Если на странице есть форма входа (логин/пароль), SMS-код, 2FA или CAPTCHA — НЕ пытайся их обходить или гадать. Немедленно остановись и опиши, что требуется от пользователя.',
    '3. Для визуальных вопросов, графиков, схем или формул делай screenshot — изображение попадёт прямо к тебе на анализ.',
    '4. В режиме Проверка никогда не нажимай кнопки финальной отправки ("Отправить", "Сдать", "Завершить тест"). Остановись перед финальной отправкой и верни отчёт координатору.',
    '5. Когда задача выполнена (или заблокирована/требует человека), верни чёткий, честный и лаконичный отчёт без выдумок: что именно было открыто, какие действия сделаны и каков итоговый статус.',
    '6. Для математических тестов (01math / MathQuill) передавай в type именно поля ввода ответа (textbox / math-input / input) — дроби вводи через "/" (например 1/5), десятичные через "." или ","; НЕ вызывай type на кнопках (<button>). При необходимости нажимай кнопки виртуальной клавиатуры через click.',
  ].join('\n');

  let startApiHint = latestInspection ? detectApiErrorHint(latestInspection) : undefined;
  if (startApiHint) {
    updateProgress('Восстанавливаю переход: открываю Дневник МЭШ (Задания)...');
    await input.browser.navigate('https://school.mos.ru/diary/homeworks');
    await new Promise((r) => setTimeout(r, 900));
    latestInspection = await input.browser.inspectPage();
    if (latestInspection.domain) {
      visitedDomains.add(latestInspection.domain);
      input.onActiveSite(latestInspection.domain);
    }
    if (latestInspection.url) {
      visitedUrls.add(sanitizeUrlForLog(latestInspection.url));
    }
    startApiHint = detectApiErrorHint(latestInspection);
  }
  const startContext = latestInspection?.url
    ? `\nТекущая открытая вкладка: ${latestInspection.title || 'без названия'} (${formatSafePageLocation(latestInspection.url)}).${
        startApiHint ? `\nВНИМАНИЕ: ${startApiHint}` : ''
      }`
    : '';

  const messages: OpenAiMessage[] = [
    { role: 'system', content: subagentSystemPrompt },
    {
      role: 'user',
      content: `Задание для браузерного субагента:\n${input.goal}${startContext}`,
    },
  ];

  let outcome = '';

  try {
  for (let step = 0; ; step++) {
    await input.waitIfPaused(input.signal);
    if (input.signal.aborted) {
      throw new PlusVibeApiError('ABORTED', 'Операция браузерного субагента остановлена пользователем.');
    }

    stepsCount = step + 1;
    updateProgress(`Думаю над следующим шагом (шаг ${stepsCount})...`);

    const result = await input.client.chatCompletion({
      baseUrl: settings.api.baseUrl,
      apiKey: input.apiKey,
      model: settings.api.model,
      reasoningEffort: settings.api.reasoningEffort,
      messages,
      tools: BROWSER_SUBAGENT_TOOLS,
      timeoutMs: 45000,
      signal: input.signal,
    });

    if (result.toolCalls.length === 0) {
      outcome = result.content.trim() || 'Браузерный субагент завершил работу.';
      break;
    }

    messages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    });

    const turnScreenshots: Array<{ url?: string; dataUrl: string }> = [];

    for (const tc of result.toolCalls) {
      await input.waitIfPaused(input.signal);
      const toolName = tc.function.name;
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      const validated = browserToolCallSchema.safeParse({ tool: toolName, ...parsedArgs });
      if (!validated.success) {
        const errMsg = `Субагент передал некорректные параметры для ${toolName}`;
        input.onEvent('error', errMsg, { tool: toolName });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({ ok: false, error: errMsg }),
        });
        continue;
      }

      const call = validated.data;
      const actionDescription = describeBrowserToolCall(call);
      updateProgress(actionDescription);
      input.onEvent('tool-start', `[Субагент] ${actionDescription}`, {
        tool: call.tool,
        site: latestInspection?.domain,
      });

      let targetEl = undefined;
      if (call.tool === 'click' || call.tool === 'type') {
        try {
          targetEl = await input.browser.getElementMeta(call.elementIndex, call.selector);
        } catch {
          targetEl = undefined;
        }
      }

      const currentSettings = input.getSettings();
      const decision = evaluatePolicy({
        settings: currentSettings,
        toolCall: call,
        currentPage: latestInspection,
        targetElement: targetEl,
      });

      if (!decision.allowed) {
        const reason = decision.reason ?? 'Действие заблокировано политикой безопасности.';
        blockedByPolicy.push(reason);
        input.onEvent('policy-block', `[Субагент] ${reason}`, {
          tool: call.tool,
          site: latestInspection?.domain,
        });
        input.onPolicyBlocked(reason, latestInspection?.url, decision.requiresUserAction);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({
            ok: false,
            blockedByPolicy: true,
            category: decision.category,
            reason,
          }),
        });
        continue;
      }

      let toolOutcome: Awaited<ReturnType<typeof executeSingleBrowserTool>>;
      try {
        toolOutcome = await executeSingleBrowserTool(input.browser, call);
      } catch (toolErr) {
        const errMsg = toolErr instanceof Error ? toolErr.message : String(toolErr);
        toolOutcome = {
          summary: `Ошибка инструмента ${call.tool}: ${errMsg.slice(0, 140)}`,
          payload: { ok: false, error: errMsg },
        };
      }
      if (toolOutcome.inspection) {
        latestInspection = toolOutcome.inspection;
        if (latestInspection.domain) {
          visitedDomains.add(latestInspection.domain);
          input.onActiveSite(latestInspection.domain);
        }
        if (latestInspection.url) {
          visitedUrls.add(sanitizeUrlForLog(latestInspection.url));
        }
      }

      if (toolOutcome.screenshotDataUrl) {
        latestScreenshot = toolOutcome.screenshotDataUrl;
        turnScreenshots.push({
          url: latestInspection?.url,
          dataUrl: toolOutcome.screenshotDataUrl,
        });
        input.onScreenshot(toolOutcome.screenshotDataUrl, latestInspection?.url);
      }

      input.onEvent('tool-result', `[Субагент] ${toolOutcome.summary}`, {
        tool: call.tool,
        site: latestInspection?.domain,
      });

      if (
        latestInspection &&
        (latestInspection.hasCaptcha || latestInspection.hasSmsOr2FA || latestInspection.hasAuthWall)
      ) {
        waitingUserReason = latestInspection.hasCaptcha
          ? 'На странице появилась CAPTCHA. Пройдите её вручную во встроенном браузере.'
          : latestInspection.hasSmsOr2FA
            ? 'Требуется ввод SMS-кода или 2FA. Выполните подтверждение вручную во встроенном браузере.'
            : 'Требуется вход в аккаунт. Авторизуйтесь вручную во встроенном браузере.';

        return {
          outcome: waitingUserReason,
          stoppedForUser: true,
          hostFacts: {
            visitedDomains: Array.from(visitedDomains),
            visitedUrls: Array.from(visitedUrls),
            latestScreenshot,
            blockedByPolicy,
            waitingUserReason,
            stepsCount,
          },
        };
      }

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: toolName,
        content: JSON.stringify(toolOutcome.payload),
      });
    }

    if (turnScreenshots.length > 0) {
      const latestShot = turnScreenshots[turnScreenshots.length - 1];
      messages.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Скриншот текущей страницы${latestShot.url ? ` (${sanitizeUrlForLog(latestShot.url)})` : ''}. Проанализируй изображение и продолжи или заверши отчёт.`,
          },
          {
            type: 'image_url',
            image_url: { url: latestShot.dataUrl, detail: 'high' },
          },
        ],
      });
    }
  }

  if (!outcome) {
    outcome = 'Браузерный субагент завершил работу.';
  }

  return {
    outcome,
    stoppedForUser: false,
    hostFacts: {
      visitedDomains: Array.from(visitedDomains),
      visitedUrls: Array.from(visitedUrls),
      latestScreenshot,
      blockedByPolicy,
      waitingUserReason,
      stepsCount,
    },
  };
  } finally {
    await input.browser.clearAiOverlay?.();
  }
}
