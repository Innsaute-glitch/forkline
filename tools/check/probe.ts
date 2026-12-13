// Scope probe: runs one checkout's code on fixed inputs and writes what each layer produces as JSON.
// check-scope (scope.ts) runs this same file against the baseline tree and the current tree, with
// the same fixtures and the same temp paths, and compares the two outputs.
//   tsx tools/check/probe.ts --root <checkout> --fixtures <dir> --work <dir> --out <file> [--no-wire]
// Modules are imported from --root by path; only types come from this checkout. The wire layer
// uses the dummy-token capture in tools/regression/capture.ts: nothing leaves 127.0.0.1.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Config } from '../../src/config.js';
import type { ChatRequest, RoutePlan, RunEvent, StreamContext, TranslateResult, TranslatedRequest } from '../../src/types.js';

interface Args {
  root: string;
  fixtures: string;
  work: string;
  out: string;
  wire: boolean;
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string): string => {
    const i = argv.indexOf(flag);
    const value = i >= 0 ? argv[i + 1] : undefined;
    if (!value) throw new Error(`probe needs ${flag}`);
    return value;
  };
  return { root: get('--root'), fixtures: get('--fixtures'), work: get('--work'), out: get('--out'), wire: !argv.includes('--no-wire') };
}

/** One observed output. `area` is the line check-scope prints when the value changes. */
export interface Observation {
  area: string;
  value: unknown;
}
export type ProbeOutput = Record<string, Observation>;

const args = parseArgs(process.argv.slice(2));
const output: ProbeOutput = {};
const load = <T>(relative: string): Promise<T> => import(pathToFileURL(join(args.root, relative)).href) as Promise<T>;
const readJson = <T>(relative: string): T => JSON.parse(readFileSync(join(args.fixtures, relative), 'utf8')) as T;
const names = (dir: string): string[] =>
  readdirSync(join(args.fixtures, dir))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/, ''))
    .sort();

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** The same id without dashes, as in transcript message ids (`msg_<uuid without dashes>`). */
const BARE_UUID = /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;

/**
 * Removes what differs between two runs of the same code: ids (numbered by first appearance, so a
 * changed id structure still shows), timestamps, the billing line's hash and Unix `created` times.
 */
function normalise(value: unknown): unknown {
  const ids = new Map<string, string>();
  const text = JSON.stringify(value, (_key, v: unknown) => (typeof v === 'function' ? '[function]' : v === undefined ? '[undefined]' : v));
  if (text === undefined) return null;
  const placeholder = (id: string): string => {
    const key = id.toLowerCase().replaceAll('-', '');
    if (!ids.has(key)) ids.set(key, `<id-${ids.size + 1}>`);
    return ids.get(key)!;
  };
  const replaced = text
    .replace(UUID, placeholder)
    .replace(BARE_UUID, placeholder)
    .replace(ISO_TIME, '<time>')
    .replace(/(cc_version=[0-9.]+)\.[0-9a-f]+/g, '$1.<hash>')
    .replace(/"created":\d+/g, '"created":"<created>"')
    .replace(/\\"created\\":\d+/g, '\\"created\\":\\"<created>\\"');
  return JSON.parse(replaced) as unknown;
}

function observe(key: string, area: string, value: unknown): void {
  output[key] = { area, value: normalise(value) };
}

async function attempt(key: string, area: string, fn: () => Promise<unknown> | unknown): Promise<void> {
  try {
    observe(key, area, await fn());
  } catch (error) {
    output[key] = { area, value: { probeError: error instanceof Error ? error.message : String(error) } };
  }
}

// ---- inputs ----

interface Variant {
  name: string;
  firstMessage: 'seeded' | 'plain';
  ownLabel: boolean;
}
const VARIANTS: Variant[] = [
  { name: 'default', firstMessage: 'seeded', ownLabel: false },
  { name: 'plain', firstMessage: 'plain', ownLabel: false },
  { name: 'own-label', firstMessage: 'seeded', ownLabel: true },
  { name: 'plain+own-label', firstMessage: 'plain', ownLabel: true },
];
/** Captures are slow (one Claude Code subprocess each): every fixture on default, these on every variant. */
const WIRE_ALL_VARIANTS = ['first-message-plain', 'edit'];
const WIRE_CONCURRENCY = 4;
const API_KEY = 'scope-probe-key-0123456789abcdef';
/** Fixed parent env, so the subprocess env does not depend on the shell check-scope ran in. */
const PARENT_ENV = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/scope-probe', LANG: 'C.UTF-8', TZ: 'UTC' };

