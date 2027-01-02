import { describe, expect, it } from 'vitest';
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
  const recall = createThinkingMemory(now, maxSize);
  recall(req(START), undefined).remember([think('1'), use('c1')]);
  recall(req(ONE), undefined).remember([think('2'), use('c2')]);
  recall(req(TWO), undefined).remember([think('3'), use('c3')]);
  return recall;
}
const signatures = (recall: ReturnType<typeof createThinkingMemory>, t: TranslatedRequest, split?: number): string[] =>
  [...recall(t, split).thinking.values()].flatMap((blocks) => blocks.flatMap((block) => (block.type === 'thinking' ? [block.thinking] : [])));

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

  it('leaves it out when the system prompt is split elsewhere, which changes its blocks', () => {
    expect(signatures(seen(), req(THREE), 1)).toEqual([]);
  });

  it('leaves it out when a note moves along with the latest message', () => {
    const recall = createThinkingMemory();
    recall(req([...START, system('note')]), undefined).remember([think('1'), use('c1')]);
    expect(signatures(recall, req([...ONE, system('note')]))).toEqual([]);
    expect(signatures(recall, req([...START, system('note'), ...ONE.slice(1)]))).toEqual(['1']);
  });

  it('never leaves a gap: thinking made without the earlier blocks goes back without them', () => {
    const recall = seen();
    recall(req(THREE, { reasoning_effort: 'low' }), undefined).remember([think('low'), use('c4')]);
    // Only 4 fits a low-effort request. Back at the first effort, 1 to 3 fit and 4 does not.
    const four = [...THREE, call('c4'), result('c4')];
    expect(signatures(recall, req(four, { reasoning_effort: 'low' }))).toEqual(['low']);
    expect(signatures(recall, req(four))).toEqual(['1', '2', '3']);
  });

  it('drops older blocks when a newer one was made without them', () => {
    let time = 0;
    const recall = createThinkingMemory(() => time);
    recall(req(START), undefined).remember([think('1'), use('c1')]);
    // A reply made while 1 was not known: as after a restart.
    const other = createThinkingMemory(() => time);
    other(req(ONE), undefined).remember([think('2'), use('c2')]);
    expect(signatures(other, req(TWO))).toEqual(['2']);
    other(req(START), undefined).remember([think('1'), use('c1')]);
    expect(signatures(other, req(TWO))).toEqual(['2']);
  });

  it('needs the reply as the model gave it, apart from trimmed text', () => {
    const recall = createThinkingMemory();
    recall(req(START), undefined).remember([think('1'), { type: 'text', text: 'Looking.\n\n' }, use('c1')]);
    const after = (message: OpenAIMessage) => recall(req([...START, message, result('c1')]), undefined).thinking;
    expect([...after(call('c1', 'Looking.')).values()]).toEqual([[think('1'), { type: 'text', text: 'Looking.' }, use('c1')]]);
    expect([...after(call('c1', 'Looking.\n\n')).values()][0]![1]).toEqual({ type: 'text', text: 'Looking.\n\n' });
    expect(after(call('c1', 'Something else.')).size).toBe(0);
    expect(after(call('c1', 'Looking.', '{"name":"b"}')).size).toBe(0);
  });

  it('keeps thinking between text only when the text is exactly the same', () => {
    const recall = createThinkingMemory();
    const blocks: ReplyBlock[] = [think('1'), { type: 'text', text: 'One. ' }, think('2'), use('c1')];
    recall(req(START), undefined).remember(blocks);
    expect([...recall(req([...START, call('c1', 'One. '), result('c1')]), undefined).thinking.values()]).toEqual([blocks]);
    expect(recall(req([...START, call('c1', 'One.'), result('c1')]), undefined).thinking.size).toBe(0);
  });

  it('leaves it out, without an error, when the model wrote arguments that are not JSON', () => {
    const recall = createThinkingMemory();
    recall(req(START), undefined).remember([think('1'), use('c1', '{"name": a')]);
    expect(signatures(recall, req(ONE))).toEqual([]);
  });

  it('remembers nothing for a reply without thinking or without a call', () => {
    const recall = createThinkingMemory();
    recall(req(START), undefined).remember([use('c1')]);
    recall(req(START), undefined).remember([think('1'), { type: 'text', text: 'Hi.' }]);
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

describe('the router', () => {
  it('stores the blocks in front of the call, with the note after every earlier result', async () => {
    const router = createRouter(toolsConfig());
    (await router.route(req(START))).onToolReply!([think('1'), { type: 'redacted_thinking', data: 'x' }, use('c1')]);
    const plan = await router.route(req(TWO));
    expect(plan.thinkingRestored).toBe(1);
    const entries = (await plan.sessionStore.load({ projectKey: '', sessionId: plan.sessionId }))!;
    const contents = entries.map((entry) => (entry.message as { content: unknown }).content);
    expect(contents[1]).toEqual([think('1'), { type: 'redacted_thinking', data: 'x' }, { type: 'tool_use', id: 'c1', name: 'read', input: { name: 'a' } }]);
    expect(contents[3]).toBe('[End of tool results]');
    expect(contents[4]).toEqual([{ type: 'tool_use', id: 'c2', name: 'read', input: { name: 'a' } }]);
  });
});
