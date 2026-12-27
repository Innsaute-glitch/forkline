// Check 25: the start flag `--short-history-cache`. The variable behind it is not in Claude Code's docs.
import { captureRequest, type CapturedBody } from '../capture.js';
import { assert, assistant, chat, expected, mustReply, padding, routerFor, system, translateChat, user } from '../harness.js';
import type { Check } from './types.js';

/** The lifetime at each cache point under `value`, in order. */
const lifetimes = (value: unknown): string[] =>
  typeof value !== 'object' || value === null
    ? []
    : Object.entries(value).flatMap(([key, inner]) => (key === 'cache_control' ? [(inner as { ttl?: string }).ttl ?? '5m'] : lifetimes(inner)));
const text = (body: CapturedBody): string => JSON.stringify([body.system, body.messages], (key, value: unknown) => (key === 'cache_control' ? undefined : value));

export const check25: Check = {
  id: '25',
  title: 'short history cache: only the cache point in the messages goes to 5 minutes, and the history is still read from cache',
  cost: 'Haiku x2, about 6k tokens each, plus local captures',
  async run(ctx) {
    const nonce = Math.random().toString(36).slice(2, 8);
    const messages = [system(padding(`${nonce}s`, 6000)), user(padding(`${nonce}u`, 6000)), assistant('Noted.'), user('Reply with one word: ready.')];
    const t = translateChat(ctx, messages);
    const capture = async (shortHistoryCache: boolean): Promise<CapturedBody> => {
      const config = { ...ctx.captureConfig, shortHistoryCache };
      return (await captureRequest(t, await routerFor(ctx, config).route(t), config)).body;
    };
    const [off, on] = [await capture(false), await capture(true)];
    assert(lifetimes(off.messages).join() === '1h', `without the flag the messages have ${lifetimes(off.messages).join() || 'no cache point'}, wanted 1h`);
    const want = expected(ctx, '5m', '1h');
    assert(lifetimes(on.messages).join() === want, `with the flag the messages have ${lifetimes(on.messages).join() || 'no cache point'}, wanted ${want}`);
    const kept = lifetimes(on.system);
    assert(kept.length > 0 && kept.every((ttl) => ttl === '1h'), `with the flag the system prompt has ${kept.join()}, wanted only 1h`);
    assert(text(on).replace(/cc_version=[^;]+;/, '') === text(off).replace(/cc_version=[^;]+;/, ''), 'the text sent differs with the flag');

    const live = { ...ctx, config: { ...ctx.config, shortHistoryCache: true } };
    mustReply('first request', await chat(live, t));
    const next = await chat(live, translateChat(live, [...messages, assistant('ready.'), user('Reply with one word: done.')]));
    mustReply('next turn', next);
    const share = (next.usage?.cacheReadTokens ?? 0) / next.totalInput;
    assert(share > 0.9, `the next turn read only ${(share * 100).toFixed(1)}% from cache`);
    return `messages 5m, system prompt 1h, same text; next turn read ${(share * 100).toFixed(1)}% from cache`;
  },
};
