import type { ModelInfo } from '../../shared/types';

export type PlusVibeErrorCode =
  | 'NO_KEY'
  | 'UNAUTHORIZED'
  | 'INSUFFICIENT_BALANCE'
  | 'FORBIDDEN'
  | 'RATE_LIMIT'
  | 'SERVER_ERROR'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'ABORTED'
  | 'BAD_RESPONSE';

export class PlusVibeApiError extends Error {
  readonly code: PlusVibeErrorCode;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(code: PlusVibeErrorCode, message: string, status?: number, retryable = false) {
    super(message);
    this.name = 'PlusVibeApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | OpenAiContentPart[] | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ChatCompletionOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: OpenAiMessage[];
  tools?: OpenAiToolDefinition[];
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
  timeoutMs?: number;
}

export interface ChatCompletionResult {
  content: string;
  toolCalls: OpenAiToolCall[];
  finishReason: string | null;
}

export interface FetchLike {
  (input: string, init?: RequestInit): Promise<Response>;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function classifyHttpError(status: number, rawBody: string): PlusVibeApiError {
  let detail = '';
  try {
    const parsed = JSON.parse(rawBody) as { error?: { message?: string }; message?: string };
    detail = parsed?.error?.message ?? parsed?.message ?? '';
  } catch {
    detail = rawBody.slice(0, 180);
  }

  if (status === 401) {
    return new PlusVibeApiError(
      'UNAUTHORIZED',
      'Неверный API-ключ PlusVibeAPI (401). Проверьте или замените ключ в Настройках.',
      status,
      false
    );
  }
  if (status === 402) {
    return new PlusVibeApiError(
      'INSUFFICIENT_BALANCE',
      'Недостаточно средств на балансе PlusVibeAPI (402). Пополните баланс в кабинете PlusVibeAPI.',
      status,
      false
    );
  }
  if (status === 403) {
    return new PlusVibeApiError(
      'FORBIDDEN',
      `Доступ к PlusVibeAPI запрещён (403). Проверьте ограничения IP или права ключа. ${detail}`.trim(),
      status,
      false
    );
  }
  if (status === 429) {
    return new PlusVibeApiError(
      'RATE_LIMIT',
      'Превышен лимит запросов PlusVibeAPI (429). Подождите немного и повторите.',
      status,
      true
    );
  }
  if (status >= 500) {
    return new PlusVibeApiError(
      'SERVER_ERROR',
      `Временная ошибка сервера PlusVibeAPI (${status}). ${detail}`.trim(),
      status,
      true
    );
  }
  return new PlusVibeApiError(
    'BAD_RESPONSE',
    `Ошибка PlusVibeAPI (${status}): ${detail || 'неизвестный ответ сервера'}`,
    status,
    false
  );
}

async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new PlusVibeApiError('ABORTED', 'Запрос отменён пользователем.'));
        },
        { once: true }
      );
    }
  });
}

export class PlusVibeClient {
  private readonly fetchImpl: FetchLike;

  constructor(fetchImpl: FetchLike = fetch) {
    this.fetchImpl = fetchImpl;
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    externalSignal?: AbortSignal
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (externalSignal?.aborted) {
        throw new PlusVibeApiError('ABORTED', 'Операция остановлена пользователем.');
      }
      if (controller.signal.aborted) {
        throw new PlusVibeApiError(
          'TIMEOUT',
          'Превышено время ожидания ответа от PlusVibeAPI.',
          undefined,
          true
        );
      }
      throw new PlusVibeApiError(
        'NETWORK',
        `Сетевая ошибка при подключении к PlusVibeAPI: ${err instanceof Error ? err.message : String(err)}`,
        undefined,
        true
      );
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async listModels(baseUrl: string, apiKey: string, signal?: AbortSignal): Promise<ModelInfo[]> {
    const url = `${normalizeBaseUrl(baseUrl)}/models`;
    const res = await this.fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      },
      15000,
      signal
    );

    if (!res.ok) {
      throw classifyHttpError(res.status, await res.text());
    }

