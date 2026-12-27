import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENT_HEADER, SDK_VERSION } from '../../constants.js';
import { toErrorBody } from '../../errors.js';
import { latestRateLimits } from '../../runner/index.js';
import { translate } from '../../translator/index.js';
import type { RateLimitSnapshot, RunEvent } from '../../types.js';
import {
  API_KEY,
  AUTH,
  CONTENT_SENTINEL,
  deferred,
  events,
  fakeRouter,
  makeConfig,
  newRunState,
  planFor,
  replay,
  streamCalls,
  translatedFixture,
} from './fakes.js';
import { chatBody, health, installTranslate, makeApp, postChat } from './harness.js';

vi.mock('../../translator/index.js', () => ({ translate: vi.fn() }));
vi.mock('../../stream/index.js', async () => {
  const fakes = await import('./fakes.js');
  return { toSse: fakes.fakeToSse, toCompletion: fakes.fakeToCompletion };
});
vi.mock('../../runner/index.js', () => ({ latestRateLimits: vi.fn(() => null), run: vi.fn() }));

beforeEach(() => {
  vi.mocked(translate).mockReset();
  vi.mocked(latestRateLimits).mockReset().mockReturnValue(null);
  installTranslate();
  streamCalls.toSse = 0;
  streamCalls.toCompletion = 0;
});

const adjustmentsOf = (headers: Record<string, unknown>) => headers[ADJUSTMENT_HEADER.toLowerCase()];
const expectedAdjustments = translatedFixture().adjustments.join(',');
/** Every streamed reply also reports the thinking signal. */
const streamedAdjustments = [...translatedFixture().adjustments, 'thinking-signal-added'].sort();

describe('auth', () => {
  it('rejects a missing, wrong or malformed key on every route with the error body', async () => {
    const { app, requests } = makeApp();
    for (const headers of [{}, { authorization: 'Bearer nope' }, { authorization: API_KEY }, { authorization: 'Bearer' }]) {
      for (const [method, url] of [
        ['GET', '/health'],
        ['GET', '/v1/models'],
        ['POST', '/v1/chat/completions'],
        ['GET', '/nowhere'],
      ] as const) {
        const res = await app.inject({ method, url, headers, payload: method === 'POST' ? '{}' : undefined });
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual(toErrorBody({ code: 'unauthorized', status: 401, message: 'missing or invalid API key' }));
      }
    }
    expect(vi.mocked(translate)).not.toHaveBeenCalled();
    expect(requests()).toHaveLength(0);
  });

  it('accepts the right key', async () => {
    const { app } = makeApp();
    expect((await app.inject({ method: 'GET', url: '/health', headers: AUTH })).statusCode).toBe(200);
  });
});

describe('simple routes', () => {
  it('404 with the error body for an unknown route', async () => {
    const { app } = makeApp();
    const res = await app.inject({ method: 'GET', url: '/v1/nothing', headers: AUTH });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ type: 'not-found', code: 404 });
  });

  it('lists models in config order', async () => {
    const { app, config } = makeApp();
    const res = await app.inject({ method: 'GET', url: '/v1/models', headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      object: 'list',
      data: config.models.map((m) => ({ id: m.id, object: 'model', created: 0, owned_by: 'forkline' })),
    });
  });

  it('health shape, with rate limits read from the runner', async () => {
    const snapshot: RateLimitSnapshot = {
      five_hour: { status: 'allowed', utilization: 0.4, resetsAt: 1800000000, updatedAt: '2026-11-04T00:00:00.000Z' },
    };
    vi.mocked(latestRateLimits).mockReturnValue(snapshot);
    const { app } = makeApp();
    const res = await app.inject({ method: 'GET', url: '/health', headers: AUTH });
    expect(res.json()).toEqual({ status: 'ok', engine: { sdk: SDK_VERSION }, active: 0, queued: 0, rateLimits: snapshot });
    vi.mocked(latestRateLimits).mockReturnValue(null);
    expect((await app.inject({ method: 'GET', url: '/health', headers: AUTH })).json().rateLimits).toBeNull();
  });

  it('413 for a body over the limit, with one request line', async () => {
    const { app, requests } = makeApp({ config: makeConfig({ limits: { bodyBytes: 200 } }) });
    const res = await postChat(app, chatBody({ messages: [{ role: 'user', content: 'x'.repeat(500) }] }));
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toMatchObject({ type: 'body-too-large', code: 413 });
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ status: 413, errorCode: 'body-too-large' });
  });

  it('400 for invalid JSON and for a non-object body', async () => {
    const { app } = makeApp();
    const bad = await postChat(app, '{not json');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.type).toBe('invalid-request');
    const arr = await postChat(app, '[1,2]');
    expect(arr.statusCode).toBe(400);
    expect(arr.json().error.type).toBe('invalid-request');
    expect(vi.mocked(translate)).not.toHaveBeenCalled();
  });
});

