// Checks 20 to 22, 26 and 27: the client's tools. The client runs them; Claude Code only passes the call on.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { TOOL_RESULTS_NOTE } from '../../../src/constants.js';
import { run, type QueryFn } from '../../../src/runner/index.js';
import type { OpenAIMessage, Router, RunEvent, TokenUsage, TranslatedRequest } from '../../../src/types.js';
import type { Config } from '../../../src/config.js';
import { captureRequest, type CapturedBody } from '../capture.js';
import { assert, type Ctx, expected, HAIKU, quote, routerFor, Skip, StopSuite, system, translateChat, user } from '../harness.js';
import type { Check } from './types.js';

const tool = (name: string, description: string, properties: Record<string, unknown>) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } },
});
const READ = tool('read_file', 'Returns the text of one file by its exact name.', { name: { type: 'string' } });
const SAVE = tool('save_text', 'Saves a long text.', { text: { type: 'string' } });
const HELPER = system('You help with a small set of files. Files may point to each other; read one at a time.');

const callMessage = (calls: { id: string; name: string; args: string }[], text = ''): OpenAIMessage => ({
  role: 'assistant',
  content: text === '' ? null : text,
  tool_calls: calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.args } })),
});
const resultMessage = (id: string, content: string): OpenAIMessage => ({ role: 'tool', tool_call_id: id, content });

interface Step {
  text: string;
  reasoning: string;
  calls: { id: string; name: string; args: string }[];
  finishReason: string | null;
  /** Requests that got a reply from the API. */
  requests: number;
  usage: TokenUsage | null;
}

/** One live request through the router and runner, counting the model's responses. */
async function step(ctx: Ctx, translated: TranslatedRequest, router: Router = routerFor(ctx)): Promise<Step> {
  const plan = await router.route(translated);
  const out: Step = { text: '', reasoning: '', calls: [], finishReason: null, requests: 0, usage: null };
  const counting: QueryFn = (params) => {
    const inner = query(params);
    const tapped = (async function* () {
      for await (const message of inner) {
        if (message.type === 'stream_event' && message.event.type === 'message_start') out.requests++;
        yield message;
      }
    })();
    return Object.assign(tapped, { close: () => inner.close() }) as unknown as ReturnType<QueryFn>;
  };
  ctx.liveCalls.count++;
  const signal = new AbortController().signal;
  for await (const event of run({ translated, plan, config: ctx.config, signal }, counting) as AsyncIterable<RunEvent>) {
    if (event.type === 'text') out.text += event.text;
    else if (event.type === 'reasoning') out.reasoning += event.text;
    else if (event.type === 'tool-call') out.calls[event.index] = { id: event.id, name: event.name, args: '' };
    else if (event.type === 'tool-arguments') out.calls[event.index]!.args += event.json;
    else if (event.type === 'finished') {
      out.finishReason = event.finishReason;
      out.usage = event.usage;
    }
    else if (event.type === 'error') {
      if (event.error.code === 'usage-limit') throw new StopSuite(event.error.message);
      assert(false, `the runner returned an error: ${event.error.code}: ${quote(event.error.message)}`);
    }
  }
  return out;
}

const needsTools = (ctx: Ctx): void => {
  if (ctx.config.outputLimit !== 'stop' || ctx.config.firstMessage !== 'seeded') throw new Skip('tools are off with this config');
};

export const check20: Check = {
  id: '20',
  title: 'client tools reach the API unchanged, and a request ending on tool results gets only the note',
  cost: 'none (local capture)',
  async run(ctx) {
    needsTools(ctx);
    const messages = [
      HELPER,
      user('Read a.txt and b.txt.'),
      callMessage([{ id: 'call_a', name: 'read_file', args: '{"name":"a.txt"}' }, { id: 'call_b', name: 'read_file', args: '{"name":"b.txt"}' }], 'Looking.'),
      resultMessage('call_a', 'RESULT A'),
      resultMessage('call_b', 'RESULT B'),
    ];
    const t = translateChat(ctx, messages, { extra: { tools: [SAVE, READ] } });
    const cap = await captureRequest(t, await routerFor(ctx, ctx.captureConfig).route(t), ctx.captureConfig);
    const wire = cap.body.tools as { name: string; description: string; input_schema: unknown }[];
    const sorted = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
    const want = [READ, SAVE].map(({ function: f }) => ({ name: f.name, description: f.description, input_schema: f.parameters }));
    assert(sorted(wire) === sorted(want), `the tools on the wire differ: ${quote(JSON.stringify(wire), 400)}`);

    const turns = cap.body.messages.filter((message) => message.role !== 'system');
    assert(turns.length === 3, `${turns.length} turns on the wire, wanted 3`);
    const blocks = turns[1]!.content as { type: string }[];
    assert(blocks.map((block) => block.type).join() === 'text,tool_use,tool_use', `the assistant turn is ${JSON.stringify(blocks.map((b) => b.type))}`);
    const last = turns[2]!.content as { type: string; tool_use_id?: string; content?: string; text?: string }[];
    const shown = last.map((block) => (block.type === 'text' ? block.text : `${block.tool_use_id}=${String(block.content)}`)).join('|');
    const note = expected(ctx, TOOL_RESULTS_NOTE, 'Continue from where you left off.');
    assert(shown === `call_a=RESULT A|call_b=RESULT B|${note}`, `the last turn is ${quote(shown, 300)}`);
    const all = JSON.stringify(cap.body.messages);
    for (const text of ['You have no tools', 'Continue from where', 'No response requested', '# Environment']) {
      assert(!all.includes(text), `Claude Code added text of its own: "${text}"`);
    }
    return `${wire.length} tools, 2 results and the note; nothing added`;
  },
};

