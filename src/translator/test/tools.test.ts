import { describe, expect, it } from 'vitest';
import { MAX_TOOL_DESCRIPTION, TOOL_RESULTS_NOTE, TOOLS_SYSTEM_HEADER } from '../../constants.js';
import { goldenConfig, toolsConfig } from '../../test/helpers.js';
import type { ChatRequest, OpenAIMessage, TranslatedRequest } from '../../types.js';
import { translate } from '../index.js';

type Json = Record<string, unknown>;
const schema = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false };
const fn = (over: Json = {}): Json => ({ type: 'function', function: { name: 'read', description: 'Reads.', parameters: schema, ...over } });
const user = (content: string): OpenAIMessage => ({ role: 'user', content });
const calls = (...ids: string[]): OpenAIMessage => ({
  role: 'assistant',
  content: null,
  tool_calls: ids.map((id) => ({ id, type: 'function', function: { name: 'read', arguments: '{"name":"a"}' } })),
});
const result = (id: string, content = 'text'): OpenAIMessage => ({ role: 'tool', tool_call_id: id, content });
const req = (messages: OpenAIMessage[], extra: Json = {}): ChatRequest => ({ model: 'claude-haiku-5-5', messages, tools: [fn()], ...extra });

function ok(request: ChatRequest, config = toolsConfig()): TranslatedRequest {
  const translated = translate(request, config);
  if (!translated.ok) throw new Error(translated.error.message);
  return translated.value;
}
function refused(request: ChatRequest, config = toolsConfig()): string {
  const translated = translate(request, config);
  if (translated.ok) throw new Error('expected an error');
  expect(translated.error).toMatchObject({ code: 'invalid-request', status: 400 });
  return translated.error.message;
}

describe('tools', () => {
  it('passes them on untouched, with the tools header and a report', () => {
    const value = ok(req([user('Hi')]));
    expect(value.tools).toEqual([{ name: 'read', description: 'Reads.', inputSchema: schema }]);
    expect(value.systemPrompt[0]).toBe(TOOLS_SYSTEM_HEADER);
    expect(value.adjustments).toEqual(['environment-block-replaced', 'system-header-added', 'tools-normalized']);
  });

  it('keeps a system header the owner wrote', () => {
    expect(ok(req([user('Hi')]), { ...toolsConfig(), systemHeader: 'Mine.' }).systemPrompt[0]).toBe('Mine.');
  });

  it('fills in a missing description and missing parameters', () => {
    expect(ok(req([user('Hi')], { tools: [fn({ description: undefined, parameters: undefined })] })).tools).toEqual([
      { name: 'read', description: '', inputSchema: { type: 'object', properties: {} } },
    ]);
  });

  it('reports strict and any tool_choice but auto', () => {
    expect(ok(req([user('Hi')], { tools: [fn({ strict: true })] })).adjustments).toContain('tool-strict-dropped');
    expect(ok(req([user('Hi')], { tools: [fn({ strict: false })] })).adjustments).not.toContain('tool-strict-dropped');
    expect(ok(req([user('Hi')], { tool_choice: 'required' })).adjustments).toContain('tool_choice-ignored');
    expect(ok(req([user('Hi')], { tool_choice: 'auto' })).adjustments).not.toContain('tool_choice-ignored');
  });

  it('stays usable with adjustments "reject"', () => {
    const config = { ...toolsConfig(), adjustments: 'reject' as const };
    expect(ok(req([user('Q'), calls('a'), result('a')]), config).adjustments).toContain('tool-results-note-added');
    expect(translate(req([user('Hi')], { tool_choice: 'required' }), config).ok).toBe(false);
  });

  it.each([
    ['not an array', {}, 'must be an array'],
    ['another tool type', [{ type: 'web_search' }], 'type "function"'],
    ['a bad name', [fn({ name: 'a b' })], 'needs a name'],
    ['a long name', [fn({ name: 'a'.repeat(129) })], 'needs a name'],
    ['two of one name', [fn(), fn()], 'two entries'],
    ['a long description', [fn({ description: 'x'.repeat(MAX_TOOL_DESCRIPTION + 1) })], '4097 characters'],
    ['no root type', [fn({ parameters: { properties: {} } })], '"type": "object"'],
    ['a root type array', [fn({ parameters: { type: ['object'] } })], '"type": "object"'],
    ['a root anyOf', [fn({ parameters: { type: 'object', anyOf: [] } })], 'anyOf'],
    ['a bad required', [fn({ parameters: { type: 'object', required: 'x' } })], 'required'],
  ])('refuses %s', (_name, tools, message) => {
    expect(refused(req([user('Hi')], { tools }))).toContain(message);
  });

  it('accepts a description of exactly the limit', () => {
    expect(ok(req([user('Hi')], { tools: [fn({ description: 'x'.repeat(MAX_TOOL_DESCRIPTION) })] })).tools).toHaveLength(1);
  });

  it.each([
    ['a model without clientTools', goldenConfig()],
    ['outputLimit "continue"', { ...toolsConfig(), outputLimit: 'continue' as const }],
    ['firstMessage "plain"', { ...toolsConfig(), firstMessage: 'plain' as const }],
  ])('ignores and reports tools with %s, and refuses tool history', (_name, config) => {
    const value = ok(req([user('Hi')], { tools: [{ type: 'web_search' }] }), config);
    expect(value).not.toHaveProperty('tools');
    expect(value.adjustments).toContain('tools-ignored');
    expect(value.systemPrompt[0]).toBe(config.systemHeader);
    expect(refused(req([user('Q'), calls('a'), result('a')]), config)).toContain('tools are not supported');
  });

  it('treats an empty tools array as before', () => {
    const value = ok(req([user('Hi')], { tools: [] }));
    expect(value).not.toHaveProperty('tools');
    expect(value.adjustments).toContain('tools-ignored');
  });
});

