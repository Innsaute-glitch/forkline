import { afterEach, describe, expect, it, vi } from 'vitest';
import { toolsConfig } from '../../test/helpers.js';
import { translate } from '../../translator/index.js';
import type { ChatRequest, OpenAIMessage, ReplyBlock, TranslatedRequest } from '../../types.js';
import { createRouter } from '../index.js';
import { createThinkingMemory } from '../thinking-memory.js';

const user = (content: string): OpenAIMessage => ({ role: 'user', content });
const system = (content: string): OpenAIMessage => ({ role: 'system', content });
const call = (id: string, content: string | null = null, args = '{"name":"a"}'): OpenAIMessage => ({
  role: 'assistant',
  content,
  tool_calls: [{ id, type: 'function', function: { name: 'read', arguments: args } }],
});
const result = (id: string, content = `result ${id}`): OpenAIMessage => ({ role: 'tool', tool_call_id: id, content });
const think = (text: string): ReplyBlock => ({ type: 'thinking', thinking: text, signature: `signed ${text}` });
const use = (id: string, json = '{"name": "a"}'): ReplyBlock => ({ type: 'tool_use', id, name: 'read', json });
const tools = [{ type: 'function', function: { name: 'read', description: 'Reads.', parameters: { type: 'object', properties: {} } } }];

const req = (messages: OpenAIMessage[], extra: Partial<ChatRequest> = {}): TranslatedRequest => {
  const out = translate({ model: 'claude-haiku-5-5', messages: [system('Help.'), ...messages], tools, ...extra }, toolsConfig());
  if (!out.ok) throw new Error(out.error.message);
  return out.value;
};

const START = [user('Find it.')];
const ONE = [...START, call('c1'), result('c1')];
const TWO = [...ONE, call('c2'), result('c2')];
const THREE = [...TWO, call('c3'), result('c3')];

/** A memory that has seen the steps of one chat, each with thinking. */
function seen(now?: () => number, maxSize?: number) {
  const recall = createThinkingMemory({ now, maxSize });
  recall(req(START)).remember([think('1'), use('c1')], undefined);
  recall(req(ONE)).remember([think('2'), use('c2')], undefined);
  recall(req(TWO)).remember([think('3'), use('c3')], undefined);
  return recall;
}
const signatures = (recall: ReturnType<typeof createThinkingMemory>, t: TranslatedRequest, onlySplit?: { at: number }): string[] =>
  [...recall(t, onlySplit).thinking.values()].flatMap((blocks) => blocks.flatMap((block) => (block.type === 'thinking' ? [block.thinking] : [])));

