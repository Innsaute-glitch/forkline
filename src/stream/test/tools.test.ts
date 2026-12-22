import { describe, expect, it } from 'vitest';
import { SSE_DONE } from '../../constants.js';
import { collect, fromArray, readFixture } from '../../test/helpers.js';
import type { RunEvent, StreamContext } from '../../types.js';
import { toCompletion, toSse } from '../index.js';

const usage = { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 };
const reply = (...middle: RunEvent[]): RunEvent[] => [
  { type: 'started', sessionId: 's', model: 'm' },
  ...middle,
  { type: 'finished', sessionId: 's', finishReason: 'tool_calls', usage },
];
const callA: RunEvent[] = [
  { type: 'tool-call', index: 0, id: 'a', name: 'read' },
  { type: 'tool-arguments', index: 0, json: '{"x":' },
  { type: 'tool-arguments', index: 0, json: '"User:"}' },
];
const callB: RunEvent[] = [
  { type: 'tool-call', index: 1, id: 'b', name: 'roll' },
  { type: 'tool-arguments', index: 1, json: '{}' },
];
let stops = 0;
const ctx = (stop: string[] = []): StreamContext => ({
  ...readFixture<Omit<StreamContext, 'onStopMatched' | 'onDone'>>('golden/stream-context.json'), stop, onStopMatched: () => void stops++, onDone: () => {},
});
interface Choice { delta: Record<string, unknown>; finish_reason: string | null }
const choices = async (events: RunEvent[], stop?: string[]): Promise<Choice[]> =>
  (await collect(toSse(fromArray(events), ctx(stop))))
    .filter((frame) => frame !== SSE_DONE)
    .flatMap((frame) => (JSON.parse(frame.slice('data: '.length)) as { choices: Choice[] }).choices);

describe('tool calls on the wire', () => {
  it('streams OpenAI tool_calls deltas with an index on each', async () => {
    const got = await choices(reply(...callA, ...callB));
    expect(got.map((choice) => choice.delta)).toEqual([
      { role: 'assistant', content: '' },
      { tool_calls: [{ index: 0, id: 'a', type: 'function', function: { name: 'read', arguments: '' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '{"x":' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"User:"}' } }] },
      { tool_calls: [{ index: 1, id: 'b', type: 'function', function: { name: 'roll', arguments: '' } }] },
      { tool_calls: [{ index: 1, function: { arguments: '{}' } }] },
      {},
    ]);
    expect(got.at(-1)!.finish_reason).toBe('tool_calls');
  });

  it('releases text held for a stop string before the call, and never matches inside arguments', async () => {
    const before = stops;
    const got = await choices(reply({ type: 'text', text: 'Ask Us' }, ...callA), ['User:']);
    const kinds = got.map((choice) => Object.keys(choice.delta).at(-1) ?? 'end');
    expect(kinds.indexOf('tool_calls')).toBeGreaterThan(kinds.lastIndexOf('content'));
    expect(got.map((choice) => choice.delta.content ?? '').join('')).toBe('Ask Us');
    expect(got.at(-1)!.finish_reason).toBe('tool_calls');
    expect(stops).toBe(before);
  });

  it('returns whole calls in JSON, with null content when there is no text', async () => {
    const result = await toCompletion(fromArray(reply(...callA, ...callB)), ctx());
    if (!result.ok) throw new Error('expected a reply');
    expect(result.body.choices[0]).toEqual({
      index: 0,
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'a', type: 'function', function: { name: 'read', arguments: '{"x":"User:"}' } },
          { id: 'b', type: 'function', function: { name: 'roll', arguments: '{}' } },
        ],
      },
    });
    const withText = await toCompletion(fromArray(reply({ type: 'text', text: 'Hm.' }, ...callB.map((e) => ({ ...e, index: 0 }) as RunEvent))), ctx());
    expect(withText).toMatchObject({ ok: true, body: { choices: [{ message: { content: 'Hm.' } }] } });
  });
});