const FILES: Record<string, string> = {
  'one.txt': 'The word is not here. Look in two.txt.',
  'two.txt': 'The word is marmalade.',
};

export const check21: Check = {
  id: '21',
  title: 'a tool chain costs one request per step and ends in an answer; a cut inside a call is length',
  cost: 'Haiku x4',
  async run(ctx) {
    needsTools(ctx);
    const messages = [HELPER, user('Find the word, starting at one.txt. Tell me the word.')];
    let last: Step | null = null;
    let steps = 0;
    for (; steps < 5; ) {
      steps++;
      last = await step(ctx, translateChat(ctx, messages, { extra: { tools: [READ] } }));
      const want = expected(ctx, 1, 2);
      assert(last.requests === want, `step ${steps} took ${last.requests} requests, wanted ${want}`);
      if (last.calls.length === 0) break;
      assert(last.finishReason === 'tool_calls', `step ${steps} has a call but finished as ${String(last.finishReason)}`);
      messages.push(callMessage(last.calls, last.text));
      for (const call of last.calls) {
        const { name } = JSON.parse(call.args) as { name: string };
        messages.push(resultMessage(call.id, FILES[name] ?? 'Error: no such file'));
      }
    }
    assert(last?.finishReason === 'stop' && /marmalade/i.test(last.text), `after ${steps} steps: ${String(last?.finishReason)}, ${quote(last?.text ?? '')}`);
    assert(!/(message|it) (was|is|came through|appears to be) (blank|empty)/i.test(last.text), `the reply calls the note blank: ${quote(last.text)}`);

    const cut = await step(ctx, translateChat(ctx, [user('Call save_text with a 600 word story about a lighthouse. Write nothing outside the call.')], { extra: { tools: [SAVE], max_tokens: 120 } }));
    assert(cut.finishReason === 'length', `the cut call finished as ${String(cut.finishReason)}, wanted length`);
    return `${steps} steps, 1 request each; cut call: length`;
  },
};

const THINKERS = ['claude-opus-5-6', 'claude-sonnet-5-6'];
const PUZZLE =
  'Three files are named after 17*23, 19*21 and 13*29, each number followed by .txt. Work out all three numbers carefully first, then read only the file with the largest number and tell me what it says.';

export const check22: Check = {
  id: '22',
  title: 'a step after a turn with thinking is accepted without that thinking, as after a restart or an edit',
  cost: `${THINKERS.join(' and ')}, 2 calls each`,
  async run(ctx) {
    needsTools(ctx);
    const notes: string[] = [];
    for (const model of THINKERS) {
      if (!ctx.config.models.some((entry) => entry.claudeModel === model && entry.clientTools)) continue;
      const messages = [HELPER, user(PUZZLE)];
      const options = { model, effort: 'high', extra: { tools: [READ] } };
      const first = await step(ctx, translateChat(ctx, messages, options));
      const call = first.calls[0];
      assert(call, `${model} made no call: ${quote(first.text)}`);
      messages.push(callMessage(first.calls, first.text), ...first.calls.map((c) => resultMessage(c.id, 'The kettle is copper.')));
      const second = await step(ctx, translateChat(ctx, messages, options));
      const want = expected(ctx, /copper/i, /porcelain/i);
      assert(second.finishReason === 'stop' && want.test(second.text), `${model} step 2: ${String(second.finishReason)}, ${quote(second.text)}`);
      notes.push(`${model}: ${first.reasoning.length} characters of thinking, then ${call.args}`);
      ctx.note(notes.at(-1)!);
    }
    if (notes.length === 0) throw new Skip('neither model is configured with clientTools');
    return notes.join('; ');
  },
};

/** A request without what does not count for a signature: cache points, and a lone text as a plain string. */
const signedPart = (body: CapturedBody, messages: number): string =>
  JSON.stringify(
    [body.system, body.tools, body.messages.slice(0, messages).map((m) => ({ ...m, content: typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content }))],
    (key, value: unknown) => (key === 'cache_control' ? undefined : value),
  );