interface Modules {
  config: typeof import('../../src/config.js');
  constants: typeof import('../../src/constants.js');
  errors: typeof import('../../src/errors.js');
  translator: typeof import('../../src/translator/index.js');
  router: typeof import('../../src/router/index.js');
  runner: typeof import('../../src/runner/index.js');
  stream: typeof import('../../src/stream/index.js');
  logger: typeof import('../../src/logger.js');
  server: typeof import('../../src/http/server.js');
  chat: typeof import('../../src/http/chat.js');
  transcript: typeof import('../../src/transcript/index.js');
}

async function loadModules(): Promise<Modules> {
  return {
    config: await load('src/config.ts'),
    constants: await load('src/constants.ts'),
    errors: await load('src/errors.ts'),
    translator: await load('src/translator/index.ts'),
    router: await load('src/router/index.ts'),
    runner: await load('src/runner/index.ts'),
    stream: await load('src/stream/index.ts'),
    logger: await load('src/logger.ts'),
    server: await load('src/http/server.ts'),
    chat: await load('src/http/chat.ts'),
    transcript: await load('src/transcript/index.ts'),
  };
}

function makeConfig(m: Modules, variant: Variant, token: string, configDir: string): Config {
  const env = { FORKLINE_API_KEY: API_KEY, FORKLINE_CLAUDE_TOKEN: token };
  const base = m.config.parseConfig(readJson('golden/config.json'), env, args.root);
  return { ...base, firstMessage: variant.firstMessage, ownLabel: variant.ownLabel, paths: { workDir: args.work, configDir } };
}

// ---- layers ----

function probeContract(m: Modules): void {
  for (const [name, value] of Object.entries(m.constants)) {
    const shown = typeof value === 'function' ? (value as (x: string) => unknown)('<field>') : value;
    observe(`contract|constants.${name}`, `src/constants.ts ${name}`, shown);
  }
  observe('contract|errors.STATUS_BY_CODE', 'src/errors.ts STATUS_BY_CODE', m.errors.STATUS_BY_CODE);
  observe('contract|errors.toErrorBody', 'src/errors.ts bridgeError()/toErrorBody()', m.errors.toErrorBody(m.errors.bridgeError('usage-limit', '<message>', 30)));
}

function translateAll(m: Modules, config: Config): Map<string, TranslateResult> {
  const results = new Map<string, TranslateResult>();
  for (const name of names('requests').filter((n) => n !== 'rejects')) {
    results.set(name, m.translator.translate(readJson<ChatRequest>(`requests/${name}.json`), config));
  }
  return results;
}

async function probeTranslate(m: Modules, config: Config, translated: Map<string, TranslateResult>): Promise<void> {
  for (const [name, result] of translated) observe(`translate|${name}`, `src/translator translate() · fixture ${name}`, result);
  for (const reject of readJson<{ name: string; request: ChatRequest }[]>('requests/rejects.json')) {
    await attempt(`translate|rejects/${reject.name}`, `src/translator translate() · rejects ${reject.name}`, () =>
      m.translator.translate(reject.request, config),
    );
  }
}

async function collectPrompt(prompt: string | AsyncIterable<unknown>): Promise<unknown> {
  if (typeof prompt === 'string') return prompt;
  const items: unknown[] = [];
  for await (const item of prompt) items.push(item);
  return { iterable: items };
}

/** Query options without the live objects; the env is kept whole (the token there is a dummy). */
function optionsView(options: Record<string, unknown>): unknown {
  const { abortController: _abort, sessionStore: _store, env, ...rest } = options;
  return { ...rest, env };
}

