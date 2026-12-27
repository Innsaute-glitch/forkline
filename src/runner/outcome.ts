// Outcome mapping. Pure: the run loop collects facts, this decides.
// Typed SDK fields first; message text only where no typed field exists.
import type { SDKAssistantMessageError, TerminalReason } from '@anthropic-ai/claude-agent-sdk';
import { ENV } from '../constants.js';
import { bridgeError } from '../errors.js';
import type { BridgeErrorInfo, FinishReason, TokenUsage } from '../types.js';

export interface ResultFacts {
  isError: boolean;
  subtype: string;
  terminalReason?: TerminalReason;
  apiErrorStatus: number | null;
  /** `api_error` on the result (for example `max_output_tokens`). */
  apiError?: string;
  /** `api_error_code` on the result (for example `credits_required`). */
  apiErrorCode?: string;
  stopReason: string | null;
  /** `result.result` on success, else the first of `errors`. Claude Code's own message. */
  message: string;
  usage: TokenUsage;
}

export interface RateLimitFacts {
  /** `rate_limit_info.status === 'rejected'` */
  rejected: boolean;
  creditsRequired: boolean;
  /** Unix seconds */
  resetsAt?: number;
}

export interface OutcomeFacts {
  refusalNoFallback: boolean;
  refusalFallback: boolean;
  /** A `message_delta` or result ended with stop_reason `refusal`. */
  stopReasonRefusal: boolean;
  /** At least one `message_start` was seen: a real model call happened. */
  sawMessageStart: boolean;
  sawText: boolean;
  /** At least one tool call streamed. */
  sawToolCall: boolean;
  assistantErrors: SDKAssistantMessageError[];
  /** Text of `<synthetic>` assistant messages (local, never a reply). */
  syntheticText: string[];
  rateLimit?: RateLimitFacts;
  result?: ResultFacts;
  /** The iterator threw and no result had arrived. */
  thrownMessage?: string;
  /** Forkline set `maxBudgetUsd` (`outputLimit: "stop"`), so `error_max_budget_usd` is the normal ending. */
  budgetStop: boolean;
  /** The last `stop_reason` the main-thread response gave, or null if none arrived. */
  lastStopReason: string | null;
  /** The response was closed (`message_stop`) without any stop reason. */
  closedWithoutReason: boolean;
}

export type Outcome =
  | { kind: 'finished'; finishReason: FinishReason }
  | { kind: 'error'; error: BridgeErrorInfo };

export const EMPTY_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

const THROWN_PREFIX = 'Claude Code returned an error result: ';

/** The result subtype when the run went over `maxBudgetUsd`. */
export const BUDGET_SUBTYPE = 'error_max_budget_usd';
/** Stop reasons of a response that streamed to its end. */
const COMPLETE_STOP_REASONS = ['end_turn', 'stop_sequence', 'max_tokens', 'model_context_window_exceeded', 'tool_use'];
/** Stop reasons of a response that was cut short. */
const CUT_STOP_REASONS = ['max_tokens', 'model_context_window_exceeded'];

/** The reply stopped before its end: an API error partway, or a dropped connection. */
export const brokeOff = (): BridgeErrorInfo =>
  bridgeError('upstream', "Claude's reply broke off before it was finished. Regenerate to try again.");

/** The iterator rethrows an error result as an Error with this prefix; the text after it is Claude's message. */
export function stripThrownPrefix(message: string): string {
  return message.startsWith(THROWN_PREFIX) ? message.slice(THROWN_PREFIX.length) : message;
}

function totalTokens(usage: TokenUsage): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

function retryAfter(resetsAt: number | undefined, nowSeconds: number): number | undefined {
  if (resetsAt === undefined) return undefined;
  const seconds = Math.ceil(resetsAt - nowSeconds);
  return seconds > 0 ? seconds : undefined;
}

