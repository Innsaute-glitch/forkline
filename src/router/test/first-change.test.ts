import { describe, expect, it } from 'vitest';
import type { HistoryItem, TranslatedRequest } from '../../types.js';
import { createChangeFinder } from '../first-change.js';

const user = (content: string) => ({ role: 'user' as const, content });
const assistant = (content: string) => ({ role: 'assistant' as const, content });
const system = (content: string) => ({ role: 'system' as const, content });
const request = (over: Partial<TranslatedRequest> = {}): TranslatedRequest => ({
  responseModel: 'm',
  claudeModel: 'm',
  systemPrompt: ['header', 'rules', 'lore'],
  history: [user('one'), assistant('two')],
  livePrompt: user('three'),
  params: {} as TranslatedRequest['params'],
  adjustments: [],
  ...over,
});
/** What the finder says about `second`, after `first`. */
const after = (first: TranslatedRequest, second: TranslatedRequest): string | null => {
  const find = createChangeFinder();
  expect(find(first)).toBeNull();
  return find(second);
};

describe('the first change', () => {
  it('is none for the same request again', () => {
    expect(after(request(), request())).toBe('none');
  });

  it('names the system text or the message, counted from 1', () => {
    expect(after(request(), request({ systemPrompt: ['header', 'rules', 'other lore'] }))).toBe('system 3/3');
    expect(after(request(), request({ history: [user('one'), assistant('swiped')] }))).toBe('message 2/3 (assistant)');
    expect(after(request(), request({ livePrompt: user('edited') }))).toBe('message 3/3 (user)');
  });

  it('is the first new message on a next turn', () => {
    const next = request({ history: [user('one'), assistant('two'), user('three'), assistant('four')], livePrompt: user('five') });
    expect(after(request(), next)).toBe('message 4/5 (assistant)');
  });

  it('counts notes stored before the latest message after it, where the model gets them', () => {
    const noted = (note: string): HistoryItem[] => [user('one'), assistant('two'), system('fixed'), system(note)];
    expect(after(request({ history: noted('a') }), request({ history: noted('b') }))).toBe('note 2/2 after the latest message');
  });

  it('is the end when the request only stops earlier', () => {
    expect(after(request({ history: [user('one'), assistant('two'), system('note')] }), request())).toBe('end');
  });

  it('is null for another chat, another model or other tools', () => {
    expect(after(request(), request({ systemPrompt: ['header', 'else'] }))).toBeNull();
    expect(after(request(), request({ claudeModel: 'n' }))).toBeNull();
    expect(after(request(), request({ tools: [{ name: 'roll', description: '', inputSchema: {} }] }))).toBeNull();
  });

  it('compares with the closest request, not the newest, and forgets after an hour', () => {
    let now = 0;
    const find = createChangeFinder(() => now);
    find(request());
    find(request({ systemPrompt: ['header', 'else'] }));
    expect(find(request({ livePrompt: user('edited') }))).toBe('message 3/3 (user)');
    now = 61 * 60 * 1000;
    expect(find(request())).toBeNull();
  });
});