describe('tool history', () => {
  it('ends on tool results: all of it is history, and the note is the live message', () => {
    const value = ok(req([user('Q'), calls('a', 'b'), result('b', 'B'), result('a', '')]));
    const input = { name: 'a' };
    expect(value.history).toEqual([
      { role: 'user', content: 'Q' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'read', input }, { id: 'b', name: 'read', input }] },
      { role: 'tool', toolCallId: 'b', content: 'B' },
      { role: 'tool', toolCallId: 'a', content: '' },
    ]);
    expect(value.livePrompt).toEqual({ role: 'user', content: TOOL_RESULTS_NOTE });
    expect(value.adjustments).toContain('tool-results-note-added');
  });

  it('keeps system messages after the results, with no position report', () => {
    const value = ok(req([user('Q'), calls('a'), result('a'), { role: 'system', content: 'Lore' }]));
    expect(value.history.at(-1)).toEqual({ role: 'system', content: 'Lore' });
    expect(value.adjustments).not.toContain('system-position-changed');
    expect(value.adjustments).not.toContain('trailing-system-moved');
  });

  it('keeps the note of earlier steps, where the model had it, and only there', () => {
    const note = { role: 'user', content: TOOL_RESULTS_NOTE };
    const value = ok(req([user('Q'), calls('a'), result('a'), { role: 'system', content: 'Lore' }, calls('b'), result('b'), user('Stop.'), calls('c'), result('c'), { role: 'assistant', content: 'Done.' }, user('Next')]));
    expect(value.history.map((item) => (item.role === 'user' && item.content === note.content ? 'note' : item.role))).toEqual([
      'user', 'assistant', 'tool', 'system', 'note', 'assistant', 'tool', 'user', 'assistant', 'tool', 'note', 'assistant',
    ]);
    expect(value.adjustments).toContain('tool-results-note-added');
    expect(value.adjustments).not.toContain('system-position-changed');
  });

  it('uses a user message after the results as the live one, with no note', () => {
    const value = ok(req([user('Q'), calls('a'), result('a'), user('Next')]));
    expect(value.livePrompt.content).toBe('Next');
    expect(value.adjustments).not.toContain('tool-results-note-added');
  });

  it('accepts history without a tools field, and empty arguments', () => {
    const call = calls('a');
    (call.tool_calls as { function: Json }[])[0]!.function.arguments = '';
    const value = ok(req([user('Q'), call, result('a')], { tools: undefined }));
    expect(value.history[1]).toMatchObject({ toolCalls: [{ input: {} }] });
    expect(value).not.toHaveProperty('tools');
  });

  const badArguments = calls('a');
  (badArguments.tool_calls as { function: Json }[])[0]!.function.arguments = '[1]';
  it.each([
    ['an orphan result', [user('Q'), result('a')], 'answers no open call'],
    ['a missing result', [user('Q'), calls('a', 'b'), result('a'), user('Next')], 'before every tool call'],
    ['calls with no results at the end', [user('Q'), calls('a')], 'no results'],
    ['a repeated result', [user('Q'), calls('a'), result('a'), result('a')], 'answers no open call'],
    ['a message between', [user('Q'), calls('a'), { role: 'system', content: 'x' }, result('a')], 'before every tool call'],
    ['a reused id', [user('Q'), calls('a'), result('a'), calls('a'), result('a')], 'repeats'],
    ['two calls with one id', [user('Q'), calls('a', 'a'), result('a')], 'repeats'],
    ['a bad id', [user('Q'), calls('a b'), result('a b')], 'needs an id'],
    ['arguments that are not an object', [user('Q'), badArguments, result('a')], 'not a JSON object'],
    ['calls on a user message', [{ ...calls('a'), role: 'user' }, result('a')], 'only an array on an assistant'],
  ] as [string, OpenAIMessage[], string][])('refuses %s', (_name, messages, message) => {
    expect(refused(req(messages))).toContain(message);
  });
});
