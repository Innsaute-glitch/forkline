// Pure builders for the SDK call.
import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Config } from '../config.js';
import { toContent } from '../transcript/index.js';
import { CACHE_MARKER, CLAUDE_ENV, REPLY_BUDGET_USD } from '../constants.js';
import type { RoutePlan, TranslatedRequest } from '../types.js';
import { CLIENT_SERVER, clientToolServer } from './client-tools.js';
import { buildSubprocessEnv } from './env.js';

/** The marker changes no text: Claude Code removes it and caches the texts before it separately. */
const withCacheMarker = (texts: string[], split: number | undefined): string[] =>
  split === undefined ? texts : [...texts.slice(0, split), CACHE_MARKER, ...texts.slice(split)];

/**
 * Options for one run. `sessionId` goes only to A: the SDK rejects it together with `resume`. `fallbackModel` is never set.
 */
export function buildQueryOptions(
  translated: TranslatedRequest,
  plan: RoutePlan,
  config: Config,
  abortController: AbortController,
  parentEnv: NodeJS.ProcessEnv = process.env,
): Options {
  const options: Options = {
    cwd: config.paths.workDir,
    model: translated.claudeModel,
    systemPrompt: { type: 'custom', prompt: withCacheMarker(translated.systemPrompt, plan.cacheSplit), snapshot: false },
    tools: [],
    skills: [],
    settingSources: [],
    // The client's tools. `dontAsk` refuses every call without running it, and the reply budget then
    // ends the run, so the call goes back to the client after one request.
    mcpServers: translated.tools?.length ? { [CLIENT_SERVER]: clientToolServer(translated.tools) } : {},
    strictMcpConfig: true,
    // Live text reaches the model as written: no slash-command dispatch, no @path expansion.
    verbatimPrompts: true,
    maxTurns: 1,
    permissionMode: 'dontAsk',
    thinking: { type: 'adaptive', display: config.thinkingDisplay },
    effort: translated.params.effort,
    includePartialMessages: true,
    sessionStore: plan.sessionStore,
    abortController,
    env: buildSubprocessEnv(config, translated, parentEnv),
  };
  // Stops Claude Code after the first response, so a reply cut at max_tokens costs one request.
  if (config.outputLimit === 'stop') options.maxBudgetUsd = REPLY_BUDGET_USD;
  if (plan.case === 'A') options.sessionId = plan.sessionId;
  else options.resume = plan.sessionId;
  // The live message is the stored chat's last, unanswered entry: Claude Code runs it as the turn.
  // Only for E: on a stored history ending without a reply it would start a turn of its own.
  if (plan.case === 'E') options.env = { ...options.env, [CLAUDE_ENV.resumeInterruptedTurn]: '1' };
  return options;
}

/**
 * Case E: an input stream that yields nothing and ends at once (the live message is in the store).
 * Otherwise a string for text, or a one-message iterable when the content is an array (images).
 */
export function buildPrompt(translated: TranslatedRequest, plan: RoutePlan): string | AsyncIterable<SDKUserMessage> {
  if (plan.case === 'E') return (async function* nothing(): AsyncGenerator<SDKUserMessage> {})();
  const content = toContent(translated.livePrompt.content);
  if (typeof content === 'string') return content;
  return (async function* oneMessage(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
  })();
}