async function probeRouteAndOptions(m: Modules, translated: Map<string, TranslateResult>): Promise<void> {
  for (const variant of VARIANTS) {
    const config = makeConfig(m, variant, 'scope-probe-token', join(args.work, '..', 'claude-config'));
    const router = m.router.createRouter(config, m.logger.createLogger('silent'));
    for (const [name, result] of translated) {
      if (!result.ok) continue;
      const t = result.value;
      const where = `fixture ${name} · ${variant.name}`;
      let plan: RoutePlan;
      try {
        plan = await router.route(t);
      } catch (error) {
        observe(`route|${name}|${variant.name}`, `src/router route() · ${where}`, { probeError: String(error) });
        continue;
      }
      const entries = await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId });
      const { sessionStore: _store, ...planView } = plan;
      observe(`route|${name}|${variant.name}`, `src/router route() · ${where}`, planView);
      observe(
        `seeds|${name}|${variant.name}`,
        `src/transcript buildEntries()/buildSeedEntries()/buildLiveEntry() via route() · ${where}`,
        entries,
      );
      await attempt(`options|${name}|${variant.name}`, `src/runner/options.ts buildQueryOptions() (env: src/runner/env.ts) · ${where}`, () =>
        optionsView(m.runner.buildQueryOptions(t, plan, config, new AbortController(), PARENT_ENV) as unknown as Record<string, unknown>),
      );
      await attempt(`prompt|${name}|${variant.name}`, `src/runner/options.ts buildPrompt() · ${where}`, () =>
        collectPrompt(m.runner.buildPrompt(t, plan) as string | AsyncIterable<unknown>),
      );
    }
  }
}

function streamContext(): StreamContext {
  return { ...readJson<Omit<StreamContext, 'onStopMatched' | 'onDone'>>('golden/stream-context.json'), onStopMatched: () => {}, onDone: () => {} };
}

async function* fromArray<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

async function probeStream(m: Modules): Promise<void> {
  for (const name of names('run-events')) {
    const events = readJson<RunEvent[]>(`run-events/${name}.json`);
    for (const stop of [[], ['User:']]) {
      const label = stop.length ? ' · stop "User:"' : '';
      const ctx = { ...streamContext(), stop };
      await attempt(`sse|${name}|${stop.length}`, `src/stream toSse() · run-events ${name}${label}`, async () => {
        const frames: string[] = [];
        for await (const frame of m.stream.toSse(fromArray(events), ctx)) frames.push(frame);
        return frames;
      });
      await attempt(`json|${name}|${stop.length}`, `src/stream toCompletion() · run-events ${name}${label}`, () =>
        m.stream.toCompletion(fromArray(events), { ...streamContext(), stop }),
      );
    }
  }
}