describe('thinking memory', () => {
  it('gives every step its thinking back, and keeps it on later turns', () => {
    expect(signatures(seen(), req(THREE))).toEqual(['1', '2', '3']);
    expect(signatures(seen(), req([...THREE, { role: 'assistant', content: 'Found.' }, user('Thanks.')]))).toEqual(['1', '2', '3']);
  });

  it('leaves out the thinking after anything that changed, and keeps what stands before it', () => {
    expect(signatures(seen(), req([user('Find that.'), ...THREE.slice(1)]))).toEqual([]);
    const edited = THREE.map((message) => (message.tool_call_id === 'c1' ? result('c1', 'edited') : message));
    expect(signatures(seen(), req(edited))).toEqual(['1']);
  });

  it.each<[string, Partial<ChatRequest>]>([
    ['the model', { model: 'claude-sonnet-5-5' }],
    ['the effort', { reasoning_effort: 'low' }],
    ['the tools', { tools: [...tools, { type: 'function', function: { name: 'z', description: '', parameters: { type: 'object' } } }] }],
  ])('leaves it out when %s changed', (_name, extra) => {
    expect(signatures(seen(), req(THREE, extra))).toEqual([]);
  });

  it('names the split the thinking was made with, and leaves it out when another one is fixed', () => {
    const recall = createThinkingMemory();
    recall(req(START)).remember([think('1'), use('c1')], 1);
    expect(recall(req(ONE)).split).toEqual({ at: 1 });
    expect(signatures(recall, req(ONE), { at: 1 })).toEqual(['1']);
    expect(signatures(recall, req(ONE), { at: 2 })).toEqual([]);
    expect(recall(req(START))).not.toHaveProperty('split');
  });

  it('never mixes thinking made with different splits', () => {
    const recall = createThinkingMemory();
    recall(req(START)).remember([think('1'), use('c1')], 1);
    recall(req(ONE)).remember([think('2'), use('c2')], undefined);
    expect(signatures(recall, req(TWO))).toEqual(['2']);
  });

  it('leaves it out when a note moves along with the latest message', () => {
    const recall = createThinkingMemory();
    recall(req([...START, system('note')])).remember([think('1'), use('c1')], undefined);
    expect(signatures(recall, req([...ONE, system('note')]))).toEqual([]);
    expect(signatures(recall, req([...START, system('note'), ...ONE.slice(1)]))).toEqual(['1']);
  });

  it('never leaves a gap: thinking made without the earlier blocks goes back without them', () => {
    const recall = seen();
    recall(req(THREE, { reasoning_effort: 'low' })).remember([think('low'), use('c4')], undefined);
    // Only 4 fits a low-effort request. Back at the first effort, 1 to 3 fit and 4 does not.
    const four = [...THREE, call('c4'), result('c4')];
    expect(signatures(recall, req(four, { reasoning_effort: 'low' }))).toEqual(['low']);
    expect(signatures(recall, req(four))).toEqual(['1', '2', '3']);
  });

  it('drops older blocks when a newer one was made without them', () => {
    let time = 0;
    const recall = createThinkingMemory({ now: () => time });
    recall(req(START)).remember([think('1'), use('c1')], undefined);
    // A reply made while 1 was not known: as after a restart.
    const other = createThinkingMemory({ now: () => time });
    other(req(ONE)).remember([think('2'), use('c2')], undefined);
    expect(signatures(other, req(TWO))).toEqual(['2']);
    other(req(START)).remember([think('1'), use('c1')], undefined);
    expect(signatures(other, req(TWO))).toEqual(['2']);
  });

  it('needs the reply as the model gave it, apart from trimmed text', () => {
    const recall = createThinkingMemory();
    recall(req(START)).remember([think('1'), { type: 'text', text: 'Looking.\n\n' }, use('c1')], undefined);
    const after = (message: OpenAIMessage) => recall(req([...START, message, result('c1')])).thinking;
    expect([...after(call('c1', 'Looking.')).values()]).toEqual([[think('1'), { type: 'text', text: 'Looking.' }, use('c1')]]);
    expect([...after(call('c1', 'Looking.\n\n')).values()][0]![1]).toEqual({ type: 'text', text: 'Looking.\n\n' });
    expect(after(call('c1', 'Something else.')).size).toBe(0);
    expect(after(call('c1', 'Looking.', '{"name":"b"}')).size).toBe(0);
  });

  it('keeps thinking between text only when the text is exactly the same', () => {
    const recall = createThinkingMemory();
    const blocks: ReplyBlock[] = [think('1'), { type: 'text', text: 'One. ' }, think('2'), use('c1')];
    recall(req(START)).remember(blocks, undefined);
    expect([...recall(req([...START, call('c1', 'One. '), result('c1')])).thinking.values()]).toEqual([blocks]);
    expect(recall(req([...START, call('c1', 'One.'), result('c1')])).thinking.size).toBe(0);
  });

  it('leaves it out, without an error, when the model wrote arguments that are not JSON', () => {
    const recall = createThinkingMemory();
    recall(req(START)).remember([think('1'), use('c1', '{"name": a')], undefined);
    expect(signatures(recall, req(ONE))).toEqual([]);
  });

  it('remembers nothing for a reply without thinking or without a call', () => {
    const recall = createThinkingMemory();
    recall(req(START)).remember([use('c1')], undefined);
    recall(req(START)).remember([think('1'), { type: 'text', text: 'Hi.' }], undefined);
    expect(signatures(recall, req(ONE))).toEqual([]);
  });

  it('forgets after a day without use, and the oldest first when it is full', () => {
    let time = 0;
    const recall = seen(() => time);
    time = 23 * 3_600_000;
    expect(signatures(recall, req(THREE))).toHaveLength(3);
    time += 23 * 3_600_000;
    expect(signatures(recall, req(THREE))).toHaveLength(3);
    time += 25 * 3_600_000;
    expect(signatures(recall, req(THREE))).toEqual([]);
    const two = JSON.stringify([think('1'), use('c1')]).length * 2;
    expect(signatures(seen(undefined, two), req(THREE))).toEqual(['2', '3']);
  });
});

