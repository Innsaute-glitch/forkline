// FB-3: a client that reads slowly or not at all holds no slot, sets off no timer and does not block shutdown.
// Real sockets, real translator, runner and stream mapper; only Claude Code is faked.
import { spawn, type ChildProcess } from 'node:child_process';
import { subscribe } from 'node:diagnostics_channel';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { query as sdkQuery, type Query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { run, type QueryFn } from '../../runner/run.js';
import { stopProcessOnAbort } from '../../runner/stop-process.js';
import { goldenConfig } from '../../test/helpers.js';
import { buildServer } from '../server.js';
import { AUTH, captureLog, events, fakeRouter, replay } from './fakes.js';
import { CHAT } from './harness.js';

const MODEL = 'claude-haiku-5-5';
const IDLE_MS = 300;

// Far more than the kernel buffers of a loopback connection take, so Node has to hold the rest.
const CHUNK = 'x'.repeat(64 * 1024);
const CHUNKS = 512;
const REPLY_CHARS = CHUNK.length * CHUNKS;

const stream = (event: Record<string, unknown>) => ({ type: 'stream_event', parent_tool_use_id: null, event });

/** A fake `query` for one long reply. With `open` it never gets to its end, until the run is aborted. */
const longReply =
  (open: boolean, sent: () => void): QueryFn =>
  ({ options }) => {
    const gen = (async function* () {
      yield stream({ type: 'message_start', message: { model: MODEL, usage: { input_tokens: 40, output_tokens: 1 } } });
      for (let i = 0; i < CHUNKS; i += 1) {
        // Claude Code is gone once the run is aborted, by a timer too.
        if (options?.abortController?.signal.aborted) throw new Error('aborted');
        yield stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: CHUNK } });
      }
      sent();
      if (open) {
        await new Promise((_, reject) => options?.abortController?.signal.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      yield stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 60 } });
      yield {
        type: 'result',
        subtype: 'error_max_budget_usd',
        is_error: true,
        stop_reason: 'end_turn',
        errors: ['Reached maximum budget'],
        modelUsage: { [MODEL]: { inputTokens: 40, outputTokens: 60, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
      };
    })() as unknown as AsyncGenerator<SDKMessage>;
    return Object.assign(gen, { close: () => {} }) as unknown as Query;
  };

const apps: { close: () => Promise<undefined> }[] = [];
const clients: http.ClientRequest[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.destroy();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function start({ open = false, graceMs = 300 } = {}) {
  const cap = captureLog();
  const config = goldenConfig();
  let sent = 0;
  const app = buildServer({
    // A run that is left open is silent, which is what the idle timer is for: keep it out of those tests.
    config: {
      ...config,
      concurrency: { maxActive: 1, maxQueued: 2, queueTimeoutMs: 10_000 },
      timeouts: { ...config.timeouts, streamIdleMs: open ? 30_000 : IDLE_MS },
    },
    log: cap.log,
    router: fakeRouter(),
    run: (input) => run(input, longReply(open, () => (sent += 1))),
    shutdownGraceMs: graceMs,
  });
  apps.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as AddressInfo).port;
  return { app, port, requests: cap.requests, sent: () => sent };
}

/** Sends a chat request. Nothing of the response is read until `read()` is called. */
function post(port: number, streaming: boolean) {
  const payload = JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: 'Hi' }], stream: streaming });
  const req = http.request({
    host: '127.0.0.1',
    port,
    path: CHAT,
    method: 'POST',
    headers: { ...AUTH, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
  });
  clients.push(req);
  const response = new Promise<IncomingMessage>((resolve, reject) => {
    req.on('response', resolve);
    req.on('error', reject);
  });
  response.catch(() => {});
  req.end(payload);
  const read = async () => {
    const res = await response;
    const parts: Buffer[] = [];
    // A cut connection ends the loop with an error; what arrived is what the client got.
    try {
      for await (const part of res) parts.push(part as Buffer);
    } catch {
      /* cut */
    }
    return { status: res.statusCode, complete: res.complete, body: Buffer.concat(parts).toString() };
  };
  return { req, response, read };
}

const health = async (port: number) =>
  (await (await fetch(`http://127.0.0.1:${port}/health`, { headers: AUTH })).json()) as { active: number; queued: number };

