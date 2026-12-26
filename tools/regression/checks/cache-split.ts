// Check 24: the cache split. A system prompt that changes near its end keeps its first part cached.
import { randomUUID } from 'node:crypto';
import { translate } from '../../../src/translator/index.js';
import { CACHE_MARKER } from '../../../src/constants.js';
import { captureRequest, systemBlocks } from '../capture.js';
import { HAIKU, assert, chat, expected, mustReply, padding, routerFor, system, user, type Ctx } from '../harness.js';
import type { Check } from './types.js';

const NOTES = ['The lantern is lit.', 'The ferry is late.', 'The market is closed.', 'The bell rang twice.'];

function request(ctx: Ctx, manual: boolean, sheet: string, note: string) {
  const config = { ...ctx.config, manualDynamicCache: manual };
  const texts = [system(sheet), ...(manual ? [system(CACHE_MARKER)] : []), system(note)];
  const result = translate({ model: HAIKU, stream: true, reasoning_effort: 'low', messages: [...texts, user('Say OK.')] }, config);
  if (!result.ok) throw new Error(`translate failed (a suite bug): ${result.error.message}`);
  return result.value;
}

/** Sends the notes one after the other through one router, as a running server does. */
async function reads(ctx: Ctx, manual: boolean): Promise<string> {
  const nonce = randomUUID().slice(0, 8);
  const sheet = `Stay concise. Reference sheet ${nonce}:\n${padding(nonce, 16_000)}`;
  const router = routerFor(ctx, { ...ctx.config, manualDynamicCache: manual });
  // The marker works from the first request. The automatic split is found on the second one.
  const from = manual ? 1 : 2;
  const line: string[] = [];
  for (const [index, note] of NOTES.entries()) {
    const translated = request(ctx, manual, sheet, note);
    const result = await chat(ctx, translated, await router.route(translated));
    mustReply(`request ${index + 1}`, result);
    const share = result.usage!.cacheReadTokens / result.totalInput;
    line.push(`${(share * 100).toFixed(0)}%`);
    if (index >= from) {
      const want = expected(ctx, 0.9, 1.01);
      assert(share >= want, `${manual ? 'marker' : 'automatic'}: request ${index + 1} read ${result.usage!.cacheReadTokens} of ${result.totalInput} tokens from cache, wanted at least ${want * 100}%`);
    }
  }
  return line.join(' ');
}

/** The split must not change what the model reads. */
async function sameText(ctx: Ctx): Promise<void> {
  const translated = request(ctx, false, 'Stay concise.', 'The lantern is lit.');
  const plan = () => routerFor(ctx, ctx.captureConfig).route(translated);
  const text = async (split: object) => systemBlocks((await captureRequest(translated, { ...(await plan()), ...split }, ctx.captureConfig)).body).slice(1);
  const [whole, split] = await Promise.all([text({}), text({ cacheSplit: 2 })]);
  assert(split.length === whole.length + 1, `the marker gave ${split.length} system blocks, wanted ${whole.length + 1}`);
  assert(split.join('') === whole.join(''), 'the split changed the system text');
}

export const check24: Check = {
  id: '24',
  title: 'cache split: with a changing end, the first part of the system prompt is read from cache, automatically and by marker',
  cost: 'Haiku x8, about 6k tokens each, plus local captures',
  async run(ctx: Ctx) {
    const [automatic, marker] = await Promise.all([reads(ctx, false), reads(ctx, true), sameText(ctx)]);
    return `read from cache per request: automatic ${automatic}; marker ${marker}; same text sent`;
  },
};
