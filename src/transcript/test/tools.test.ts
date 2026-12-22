import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '../../types.js';
import { buildEntries } from '../index.js';

const ctx = () => {
  let n = 0;
  return { sessionId: 's', model: 'm', newUuid: () => `u${++n}`, now: () => 't' };
};
const call = (id: string) => ({ id, name: 'read', input: { name: id } });

describe('tool entries', () => {
  it('puts the results of one reply in one user entry, in the client order', () => {
    const history: HistoryItem[] = [
      { role: 'user', content: 'Q' },
      { role: 'assistant', content: 'Looking.', toolCalls: [call('a'), call('b')] },
      { role: 'tool', toolCallId: 'b', content: 'B' },
      { role: 'tool', toolCallId: 'a', content: 'A' },
      { role: 'assistant', content: '', toolCalls: [call('c')] },
      { role: 'tool', toolCallId: 'c', content: 'C' },
    ];
    const entries = buildEntries(history, ctx()) as unknown as { type: string; uuid: string; parentUuid: string | null; message: { content: unknown; stop_reason?: string } }[];
    expect(entries.map((entry) => entry.type)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(entries[1]!.message).toMatchObject({
      stop_reason: 'tool_use',
      content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', ...call('a') }, { type: 'tool_use', ...call('b') }],
    });
    expect(entries[2]!.message.content).toEqual([
      { type: 'tool_result', tool_use_id: 'b', content: 'B' },
      { type: 'tool_result', tool_use_id: 'a', content: 'A' },
    ]);
    // No text block at all: the API refuses a blank one.
    expect(entries[3]!.message.content).toEqual([{ type: 'tool_use', ...call('c') }]);
    entries.forEach((entry, i) => expect(entry.parentUuid).toBe(i === 0 ? null : entries[i - 1]!.uuid));
  });
});
