// Check 19: the own entrypoint label (start flag `--own-label`, wave EL).
import { realpathSync, rmSync } from 'node:fs';
import { claudeTempProjectDir } from '../../../src/transcript/index.js';
import { captureRequest, flattenMessages, systemBlocks, type CapturedBody } from '../capture.js';
import { assert, chat, expected, mustReply, quote, routerFor, system, translateChat, user, type Ctx } from '../harness.js';
import type { Check } from './types.js';

const label = (body: CapturedBody): string => /cc_entrypoint=([^;]+);/.exec(systemBlocks(body)[0] ?? '')?.[1] ?? '(none)';
/**
 * The whole body without what is meant to differ: the label and version in the billing line, and
 * the label and per-run ids in `metadata.user_id`.
 */
function rest(body: CapturedBody): string {
  const copy = structuredClone(body) as CapturedBody & { metadata?: { user_id?: string } };
  if (Array.isArray(copy.system) && copy.system[0]) {
    copy.system[0].text = copy.system[0].text.replace(/cc_version=[^;]+;/, '').replace(/cc_entrypoint=[^;]+;/, '');
  }
  if (typeof copy.metadata?.user_id === 'string') {
    const { cc_entrypoint: _label, session_id: _session, device_id: _device, ...kept } = JSON.parse(copy.metadata.user_id) as Record<string, unknown>;
    copy.metadata.user_id = JSON.stringify(kept);
  }
  return JSON.stringify(copy);
}
/** Headers that change per request or per run, and the label inside the user-agent. */
const VOLATILE_HEADERS = new Set(['content-length', 'host', 'connection', 'x-claude-code-session-id', 'x-client-request-id', 'x-stainless-retry-count', 'x-stainless-timeout']);
function headerRest(headers: Record<string, string | string[] | undefined>): string {
  const kept = Object.entries(headers)
    .filter(([name]) => !VOLATILE_HEADERS.has(name))
    .map(([name, value]) => [name, name === 'user-agent' ? String(value).replace(/\(external, [^,)]+/, '(external, <label>') : value]);
  return JSON.stringify(kept.sort(([a], [b]) => String(a).localeCompare(String(b))));
}
const SCRATCHPAD = /Scratchpad directory|# Environment update/;

async function capture(ctx: Ctx, ownLabel: boolean, firstMessage: 'seeded' | 'plain', history: boolean) {
  const config = { ...ctx.captureConfig, ownLabel, firstMessage };
  const messages = history
    ? [system('Reply with one word.'), user('Say ok.'), { role: 'assistant' as const, content: 'Ok.' }, user('Say yes.')]
    : [system('Reply with one word.'), user('Say ok.')];
  const t = translateChat(ctx, messages);
  const plan = await routerFor(ctx, config).route(t);
  const cap = await captureRequest(t, plan, config);
  return { plan, body: cap.body, headers: cap.headers, requests: cap.requestCount };
}

export const check19: Check = {
  id: '19',
  title: 'own entrypoint label: seeded requests change only in the label, with no scratchpad text; case A keeps sdk-ts',
  cost: 'Haiku x2, plus local captures',
  async run(ctx) {
    try {
      return await runCheck(ctx);
    } finally {
      // Claude Code's scratchpad folders for this suite's temp work folder. Captures bypass the runner's cleanup.
      const projectDir = claudeTempProjectDir(realpathSync(ctx.config.paths.workDir));
      if (projectDir !== null) rmSync(projectDir, { recursive: true, force: true });
    }
  },
};

async function runCheck(ctx: Ctx): Promise<string> {
  const lines: string[] = [];
  for (const [name, history, wantCase] of [
    ['first message', false, 'E'],
    ['rebuilt chat', true, 'D'],
  ] as const) {
    const off = await capture(ctx, false, 'seeded', history);
    const on = await capture(ctx, true, 'seeded', history);
    assert(on.plan.case === wantCase, `${name}: routed to case ${on.plan.case}, wanted ${wantCase}`);
    assert(label(off.body) === 'sdk-ts', `${name}: without the flag the label is ${label(off.body)}, wanted sdk-ts`);
    const want = expected(ctx, 'forkline', 'sdk-ts');
    assert(label(on.body) === want, `${name}: with the flag the label is ${label(on.body)}, wanted ${want}`);
    const text = JSON.stringify(on.body.messages);
    assert(!SCRATCHPAD.test(text), `${name}: scratchpad text is in the request: ${quote(flattenMessages(on.body).map((m) => m.text).join(' | '), 300)}`);
    assert(rest(on.body) === rest(off.body), `${name}: the request differs beyond the label: ${quote(rest(on.body), 300)}`);
    assert(headerRest(on.headers) === headerRest(off.headers), `${name}: the request headers differ beyond the label: ${quote(headerRest(on.headers), 300)}`);
    const agent = String(on.headers['user-agent']);
    assert(agent.includes(`(external, ${want},`), `${name}: user-agent is ${quote(agent)}, wanted the ${want} label`);
    assert(on.requests === off.requests, `${name}: ${on.requests} requests reached the server with the flag, ${off.requests} without`);
    lines.push(`${name} (${wantCase}): only the label changed`);
  }

  const plain = await capture(ctx, true, 'plain', false);
  assert(plain.plan.case === 'A', `plain first message: routed to case ${plain.plan.case}, wanted A`);
  assert(label(plain.body) === 'sdk-ts', `plain first message (case A): label is ${label(plain.body)}, wanted sdk-ts`);
  assert(!SCRATCHPAD.test(JSON.stringify(plain.body.messages)), 'plain first message (case A): scratchpad text is in the request');
  lines.push('case A: sdk-ts, no scratchpad');

  // The real API accepts the label and counts the same prompt the same: one small first message
  // on Haiku without the flag, then with it.
  const messages = [system('Reply with one word.'), user('Say ok.')];
  const without = await chat(ctx, translateChat(ctx, messages));
  mustReply('live first message without the flag', without);
  const live = { ...ctx, config: { ...ctx.config, ownLabel: true } };
  const result = await chat(live, translateChat(live, messages));
  mustReply('live first message with the own label', result);
  assert(
    result.totalInput === without.totalInput,
    `live input tokens: ${result.totalInput} with the flag, ${without.totalInput} without`,
  );
  return `${lines.join('; ')}; live reply ${quote(result.text, 40)}, ${result.totalInput} input tokens both ways`;
}
