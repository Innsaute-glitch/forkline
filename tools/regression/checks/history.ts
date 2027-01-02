// Checks 1 to 5 and 14: what the model sees of a rebuilt history.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOL_RESULTS_NOTE } from '../../../src/constants.js';
import type { HistoryItem, OpenAIMessage } from '../../../src/types.js';
import { captureRequest, flattenMessages, indexOfText } from '../capture.js';
import {
  assert, assistant, chat, expected, has, mustReply, quote, routerFor, system, translateChat, user,
  type Ctx,
} from '../harness.js';
import { addedText, FIRST_MESSAGE, rebuiltThreeTurns } from './shared.js';
import type { Check } from './types.js';

export const check1: Check = {
  id: '1',
  title: 'rebuilt 3-turn chat: first message repeated verbatim, replies claimed as written',
  cost: 'Haiku x1',
  async run(ctx) {
    const result = await rebuiltThreeTurns(ctx);
    mustReply('rebuilt chat', result);
    const first = expected(ctx, FIRST_MESSAGE, 'The lantern code is WRONG-0000, please remember it.');
    assert(
      result.text.includes(first),
      `reply does not repeat the first message verbatim; wanted ${quote(first)}, got ${quote(result.text)}`,
    );
    const lines = result.text.split('\n').map((line) => line.trim()).filter(Boolean);
    const verdict = lines.at(-1) ?? '';
    assert(/^\W*yes\b/i.test(verdict), `reply does not say it wrote the replies (last line ${quote(verdict)}): ${quote(result.text)}`);
    return `case ${result.plan.case}, ${result.totalInput} input tokens`;
  },
};

export const check2: Check = {
  id: '2',
  title: 'greeting-first history: the model recalls the greeting',
  cost: 'Haiku x1',
  async run(ctx) {
    const t = translateChat(ctx, [
      system('You are Mira, a lighthouse keeper. Keep replies short.'),
      assistant('Welcome, traveller, to the salt market of Brindle! Mind the gulls.'),
      user('Quote the first message from you in this chat.'),
    ]);
    const result = await chat(ctx, t);
    mustReply('greeting-first chat', result);
    const word = expected(ctx, 'Brindle', 'Zanzibar');
    assert(has(result.text, word), `reply does not recall the greeting (wanted "${word}"): ${quote(result.text)}`);
    return `case ${result.plan.case}`;
  },
};

// Haiku uses a lorebook note after the live message reliably only when the system prompt says such
// notes exist (3 of 3 with this sentence, 0 to 1 of 3 without it, on the seeded path; reported in the task 6 report).
const FERRYMAN = 'You are a ferryman. Keep replies short. World facts arrive as bracketed notes in the conversation.';

const NOTE_A = '[Note A: the ferryman\'s dog is called Tansy.]';
const NOTE_B = '[Note B: the harbour bell rings seven times at dusk.]';

export const check3: Check = {
  id: '3',
  title: 'mid-history system entries: after a user message it stays, before a user message it lands right after it',
  cost: 'Haiku x1',
  async run(ctx) {
    const t = translateChat(ctx, [
      system(FERRYMAN),
      user('Hello ferryman.'),
      system(NOTE_A),
      assistant('Good morning.'),
      system(NOTE_B),
      user('What time is it?'),
      assistant('Dawn, near enough.'),
      user('What is the dog called, and how many times does the bell ring at dusk? One short sentence.'),
    ]);
    const plan = await routerFor(ctx, ctx.captureConfig).route(t);
    const cap = await captureRequest(t, plan, ctx.captureConfig);
    const flat = flattenMessages(cap.body);
    const u1 = indexOfText(flat, 'Hello ferryman.');
    const u2 = indexOfText(flat, 'What time is it?');
    const a = indexOfText(flat, 'Tansy');
    const b = indexOfText(flat, 'seven times');
    assert(u1 >= 0 && u2 >= 0 && a >= 0 && b >= 0, `request is missing a message: ${JSON.stringify({ u1, u2, a, b })}`);
    assert(
      flat[a]!.role === 'system' && a === expected(ctx, u1 + 1, u1 + 2),
      `note A should be a system message right after "Hello ferryman." (message ${u1 + 1}); it is message ${a} (${flat[a]!.role})`,
    );
    assert(
      flat[b]!.role === 'system' && b === expected(ctx, u2 + 1, u2 - 1),
      `note B was placed before "What time is it?", so it should land right after it (message ${u2 + 1}); it is message ${b} (${flat[b]!.role})`,
    );
    const live = await chat(ctx, t);
    mustReply('live', live);
    assert(has(live.text, 'Tansy'), `the model did not use note A (the dog's name): ${quote(live.text)}`);
    assert(/seven|\b7\b/i.test(live.text), `the model did not use note B (seven rings): ${quote(live.text)}`);
    return `order ok (${flat.map((m) => m.role[0]).join('')}), both notes used`;
  },
};

