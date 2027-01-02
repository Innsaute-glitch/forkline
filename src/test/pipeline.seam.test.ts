// Seam test: one request taken through every hand-off in plan.md §3.1, with the real modules on both
// sides of each: translate → route → buildQueryOptions/buildPrompt → run events → SSE/JSON → HTTP.
// Run at every merge by `npm run check:seams` (and by `check`). Asserts the contract, not output text.
import { describe, expect, it } from 'vitest';
import { createLogger } from '../logger.js';
import { buildServer } from '../http/server.js';
import { CHAT_PATH, adjustmentsHeader } from '../http/chat.js';
import { createRouter } from '../router/index.js';
import { buildPrompt, buildQueryOptions } from '../runner/index.js';
import { toCompletion, toSse } from '../stream/index.js';
import { translate } from '../translator/index.js';
import { ADJUSTMENT_HEADER, SSE_DONE } from '../constants.js';
import type { ChatRequest, RunEvent, StreamContext, TranslatedRequest } from '../types.js';
import { TEST_ENV, collect, fixturePath, fromArray, goldenConfig, readFixture, toolsConfig } from './helpers.js';
import { readdirSync } from 'node:fs';

const requestNames = readdirSync(fixturePath('requests'))
  .map((file) => file.replace(/\.json$/, ''))
  .filter((name) => name !== 'rejects');
const eventNames = readdirSync(fixturePath('run-events')).map((file) => file.replace(/\.json$/, ''));
const log = createLogger('silent');

function translated(name: string, config = goldenConfig()): TranslatedRequest {
  const result = translate(readFixture<ChatRequest>(`requests/${name}.json`), config);
  if (!result.ok) throw new Error(`${name} did not translate: ${result.error.message}`);
  return result.value;
}

function streamContext(): StreamContext {
  return { ...readFixture<Omit<StreamContext, 'onStopMatched' | 'onDone'>>('golden/stream-context.json'), onStopMatched: () => {}, onDone: () => {} };
}

describe('translate → route → query options', () => {
  for (const name of requestNames) {
    for (const firstMessage of ['seeded', 'plain'] as const) {
      it(`${name}, firstMessage ${firstMessage}`, async () => {
        const config = { ...goldenConfig(), firstMessage };
        const t = translated(name, config);
        const plan = await createRouter(config).route(t);
        const expectedCase = firstMessage === 'seeded' ? 'E' : t.history.length === 0 ? 'A' : 'D';
        expect(plan.case).toBe(expectedCase);

        const stored = await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId });
        const options = buildQueryOptions(t, plan, config, new AbortController(), {});
        expect(options.model).toBe(t.claudeModel);
        expect(options.tools).toEqual([]);
        expect(options).not.toHaveProperty('fallbackModel');
        expect(options.sessionStore).toBe(plan.sessionStore);
        expect(options.systemPrompt).toMatchObject({ type: 'custom', prompt: t.systemPrompt });

        const prompt = buildPrompt(t, plan);
        if (plan.case === 'A') {
          expect(options.sessionId).toBe(plan.sessionId);
          expect(options).not.toHaveProperty('resume');
        } else {
          expect(options.resume).toBe(plan.sessionId);
          expect(options).not.toHaveProperty('sessionId');
          expect(stored?.length ?? 0).toBeGreaterThan(0);
        }
        if (plan.case === 'E') {
          // The live message is the store's last entry, so the prompt stream yields nothing.
          expect(typeof prompt).not.toBe('string');
          expect(await collect(prompt as AsyncIterable<unknown>)).toEqual([]);
        }
      });
    }
  }
});

describe('run events → SSE and JSON', () => {
  for (const name of eventNames) {
    it(name, async () => {
      const events = readFixture<RunEvent[]>(`run-events/${name}.json`);
      const frames = await collect(toSse(fromArray(events), streamContext()));
      const result = await toCompletion(fromArray(events), streamContext());
      const terminal = events.at(-1)!;
      expect(frames.at(-1)).toBe(SSE_DONE);
      const streamed = frames
        .filter((frame) => frame.startsWith('data: {'))
        .map((frame) => JSON.parse(frame.slice('data: '.length)) as { choices?: { delta?: { content?: string } }[] })
        .map((chunk) => chunk.choices?.[0]?.delta?.content ?? '')
        .join('');
      const text = events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');
      expect(text.startsWith(streamed)).toBe(true);
      expect(result.ok).toBe(terminal.type === 'finished');
      if (result.ok) expect(text.startsWith(result.body.choices[0]!.message.content ?? '')).toBe(true);
      else if (terminal.type === 'error') expect(result.error.code).toBe(terminal.error.code);
    });
  }
});

