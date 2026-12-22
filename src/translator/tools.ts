// The client's tools and tool history. Claude Code silently drops or repairs what it does not like,
// so anything it would damage is refused here with a clear message.
import type { Config } from '../config.js';
import { ADJUSTMENT, ignoredField, MAX_TOOL_DESCRIPTION } from '../constants.js';
import { bridgeError } from '../errors.js';
import type { ChatRequest, ClientTool, ToolCall } from '../types.js';
import type { Result } from './messages.js';

const fail = (message: string): { ok: false; error: ReturnType<typeof bridgeError> } => ({
  ok: false,
  error: bridgeError('invalid-request', message),
});

const TOOL_NAME = /^[a-zA-Z0-9_-]{1,128}$/;
const CALL_ID = /^[a-zA-Z0-9_-]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isSet = (value: unknown): boolean => value !== undefined && value !== null;

/** The configured model a request runs on: the one it names, else the default. */
export const modelFor = (request: ChatRequest, config: Config) =>
  config.models.find((model) => model.id === request.model) ??
  config.models.find((model) => model.id === config.defaultModel);

/**
 * Whether this request's tools are used. Only on models tested with tools, and only with the reply
 * budget and the stored live message: a tool call relies on both to cost one request.
 */
export const toolsActive = (request: ChatRequest, config: Config): boolean =>
  modelFor(request, config)?.clientTools === true &&
  config.outputLimit === 'stop' &&
  config.firstMessage === 'seeded';

export interface ResolvedTools {
  tools: ClientTool[];
  adjustments: string[];
}

/** Why Claude Code would drop a tool with this schema, or null. */
function schemaProblem(schema: Record<string, unknown>): string | null {
  if (schema.type !== 'object') return 'must have "type": "object" at the root';
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    if (schema[key] !== undefined) return `must not have ${key} at the root`;
  }
  if (schema.properties !== undefined && !isRecord(schema.properties)) return 'has properties that are not an object';
  const required = schema.required;
  if (required !== undefined && !(Array.isArray(required) && required.every((name) => typeof name === 'string'))) {
    return 'has a required field that is not an array of strings';
  }
  return null;
}

/** Validates `tools` and reports `tool_choice`. Call it only when tools are active. */
export function resolveTools(request: ChatRequest): Result<ResolvedTools> {
  const raw = request.tools;
  if (isSet(raw) && !Array.isArray(raw)) return fail('tools must be an array');
  const list = (raw ?? []) as unknown[];
  if (list.length === 0) {
    const sent = isSet(raw) || isSet(request.tool_choice);
    return { ok: true, value: { tools: [], adjustments: sent ? [ADJUSTMENT.toolsIgnored] : [] } };
  }

  const adjustments: string[] = [ADJUSTMENT.toolsNormalized];
  const tools: ClientTool[] = [];
  const names = new Set<string>();
  for (const [index, entry] of list.entries()) {
    if (!isRecord(entry) || entry.type !== 'function' || !isRecord(entry.function)) {
      return fail(`tools[${index}] must have type "function" and a function object`);
    }
    const { name, description, parameters, strict } = entry.function;
    if (typeof name !== 'string' || !TOOL_NAME.test(name)) {
      return fail(`tools[${index}] needs a name of 1 to 128 letters, digits, _ or -`);
    }
    if (names.has(name)) return fail(`tools has two entries named "${name}"`);
    names.add(name);
    if (isSet(description) && typeof description !== 'string') return fail(`tool "${name}" has a description that is not a string`);
    const text = (description as string | null | undefined) ?? '';
    if (text.length > MAX_TOOL_DESCRIPTION) {
      return fail(`tool "${name}" has a description of ${text.length} characters; Claude Code cuts it above ${MAX_TOOL_DESCRIPTION}`);
    }
    if (isSet(parameters) && !isRecord(parameters)) return fail(`tool "${name}" has parameters that are not an object`);
    const inputSchema = (parameters as Record<string, unknown> | null | undefined) ?? { type: 'object', properties: {} };
    const problem = schemaProblem(inputSchema);
    if (problem) return fail(`the parameters of tool "${name}" ${problem}`);
    if (strict === true && !adjustments.includes(ADJUSTMENT.toolStrictDropped)) adjustments.push(ADJUSTMENT.toolStrictDropped);
    tools.push({ name, description: text, inputSchema });
  }
  // "auto" is what happens anyway; any other choice cannot be passed on.
  if (isSet(request.tool_choice) && request.tool_choice !== 'auto') adjustments.push(ignoredField('tool_choice'));
  return { ok: true, value: { tools, adjustments } };
}

/** The `tool_calls` of one assistant message in history. */
export function normalizeToolCalls(raw: unknown[], index: number): Result<ToolCall[]> {
  const calls: ToolCall[] = [];
  for (const [n, call] of raw.entries()) {
    const at = `messages[${index}].tool_calls[${n}]`;
    if (!isRecord(call) || !isRecord(call.function) || (call.type !== undefined && call.type !== 'function')) {
      return fail(`${at} must be a function call`);
    }
    if (typeof call.id !== 'string' || !CALL_ID.test(call.id)) return fail(`${at} needs an id of letters, digits, _ or -`);
    const { name, arguments: args } = call.function;
    if (typeof name !== 'string' || !TOOL_NAME.test(name)) return fail(`${at} has no valid function name`);
    let input: unknown;
    try {
      input = args === undefined || args === '' ? {} : JSON.parse(args as string);
    } catch {
      input = null;
    }
    if ((args !== undefined && typeof args !== 'string') || !isRecord(input)) {
      return fail(`${at} has arguments that are not a JSON object`);
    }
    calls.push({ id: call.id, name, input });
  }
  return { ok: true, value: calls };
}

interface PairItem {
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

/**
 * Every call must be answered once, by the `tool` messages directly after it. Claude Code would
 * otherwise drop results or invent an error result. Returns the problem, or null.
 */
export function pairingProblem(messages: PairItem[]): string | null {
  const seen = new Set<string>();
  let open = new Set<string>();
  for (const [index, message] of messages.entries()) {
    if (message.toolCallId !== undefined) {
      if (!open.delete(message.toolCallId)) {
        return `messages[${index}] is a tool result that answers no open call of the assistant message before it`;
      }
      continue;
    }
    if (open.size > 0) return `messages[${index}] comes before every tool call was answered`;
    for (const call of message.toolCalls ?? []) {
      if (seen.has(call.id)) return `messages[${index}] repeats a tool call id used earlier`;
      seen.add(call.id);
    }
    open = new Set((message.toolCalls ?? []).map((call) => call.id));
  }
  return open.size > 0 ? 'the last tool calls have no results' : null;
}
