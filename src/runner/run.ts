// The run loop: one SDK `query()` turned into RunEvents.
import { query as sdkQuery, type ModelUsage, type Options, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Config } from '../config.js';
import { THINKING_SIGNAL } from '../constants.js';
import { bridgeError } from '../errors.js';
import { createLogger, type Logger } from '../logger.js';
import type { BridgeErrorInfo, ReplyBlock, RoutePlan, RunEvent, TokenUsage, TranslatedRequest } from '../types.js';
import { servedModelMatches } from './guard.js';
import { buildPrompt, buildQueryOptions } from './options.js';
import {
  brokeOff,
  classifyOutcome,
  EMPTY_USAGE,
  stripThrownPrefix,
  type OutcomeFacts,
  type ResultFacts,
} from './outcome.js';
import { recordRateLimit } from './rate-limits.js';
import { stopProcessOnAbort } from './stop-process.js';

export interface RunInput {
  translated: TranslatedRequest;
  plan: RoutePlan;
  config: Config;
  /** Aborted on client disconnect or a stop match. */
  signal: AbortSignal;
}

export type RunFn = (input: RunInput) => AsyncGenerator<RunEvent>;

/** The part of the SDK `query` that the loop uses. Tests pass a fake. */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => Query;

let defaultLog: Logger | null = null;
const log = (): Logger => (defaultLog ??= createLogger());

/** What the run used. The result's own `usage` leaves out a response that ended on the reply budget. */
function usageOf(byModel: Record<string, ModelUsage> | undefined): TokenUsage {
  const total: TokenUsage = { ...EMPTY_USAGE };
  for (const used of Object.values(byModel ?? {})) {
    total.inputTokens += used.inputTokens;
    total.outputTokens += used.outputTokens;
    total.cacheReadTokens += used.cacheReadInputTokens;
    total.cacheWriteTokens += used.cacheCreationInputTokens;
    if (used.thinkingTokens !== undefined) total.thinkingTokens = (total.thinkingTokens ?? 0) + used.thinkingTokens;
  }
  return total;
}

function resultFacts(m: Extract<SDKMessage, { type: 'result' }>): ResultFacts {
  const loose = m as unknown as Record<string, unknown>;
  const errors = (loose.errors as string[] | undefined) ?? [];
  return {
    isError: m.is_error,
    subtype: m.subtype,
    terminalReason: m.terminal_reason,
    apiErrorStatus: (loose.api_error_status as number | null | undefined) ?? null,
    apiError: loose.api_error as string | undefined,
    apiErrorCode: loose.api_error_code as string | undefined,
    stopReason: m.stop_reason,
    // On a good result `result` is the reply itself, which must never be read as error text.
    message: m.subtype === 'success' ? (m.is_error ? m.result : '') : (errors[0] ?? ''),
    usage: usageOf(m.modelUsage),
  };
}

/**
 * Claude Code silently drops tools it does not accept. Its `init` message lists what is left, before
 * the model is called. Null when that is exactly the tools the client sent.
 */
function toolsProblem(translated: TranslatedRequest, listed: readonly string[]): BridgeErrorInfo | null {
  if (!translated.tools?.length) return null;
  const sent = translated.tools.map((tool) => tool.name);
  const missing = sent.filter((name) => !listed.includes(name));
  if (missing.length > 0) {
    return bridgeError('upstream-invalid-request', `Claude Code did not accept these tools: ${missing.join(', ')}`);
  }
  const extra = listed.filter((name) => !sent.includes(name));
  if (extra.length > 0) return bridgeError('upstream', `Claude Code added tools of its own: ${extra.join(', ')}`);
  return null;
}

type StreamEvent = Extract<SDKMessage, { type: 'stream_event' }>['event'];
type StartedBlock = Extract<StreamEvent, { type: 'content_block_start' }>['content_block'];
type Delta = Extract<StreamEvent, { type: 'content_block_delta' }>['delta'];

/** A block as it opens, for `onReply`. Null for kinds that Forkline's requests never get. */
function replyBlock(block: StartedBlock): ReplyBlock | null {
  if (block.type === 'thinking') return { type: 'thinking', thinking: block.thinking, signature: block.signature };
  if (block.type === 'redacted_thinking') return { type: 'redacted_thinking', data: block.data };
  if (block.type === 'text') return { type: 'text', text: block.text };
  if (block.type === 'tool_use') return { type: 'tool_use', id: block.id, name: block.name, json: '' };
  return null;
}

function addDelta(block: ReplyBlock | undefined, delta: Delta): void {
  if (block?.type === 'thinking' && delta.type === 'thinking_delta') block.thinking += delta.thinking;
  else if (block?.type === 'thinking' && delta.type === 'signature_delta') block.signature += delta.signature;
  else if (block?.type === 'text' && delta.type === 'text_delta') block.text += delta.text;
  else if (block?.type === 'tool_use' && delta.type === 'input_json_delta') block.json += delta.partial_json;
}