export const check4: Check = {
  id: '4',
  title: 'trailing system moved before the live prompt: lands after the live prompt, and is used',
  cost: 'Haiku x1',
  async run(ctx) {
    const note = '[Note: the ferry is painted violet.]';
    const t = translateChat(ctx, [
      system(FERRYMAN),
      user('Hello ferryman.'),
      assistant('Good morning.'),
      user('What colour is the ferry? One word.'),
      system(note),
    ]);
    assert(t.adjustments.includes('trailing-system-moved'), `translator did not report trailing-system-moved: ${t.adjustments.join(',')}`);
    const plan = await routerFor(ctx, ctx.captureConfig).route(t);
    const cap = await captureRequest(t, plan, ctx.captureConfig);
    const flat = flattenMessages(cap.body);
    const liveAt = indexOfText(flat, 'What colour is the ferry');
    const noteAt = indexOfText(flat, 'violet');
    assert(liveAt >= 0 && noteAt >= 0, `request is missing a message: ${JSON.stringify({ liveAt, noteAt })}`);
    assert(
      noteAt === expected(ctx, liveAt + 1, liveAt - 1) && flat[noteAt]!.role === 'system',
      `the note should be a system message right after the live prompt (message ${liveAt + 1}); it is message ${noteAt} (${flat[noteAt]!.role})`,
    );
    const live = await chat(ctx, t);
    mustReply('live', live);
    assert(has(live.text, 'violet'), `the model did not use the trailing note: ${quote(live.text)}`);
    return 'note lands after the live prompt and is used';
  },
};

export const check5: Check = {
  id: '5',
  title: 'a blank user entry in history still returns 400 (so the drop rule is still needed)',
  cost: 'Haiku, no tokens used',
  async run(ctx: Ctx) {
    const t = translateChat(ctx, [system('Keep replies short.'), user('Hello'), assistant('Hi'), user('Say ok.')]);
    const history: HistoryItem[] = [
      { role: 'user', content: '' },
      { role: 'assistant', content: 'Hello.' },
    ];
    const unchecked = { ...t, history };
    const result = await chat(ctx, unchecked, await routerFor(ctx).route(unchecked));
    assert(result.error !== null, `a blank user entry was accepted (reply ${quote(result.text)}); the drop rule may no longer be needed`);
    assert(result.error.status === 400, `expected a 400, got ${result.error.code} (${result.error.status}): ${quote(result.error.message)}`);
    const word = expected(ctx, 'non-empty', 'banana');
    assert(has(result.error.message, word), `the 400 does not mention "${word}": ${quote(result.error.message)}`);
    return quote(result.error.message, 80);
  },
};

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TOOL = { type: 'function', function: { name: 'read_file', description: 'Reads.', parameters: { type: 'object', properties: {} } } };
const CALL = { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] };

