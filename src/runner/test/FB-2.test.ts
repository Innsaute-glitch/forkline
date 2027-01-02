// FB-2: the `started` event carries the counts of the API's `message_start`, so a reply that is
// stopped or breaks off can still log what the model read.
import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { collect, goldenConfig, readFixture } from '../../test/helpers.js';
import type { RoutePlan, TranslatedRequest } from '../../types.js';
import { run } from '../run.js';

const MODEL = 'claude-sonnet-5-5';
const start = (usage: Record<string, unknown>) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { model: MODEL, usage } } });

describe('FB-2', () => {
  it('puts the counts of the first message_start on `started`, with an absent cache count as 0', async () => {
    const queryFn = () =>
      Object.assign(
        (async function* () {
          yield start({ input_tokens: 40, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: null });
          yield start({ input_tokens: 7, output_tokens: 1, cache_read_input_tokens: 7, cache_creation_input_tokens: 7 });
        })(),
        { close: () => {} },
      ) as unknown as Query;
    const plan: RoutePlan = { case: 'D', sessionId: 'sid', sessionStore: { append: async () => {}, load: async () => null } };
    const translated = readFixture<TranslatedRequest>('golden/translated/greeting-lorebook.json');

    const events = await collect(run({ translated, plan, config: goldenConfig(), signal: new AbortController().signal }, queryFn));

    expect(events.filter((event) => event.type === 'started')).toEqual([
      { type: 'started', sessionId: 'sid', model: MODEL, usage: { inputTokens: 40, outputTokens: 1, cacheReadTokens: 900, cacheWriteTokens: 0 } },
    ]);
  });
});
