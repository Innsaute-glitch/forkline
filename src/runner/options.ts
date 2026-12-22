// Pure builders for the SDK call.
import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Config } from '../config.js';
import { toContent } from '../transcript/index.js';
import { CLAUDE_ENV, OWN_ENTRYPOINT_LABEL, REPLY_BUDGET_USD } from '../constants.js';
import type { RoutePlan, TranslatedRequest } from '../types.js';
import { CLIENT_SERVER, clientToolServer } from './client-tools.js';
import { buildSubprocessEnv } from './env.js';

/**
 * Options for one run. `sessionId` goes only to A and C: the SDK rejects it together with
 * `resume` unless `forkSession` is set. `fallbackModel` is never set.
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
    systemPrompt: { type: 'custom', prompt: translated.systemPrompt, snapshot: false },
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
  switch (plan.case) {
    case 'A':
      options.sessionId = plan.sessionId;
      break;
    case 'B':
    case 'D':
      options.resume = requireResume(plan);
      break;
    case 'E':
      // The live message is the seeded session's last, unanswered entry: Claude Code runs it as the
      // turn. Only for E: on a rebuilt chat ending without a reply it would start a turn of its own.
      options.resume = requireResume(plan);
      options.env = { ...options.env, [CLAUDE_ENV.resumeInterruptedTurn]: '1' };
      break;
    case 'C':
      options.resume = requireResume(plan);
      options.sessionId = plan.sessionId;
      options.forkSession = true;
      if (plan.resumeSessionAt !== undefined) options.resumeSessionAt = plan.resumeSessionAt;
      break;
  }
  // Only D and E are seeded for this session id, which is what holds back the scratchpad text a
  // custom label adds. A has no seeds and C forks under a new id, so they keep `sdk-ts`.
  if (config.ownLabel && (plan.case === 'D' || plan.case === 'E')) {
    options.env = { ...options.env, [CLAUDE_ENV.entrypoint]: OWN_ENTRYPOINT_LABEL };
  }
  return options;
}

function requireResume(plan: RoutePlan): string {
  if (!plan.resume) throw new Error(`route plan for case ${plan.case} has no resume session`);
  return plan.resume;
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