describe('with allReplies', () => {
  const plan: ReplyBlock[] = [think('plan'), { type: 'text', text: 'Here is the plan. Shall I start?\n' }];
  const told = (content = 'Here is the plan. Shall I start?') => [...START, { role: 'assistant', content }, user('Go.')];
  const planned = (allReplies = true, extra: Partial<ChatRequest> = {}) => {
    const recall = createThinkingMemory({ allReplies });
    recall(req(START, extra)).remember(plan, undefined);
    return recall;
  };

  it('gives a plain reply its thinking back, and the steps after it theirs', () => {
    const recall = planned();
    expect(signatures(recall, req(told()))).toEqual(['plan']);
    recall(req(told())).remember([think('1'), use('c1')], undefined);
    expect(signatures(recall, req([...told(), call('c1'), result('c1')]))).toEqual(['plan', '1']);
  });

  it('is off by default, and in a chat without tools', () => {
    expect(signatures(planned(false), req(told()))).toEqual([]);
    const bare = { tools: undefined };
    expect(signatures(planned(true, bare), req(told(), bare))).toEqual([]);
  });

  it('leaves it out after an edit of the reply or of what came before', () => {
    expect(signatures(planned(), req(told('Here is another plan.')))).toEqual([]);
    expect(signatures(planned(), req([user('Find that.'), ...told().slice(1)]))).toEqual([]);
  });

  it('tells regenerated replies to the same message apart', () => {
    const recall = planned();
    recall(req(START)).remember([think('second'), { type: 'text', text: 'Second plan.' }], undefined);
    expect(signatures(recall, req(told()))).toEqual(['plan']);
    expect(signatures(recall, req(told('Second plan.')))).toEqual(['second']);
  });

  it('keeps a chat intact when another one gets the same reply in the same place', () => {
    const recall = planned();
    recall(req(told())).remember([think('1'), use('c1')], undefined);
    recall(req(START)).remember([think('other chat'), plan[1]!], undefined);
    expect(signatures(recall, req([...told(), call('c1'), result('c1')]))).toEqual(['plan', '1']);
  });

  it('counts the same reply in another chat as a use', () => {
    let time = 0;
    const recall = createThinkingMemory({ allReplies: true, now: () => time });
    recall(req(START)).remember(plan, undefined);
    time = 23 * 3_600_000;
    recall(req(START)).remember([think('other chat'), plan[1]!], undefined);
    time += 2 * 3_600_000;
    expect(signatures(recall, req(told()))).toEqual(['plan']);
  });

  it('never puts a step behind other thinking than it was made with', () => {
    const recall = planned();
    const ready = [...told(), { role: 'assistant', content: 'Ready.' }, user('Go on.')];
    const readyReply = (text: string): ReplyBlock[] => [think(text), { type: 'text', text: 'Ready.' }];
    recall(req(told())).remember(readyReply('ready'), undefined);
    recall(req(ready)).remember([think('1'), use('c1')], undefined);
    const after = req([...ready, call('c1'), result('c1')]);
    expect(signatures(recall, after)).toEqual(['plan', 'ready', '1']);
    // The same reply in the same place, made without the plan's thinking (no kept reply has split 9).
    recall(req(told()), { at: 9 }).remember(readyReply('other'), undefined);
    expect(signatures(recall, after)).toEqual(['1']);
  });

  it('remembers nothing for a reply with no text and no call', () => {
    const recall = createThinkingMemory({ allReplies: true });
    recall(req(START)).remember([think('1')], undefined);
    expect(signatures(recall, req(told()))).toEqual([]);
  });
});

describe('the router', () => {
  it('stores the blocks in front of the call, with the note after every earlier result', async () => {
    const router = createRouter(toolsConfig());
    (await router.route(req(START))).onReply!([think('1'), { type: 'redacted_thinking', data: 'x' }, use('c1')]);
    const plan = await router.route(req(TWO));
    expect(plan.thinkingRestored).toBe(1);
    const entries = (await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId }))!;
    const contents = entries.map((entry) => (entry.message as { content: unknown }).content);
    expect(contents[1]).toEqual([think('1'), { type: 'redacted_thinking', data: 'x' }, { type: 'tool_use', id: 'c1', name: 'read', input: { name: 'a' } }]);
    expect(contents[3]).toBe('[End of tool results]');
    expect(contents[4]).toEqual([{ type: 'tool_use', id: 'c2', name: 'read', input: { name: 'a' } }]);
  });

  describe('with a split system prompt', () => {
    afterEach(() => void vi.useRealTimers());
    const HOUR = 3_600_000;
    const rules = system('Rules. '.repeat(200));
    const chat = (note: string, messages: OpenAIMessage[]) => req([rules, system(note), ...messages]);
    /** A router that has split the prompt for a chat's first step, and has its thinking. */
    async function started() {
      vi.useFakeTimers({ toFake: ['Date'] });
      const router = createRouter(toolsConfig());
      await router.route(chat('other', START));
      const plan = await router.route(chat('note', START));
      expect(plan.cacheSplit).toBe(3);
      plan.onReply!([think('1'), use('c1')]);
      return router;
    }

    it('keeps the split the thinking was made with, after a pause and with another chat in between', async () => {
      const router = await started();
      vi.setSystemTime(Date.now() + 2 * HOUR);
      expect((await router.route(chat('note', [user('Another chat.')]))).cacheSplit).toBeUndefined();
      expect(await router.route(chat('note', ONE))).toMatchObject({ cacheSplit: 3, thinkingRestored: 1 });
    });

    it('picks a new split after a pause when there is no thinking to keep', async () => {
      const router = await started();
      vi.setSystemTime(Date.now() + 2 * HOUR);
      const edited = await router.route(chat('note', [user('Find that.'), ...ONE.slice(1)]));
      expect(edited.cacheSplit).toBeUndefined();
      expect(edited.thinkingRestored).toBe(0);
    });
  });
});