/** Decides the terminal event once the iterator has ended. `nowSeconds` is Unix seconds. */
export function classifyOutcome(facts: OutcomeFacts, nowSeconds: number): Outcome {
  // 1-2. Refusals come first: a refusal may also set `is_error` or send an assistant error frame.
  if (facts.refusalNoFallback) return { kind: 'finished', finishReason: 'content_filter' };
  if (facts.refusalFallback) {
    return {
      kind: 'error',
      error: bridgeError('model-mismatch', 'Claude Code switched to a fallback model after a refusal; Forkline never allows that'),
    };
  }
  if (facts.stopReasonRefusal) return { kind: 'finished', finishReason: 'content_filter' };

  const result = facts.result;
  // The one exception to "is_error is an error": with Forkline's budget set, every run ends as
  // error_max_budget_usd after the first response. It is a normal ending only when that response
  // streamed to its end and nothing else went wrong; the finish reason is the model's own.
  if (
    facts.budgetStop &&
    result?.subtype === BUDGET_SUBTYPE &&
    facts.sawMessageStart &&
    facts.lastStopReason !== null &&
    COMPLETE_STOP_REASONS.includes(facts.lastStopReason) &&
    facts.assistantErrors.length === 0 &&
    facts.syntheticText.length === 0
  ) {
    // Cut at a limit: the text so far, as `length`, even when thinking used the whole limit.
    if (CUT_STOP_REASONS.includes(facts.lastStopReason)) return { kind: 'finished', finishReason: 'length' };
    if (facts.lastStopReason === 'tool_use' && facts.sawToolCall) return { kind: 'finished', finishReason: 'tool_calls' };
    if (!facts.sawText) {
      return { kind: 'error', error: bridgeError('upstream', 'model returned an empty reply') };
    }
    if (facts.lastStopReason === 'tool_use') {
      return { kind: 'error', error: bridgeError('upstream', 'the reply ended on a tool call that never arrived') };
    }
    return { kind: 'finished', finishReason: 'stop' };
  }
  // When a reply is cut right as a tool call finishes, Claude Code can close the response itself and
  // the stop reason never arrives. The calls may be incomplete, so this is a cut reply.
  if (
    facts.budgetStop &&
    result?.subtype === BUDGET_SUBTYPE &&
    facts.closedWithoutReason &&
    facts.sawToolCall &&
    facts.assistantErrors.length === 0 &&
    facts.syntheticText.length === 0
  ) {
    return { kind: 'finished', finishReason: 'length' };
  }
  const synthetic = facts.syntheticText.length > 0;
  // The budget is Forkline's own, so its message ("Reached maximum budget") would only mislead.
  const ownBudget = facts.budgetStop && result?.subtype === BUDGET_SUBTYPE;
  const text = (ownBudget ? '' : result?.message) || facts.syntheticText.at(-1) || (facts.thrownMessage ? stripThrownPrefix(facts.thrownMessage) : '');
  // A result decides; without one, local text or a thrown error means the run failed.
  const failed = result
    ? result.isError || result.subtype !== 'success'
    : synthetic || facts.thrownMessage !== undefined;

  // Result with no model call and zero usage, not an error: a Claude Code command answered locally.
  if (result && !result.isError && !facts.sawMessageStart && totalTokens(result.usage) === 0) {
    return {
      kind: 'error',
      error: bridgeError('intercepted-command', 'message intercepted as a Claude Code command'),
    };
  }

  // A rejected window only counts when the run did not produce a reply.
  const noReply = failed || !facts.sawText;
  // An error frame followed by a good reply was recovered from, for example an auto-continue.
  const errors = noReply ? facts.assistantErrors : [];
  const rate = facts.rateLimit;
  if (
    errors.includes('rate_limit') ||
    result?.apiErrorStatus === 429 ||
    (noReply && (rate?.rejected || rate?.creditsRequired)) ||
    result?.apiErrorCode === 'credits_required' ||
    /requires usage credits/i.test(text)
  ) {
    const credits = rate?.creditsRequired === true || result?.apiErrorCode === 'credits_required';
    // Credits do not "reset", so their reset time is no use as a retry hint.
    const after = credits ? undefined : retryAfter(rate?.resetsAt, nowSeconds);
    return { kind: 'error', error: bridgeError('usage-limit', text || 'usage limit reached', after) };
  }
  if (errors.includes('authentication_failed') || errors.includes('oauth_org_not_allowed')) {
    return { kind: 'error', error: bridgeError(
      'auth-failed',
      `Claude refused the sign-in${text ? ` (${text})` : ''}. If the token has expired, run \`claude setup-token\` and update ${ENV.claudeToken}. A 403 can also mean that this address is blocked.`,
    ) };
  }
  // `blocking_limit` is Claude Code refusing to send an over-long prompt when compaction is off.
  if (result?.terminalReason === 'prompt_too_long' || result?.terminalReason === 'blocking_limit') {
    return { kind: 'error', error: bridgeError('context-too-long', text || 'prompt is too long') };
  }
  if (result?.terminalReason === 'image_error') {
    return { kind: 'error', error: bridgeError('upstream-invalid-request', text || 'image rejected') };
  }
  if (errors.includes('max_output_tokens') || result?.apiError === 'max_output_tokens') {
    return { kind: 'error', error: bridgeError('output-limit', 'reply exceeded max_tokens') };
  }
  if (errors.includes('invalid_request') || result?.apiErrorStatus === 400) {
    return { kind: 'error', error: bridgeError('upstream-invalid-request', text || 'invalid request') };
  }
  if (text.startsWith('No conversation found')) {
    return { kind: 'error', error: bridgeError('session-stale', text) };
  }
  if (ownBudget && !text) return { kind: 'error', error: brokeOff() };
  if (failed || (synthetic && !facts.sawText)) {
    return { kind: 'error', error: bridgeError('upstream', text || 'Claude Code reported an error') };
  }
  if (!result) {
    return { kind: 'error', error: bridgeError('upstream', 'Claude Code ended without a result') };
  }
  if (!facts.sawText) {
    return { kind: 'error', error: bridgeError('upstream', 'model returned an empty reply') };
  }
  // The rest came in a way that is not streamed, so what was sent is only the first part.
  if (facts.budgetStop && facts.closedWithoutReason && facts.lastStopReason === null) {
    return { kind: 'error', error: brokeOff() };
  }
  return { kind: 'finished', finishReason: result.stopReason === 'max_tokens' ? 'length' : 'stop' };
}