describe('HTTP request through the real translator, router and stream, with a fake run', () => {
  for (const stream of [true, false]) {
    it(`edit, stream ${stream}`, async () => {
      const config = { ...goldenConfig(), firstMessage: 'seeded' as const };
      const events = readFixture<RunEvent[]>('run-events/plain-text.json');
      const seen: string[] = [];
      const app = buildServer({
        config,
        log,
        router: createRouter(config),
        run: (input) => {
          seen.push(input.plan.case);
          return fromArray(events);
        },
      });
      const request = { ...readFixture<ChatRequest>('requests/edit.json'), stream };
      const res = await app.inject({
        method: 'POST',
        url: CHAT_PATH,
        headers: { authorization: `Bearer ${TEST_ENV.FORKLINE_API_KEY}`, 'content-type': 'application/json' },
        payload: JSON.stringify(request),
      });
      await app.close();
      expect(res.statusCode).toBe(200);
      expect(seen).toEqual(['E']);
      const t = translated('edit', config);
      expect(res.headers[ADJUSTMENT_HEADER.toLowerCase()]).toBe(adjustmentsHeader(stream ? [...t.adjustments, 'thinking-signal-added'].sort() : t.adjustments));
      const text = events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');
      if (stream) expect(res.body.endsWith(SSE_DONE)).toBe(true);
      else expect((JSON.parse(res.body) as { choices: { message: { content: string } }[] }).choices[0]!.message.content).toBe(text);
    });
  }
});

describe('an agent step that ends on tool results, through every layer', () => {
  it('is seeded as case E, offers the tools, and returns the next call', async () => {
    const config = toolsConfig();
    const request: ChatRequest = {
      model: 'claude-haiku-5-5',
      stream: true,
      parallel_tool_calls: true,
      messages: [
        { role: 'system', content: 'You manage cards.' },
        { role: 'user', content: 'Read the card.' },
        { role: 'assistant', content: null, reasoning_content: 'hm', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: 'CARD' },
      ],
      tools: [{ type: 'function', function: { name: 'read', description: 'Reads.', parameters: { type: 'object', properties: {} } } }],
    };
    const reply: RunEvent[] = [
      { type: 'started', sessionId: 's', model: 'claude-haiku-5-5' },
      { type: 'tool-call', index: 0, id: 'c2', name: 'read' },
      { type: 'tool-arguments', index: 0, json: '{}' },
      { type: 'finished', sessionId: 's', finishReason: 'tool_calls', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } },
    ];
    let types: string[] = [];
    const app = buildServer({
      config,
      log,
      router: createRouter(config),
      run: (input) =>
        (async function* () {
          const { plan, translated: t } = input;
          expect(plan.case).toBe('E');
          const entries = (await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId }))!;
          types = entries.map((entry) => entry.type);
          expect(entries.at(-1)).toMatchObject({ message: { role: 'user', content: '[End of tool results]' } });
          const options = buildQueryOptions(t, plan, config, new AbortController(), {});
          expect(options.env).toMatchObject({ CLAUDE_CODE_RESUME_INTERRUPTED_TURN: '1', CLAUDE_AGENT_SDK_MCP_NO_PREFIX: '1' });
          expect(options.mcpServers).toHaveProperty('client');
          yield* reply;
        })(),
    });
    const res = await app.inject({
      method: 'POST',
      url: CHAT_PATH,
      headers: { authorization: `Bearer ${TEST_ENV.FORKLINE_API_KEY}`, 'content-type': 'application/json' },
      payload: JSON.stringify(request),
    });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(types).toEqual(['user', 'assistant', 'user', 'user']);
    expect(res.headers[ADJUSTMENT_HEADER.toLowerCase()]).toBe(
      'environment-block-replaced,parallel_tool_calls-ignored,reasoning-replay-ignored,system-header-added,thinking-signal-added,tool-results-note-added,tools-normalized',
    );
    expect(res.body).toContain('"finish_reason":"tool_calls"');
    expect(res.body.endsWith(SSE_DONE)).toBe(true);
  });

  it('puts the thinking of a step back on the next one, and reports it', async () => {
    const config = toolsConfig();
    const contents: unknown[] = [];
    const app = buildServer({
      config,
      log,
      router: createRouter(config),
      run: ({ plan }) =>
        (async function* (): AsyncGenerator<RunEvent> {
          const entries = (await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId }))!;
          contents.push((entries[1]?.message as { content: unknown } | undefined)?.content);
          yield { type: 'started', sessionId: 's', model: 'claude-haiku-5-5' };
          plan.onToolReply!([{ type: 'thinking', thinking: 'Plan', signature: 'SIG' }, { type: 'tool_use', id: 'c1', name: 'read', json: '' }]);
          yield { type: 'tool-call', index: 0, id: 'c1', name: 'read' };
          yield { type: 'finished', sessionId: 's', finishReason: 'tool_calls', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } };
        })(),
    });
    const ask = async (messages: ChatRequest['messages']): Promise<string> => {
      const payload: ChatRequest = { model: 'claude-haiku-5-5', messages, tools: [{ type: 'function', function: { name: 'read', description: 'Reads.', parameters: { type: 'object', properties: {} } } }] };
      const res = await app.inject({ method: 'POST', url: CHAT_PATH, headers: { authorization: `Bearer ${TEST_ENV.FORKLINE_API_KEY}`, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
      expect(res.statusCode).toBe(200);
      return String(res.headers[ADJUSTMENT_HEADER.toLowerCase()]);
    };
    const question = { role: 'user', content: 'Read the card.' };
    expect(await ask([question])).not.toContain('thinking-restored');
    const call = { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{}' } }] };
    expect(await ask([question, call, { role: 'tool', tool_call_id: 'c1', content: 'CARD' }])).toContain('thinking-restored');
    await app.close();
    expect(contents[1]).toEqual([{ type: 'thinking', thinking: 'Plan', signature: 'SIG' }, { type: 'tool_use', id: 'c1', name: 'read', input: {} }]);
  });
});
