import { describe, expect, it } from 'vitest';
import type { TranslatedRequest } from '../../types.js';
import { goldenConfig } from '../../test/helpers.js';
import { createCacheSplitter } from '../cache-split.js';
import { createRouter } from '../index.js';

const HOUR = 60 * 60 * 1000;
/** A request with the header and these system texts. */
const request = (texts: string[], over: Partial<TranslatedRequest> = {}): TranslatedRequest => ({
  responseModel: 'm',
  claudeModel: 'm',
  systemPrompt: ['header', ...texts],
  history: [],
  livePrompt: { role: 'user', content: 'Next.' },
  params: {} as TranslatedRequest['params'],
  adjustments: [],
  ...over,
});
/** Long texts, so that a note after them is small beside them. */
const RULES = 'rules '.repeat(100);
const SHEET = 'sheet '.repeat(110);
const OTHER_SHEET = 'other '.repeat(110);

describe('the automatic cache split', () => {
  it('splits where the system texts start to differ, and stays there', () => {
    const split = createCacheSplitter();
    expect(split(request([RULES, SHEET, 'note 1', 'end']))).toBeUndefined();
    expect(split(request([RULES, SHEET, 'note 2', 'end']))).toBe(3);
    // A small text more in common is not worth writing the long part again.
    expect(split(request([RULES, SHEET, 'note 2', 'other']))).toBe(3);
    expect(split(request([RULES, SHEET, 'end']))).toBe(3);
  });

  it('sends the same texts again exactly as before', () => {
    const split = createCacheSplitter();
    split(request([RULES, 'note 1']));
    expect(split(request([RULES, 'note 2']))).toBe(2);
    expect(split(request([RULES, 'note 2']))).toBe(2);
    expect(split(request([RULES, 'note 1']))).toBeUndefined();
  });

  it('does not split a system prompt that is steady as a whole', () => {
    const split = createCacheSplitter();
    for (let i = 0; i < 3; i++) expect(split(request([RULES, SHEET]))).toBeUndefined();
    // With a new text after it.
    expect(split(request([RULES, SHEET, 'note']))).toBe(3);
  });

  it('does not split when only the header is the same', () => {
    const split = createCacheSplitter();
    split(request(['one joined text, 1']));
    expect(split(request(['one joined text, 2']))).toBeUndefined();
  });

  it('is not held back by an unrelated chat, or by one that shares little', () => {
    const split = createCacheSplitter();
    split(request(['joined 1']));
    split(request(['joined 2']));
    split(request([RULES, OTHER_SHEET, 'note 1']));
    // The rules are common to both. The sheet joins them after two requests that had it too.
    expect(split(request([RULES, SHEET, 'note 1']))).toBe(2);
    expect(split(request([RULES, SHEET, 'note 2']))).toBe(2);
    expect(split(request([RULES, SHEET, 'note 3']))).toBe(3);
    // And the other chat keeps its own.
    expect(split(request([RULES, OTHER_SHEET, 'note 2']))).toBe(2);
    expect(split(request([RULES, OTHER_SHEET, 'note 3']))).toBe(3);
    expect(split(request([RULES, SHEET, 'note 4']))).toBe(3);
  });

  it('comes back after a single odd request', () => {
    const split = createCacheSplitter();
    split(request([RULES, SHEET, 'note 1']));
    split(request([RULES, SHEET, 'note 2']));
    expect(split(request([RULES, 'once', SHEET, 'note 3']))).toBe(2);
    expect(split(request([RULES, SHEET, 'note 4']))).toBe(3);
  });

  it('takes in a small steady text once it was missed often enough to pay for the longer split', () => {
    const split = createCacheSplitter();
    // A second character on the same long rules. Its card is about a third of the rules.
    const card = 'card '.repeat(40);
    split(request([RULES, SHEET, 'note 1']));
    const splits = Array.from({ length: 8 }, (_, i) => split(request([RULES, card, `note ${i}`])));
    expect(splits).toEqual([2, 2, 2, 2, 2, 3, 3, 3]);
  });

  it('finds the new split after an edit, once it is worth it', () => {
    const split = createCacheSplitter();
    split(request([RULES, SHEET, 'note 1']));
    split(request([RULES, SHEET, 'note 2']));
    // Everything after the edit is new, so only the part before it can be read.
    expect(split(request([RULES, OTHER_SHEET, 'note 3']))).toBe(2);
    expect(split(request([RULES, OTHER_SHEET, 'note 4']))).toBe(2);
    expect(split(request([RULES, OTHER_SHEET, 'note 5']))).toBe(3);
  });

  it('does not depend on the chat messages, which a client may cut off at the front', () => {
    const split = createCacheSplitter();
    const opening = (content: string) => ({ history: [{ role: 'user' as const, content }] });
    split(request([RULES, 'note 1'], opening('first')));
    expect(split(request([RULES, 'note 2'], opening('second')))).toBe(2);
  });

  it('treats each model on its own, as the cache does', () => {
    const split = createCacheSplitter();
    split(request([RULES, 'note 1']));
    expect(split(request([RULES, 'note 2'], { claudeModel: 'other' }))).toBeUndefined();
  });

  it('keeps the split for a day in a chat with tool steps, so that thinking signed for it still fits', () => {
    let time = 0;
    const split = createCacheSplitter(() => time);
    const steps = { history: [{ role: 'assistant' as const, content: '', toolCalls: [{ id: 'a', name: 'read', input: {} }] }] };
    split(request([RULES, 'note 1']));
    expect(split(request([RULES, 'note 2']))).toBe(2);
    time += 3 * HOUR;
    expect(split(request([RULES, 'note 2'], steps))).toBe(2);
    time += 23 * HOUR;
    expect(split(request([RULES, 'note 2'], steps))).toBe(2);
    time += 25 * HOUR;
    expect(split(request([RULES, 'note 2'], steps))).toBeUndefined();
  });

  it('picks a new split after an hour in a chat without tool steps', () => {
    let time = 0;
    const split = createCacheSplitter(() => time);
    expect(split(request([RULES, 'note 1']))).toBeUndefined();
    time += 2 * HOUR;
    split(request([RULES, 'note 2']));
    split(request([RULES, 'note 3']));
    expect(split(request([RULES, 'note 1']))).toBe(2);
  });

  it('forgets what was sent over an hour ago', () => {
    let now = 0;
    const split = createCacheSplitter(() => now);
    split(request([RULES, 'note 1']));
    now = HOUR;
    expect(split(request([RULES, 'note 2']))).toBe(2);
    now = 2 * HOUR + 1;
    expect(split(request([RULES, 'note 3']))).toBeUndefined();
  });

  it('remembers a limited number of requests, the latest ones', () => {
    const split = createCacheSplitter();
    split(request([RULES, 'note 1']));
    for (let i = 0; i < 200; i++) split(request([`joined ${i}`]));
    expect(split(request([RULES, 'note 2']))).toBeUndefined();
  });
});

describe('the split in the route plan', () => {
  it('is automatic by default, on every route', async () => {
    for (const firstMessage of ['seeded', 'plain'] as const) {
      const router = createRouter({ ...goldenConfig(), firstMessage });
      expect(await router.route(request(['rules', 'note 1']))).not.toHaveProperty('cacheSplit');
      expect((await router.route(request(['rules', 'note 2']))).cacheSplit).toBe(2);
    }
  });

  it('is only the client\'s marker with manualDynamicCache', async () => {
    const router = createRouter({ ...goldenConfig(), manualDynamicCache: true });
    await router.route(request(['rules', 'note 1']));
    expect(await router.route(request(['rules', 'note 2']))).not.toHaveProperty('cacheSplit');
    expect((await router.route(request(['rules', 'note 3'], { markedSplit: 2 }))).cacheSplit).toBe(2);
  });
});