/**
 * Live. Claude Code quietly drops thinking that the API refuses, so a good reply proves nothing: the
 * prompt has to be larger than the same one without the thinking. `next` returns null for a reply that
 * does not lead to the case being measured.
 */
async function measure(ctx: Ctx, config: Config, question: string, next: (first: Step, model: string) => OpenAIMessage[] | null): Promise<string[]> {
  const notes: string[] = [];
  const size = ({ usage }: Step): number => (usage ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : 0);
  for (const model of [HAIKU, ...THINKERS]) {
    if (!config.models.some((entry) => entry.claudeModel === model && entry.clientTools)) continue;
    const messages = [HELPER, user(question)];
    const options = { model, effort: 'high', extra: { tools: [READ] } };
    const router = routerFor(ctx, config);
    const first = await step(ctx, translateChat(ctx, messages, options), router);
    const reply = next(first, model);
    if (!reply) {
      ctx.note(`${model}: not the kind of reply this check needs, nothing to measure`);
      continue;
    }
    const thought = first.usage?.thinkingTokens ?? 0;
    // The two prompts differ in the thinking alone, so a few tokens are enough to tell.
    if (thought < 10) {
      ctx.note(`${model}: only ${thought} thinking tokens, nothing to measure`);
      continue;
    }
    const t = translateChat(ctx, [...messages, ...reply], options);
    const extra = size(await step(ctx, t, expected(ctx, router, routerFor(ctx)))) - size(await step(ctx, t));
    assert(extra > thought / 2, `${model}: ${thought} tokens of thinking, but the prompt grew by ${extra}: the API did not take it`);
    notes.push(`${model}: ${thought} thinking tokens, prompt ${extra} larger`);
    ctx.note(notes.at(-1)!);
  }
  return notes;
}

export const check26: Check = {
  id: '26',
  title: 'thinking goes back with the tool results, and the API takes it',
  cost: `local captures, then Haiku, ${THINKERS.join(' and ')}, 3 calls each`,
  async run(ctx) {
    needsTools(ctx);
    // Free: the blocks arrive untouched, and nothing in front of them differs from the request that made them.
    const local = routerFor(ctx, ctx.captureConfig);
    const thinking = { type: 'thinking' as const, thinking: 'Plan.', signature: Buffer.from('regression-signature').toString('base64') };
    const chat = [HELPER, user('Read a.txt, then b.txt.')];
    let previous: CapturedBody | null = null;
    for (const id of ['toolu_a', 'toolu_b', 'toolu_c']) {
      const t = translateChat(ctx, chat, { model: THINKERS[0], extra: { tools: [READ] } });
      const plan = await local.route(t);
      const { body } = await captureRequest(t, plan, ctx.captureConfig);
      if (previous) {
        const count = previous.messages.length;
        assert(signedPart(body, count) === signedPart(previous, count), 'a later step changes what came before the thinking, so its signature no longer fits');
        const blocks = body.messages[count]?.content;
        assert(JSON.stringify(Array.isArray(blocks) ? blocks[0] : null) === JSON.stringify(thinking), `the thinking did not arrive: ${quote(JSON.stringify(blocks), 300)}`);
      }
      previous = body;
      plan.onReply!([thinking, { type: 'tool_use', id, name: 'read_file', json: '{"name":"a.txt"}' }]);
      chat.push(callMessage([{ id, name: 'read_file', args: '{"name":"a.txt"}' }]), resultMessage(id, 'RESULT'));
    }

    const notes = await measure(ctx, ctx.config, PUZZLE, (first, model) => {
      assert(first.calls[0], `${model} made no call: ${quote(first.text)}`);
      return [callMessage(first.calls, first.text), ...first.calls.map((c) => resultMessage(c.id, 'The kettle is copper.'))];
    });
    if (notes.length === 0) throw new Skip('no model thought enough to measure');
    return notes.join('; ');
  },
};

export const check27: Check = {
  id: '27',
  title: 'with --keep-all-thinking, the thinking of a plain reply goes back too',
  cost: `Haiku, ${THINKERS.join(' and ')}, 3 calls each`,
  async run(ctx) {
    needsTools(ctx);
    const question = `${PUZZLE} Do not read anything yet: say which file it is, and ask me if you may start.`;
    const notes = await measure(ctx, { ...ctx.config, keepAllThinking: true }, question, (first) => {
      // A model that reads the file at once says nothing about the flag.
      if (first.calls.length > 0 || first.text.trim() === '') return null;
      return [{ role: 'assistant', content: first.text }, user('Yes, go on.')];
    });
    if (notes.length === 0) throw new Skip('no model thought enough to measure');
    return notes.join('; ');
  },
};
