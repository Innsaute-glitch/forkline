// Check 19: the own entrypoint label (start flag `--own-label`, wave EL).
import { captureRequest, flattenMessages, systemBlocks, type CapturedBody } from '../capture.js';
import { assert, chat, expected, mustReply, quote, routerFor, system, translateChat, user, type Ctx } from '../harness.js';
import type { Check } from './types.js';

const label = (body: CapturedBody): string => /cc_entrypoint=([^;]+);/.exec(systemBlocks(body)[0] ?? '')?.[1] ?? '(none)';
/** Everything but the billing line, which carries the label and a per-request version hash. */
const rest = (body: CapturedBody): string =>
  JSON.stringify({ system: systemBlocks(body).slice(1), messages: body.messages, tools: body.tools });
const SCRATCHPAD = /Scratchpad directory|# Environment update/;

async function capture(ctx: Ctx, ownLabel: boolean, firstMessage: 'seeded' | 'plain', history: boolean) {
  const config = { ...ctx.captureConfig, ownLabel, firstMessage };
  const messages = history
    ? [system('Reply with one word.'), user('Say ok.'), { role: 'assistant' as const, content: 'Ok.' }, user('Say yes.')]
    : [system('Reply with one word.'), user('Say ok.')];
  const t = translateChat(ctx, messages);
  const plan = await routerFor(ctx, config).route(t);
  const cap = await captureRequest(t, plan, config);
  return { plan, body: cap.body };
}

export const check19: Check = {
  id: '19',
  title: 'own entrypoint label: seeded requests change only in the label, with no scratchpad text; case A keeps sdk-ts',
  cost: 'Haiku x1, plus local captures',
  async run(ctx) {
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
      lines.push(`${name} (${wantCase}): only the label changed`);
    }

    const plain = await capture(ctx, true, 'plain', false);
    assert(plain.plan.case === 'A', `plain first message: routed to case ${plain.plan.case}, wanted A`);
    assert(label(plain.body) === 'sdk-ts', `plain first message (case A): label is ${label(plain.body)}, wanted sdk-ts`);
    assert(!SCRATCHPAD.test(JSON.stringify(plain.body.messages)), 'plain first message (case A): scratchpad text is in the request');
    lines.push('case A: sdk-ts, no scratchpad');

    // The real API accepts the label: one small first message on Haiku.
    const live = { ...ctx, config: { ...ctx.config, ownLabel: true } };
    const result = await chat(live, translateChat(live, [system('Reply with one word.'), user('Say ok.')]));
    mustReply('live first message with the own label', result);
    return `${lines.join('; ')}; live reply ${quote(result.text, 40)}, ${result.totalInput} input tokens`;
  },
};