const timed = async (work: Promise<unknown>) => {
  const from = performance.now();
  await work;
  return performance.now() - from;
};

const logged = (requests: () => Record<string, unknown>[], count = 1) =>
  vi.waitFor(() => expect(requests()).toHaveLength(count), { timeout: 5000 });

describe('FB-3: a client that does not read', () => {
  it('does not stop the run: no false timeout, the slot is free and the line is logged', async () => {
    const { port, requests } = await start();
    await post(port, true).response;
    await logged(requests);
    expect(requests()[0]).toMatchObject({ status: 200, errorCode: null, usage: { output: 60 } });
    expect(await health(port)).toMatchObject({ active: 0, queued: 0 });
  });

  it('gets the whole reply when it reads later, past the idle time', async () => {
    const { port } = await start();
    const client = post(port, true);
    await client.response;
    await sleep(IDLE_MS * 2);
    const { complete, body } = await client.read();
    expect(complete).toBe(true);
    expect(body.length).toBeGreaterThan(REPLY_CHARS);
    expect(body.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it.each([true, false])('does not hold up shutdown once its run is done (stream: %s)', async (streaming) => {
    const { app, port, requests } = await start();
    await post(port, streaming).response;
    await logged(requests);
    expect(await timed(app.close())).toBeLessThan(3000);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ status: 200, errorCode: null });
  });

  it('does not hold up shutdown while its run is still going', async () => {
    const { app, port, requests, sent } = await start({ open: true });
    await post(port, true).response;
    await vi.waitFor(() => expect(sent()).toBe(1));
    expect(await timed(app.close())).toBeLessThan(3000);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ status: 200, errorCode: 'server-shutdown' });
  });

  it.each([true, false])('gets the whole reply if it catches up during the grace time, and shutdown ends then (stream: %s)', async (streaming) => {
    const { app, port, requests } = await start({ graceMs: 8000 });
    const client = post(port, streaming);
    await client.response;
    await logged(requests);
    const closing = timed(app.close());
    await sleep(200);
    const { complete, body } = await client.read();
    expect(complete).toBe(true);
    expect(body.length).toBeGreaterThan(REPLY_CHARS);
    expect(await closing).toBeLessThan(6000);
  });

  it('leaves nothing behind when it disconnects after its run', async () => {
    const { app, port, requests } = await start({ graceMs: 8000 });
    const client = post(port, true);
    await client.response;
    await logged(requests);
    client.req.destroy();
    const connections = () => new Promise((resolve) => app.server.getConnections((_, count) => resolve(count)));
    await vi.waitFor(async () => expect(await connections()).toBe(0));
    expect(await timed(app.close())).toBeLessThan(2000);
    expect(requests()).toHaveLength(1);
  });
});

describe('FB-3: other connections at shutdown', () => {
  it('a non-streaming request cut by shutdown is logged as server-shutdown, with the same answer', async () => {
    const { app, port, requests, sent } = await start({ open: true });
    const client = post(port, false);
    await vi.waitFor(() => expect(sent()).toBe(1));
    const answer = client.read();
    await app.close();
    expect(await answer).toMatchObject({ status: 502, complete: true, body: expect.stringContaining('run ended without a result') });
    expect(requests()[0]).toMatchObject({ status: 502, errorCode: 'server-shutdown' });
  });

  it('a queued request is cut without a run, and one that arrives while closing gets a 503', async () => {
    const { app, port, requests, sent } = await start({ open: true, graceMs: 800 });
    await post(port, true).response;
    await vi.waitFor(() => expect(sent()).toBe(1));
    const queued = post(port, true);
    await vi.waitFor(async () => expect((await health(port)).queued).toBe(1));
    const closing = app.close();
    await sleep(100);
    expect((await post(port, true).read()).status).toBe(503);
    await expect(queued.response).rejects.toThrow();
    await closing;
    expect(sent()).toBe(1);
    expect(requests().map((line) => [line.status, line.errorCode])).toEqual([
      [503, 'server-shutdown'],
      [200, 'server-shutdown'],
    ]);
  });

  it('a request whose body never comes does not hold up shutdown', async () => {
    const { app, port } = await start();
    const socket = net.connect(port, '127.0.0.1');
    socket.on('error', () => {});
    socket.write(`POST ${CHAT} HTTP/1.1\r\nHost: x\r\nAuthorization: ${AUTH.authorization}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{`);
    await sleep(100);
    expect(await timed(app.close())).toBeLessThan(3000);
    socket.destroy();
  });

  it('an idle keep-alive connection does not hold up shutdown', async () => {
    const { app, port } = await start({ graceMs: 8000 });
    const agent = new http.Agent({ keepAlive: true });
    await new Promise<void>((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/health', headers: AUTH, agent }, (res) => res.resume().on('end', resolve));
    });
    expect(await timed(app.close())).toBeLessThan(2000);
    agent.destroy();
  });
});

