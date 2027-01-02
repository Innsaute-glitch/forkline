// FB-2: the `request` log line of a stopped or broken reply has the counts of `message_start` and
// `output: null`. Real translator, runner and stream mapper; only Claude Code is faked.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, type QueryFn } from '../../runner/run.js';
import { goldenConfig } from '../../test/helpers.js';
import { buildServer } from '../server.js';
import { AUTH, captureLog, deferred, fakeRouter } from './fakes.js';
import { CHAT } from './harness.js';

const MODEL = 'claude-haiku-5-5';
type Step = Record<string, unknown> | (() => Promise<void>);

const stream = (event: Record<string, unknown>) => ({ type: 'stream_event', parent_tool_use_id: null, event });
const messageStart = stream({
  type: 'message_start',
  message: { model: MODEL, usage: { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 5 } },
});
const text = (value: string) => stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: value } });
const end = stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 60 } });
const result = (over: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'error_max_budget_usd',
  is_error: true,
  stop_reason: 'end_turn',
  errors: ['Reached maximum budget'],
  modelUsage: { [MODEL]: { inputTokens: 40, outputTokens: 60, cacheReadInputTokens: 900, cacheCreationInputTokens: 5 } },
  ...over,
});

/** What is known when the model starts. */
const AT_START = { input: 40, output: null, cacheRead: 900, cacheWrite: 5 };

/** A fake `query`: yields the messages; a function entry waits, until the run is aborted at the latest. */
const fakeQuery =
  (script: Step[]): QueryFn =>
  ({ options }) => {
    const aborted = new Promise<never>((_, reject) => options?.abortController?.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    aborted.catch(() => {});
    const gen = (async function* () {
      for (const step of script) {
        if (typeof step === 'function') await Promise.race([step(), aborted]);
        else yield step as unknown as SDKMessage;
      }
    })();
    return Object.assign(gen, { close: () => {} }) as unknown as Query;
  };

/** A reply that gets as far as its first text and then stays open. */
function hanging() {
  const reached = deferred();
  const script: Step[] = [messageStart, text('Once upon'), () => (reached.resolve(), new Promise<void>(() => {}))];
  return { script, reached: reached.promise };
}

const apps: { close: () => Promise<undefined> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function makeApp(script: Step[]) {
  const cap = captureLog();
  const app = buildServer({
    config: goldenConfig(),
    log: cap.log,
    router: fakeRouter(),
    run: (input) => run(input, fakeQuery(script)),
    shutdownGraceMs: 20,
  });
  apps.push(app);
  return { app, requests: cap.requests };
}

const body = (streaming: boolean, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: 'Hi' }], stream: streaming, ...extra });
const HEADERS = { ...AUTH, 'content-type': 'application/json' };

/** Sends one request to the end and returns its log line. */
async function logged(script: Step[], payload: string): Promise<Record<string, unknown>> {
  const { app, requests } = makeApp(script);
  await app.inject({ method: 'POST', url: CHAT, headers: HEADERS, payload });
  expect(requests()).toHaveLength(1);
  return requests()[0]!;
}

/** Sends over a real socket, so the client can leave and the server can close. */
async function open(script: Step[], payload: string) {
  const made = makeApp(script);
  await made.app.listen({ host: '127.0.0.1', port: 0 });
  const port = (made.app.server.address() as AddressInfo).port;
  const req = http.request({ host: '127.0.0.1', port, path: CHAT, method: 'POST', headers: HEADERS });
  req.on('response', (res) => res.on('error', () => {}).resume());
  req.on('error', () => {});
  req.end(payload);
  return { ...made, req };
}

describe.each([true, false])('FB-2: usage in the log line, stream %s', (streaming) => {
  it('client leaves mid-reply', async () => {
    const { script, reached } = hanging();
    const { req, requests } = await open(script, body(streaming));
    await reached;
    req.destroy();
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    expect(requests()[0]).toMatchObject({ errorCode: 'client-disconnected' });
    expect(requests()[0]!.usage).toEqual(AT_START);
  });

  it('server shutdown mid-reply', async () => {
    const { script, reached } = hanging();
    const { app, requests } = await open(script, body(streaming));
    await reached;
    await app.close();
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    expect(requests()[0]!.usage).toEqual(AT_START);
  });

  it('a stop string matches', async () => {
    const line = await logged([messageStart, text('Once upon END more'), end, result()], body(streaming, { stop: ['END'] }));
    expect(line.usage).toEqual(AT_START);
  });

  it('the reply breaks off', async () => {
    const line = await logged([messageStart, text('Once upon')], body(streaming));
    expect(line).toMatchObject({ errorCode: 'upstream' });
    expect(line.usage).toEqual(AT_START);
  });

  it('a normal finish logs the final counts', async () => {
    const line = await logged([messageStart, text('Hello.'), end, result()], body(streaming));
    expect(line).toMatchObject({ status: 200, errorCode: null });
    expect(JSON.stringify(line.usage)).toBe('{"input":40,"output":60,"cacheRead":900,"cacheWrite":5}');
  });

  // Claude Code gives no count then: the run finishes with all zeros, which is not what the model read.
  it.each([
    ['no result', []],
    ['a result with no model usage', [result({ subtype: 'success', result: '', modelUsage: {} })]],
  ])('a refused reply with %s keeps the counts of the start', async (_, ending) => {
    const refusal = stream({ type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 1 } });
    const { app, requests } = makeApp([messageStart, refusal, ...ending]);
    const res = await app.inject({ method: 'POST', url: CHAT, headers: HEADERS, payload: body(streaming) });
    expect(requests()[0]!.usage).toEqual(AT_START);
    // The client gets the zeros, as before.
    const sent = streaming
      ? res.body.split('\n\n').filter((frame) => frame.includes('"usage"')).map((frame) => JSON.parse(frame.slice('data: '.length)) as { usage: unknown })[0]
      : (res.json() as { usage: unknown });
    expect(sent?.usage).toEqual({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, prompt_tokens_details: { cached_tokens: 0 }, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  });

  it('a failure before the model starts logs no usage', async () => {
    const line = await logged([result({ subtype: 'success', result: 'API Error', modelUsage: {} })], body(streaming));
    expect(line).toMatchObject({ errorCode: 'upstream', usage: null });
  });
});
