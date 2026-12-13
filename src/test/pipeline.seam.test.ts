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
import { TEST_ENV, collect, fixturePath, fromArray, goldenConfig, readFixture } from './helpers.js';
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

const isFirstMessage = (t: TranslatedRequest): boolean => !t.history.some((item) => item.role !== 'system');

function streamContext(): StreamContext {
  return { ...readFixture<Omit<StreamContext, 'onStopMatched' | 'onDone'>>('golden/stream-context.json'), onStopMatched: () => {}, onDone: () => {} };
}

describe('translate → route → query options', () => {
  for (const name of requestNames) {
    for (const firstMessage of ['seeded', 'plain'] as const) {
      it(`${name}, firstMessage ${firstMessage}`, async () => {
        const config = { ...goldenConfig(), firstMessage };
        const t = translated(name, config);
        const plan = await createRouter(config, log).route(t);
        const expectedCase = firstMessage === 'plain' && t.history.length === 0 ? 'A' : isFirstMessage(t) && firstMessage === 'seeded' ? 'E' : 'D';
        expect(plan.case).toBe(expectedCase);
        expect(plan.lockKey).toBeNull();

        const stored = await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId });
        const options = buildQueryOptions(t, plan, config, new AbortController(), {});
        expect(options.model).toBe(t.claudeModel);
        expect(options.tools).toEqual([]);
        expect(options).not.toHaveProperty('fallbackModel');
        expect(options.sessionStore).toBe(plan.sessionStore);
        expect(options.systemPrompt).toMatchObject({ type: 'custom', prompt: t.systemPrompt });

        const prompt = buildPrompt(t, plan);
        if (plan.case === 'A') {
          expect(plan.resume).toBeUndefined();
          expect(options.sessionId).toBe(plan.sessionId);
          expect(options).not.toHaveProperty('resume');
        } else {
          expect(plan.resume).toBe(plan.sessionId);
          expect(options.resume).toBe(plan.resume);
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
        router: createRouter(config, log),
        run: (input) => {
          seen.push(input.plan.case);
          expect(input.plan.resume).toBe(input.plan.sessionId);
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
      expect(seen).toEqual(['D']);
      const t = translated('edit', config);
      expect(res.headers[ADJUSTMENT_HEADER.toLowerCase()]).toBe(adjustmentsHeader(t.adjustments));
      const text = events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');
      if (stream) expect(res.body.endsWith(SSE_DONE)).toBe(true);
      else expect((JSON.parse(res.body) as { choices: { message: { content: string } }[] }).choices[0]!.message.content).toBe(text);
    });
  }
});
