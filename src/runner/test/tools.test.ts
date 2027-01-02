import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { CLAUDE_ENV } from '../../constants.js';
import { collect, readFixture, toolsConfig } from '../../test/helpers.js';
import type { ClientTool, RoutePlan, RunEvent, TranslatedRequest } from '../../types.js';
import { clientToolServer } from '../client-tools.js';
import { buildQueryOptions } from '../options.js';
import { run } from '../run.js';

type Msg = Record<string, unknown>;
const MODEL = 'claude-sonnet-5-5';
const tools: ClientTool[] = ['roll', 'read'].map((name) => ({ name, description: 'd', inputSchema: { type: 'object', 'x-kept': 1 } }));
const plan: RoutePlan = { case: 'D', sessionId: 'sid', sessionStore: { append: async () => {}, load: async () => null } };
const translated = (over: Partial<TranslatedRequest> = {}): TranslatedRequest => ({
  ...readFixture<TranslatedRequest>('golden/translated/greeting-lorebook.json'), tools, ...over,
});

const init = (names: string[]): Msg => ({ type: 'system', subtype: 'init', model: MODEL, tools: names });
const ev = (event: Msg): Msg => ({ type: 'stream_event', parent_tool_use_id: null, event });
const start = ev({ type: 'message_start', message: { model: MODEL, usage: { input_tokens: 2 } } });
const open = (index: number, id: string, name: string) => ev({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } });
const json = (index: number, partial_json: string) => ev({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } });
const text = (value: string) => ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: value } });
const stop = (index: number) => ev({ type: 'content_block_stop', index });
const end = (stop_reason: string | null) => ev({ type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 9 } });
const budget: Msg = { type: 'result', subtype: 'error_max_budget_usd', is_error: true, stop_reason: null, errors: ['Reached maximum budget'], usage: {}, modelUsage: { [MODEL]: { inputTokens: 2, outputTokens: 9, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } };

async function events(script: Msg[], t = translated(), onReply?: RoutePlan['onReply']): Promise<{ events: RunEvent[]; read: number }> {
  let read = 0;
  const queryFn = () => {
    const generator = (async function* () {
      for (const message of script) {
        read++;
        yield message;
      }
    })();
    return Object.assign(generator, { close: () => {} }) as unknown as Query;
  };
  const signal = new AbortController().signal;
  return { events: await collect(run({ translated: t, plan: { ...plan, onReply }, config: toolsConfig(), signal }, queryFn)), read };
}

describe('tool calls in the run loop', () => {
  it('streams text, then parallel calls numbered from 0, and finishes as tool_calls', async () => {
    const { events: got } = await events([
      init(['read', 'roll']), start, text('Looking.'), stop(0),
      open(1, 'a', 'read'), json(1, ''), json(1, '{"name":'), json(1, '"x"}'), stop(1),
      open(2, 'b', 'roll'), json(2, ''), stop(2), end('tool_use'), budget,
    ]);
    expect(got.slice(1)).toEqual([
      { type: 'text', text: 'Looking.' },
      { type: 'tool-call', index: 0, id: 'a', name: 'read' },
      { type: 'tool-arguments', index: 0, json: '{"name":' },
      { type: 'tool-arguments', index: 0, json: '"x"}' },
      { type: 'tool-call', index: 1, id: 'b', name: 'roll' },
      { type: 'tool-arguments', index: 1, json: '{}' },
      { type: 'finished', sessionId: 'sid', finishReason: 'tool_calls', usage: { inputTokens: 2, outputTokens: 9, cacheReadTokens: 0, cacheWriteTokens: 0 } },
    ]);
  });

  it('hands over a complete reply with its signed thinking, before the run ends', async () => {
    const delta = (index: number, value: Msg) => ev({ type: 'content_block_delta', index, delta: value });
    const script = [
      init(['read', 'roll']), start,
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }),
      delta(0, { type: 'thinking_delta', thinking: 'Pl' }), delta(0, { type: 'thinking_delta', thinking: 'an' }), delta(0, { type: 'signature_delta', signature: 'SIG' }), stop(0),
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'redacted_thinking', data: 'DATA' } }), stop(1),
      ev({ type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } }), delta(2, { type: 'text_delta', text: 'Looking.' }), stop(2),
      open(3, 'a', 'read'), json(3, '{"name":'), json(3, '"x"}'), stop(3),
    ];
    const close = ev({ type: 'message_stop' });
    const replies: unknown[] = [];
    const { events: got } = await events([...script, end('tool_use'), close, budget], translated(), (blocks) => replies.push(blocks));
    expect(replies).toEqual([[
      { type: 'thinking', thinking: 'Plan', signature: 'SIG' },
      { type: 'redacted_thinking', data: 'DATA' },
      { type: 'text', text: 'Looking.' },
      { type: 'tool_use', id: 'a', name: 'read', json: '{"name":"x"}' },
    ]]);
    // The signature is for Claude alone.
    expect(JSON.stringify(got)).not.toContain('SIG');
    await events([...script, end('max_tokens'), close, budget], translated(), (blocks) => replies.push(blocks));
    expect(replies).toHaveLength(1);
    await events([init(['read', 'roll']), start, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }), text('Done.'), stop(0), end('end_turn'), close, budget], translated(), (blocks) => replies.push(blocks));
    expect(replies[1]).toEqual([{ type: 'text', text: 'Done.' }]);
  });

  it('a cut inside a call is length, although a second delta has no reason', async () => {
    const { events: got } = await events([init(['read', 'roll']), start, open(0, 'a', 'read'), json(0, '{"na'), end('max_tokens'), end(null), budget]);
    expect(got.at(-1)).toMatchObject({ type: 'finished', finishReason: 'length' });
    expect(got).not.toContainEqual({ type: 'tool-arguments', index: 0, json: '{}' });
  });

  it('a reply closed with no stop reason after a call is length, and without a call an error', async () => {
    const close = ev({ type: 'message_stop' });
    const cut = await events([init(['read', 'roll']), start, open(0, 'a', 'read'), json(0, '{}'), stop(0), end(null), close, budget]);
    expect(cut.events.at(-1)).toMatchObject({ type: 'finished', finishReason: 'length' });
    const plain = await events([init(['read', 'roll']), start, text('Hel'), end(null), close, budget]);
    expect(plain.events.at(-1)).toMatchObject({ type: 'error', error: { code: 'upstream' } });
    const never = await events([init(['read', 'roll']), start, open(0, 'a', 'read'), json(0, '{}'), stop(0), budget]);
    expect(never.events.at(-1)).toMatchObject({ type: 'error', error: { code: 'upstream' } });
  });

  it('a tool_use ending with no call seen is an error', async () => {
    const { events: got } = await events([init(['read', 'roll']), start, end('tool_use'), budget]);
    expect(got.at(-1)).toMatchObject({ type: 'error', error: { code: 'upstream' } });
  });

  it('stops at init when Claude Code dropped a tool, or added one', async () => {
    const dropped = await events([init(['read']), start, text('x'), end('end_turn'), budget]);
    expect(dropped.events).toEqual([{ type: 'error', error: { code: 'upstream-invalid-request', status: 400, message: 'Claude Code did not accept these tools: roll' } }]);
    expect(dropped.read).toBe(1);
    const added = await events([init(['read', 'roll', 'Bash']), start]);
    expect(added.events).toMatchObject([{ type: 'error', error: { code: 'upstream' } }]);
  });

  it('does not look at the tool list of a request without tools', async () => {
    const { tools: _tools, ...plain } = translated();
    const { events: got } = await events([{ type: 'system', subtype: 'init', model: MODEL }, start, text('x'), end('end_turn'), budget], plain);
    expect(got.at(-1)).toMatchObject({ type: 'finished', finishReason: 'stop' });
  });
});