/**
 * Runs one request. Never retries. Ends with exactly one `finished` or
 * `error`, except when `signal` aborts: then it ends with no terminal event. `return()` stops the
 * subprocess the same way an abort does.
 */
export async function* run(input: RunInput, queryFn: QueryFn = sdkQuery): AsyncGenerator<RunEvent> {
  const { translated, plan, config, signal } = input;
  if (signal.aborted) return;

  const abort = new AbortController();
  const onSignal = (): void => abort.abort();
  signal.addEventListener('abort', onSignal, { once: true });
  const stopWatching = stopProcessOnAbort(plan.sessionId, abort.signal);

  let timedOut: 'idle' | 'deadline' | null = null;
  let timer: NodeJS.Timeout | undefined;
  const arm = (ms: number, kind: 'idle' | 'deadline'): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = kind;
      abort.abort();
    }, ms);
  };

  const facts: OutcomeFacts = {
    refusalNoFallback: false,
    refusalFallback: false,
    stopReasonRefusal: false,
    sawMessageStart: false,
    sawText: false,
    sawToolCall: false,
    assistantErrors: [],
    syntheticText: [],
    budgetStop: config.outputLimit === 'stop',
    lastStopReason: null,
    closedWithoutReason: false,
  };
  let started = false;
  let refusalCategory: string | null = null;
  /** Ends the run at once, whatever Claude Code sends next. */
  let guardError: BridgeErrorInfo | null = null;
  let toolCalls = 0;
  /** Send `THINKING_SIGNAL` when the first thinking block opens. A client that does not stream has no use for it. */
  let signalThinking = translated.params.stream && config.thinkingDisplay !== 'omitted';
  /** The tool call block being streamed. */
  let openCall: { block: number; index: number; empty: boolean } | null = null;
  /** The reply so far, by the index the API gave each block. */
  let reply: ReplyBlock[] = [];
  let query: Query | undefined;

  try {
    // Until the model starts replying only the absolute deadline applies; then the idle timer.
    arm(config.timeouts.deadlineMs, 'deadline');
    query = queryFn({
      prompt: buildPrompt(translated, plan),
      options: buildQueryOptions(translated, plan, config, abort),
    });

    for await (const m of query) {
      if (started) arm(config.timeouts.streamIdleMs, 'idle');
      if (m.type === 'system') {
        if (m.subtype === 'init') {
          if (!servedModelMatches(translated.claudeModel, m.model)) {
            guardError = bridgeError('model-mismatch', `requested ${translated.claudeModel} but Claude Code reported ${m.model}`);
            abort.abort();
            break;
          }
          guardError = toolsProblem(translated, m.tools);
          if (guardError) {
            abort.abort();
            break;
          }
        } else if (m.subtype === 'model_refusal_no_fallback') {
          facts.refusalNoFallback = true;
          refusalCategory = m.api_refusal_category ?? null;
        } else if (m.subtype === 'model_refusal_fallback') {
          facts.refusalFallback = true;
          refusalCategory = m.api_refusal_category ?? null;
        } else if (m.subtype === 'mirror_error') {
          log().warn({ sessionId: m.key.sessionId }, 'transcript store append failed');
        }
      } else if (m.type === 'stream_event') {
        if (m.parent_tool_use_id !== null) continue;
        const ev = m.event;
        if (ev.type === 'message_start') {
          if (!servedModelMatches(translated.claudeModel, ev.message.model)) {
            guardError = bridgeError('model-mismatch', `requested ${translated.claudeModel} but the reply came from ${ev.message.model}`);
            abort.abort();
            break;
          }
          // An API error partway: Claude Code starts the reply again, and the client has the first part already.
          if (facts.budgetStop && facts.lastStopReason === null && (facts.sawText || facts.sawToolCall)) {
            guardError = brokeOff();
            abort.abort();
            break;
          }
          facts.sawMessageStart = true;
          reply = [];
          facts.lastStopReason = null;
          if (!started) {
            started = true;
            arm(config.timeouts.streamIdleMs, 'idle');
            // What the model has read. A reply that is stopped or breaks off has no final counts.
            const read = ev.message.usage;
            const usage: TokenUsage | undefined = read && {
              inputTokens: read.input_tokens,
              outputTokens: read.output_tokens,
              cacheReadTokens: read.cache_read_input_tokens ?? 0,
              cacheWriteTokens: read.cache_creation_input_tokens ?? 0,
            };
            yield { type: 'started', sessionId: plan.sessionId, model: ev.message.model, usage };
          }
        } else if (ev.type === 'message_delta') {
          if (ev.delta.stop_reason === 'refusal') facts.stopReasonRefusal = true;
          // After a cut inside a tool call Claude Code adds a second delta with no reason.
          facts.lastStopReason = ev.delta.stop_reason ?? facts.lastStopReason;
        } else if (ev.type === 'message_stop') {
          if (facts.lastStopReason === null) facts.closedWithoutReason = true;
          // Only a complete reply: a cut one has a call the client can't use, or goes on in the next message.
          if (facts.lastStopReason === 'tool_use' || facts.lastStopReason === 'end_turn') plan.onReply?.(reply.filter((block) => block !== undefined));
        } else if (ev.type === 'content_block_delta' && started) {
          addDelta(reply[ev.index], ev.delta);
          if (ev.delta.type === 'thinking_delta') {
            if (ev.delta.thinking) yield { type: 'reasoning', text: ev.delta.thinking };
          } else if (ev.delta.type === 'text_delta') {
            if (ev.delta.text) {
              facts.sawText = true;
              yield { type: 'text', text: ev.delta.text };
            }
          } else if (ev.delta.type === 'input_json_delta') {
            if (openCall?.block === ev.index && ev.delta.partial_json) {
              openCall.empty = false;
              yield { type: 'tool-arguments', index: openCall.index, json: ev.delta.partial_json };
            }
          }
        } else if (ev.type === 'content_block_start' && started) {
          const block = replyBlock(ev.content_block);
          if (block) reply[ev.index] = block;
          if (ev.content_block.type === 'tool_use') {
            facts.sawToolCall = true;
            openCall = { block: ev.index, index: toolCalls++, empty: true };
            yield { type: 'tool-call', index: openCall.index, id: ev.content_block.id, name: ev.content_block.name };
          } else if (ev.content_block.type === 'thinking' && signalThinking) {
            signalThinking = false;
            yield { type: 'reasoning', text: THINKING_SIGNAL };
          }
        } else if (ev.type === 'content_block_stop') {
          // A call without arguments streams none; clients parse them as JSON.
          if (openCall?.block === ev.index && openCall.empty) yield { type: 'tool-arguments', index: openCall.index, json: '{}' };
          openCall = null;
        }
      } else if (m.type === 'assistant') {
        if (m.parent_tool_use_id !== null) continue;
        if (m.error) facts.assistantErrors.push(m.error);
        if (m.message.model === '<synthetic>') {
          for (const block of m.message.content) {
            if (block.type === 'text') facts.syntheticText.push(block.text);
          }
        }
      } else if (m.type === 'rate_limit_event') {
        recordRateLimit(m.rate_limit_info);
        const info = m.rate_limit_info;
        if (info.status === 'rejected' || info.errorCode === 'credits_required') {
          facts.rateLimit = {
            rejected: info.status === 'rejected',
            creditsRequired: info.errorCode === 'credits_required',
            resetsAt: info.resetsAt,
          };
        }
      } else if (m.type === 'result') {
        facts.result = resultFacts(m);
        if (m.stop_reason === 'refusal') facts.stopReasonRefusal = true;
        // Keep reading: the iterator ends when the process does, about 30 ms later.
      }
    }
  } catch (cause) {
    // A result usually arrives first and the iterator then throws the same error; the result wins.
    if (!facts.result && !signal.aborted && !timedOut) {
      facts.thrownMessage = stripThrownPrefix(cause instanceof Error ? cause.message : String(cause));
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onSignal);
    abort.abort();
    stopWatching();
    query?.close();
  }

  if (signal.aborted) return;
  if (guardError) {
    yield { type: 'error', error: guardError };
    return;
  }
  if (timedOut && !facts.result) {
    const message =
      timedOut === 'idle'
        ? `no output from Claude Code for ${Math.round(config.timeouts.streamIdleMs / 1000)} s`
        : `Claude Code did not start replying within ${Math.round(config.timeouts.deadlineMs / 1000)} s`;
    yield { type: 'error', error: bridgeError('timeout', message) };
    return;
  }

  const outcome = classifyOutcome(facts, Date.now() / 1000);
  if (facts.refusalNoFallback || facts.refusalFallback || facts.stopReasonRefusal) {
    // Metadata only: Claude's explanation can quote the chat, so it is never logged.
    log().warn(
      {
        model: translated.claudeModel,
        routeCase: plan.case,
        category: refusalCategory,
        noFallbackNotice: facts.refusalNoFallback,
        fallbackNotice: facts.refusalFallback,
        stopReasonRefusal: facts.stopReasonRefusal,
        isError: facts.result?.isError ?? null,
        sawText: facts.sawText,
        started,
      },
      'model refused',
    );
  }
  if (facts.budgetStop && facts.sawMessageStart && facts.result && !facts.result.isError && facts.result.subtype === 'success') {
    // The reply budget did not end the run, so a reply cut at max_tokens would be continued with more
    // requests. Metadata only.
    log().warn({ model: translated.claudeModel, routeCase: plan.case }, 'reply budget did not stop the run');
  }
  if (outcome.kind === 'error') {
    yield { type: 'error', error: outcome.error };
    return;
  }
  if (!started) {
    // A refusal can arrive without a streamed reply; the model call still happened.
    yield { type: 'started', sessionId: plan.sessionId, model: translated.claudeModel };
  }
  yield {
    type: 'finished',
    sessionId: plan.sessionId,
    finishReason: outcome.finishReason,
    usage: facts.result?.usage ?? EMPTY_USAGE,
  };
}
