// Check 18: a reply that reaches max_tokens ends there, after one request (outputLimit "stop").
import { query } from '@anthropic-ai/claude-agent-sdk';
import { buildPrompt, buildQueryOptions } from '../../../src/runner/index.js';
import { assert, chat, expected, quote, routerFor, Skip, system, translateChat, user } from '../harness.js';
import type { Check } from './types.js';

const LIMIT = 60;
const STORY = 'Tell a long story about a lighthouse keeper, at least 400 words.';

export const check18: Check = {
  id: '18',
  title: `a reply cut at max_tokens (${LIMIT}) ends as length after one request, with no continuation`,
  cost: 'Haiku x2, about 60 output tokens each',
  async run(ctx) {
    if (ctx.config.outputLimit !== 'stop') throw new Skip(`config.outputLimit is "${ctx.config.outputLimit}"`);
    const t = translateChat(ctx, [system('You are a storyteller.'), user(STORY)], { extra: { max_tokens: LIMIT } });

    // Straight from the SDK, with Forkline's own options: Claude Code's result says how many
    // requests the turn took. Without the budget this is 4 (three continuations).
    const plan = await routerFor(ctx).route(t);
    ctx.liveCalls.count++;
    let turns = -1;
    let stopReason: string | null = null;
    let subtype = '';
    try {
      for await (const m of query({ prompt: buildPrompt(t, plan), options: buildQueryOptions(t, plan, ctx.config, new AbortController()) })) {
        if (m.type === 'result') {
          turns = m.num_turns;
          stopReason = m.stop_reason;
          subtype = m.subtype;
        }
      }
    } catch {
      /* the budget ending exits with code 1 after the result */
    }
    const want = expected(ctx, 1, 4);
    assert(turns === want, `the turn took ${turns} requests, wanted ${want} (result ${subtype}, stop_reason ${String(stopReason)})`);
    assert(subtype === 'error_max_budget_usd' && stopReason === 'max_tokens', `result was ${subtype} with stop_reason ${String(stopReason)}`);

    // Through Forkline's runner: the text up to the cut, as length.
    const result = await chat(ctx, t);
    assert(result.error === null, `the runner returned an error: ${result.error?.code}: ${quote(result.error?.message ?? '')}`);
    assert(result.finishReason === 'length', `finished with ${String(result.finishReason)}, wanted length`);
    assert(result.text.trim().length > 0, 'the cut reply has no text');
    // Four segments ran to about 700 characters on Haiku 5.5; one is about 160.
    assert(result.text.length < LIMIT * 6, `the reply has ${result.text.length} characters, more than one ${LIMIT}-token segment`);
    return `1 request; runner: length, ${result.text.length} characters, ${result.usage?.outputTokens ?? '?'} output tokens`;
  },
};