    const json = (await res.json()) as { data?: Array<{ id: string; owned_by?: string }> };
    const items = Array.isArray(json.data) ? json.data : [];
    return items
      .filter((m) => typeof m?.id === 'string')
      .map((m) => ({ id: m.id, ownedBy: m.owned_by }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async getBalance(baseUrl: string, apiKey: string, signal?: AbortSignal): Promise<number | null> {
    const url = `${normalizeBaseUrl(baseUrl)}/balance`;
    try {
      const res = await this.fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
        },
        10000,
        signal
      );
      if (!res.ok) {
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          throw classifyHttpError(res.status, await res.text());
        }
        return null;
      }
      const data = (await res.json()) as Record<string, unknown>;
      const candidates = [data.balance, data.balance_rub, data.amount, data.rub];
      for (const c of candidates) {
        if (typeof c === 'number' && Number.isFinite(c)) return c;
        if (typeof c === 'string' && !Number.isNaN(Number(c))) return Number(c);
      }
      return null;
    } catch (err) {
      if (err instanceof PlusVibeApiError && (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN')) {
        throw err;
      }
      return null;
    }
  }

  async chatCompletion(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    const maxAttempts = 3;
    let lastError: PlusVibeApiError | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.chatCompletionOnce(options);
      } catch (err) {
        const apiErr =
          err instanceof PlusVibeApiError
            ? err
            : new PlusVibeApiError('NETWORK', err instanceof Error ? err.message : String(err), undefined, true);
        lastError = apiErr;

        if (!apiErr.retryable || attempt === maxAttempts || options.signal?.aborted) {
          throw apiErr;
        }
        const backoffMs = Math.min(4000, 600 * Math.pow(2, attempt - 1));
        await delay(backoffMs, options.signal);
      }
    }

    throw lastError ?? new PlusVibeApiError('NETWORK', 'Не удалось выполнить запрос к PlusVibeAPI.');
  }

  private async chatCompletionOnce(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    const url = `${normalizeBaseUrl(options.baseUrl)}/chat/completions`;
    const stream = Boolean(options.onToken);

    const payload: Record<string, unknown> = {
      model: options.model,
      messages: options.messages,
      stream,
    };

    if (options.tools && options.tools.length > 0) {
      payload.tools = options.tools;
      payload.tool_choice = 'auto';
    }

    if (options.reasoningEffort && options.reasoningEffort !== 'none') {
      payload.reasoning_effort = options.reasoningEffort;
    }

    const res = await this.fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      options.timeoutMs ?? 90000,
      options.signal
    );

    if (!res.ok) {
      throw classifyHttpError(res.status, await res.text());
    }

    if (!stream || !res.body) {
      const json = (await res.json()) as {
        choices?: Array<{
          message?: { content?: string | null; tool_calls?: OpenAiToolCall[] };
          finish_reason?: string | null;
        }>;
      };
      const choice = json.choices?.[0];
      const content = choice?.message?.content ?? '';
      if (content && options.onToken) {
        options.onToken(content);
      }
      return {
        content,
        toolCalls: choice?.message?.tool_calls ?? [],
        finishReason: choice?.finish_reason ?? null,
      };
    }

    return await this.consumeSseStream(res.body, options.onToken, options.signal);
  }

  private async consumeSseStream(
    body: ReadableStream<Uint8Array>,
    onToken?: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<ChatCompletionResult> {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let content = '';
    let finishReason: string | null = null;

    const toolCallsByIndex = new Map<
      number,
      { id: string; type: 'function'; function: { name: string; arguments: string } }
    >();

    try {
      while (true) {
        if (signal?.aborted) {
          throw new PlusVibeApiError('ABORTED', 'Операция остановлена пользователем.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            continue;
          }
          let parsed: {
            choices?: Array<{
              finish_reason?: string | null;
              delta?: {
                content?: string | null;
                tool_calls?: Array<{
                  index: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };
          try {
            parsed = JSON.parse(data);
          } catch {
            continue;
          }

          const choice = parsed.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) {
            finishReason = choice.finish_reason;
          }
          const delta = choice.delta;
          if (delta?.content) {
            content += delta.content;
            onToken?.(delta.content);
          }
          if (Array.isArray(delta?.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const existing = toolCallsByIndex.get(tc.index) ?? {
                id: tc.id ?? `call_${tc.index}`,
                type: 'function' as const,
                function: { name: '', arguments: '' },
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.function.name += tc.function.name;
              if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
              toolCallsByIndex.set(tc.index, existing);
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const toolCalls = Array.from(toolCallsByIndex.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v);

    return { content, toolCalls, finishReason };
  }
}