async function probeHttp(m: Modules): Promise<void> {
  const config = makeConfig(m, VARIANTS[0]!, 'scope-probe-token', join(args.work, '..', 'claude-config'));
  const log = m.logger.createLogger('silent');
  const route = async (key: string, area: string, payload: unknown, eventsName: string, auth = true): Promise<void> => {
    const events = readJson<RunEvent[]>(`run-events/${eventsName}.json`);
    const app = m.server.buildServer({ config, log, router: m.router.createRouter(config, log), run: () => fromArray(events) });
    await attempt(key, area, async () => {
      const res = await app.inject({
        method: 'POST',
        url: m.chat.CHAT_PATH,
        headers: auth ? { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' } : { 'content-type': 'application/json' },
        payload: JSON.stringify(payload),
      });
      const { date: _date, connection: _conn, 'keep-alive': _keep, ...headers } = res.headers;
      return { status: res.statusCode, headers, body: res.body };
    });
    await app.close();
  };
  for (const name of names('requests').filter((n) => n !== 'rejects')) {
    const request = readJson<ChatRequest>(`requests/${name}.json`);
    await route(`http|${name}`, `src/http chat handler · fixture ${name} · run-events plain-text`, request, 'plain-text');
  }
  const edit = readJson<ChatRequest>('requests/edit.json');
  for (const eventsName of names('run-events')) {
    for (const stream of [true, false]) {
      await route(`http|edit|${eventsName}|${stream}`, `src/http chat handler · fixture edit · run-events ${eventsName} · stream ${stream}`, { ...edit, stream }, eventsName);
    }
  }
  for (const reject of readJson<{ name: string; request: ChatRequest }[]>('requests/rejects.json')) {
    await route(`http|rejects/${reject.name}`, `src/http chat handler · rejects ${reject.name}`, reject.request, 'plain-text');
  }
  await route('http|no-auth', 'src/http bearer check · no authorization header', edit, 'plain-text', false);
}

type CaptureModule = typeof import('../regression/capture.js');

async function probeWire(m: Modules, translated: Map<string, TranslateResult>): Promise<void> {
  let capture: CaptureModule;
  try {
    capture = await load<CaptureModule>('tools/regression/capture.ts');
  } catch (error) {
    observe('wire|unavailable', 'wire: Claude Code request (capture helper)', { probeError: String(error) });
    return;
  }
  const jobs: { key: string; area: string; t: TranslatedRequest; variant: Variant }[] = [];
  for (const variant of VARIANTS) {
    for (const [name, result] of translated) {
      if (!result.ok) continue;
      if (variant.name !== 'default' && !WIRE_ALL_VARIANTS.includes(name)) continue;
      jobs.push({ key: `${name}|${variant.name}`, area: `fixture ${name} · ${variant.name}`, t: result.value, variant });
    }
  }
  const VOLATILE = new Set(['content-length', 'host', 'connection', 'x-claude-code-session-id', 'x-client-request-id', 'x-stainless-retry-count', 'x-stainless-timeout']);
  const runJob = async (job: (typeof jobs)[number], index: number): Promise<void> => {
    // A config dir per job, named the same in both trees, so jobs can run side by side.
    const config = makeConfig(m, job.variant, capture.DUMMY_TOKEN, join(args.work, '..', 'claude-config', `wire-${index}`));
    try {
      const plan = await m.router.createRouter(config, m.logger.createLogger('silent')).route(job.t);
      const cap = await capture.captureRequest(job.t, plan, config);
      const body = structuredClone(cap.body) as Record<string, unknown> & { metadata?: { user_id?: string } };
      if (typeof body.metadata?.user_id === 'string') {
        try {
          const ids = JSON.parse(body.metadata.user_id) as Record<string, unknown>;
          for (const field of ['session_id', 'device_id', 'account_uuid']) if (field in ids) ids[field] = `<${field}>`;
          body.metadata.user_id = JSON.stringify(ids);
        } catch {
          /* not JSON: kept as it is */
        }
      }
      const headers = Object.fromEntries(Object.entries(cap.headers).filter(([name]) => !VOLATILE.has(name)).sort(([a], [b]) => a.localeCompare(b)));
      observe(`wire-body|${job.key}`, `wire: Claude Code request body · ${job.area}`, { path: cap.path, body });
      observe(`wire-headers|${job.key}`, `wire: Claude Code request headers · ${job.area}`, headers);
    } catch (error) {
      observe(`wire-body|${job.key}`, `wire: Claude Code request body · ${job.area}`, { probeError: String(error) });
    }
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: WIRE_CONCURRENCY }, async () => {
      while (next < jobs.length) {
        const index = next++;
        await runJob(jobs[index]!, index);
      }
    }),
  );
  // Folders Claude Code makes under /tmp/claude-<uid>/ for this work dir (the own label adds them).
  try {
    const dir = m.transcript.claudeTempProjectDir(args.work);
    if (dir) rmSync(dir, { recursive: true, force: true });
  } catch {
    /* older trees have no such helper */
  }
}

async function main(): Promise<void> {
  mkdirSync(args.work, { recursive: true });
  const m = await loadModules();
  probeContract(m);
  const config = makeConfig(m, VARIANTS[0]!, 'scope-probe-token', join(args.work, '..', 'claude-config'));
  const translated = translateAll(m, config);
  await probeTranslate(m, config, translated);
  await probeRouteAndOptions(m, translated);
  await probeStream(m);
  await probeHttp(m);
  if (args.wire) await probeWire(m, translated);
  writeFileSync(args.out, JSON.stringify(output, null, 1));
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exit(2);
  },
);