// Claude Code that ignores SIGTERM. The real SDK starts it in place of its own program, so no network and no token.
const dir = mkdtempSync(join(tmpdir(), 'forkline-fb3-'));
const STUBBORN = join(dir, 'stubborn.mjs');
writeFileSync(
  STUBBORN,
  `import { createInterface } from 'node:readline';
const out = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const model = '${MODEL}';
process.on('SIGTERM', () => {});
process.stdout.on('error', () => {});
setInterval(() => {}, 1000);
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type !== 'control_request' || m.request.subtype !== 'initialize') return;
  out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  out({ type: 'system', subtype: 'init', model, tools: [] });
  out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { model, usage: { input_tokens: 40, output_tokens: 1 } } } });
  out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Once' } } });
});
`,
);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('FB-3: Claude Code that ignores SIGTERM', () => {
  const children: ChildProcess[] = [];
  subscribe('child_process', (message) => void children.push((message as { process: ChildProcess }).process));
  const gone = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;
  afterEach(() => {
    for (const child of children.splice(0)) if (!gone(child)) child.kill('SIGKILL');
  });

  async function startStubborn() {
    const cap = captureLog();
    const config = goldenConfig();
    const app = buildServer({
      config: { ...config, paths: { ...config.paths, workDir: dir, configDir: dir } },
      log: cap.log,
      router: fakeRouter(),
      run: (input) => run(input, (p) => sdkQuery({ ...p, options: { ...p.options, pathToClaudeCodeExecutable: STUBBORN } })),
      shutdownGraceMs: 100,
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    return { app, port: (app.server.address() as AddressInfo).port, requests: cap.requests };
  }
  const replying = () => vi.waitFor(() => expect(children).toHaveLength(1));

  it.each([true, false])('is gone when shutdown is done, with one server-shutdown line (stream: %s)', async (streaming) => {
    const { app, port, requests } = await startStubborn();
    const answer = post(port, streaming).read();
    await replying();
    await sleep(500);
    const took = await timed(app.close());
    expect(gone(children[0]!)).toBe(true);
    expect(took).toBeLessThan(4000);
    expect(requests().map((line) => line.errorCode)).toEqual(['server-shutdown']);
    await answer;
  }, 15_000);

  it('is gone about 2 s after its client left, and the slot is free', async () => {
    const { port, requests } = await startStubborn();
    const client = post(port, true);
    await client.response;
    await replying();
    await sleep(500);
    client.req.destroy();
    await vi.waitFor(() => expect(gone(children[0]!)).toBe(true), { timeout: 3500 });
    await logged(requests);
    expect(await health(port)).toMatchObject({ active: 0 });
  }, 15_000);

  it('holds shutdown until it is gone, also when its run has ended already', async () => {
    let child: ChildProcess | undefined;
    const app = buildServer({
      config: goldenConfig(),
      log: captureLog().log,
      router: fakeRouter(),
      // A run that ends without waiting for its process.
      run: (input) =>
        (async function* () {
          const stop = new AbortController();
          const cleanup = stopProcessOnAbort('left-behind', stop.signal);
          child = spawn(process.execPath, [STUBBORN, '--resume=left-behind']);
          await sleep(300);
          stop.abort();
          cleanup();
          yield* replay(events('plain-text'))(input);
        })(),
      shutdownGraceMs: 100,
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    await post((app.server.address() as AddressInfo).port, false).read();
    await app.close();
    expect(gone(child!)).toBe(true);
  }, 15_000);
});
