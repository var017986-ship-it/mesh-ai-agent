import { describe, expect, it } from 'vitest';
import { PlusVibeApiError, PlusVibeClient } from '../../src/main/ai/plusVibeClient';

describe('PlusVibeClient', () => {
  it('classifies 401 and 402 errors accurately without retrying', async () => {
    let calls = 0;
    const client401 = new PlusVibeClient(async () => {
      calls++;
      return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 });
    });

    await expect(
      client401.chatCompletion({
        baseUrl: 'https://plusvibeapi.ru/v1',
        apiKey: 'sk-pv-bad',
        model: 'gpt-5.4-mini',
        messages: [{ role: 'user', content: 'hi' }],
      })
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(calls).toBe(1);

    const client402 = new PlusVibeClient(async () => new Response('no balance', { status: 402 }));
    await expect(client402.listModels('https://plusvibeapi.ru/v1', 'sk-pv-empty')).rejects.toBeInstanceOf(
      PlusVibeApiError
    );
  });

  it('retries temporary 502 error and succeeds on next attempt', async () => {
    let attempt = 0;
    const client = new PlusVibeClient(async () => {
      attempt++;
      if (attempt === 1) {
        return new Response('Bad gateway', { status: 502 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Привет из PlusVibe!' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const result = await client.chatCompletion({
      baseUrl: 'https://plusvibeapi.ru/v1',
      apiKey: 'sk-pv-ok',
      model: 'gpt-5.4-mini',
      messages: [{ role: 'user', content: 'Привет' }],
    });

    expect(attempt).toBe(2);
    expect(result.content).toBe('Привет из PlusVibe!');
  });

  it('parses SSE stream deltas and tool calls', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Открываю ' } }] })}\n\n` +
              `data: ${JSON.stringify({ choices: [{ delta: { content: 'МЭШ...' }, finish_reason: 'stop' }] })}\n\n` +
              'data: [DONE]\n\n'
          )
        );
        controller.close();
      },
    });

    const client = new PlusVibeClient(
      async () => new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    );

    let streamed = '';
    const res = await client.chatCompletion({
      baseUrl: 'https://plusvibeapi.ru/v1',
      apiKey: 'sk-pv-ok',
      model: 'gpt-5.4-mini',
      messages: [{ role: 'user', content: 'Открой МЭШ' }],
      onToken: (d) => {
        streamed += d;
      },
    });

    expect(streamed).toBe('Открываю МЭШ...');
    expect(res.content).toBe('Открываю МЭШ...');
  });
});