describe('query options with tools', () => {
  it('changes only mcpServers and one env variable', () => {
    const { tools: _tools, ...plain } = translated();
    const without = buildQueryOptions(plain, plan, toolsConfig(), new AbortController(), {});
    const { mcpServers, env, ...rest } = buildQueryOptions(translated(), plan, toolsConfig(), without.abortController!, {});
    expect({ ...rest, mcpServers: {}, env: without.env }).toEqual(without);
    expect(env).toEqual({ ...without.env, [CLAUDE_ENV.mcpNoPrefix]: '1' });
    expect(Object.keys(mcpServers!)).toEqual(['client']);
    expect(rest.tools).toEqual([]);
    expect(rest).not.toHaveProperty('allowedTools');
  });
});

describe('the client tool server', () => {
  it('lists the tools untouched and refuses to run one', async () => {
    const sent: Msg[] = [];
    const transport: { onmessage?: (m: Msg) => void; send: (m: unknown) => Promise<void> } = { send: async (m) => void sent.push(m as Msg) };
    await clientToolServer(tools).instance.connect(transport as never);
    transport.onmessage!({ id: 1, method: 'initialize', params: { protocolVersion: 'v' } });
    transport.onmessage!({ method: 'notifications/initialized' });
    transport.onmessage!({ id: 2, method: 'tools/list' });
    transport.onmessage!({ id: 3, method: 'tools/call', params: { name: 'read' } });
    expect(sent).toHaveLength(3);
    expect(sent[0]).toMatchObject({ id: 1, result: { protocolVersion: 'v' } });
    expect(sent[1]).toMatchObject({ id: 2, result: { tools: tools.map((tool) => ({ ...tool, _meta: { 'anthropic/alwaysLoad': true } })) } });
    expect(sent[2]).toHaveProperty('error');
    expect(sent[2]).not.toHaveProperty('result');
  });
});