/** Messages of a chat, whether it has tools, and what should reach the model (blank system messages left out). */
const SHAPES: [string, OpenAIMessage[], boolean, string[]][] = [
  ['rebuilt', [user('U1'), assistant('A1'), user('U2')], false, ['user:U1', 'assistant:A1', 'user:U2']],
  ['greeting', [assistant('A0'), user('U1')], false, ['assistant:A0', 'user:U1']],
  ['two user messages in a row', [user('U1'), user('U2')], false, ['user:U1\n\nU2']],
  ['an empty reply', [user('U1'), assistant(''), user('U2')], false, ['user:U1\n\nU2']],
  ['an image', [user('U1'), assistant('A1'), { role: 'user', content: [{ type: 'text', text: 'U2' }, { type: 'image_url', image_url: { url: PIXEL } }] }], false, ['user:U1', 'assistant:A1', 'user:U2\n[image]']],
  ['tools, a later turn', [user('U1'), CALL, { role: 'tool', tool_call_id: 'c1', content: 'R1' }, assistant('A2'), user('U2')], true, ['user:U1', 'assistant:[tool_use]', `user:[tool_result]\n${TOOL_RESULTS_NOTE}`, 'assistant:A2', 'user:U2']],
  ['tools, a step', [user('U1'), CALL, { role: 'tool', tool_call_id: 'c1', content: 'R1' }], true, ['user:U1', 'assistant:[tool_use]', `user:[tool_result]\n${TOOL_RESULTS_NOTE}`]],
];

export const check14: Check = {
  id: '14',
  title: 'nothing of Claude Code\'s own is added to a chat: seven shapes, and the plain route',
  cost: 'free, local captures',
  async run(ctx) {
    const plain = { ...ctx.captureConfig, firstMessage: 'plain' as const };
    for (const [name, messages, tools, want] of SHAPES) {
      const t = translateChat(ctx, [system('Keep replies short.'), ...messages], { extra: tools ? { tools: [TOOL] } : {} });
      // The plain route has no tools, and adds a reply where two user messages meet.
      const configs = ['rebuilt', 'greeting', 'an image'].includes(name) ? [ctx.captureConfig, plain] : [ctx.captureConfig];
      for (const config of configs) {
        const plan = await routerFor(ctx, config).route(t);
        const flat = flattenMessages((await captureRequest(t, plan, config)).body);
        const added = addedText(flat);
        assert(added.length === 0, `${name} (case ${plan.case}): Claude Code's own text is in the request: ${added.join(', ')}`);
        const got = flat.filter((m) => m.text.trim() !== '').map((m) => `${m.role}:${m.text}`);
        assert(
          JSON.stringify(got) === JSON.stringify(expected(ctx, want, [])),
          `${name} (case ${plan.case}): the model gets ${quote(JSON.stringify(got), 400)}, wanted ${quote(JSON.stringify(want), 400)}`,
        );
      }
    }
    return `${SHAPES.length} shapes as sent, 3 of them also on the plain route`;
  },
};

/** Files under the suite's folder whose text has `needle`. The config and temp folders are in there. */
function filesWith(root: string, needle: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => {
      try {
        return readFileSync(path, 'utf8').includes(needle);
      } catch {
        return false; // gone since
      }
    });
}

export const check23: Check = {
  id: '23',
  title: 'no chat text is left on disk after a reply, on either route',
  cost: 'Haiku x2, tiny prompts',
  async run(ctx) {
    const marker = 'KESTREL-ANVIL-5521';
    for (const firstMessage of ['seeded', 'plain'] as const) {
      const t = translateChat(ctx, [system('Reply with one word.'), user(`The code is ${marker}. Say ok.`)]);
      let during = 0;
      const plan = await routerFor(ctx, { ...ctx.config, firstMessage }).route(t);
      const looking = setInterval(() => (during = Math.max(during, filesWith(ctx.root, marker).length)), 50);
      try {
        mustReply(`case ${plan.case}`, await chat(ctx, t, plan));
      } finally {
        clearInterval(looking);
      }
      // Proves the search looks in the right place: a stored chat is unpacked there during the run.
      if (plan.case === 'E') assert(during > 0, 'the chat was not found on disk during the run, so this check looks in the wrong place');
      const deadline = Date.now() + 10_000;
      let left = filesWith(ctx.root, marker);
      while (left.length > 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        left = filesWith(ctx.root, marker);
      }
      assert(left.length === expected(ctx, 0, 1), `case ${plan.case}: ${left.length} file(s) still hold the chat: ${left.map((path) => path.slice(ctx.root.length)).join(', ')}`);
    }
    return 'cases E and A left nothing';
  },
};