describe('chat flow', () => {
  it('translate failure returns its error, no adjustments header, takes no slot, one log line', async () => {
    const { app, router, requests } = makeApp();
    const res = await postChat(app, chatBody({ _fail: true }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toEqual({ message: 'bad request', type: 'invalid-request', code: 400 });
    expect(adjustmentsOf(res.headers)).toBeUndefined();
    expect(router.route).not.toHaveBeenCalled();
    expect(requests()).toHaveLength(1);
    expect((await health(app)).active).toBe(0);
  });

  it('error before started: real status, JSON body, Retry-After, adjustments header, no SSE', async () => {
    const { app, router, requests } = makeApp({ run: replay(events('error-before-start')) });
    const res = await postChat(app, chatBody({ stream: true }));
    expect(res.statusCode).toBe(429);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['retry-after']).toBe('3600');
    expect(adjustmentsOf(res.headers)).toBe(streamedAdjustments.join(','));
    expect(res.json().error).toEqual({ message: 'Usage limit reached', type: 'usage-limit', code: 429 });
    expect(streamCalls.toSse).toBe(0);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ status: 429, errorCode: 'usage-limit', stream: true, routeCase: 'E' });
    expect((await health(app)).active).toBe(0);
  });

  it('streams: 200 on started, adjustments header, one log line', async () => {
    const { app, router, requests } = makeApp({ run: replay(events('plain-text')) });
    const res = await postChat(app, chatBody({ stream: true }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(adjustmentsOf(res.headers)).toBe(streamedAdjustments.join(','));
    expect(res.body.trim().endsWith('data: [DONE]')).toBe(true);
    const line = requests()[0]!;
    expect(line).toMatchObject({ status: 200, stream: true, routeCase: 'E', errorCode: null, route: '/v1/chat/completions' });
    expect(line.usage).toEqual({ input: expect.any(Number), output: expect.any(Number), cacheRead: expect.any(Number), cacheWrite: expect.any(Number) });
    expect(typeof line.firstByteMs).toBe('number');
    expect(line.adjustments).toEqual(streamedAdjustments);
  });

  it('non-streaming success: 200 with the body', async () => {
    const { app, router, requests } = makeApp({ run: replay(events('plain-text')) });
    const res = await postChat(app, chatBody());
    expect(res.statusCode).toBe(200);
    expect(res.json().object).toBe('chat.completion');
    expect(res.json().model).toBe('m');
    expect(adjustmentsOf(res.headers)).toBe(expectedAdjustments);
    expect(requests()[0]).toMatchObject({ status: 200, stream: false });
  });

  it('sends the header even when there are no adjustments (empty value)', async () => {
    const { app } = makeApp();
    const res = await postChat(app, chatBody({ _adjustments: [] }));
    expect(res.statusCode).toBe(200);
    expect(adjustmentsOf(res.headers)).toBe('');
  });

  it('non-streaming error after started gets its real status and the header', async () => {
    const { app, router, requests } = makeApp({ run: replay(events('error-after-start')) });
    const res = await postChat(app, chatBody());
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toEqual({ message: 'reply exceeded max_tokens', type: 'output-limit', code: 400 });
    expect(adjustmentsOf(res.headers)).toBe(expectedAdjustments);
    expect(requests()[0]).toMatchObject({ status: 400, errorCode: 'output-limit' });
  });

  it('streaming error after started keeps status 200, logs the error code', async () => {
    const { app, router, requests } = makeApp({ run: replay(events('error-after-start')) });
    const res = await postChat(app, chatBody({ stream: true }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('output-limit');
    expect(requests()[0]).toMatchObject({ status: 200, errorCode: 'output-limit' });
  });

  it.each([
    ['stream', true],
    ['non-stream', false],
  ])('a stop match (%s) aborts the run signal', async (_name, stream) => {
    const state = newRunState();
    const { app, router, requests } = makeApp({ run: replay(events('text-with-stop'), {}, state) });
    const res = await postChat(app, chatBody({ stream, _stop: ['\nUser:'] }));
    expect(res.statusCode).toBe(200);
    expect(state.inputs[0]!.signal.aborted).toBe(true);
    expect(requests()).toHaveLength(1);
  });

  it('a run that ends with no event and no abort is a 502', async () => {
    const { app, requests } = makeApp({ run: replay([]) });
    const res = await postChat(app, chatBody());
    expect(res.statusCode).toBe(502);
    expect(res.json().error.type).toBe('upstream');
    expect(adjustmentsOf(res.headers)).toBe(expectedAdjustments);
    expect(requests()).toHaveLength(1);
  });
});

describe('limiter in the flow', () => {
  it('503 queue-full when no slot and no queue room, with the adjustments header', async () => {
    const gate = deferred();
    const config = makeConfig({ concurrency: { maxActive: 1, maxQueued: 0, queueTimeoutMs: 1000 } });
    const { app, requests } = makeApp({ config, run: replay(events('plain-text'), { gate, gateAt: 1 }) });
    const a = postChat(app, chatBody());
    await vi.waitFor(async () => expect((await health(app)).active).toBe(1));
    const b = await postChat(app, chatBody());
    expect(b.statusCode).toBe(503);
    expect(b.json().error.type).toBe('queue-full');
    expect(adjustmentsOf(b.headers)).toBe(expectedAdjustments);
    gate.resolve();
    expect((await a).statusCode).toBe(200);
    expect(requests()).toHaveLength(2);
    expect(requests().map((r) => r.status).sort()).toEqual([200, 503]);
    expect(await health(app)).toMatchObject({ active: 0, queued: 0 });
  });

  it('a queued request runs when a slot frees up, and routes only then (nothing seeded while rejected)', async () => {
    const gate = deferred();
    const config = makeConfig({ concurrency: { maxActive: 1, maxQueued: 1, queueTimeoutMs: 5000 } });
    const router = fakeRouter();
    const { app } = makeApp({ config, router, run: replay(events('plain-text'), { gate, gateAt: 1 }) });
    const a = postChat(app, chatBody());
    await vi.waitFor(async () => expect((await health(app)).active).toBe(1));
    const b = postChat(app, chatBody());
    await vi.waitFor(async () => expect((await health(app)).queued).toBe(1));
    expect(router.route).toHaveBeenCalledTimes(1);
    gate.resolve();
    expect((await a).statusCode).toBe(200);
    expect((await b).statusCode).toBe(200);
    expect(router.route).toHaveBeenCalledTimes(2);
  });

  it('503 when the queue wait times out', async () => {
    const gate = deferred();
    const config = makeConfig({ concurrency: { maxActive: 1, maxQueued: 1, queueTimeoutMs: 40 } });
    const router = fakeRouter();
    const { app } = makeApp({ config, router, run: replay(events('plain-text'), { gate, gateAt: 1 }) });
    const a = postChat(app, chatBody());
    await vi.waitFor(async () => expect((await health(app)).active).toBe(1));
    const b = await postChat(app, chatBody());
    expect(b.statusCode).toBe(503);
    expect(router.route).toHaveBeenCalledTimes(1);
    gate.resolve();
    await a;
    expect(await health(app)).toMatchObject({ active: 0, queued: 0 });
  });
});

describe('every path releases the slot and writes one request line', () => {
  const scenarios: [string, () => Parameters<typeof makeApp>[0], unknown, number][] = [
    ['translate failure', () => ({}), chatBody({ _fail: true }), 400],
    ['non-object body', () => ({}), '[]', 400],
    ['error before start', () => ({ run: replay(events('error-before-start')) }), chatBody(), 429],
    ['stream success', () => ({}), chatBody({ stream: true }), 200],
    ['non-stream success', () => ({}), chatBody(), 200],
    ['stream error after start', () => ({ run: replay(events('error-after-start')) }), chatBody({ stream: true }), 200],
    ['non-stream error after start', () => ({ run: replay(events('error-after-start')) }), chatBody(), 400],
    ['empty run', () => ({ run: replay([]) }), chatBody(), 502],
    ['route throws', () => ({ router: fakeRouter(async () => { throw new Error('db down'); }) }), chatBody(), 502],
    ['run throws', () => ({ run: () => { throw new Error('boom'); } }), chatBody({ stream: true }), 502],
  ];
  it.each(scenarios)('%s', async (_name, options, body, status) => {
    const { app, requests } = makeApp(options());
    const res = await postChat(app, body);
    expect(res.statusCode).toBe(status);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]!.status).toBe(status);
    expect(await health(app)).toMatchObject({ active: 0, queued: 0 });
    // A new request still gets through (no slot leaked).
    expect((await app.inject({ method: 'GET', url: '/v1/models', headers: AUTH })).statusCode).toBe(200);
  });
});

describe('logging', () => {
  it('never logs message content or the API key', async () => {
    const { app, lines } = makeApp();
    await postChat(app, chatBody({ stream: true }));
    await postChat(app, chatBody({ _fail: true }));
    await app.inject({ method: 'GET', url: '/health', headers: { authorization: `Bearer ${API_KEY}x` } });
    const dump = JSON.stringify(lines);
    expect(dump).not.toContain(CONTENT_SENTINEL);
    expect(dump).not.toContain(API_KEY);
  });

  it('logs request bodies only when debug.captureBodies is on', async () => {
    const off = makeApp();
    await postChat(off.app, chatBody());
    expect(JSON.stringify(off.lines)).not.toContain(CONTENT_SENTINEL);
    const on = makeApp({ config: makeConfig({ debug: { captureBodies: true } }) });
    await postChat(on.app, chatBody());
    expect(on.lines.filter((l) => JSON.stringify(l).includes(CONTENT_SENTINEL))).toHaveLength(1);
  });
});

describe('shutdown', () => {
  it('aborts runs still going after the grace period', async () => {
    const gate = deferred();
    const state = newRunState();
    const { app, router } = makeApp({ shutdownGraceMs: 50, run: replay(events('plain-text'), { gate, gateAt: 1 }, state) });
    const pending = postChat(app, chatBody());
    await vi.waitFor(() => expect(state.inputs).toHaveLength(1));
    await app.close();
    expect(state.inputs[0]!.signal.aborted).toBe(true);
    await pending.catch(() => {});
  });
});
