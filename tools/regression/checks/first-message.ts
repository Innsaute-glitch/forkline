// Check 17: the seeded first message (case E).
import { captureRequest, flattenMessages } from '../capture.js';
import { assert, chat, expected, has, mustReply, quote, routerFor, system, translateChat, user } from '../harness.js';
import { addedText } from './shared.js';
import type { Check } from './types.js';

const NOTE = '### Note\nThe harbour bell is painted blue.';
export const check17: Check = {
  id: '17',
  title: 'first message (case E): only the message reaches the model; a system entry after it lands after it, and is used',
  cost: 'Haiku x1, plus local captures',
  async run(ctx) {
    const shapes: string[] = [];
    for (const [label, messages, note] of [
      ['plain', [system('Reply with one word.'), user('Say ok.')], ''],
      ['with a note after it', [system('Reply with one word.'), user('Say ok.'), system(NOTE)], 'harbour bell is painted blue'],
    ] as const) {
      const t = translateChat(ctx, [...messages]);
      const plan = await routerFor(ctx, ctx.captureConfig).route(t);
      assert(plan.case === 'E', `${label}: routed to case ${plan.case}, wanted E`);
      const cap = await captureRequest(t, plan, ctx.captureConfig);
      const flat = flattenMessages(cap.body);
      const roles = flat.map((m) => m.role).join(',');
      const wantRoles = expected(ctx, 'user,system', 'system,user');
      assert(roles === wantRoles, `${label}: request messages are ${roles}, wanted ${wantRoles}: ${quote(JSON.stringify(flat))}`);
      assert(flat[0]!.text === 'Say ok.', `${label}: the user message reached the model as ${quote(flat[0]!.text)}`);
      const after = flat[1]!.text.trim();
      assert(note ? after.includes(note) : after === '', `${label}: the system message after it is ${quote(after)}`);
      const found = addedText(flat);
      assert(found.length === 0, `${label}: Claude Code's own text is in the request: ${found.join(', ')}`);
      shapes.push(`${label}: ${roles}`);
    }

    // With a character prompt, as real chats have. With no context at all ("Answer in one short
    // sentence.") Haiku 5.5 ignored a note in this slot 5 of 5 times (2026-12-11); the old route
    // only used it because it moved the note in front of the message.
    const persona = system('You are Mira, the harbourmaster of Brindle. Stay in character and keep replies short.');
    const t = translateChat(ctx, [persona, user('What colour is the harbour bell?'), system(NOTE)]);
    const result = await chat(ctx, t);
    mustReply('first message', result);
    assert(result.plan.case === 'E', `the live run was case ${result.plan.case}, wanted E`);
    const colour = expected(ctx, 'blue', 'green');
    assert(has(result.text, colour), `the reply did not use the note (wanted ${colour}): ${quote(result.text)}`);
    return `${shapes.join('; ')}; live reply used the note, ${result.totalInput} input tokens`;
  },
};
